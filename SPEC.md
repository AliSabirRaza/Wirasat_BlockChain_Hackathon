# WIRASAT — Technical Build Spec

> **For Claude Code:** This file is the single source of truth. Build exactly what is specified here, in the milestone order in §9. Do not add features listed under "Out of scope". When a detail is unspecified, choose the simplest option and leave a `// NOTE:` comment.

---

## 1. Overview

**Problem.** When a family head dies, heirs often don't know what the family owns, and can't tell whether a document is the original or a later edit. This causes disputes, and some heirs (often daughters) are never informed at all.

**Product.** A dApp that gives a family one shared, tamper-evident register of assets:

- The **owner** registers assets. Only **hashes** go on-chain; readable details go into an **encrypted vault file**.
- Updates are **append-only** (new versions; history is never overwritten).
- The owner names **heirs** by wallet address and must **check in** periodically.
- If the owner stops checking in (or manually releases), the register **unlocks** for heirs.
- Heirs decrypt the vault, see the full history, **verify any document** against its on-chain hash, and **acknowledge** on-chain that they have seen the register.

**It is a record, not a legal instrument.** It does not decide inheritance shares or ownership.

**Hackathon context:** one sitting, 3 people, Avalanche Fuji testnet, Social Impact track.

---

## 2. Scope

### In scope
1. Smart contract `FamilyAssetRegister.sol` (§4) with Foundry tests.
2. Single-page web app with three tabs: **Owner**, **Heir**, **Verify** (§6).
3. Client-side crypto: SHA-256 hashing, PBKDF2 key derivation, AES-GCM vault encryption (§5).
4. Encrypted vault exported/imported as a `.vault.json` file.
5. Deployment to Avalanche Fuji.

### Out of scope (do NOT build)
- Any backend server, database, or IPFS/Pinata.
- Guardians / multisig, witnessed entries, claim/challenge windows.
- Lit Protocol, Shamir secret sharing, key-release services.
- Faraid (Islamic inheritance) calculator.
- Urdu localisation, mobile app, social login.
- Uploading actual files anywhere. **Files never leave the user's browser.**

---

## 3. Tech stack & network

| Layer | Choice |
|---|---|
| Contract language | Solidity `^0.8.20` |
| Contract tooling | Foundry (`forge` for build/test/deploy). Contract must also compile unchanged in Remix. |
| Chain | Avalanche Fuji C-Chain |
| Frontend | Vite + vanilla JavaScript (ES modules), no framework |
| Web3 library | `ethers` v6 |
| Styling | Tailwind via CDN `<script>` tag (hackathon speed) |
| Wallet | MetaMask (EIP-1193 `window.ethereum`) |
| Crypto | Browser WebCrypto API (`crypto.subtle`) only — no crypto npm packages |

### Fuji network config (put in `web/src/config.js`)
```js
export const CHAIN = {
  chainId: 43113,
  chainIdHex: "0xa869",
  chainName: "Avalanche Fuji C-Chain",
  rpcUrl: "https://api.avax-test.network/ext/bc/C/rpc",
  explorer: "https://testnet.snowtrace.io",
  currency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
};
export const CONTRACT_ADDRESS = "0x..."; // filled after deployment
```
Test AVAX: Avalanche/Core testnet faucet (may require a coupon code).

---

## 4. Smart contract — `contracts/src/FamilyAssetRegister.sol`

### 4.1 Design rules
- **Only `bytes32` hashes, addresses and timestamps on-chain.** No strings, names, values, CNICs or plot numbers. Ever.
- **Append-only:** no function may modify or delete an existing `Version`.
- **Single owner** = deployer. No ownership transfer.
- **Unlock is final.** Once unlocked (timer expired or manual release), owner write functions revert. (`// NOTE:` production would add a grace period / guardian veto.)
- Every owner write action also resets the check-in timer.
- Use **custom errors**, not revert strings.
- No external dependencies (no OpenZeppelin) so it pastes into Remix cleanly.

### 4.2 Storage
```solidity
struct Version {
    bytes32 fileHash;   // SHA-256 of the file bytes
    bytes32 descHash;   // SHA-256 of `${saltHex}:${description}` (see §5.2)
    uint64  timestamp;  // block.timestamp when recorded
}

struct FileRecord {     // first time a given fileHash was registered
    bool    exists;
    uint256 assetId;
    uint256 version;    // 1-based
    uint64  timestamp;
}

address public immutable owner;
uint256 public immutable checkInInterval;   // seconds
uint256 public lastCheckIn;
bool    public released;                    // manual release flag
uint256 public assetCount;                  // asset ids are 0..assetCount-1

mapping(uint256 => Version[]) private _history;
mapping(bytes32 => FileRecord) private _fileRegistry;

address[] private _heirs;
mapping(address => bool) public isHeir;
mapping(address => uint256) private _heirIndex; // index+1 into _heirs (0 = not present)
mapping(address => uint64) public acknowledgedAt; // 0 = not acknowledged
```

### 4.3 Constructor
```solidity
constructor(uint256 intervalSeconds)
```
- Revert `InvalidInterval()` if `intervalSeconds == 0`.
- `owner = msg.sender; checkInInterval = intervalSeconds; lastCheckIn = block.timestamp;`
- Demo deployments use `120` (2 minutes).

### 4.4 Errors
```
NotOwner(), NotHeir(), VaultUnlocked(), VaultLocked(), InvalidInterval(),
InvalidHash(), AssetNotFound(uint256 assetId), ZeroAddress(), OwnerCannotBeHeir(),
AlreadyHeir(address), NotAnHeir(address), AlreadyAcknowledged()
```

### 4.5 Events
```
event AssetAdded(uint256 indexed assetId, bytes32 fileHash, bytes32 descHash, uint64 timestamp);
event AssetUpdated(uint256 indexed assetId, uint256 version, bytes32 fileHash, bytes32 descHash, uint64 timestamp);
event HeirAdded(address indexed heir);
event HeirRemoved(address indexed heir);
event CheckedIn(uint64 timestamp);
event Released(uint64 timestamp);
event Acknowledged(address indexed heir, uint64 timestamp);
```

### 4.6 Modifiers
- `onlyOwner` → `NotOwner()`
- `whenLocked` → reverts `VaultUnlocked()` if `isUnlocked()`

All owner write functions use **both** modifiers, and call internal `_touch()` which sets `lastCheckIn = block.timestamp` and emits `CheckedIn`.

### 4.7 Write functions
| Signature | Rules |
|---|---|
| `addAsset(bytes32 fileHash, bytes32 descHash) returns (uint256 assetId)` | Revert `InvalidHash()` if either is zero. Push Version to `_history[assetCount]`, record in `_fileRegistry` if `fileHash` not already present, emit `AssetAdded`, `assetCount++`, `_touch()`. |
| `updateAsset(uint256 assetId, bytes32 fileHash, bytes32 descHash)` | Revert `AssetNotFound` if `assetId >= assetCount`; `InvalidHash` if zero. Push new Version (version number = new array length). Record in `_fileRegistry` if new. Emit `AssetUpdated`. `_touch()`. |
| `addHeir(address heir)` | Revert `ZeroAddress`, `OwnerCannotBeHeir`, `AlreadyHeir`. Add to array + mapping. Emit `HeirAdded`. `_touch()`. |
| `removeHeir(address heir)` | Revert `NotAnHeir` if absent. Swap-and-pop from `_heirs`, fix `_heirIndex`. Emit `HeirRemoved`. `_touch()`. |
| `checkIn()` | `_touch()`. |
| `releaseToHeirs()` | Set `released = true`, emit `Released`. (onlyOwner + whenLocked.) |
| `acknowledge()` | Caller must be heir (`NotHeir`), vault must be unlocked (`VaultLocked`), not already acknowledged (`AlreadyAcknowledged`). Set `acknowledgedAt[msg.sender] = uint64(block.timestamp)`, emit `Acknowledged`. |

### 4.8 View functions
| Signature | Returns |
|---|---|
| `isUnlocked() view returns (bool)` | `released \|\| block.timestamp > lastCheckIn + checkInInterval` |
| `canHeirAccess(address a) view returns (bool)` | `isHeir[a] && isUnlocked()` |
| `timeRemaining() view returns (uint256)` | `0` if unlocked, else `lastCheckIn + checkInInterval - block.timestamp` |
| `getAssetHistory(uint256 assetId) view returns (Version[] memory)` | Revert `AssetNotFound` if invalid |
| `getVersionCount(uint256 assetId) view returns (uint256)` | |
| `lookupFile(bytes32 fileHash) view returns (FileRecord memory)` | `exists=false` if never registered |
| `getHeirs() view returns (address[] memory)` | |
| `getStatus() view returns (address owner_, uint256 lastCheckIn_, uint256 interval_, bool released_, bool unlocked_, uint256 timeRemaining_, uint256 assetCount_, uint256 heirCount_)` | One call for the UI status card |

**Important (state in code comments and README):** view functions are not access-controlled — all on-chain data is public. That is fine because it is only hashes. `canHeirAccess` is a *signal* for the UI, not a secrecy mechanism. Secrecy comes from vault encryption (§5).

### 4.9 Foundry tests — `contracts/test/FamilyAssetRegister.t.sol`
Must all pass with `forge test`:
1. Constructor sets owner, interval, lastCheckIn; reverts on interval 0.
2. Non-owner cannot call any owner write function (`NotOwner`).
3. `addAsset` stores v1; zero hash reverts.
4. `updateAsset` appends v2 and **v1 is unchanged** (compare all fields).
5. `updateAsset` on unknown id reverts `AssetNotFound`.
6. `lookupFile` returns first registration; registering the same fileHash again keeps the original record.
7. Heir add/remove, duplicates, zero address, owner-as-heir reverts; `getHeirs` correct after swap-and-pop.
8. Before interval: `isUnlocked == false`, `canHeirAccess(heir) == false`, `timeRemaining > 0`.
9. After `vm.warp(lastCheckIn + interval + 1)`: unlocked, heir has access, non-heir does not.
10. Every owner write resets `lastCheckIn` (warp halfway, add asset, check timer reset).
11. After unlock, all owner writes revert `VaultUnlocked`.
12. `releaseToHeirs` unlocks immediately.
13. `acknowledge`: reverts while locked, reverts for non-heir, works after unlock, reverts second time.

### 4.10 Deployment
- `contracts/script/Deploy.s.sol` reading `CHECKIN_INTERVAL` env var (default 120).
- Command (document in README):
  `forge script script/Deploy.s.sol --rpc-url $FUJI_RPC --private-key $PRIVATE_KEY --broadcast`
- `.env.example` with `FUJI_RPC`, `PRIVATE_KEY`, `CHECKIN_INTERVAL`. **`.env` must be in `.gitignore`. Never commit private keys.**
- After deploy: export ABI to `web/src/abi.json` (script or documented `jq` command from `out/FamilyAssetRegister.sol/FamilyAssetRegister.json`) and set `CONTRACT_ADDRESS`.
- Alternative documented path: paste contract into Remix → deploy via "Injected Provider – MetaMask" on Fuji.

---

## 5. Cryptography & vault — `web/src/crypto.js`, `web/src/vault.js`

All via `crypto.subtle`. Encode binary as lowercase hex (for hashes/salts) or base64 (for IV/ciphertext).

### 5.1 File hash
```
fileHash = "0x" + hex(SHA-256(fileBytes))   // bytes32
```
`sha256File(file: File) → Promise<string>` — read with `file.arrayBuffer()`.

### 5.2 Description hash (salted)
```
salt     = 16 random bytes → hex (32 chars)          // crypto.getRandomValues
descHash = "0x" + hex(SHA-256(UTF8(`${salt}:${canonicalDesc}`)))
canonicalDesc = JSON.stringify({ title, category, description, locationHint })
                with keys in exactly that order, all strings, trimmed
```
The salt is stored **only inside the encrypted vault**, never on-chain.

### 5.3 Vault key derivation
```
PBKDF2, hash SHA-256, iterations 600000, kdfSalt = 16 random bytes
→ AES-GCM 256-bit key (non-extractable)
```

### 5.4 Encryption
```
AES-GCM, 12-byte random IV per encryption, plaintext = UTF8(JSON.stringify(vault))
```

### 5.5 Plaintext vault schema (`wirasat-vault/1`)
```json
{
  "schema": "wirasat-vault/1",
  "chainId": 43113,
  "contract": "0x...",
  "owner": "0x...",
  "createdAt": "ISO-8601",
  "assets": [
    {
      "assetId": 0,
      "versions": [
        {
          "version": 1,
          "title": "House — Model Town",
          "category": "Property",
          "description": "Original sale deed, 1 kanal",
          "locationHint": "Steel almirah, top drawer",
          "fileName": "House_Deed.pdf",
          "salt": "32-hex-chars",
          "fileHash": "0x...",
          "descHash": "0x...",
          "recordedAt": "ISO-8601"
        }
      ]
    }
  ]
}
```
Categories (fixed list): `Property`, `Shares & Investments`, `Gold & Jewellery`, `Business Stake`, `Bank Account`, `Vehicle`, `Other`.

### 5.6 Encrypted vault file schema (`wirasat-vault-enc/1`, saved as `wirasat.vault.json`)
```json
{
  "schema": "wirasat-vault-enc/1",
  "chainId": 43113,
  "contract": "0x...",
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "base64" },
  "cipher": { "name": "AES-GCM", "iv": "base64" },
  "ciphertext": "base64"
}
```
`contract` and `chainId` are unencrypted so the app can reject a vault for the wrong contract before asking for a passphrase.

### 5.7 Required functions
```
sha256File(file) → "0x…"
sha256Text(str) → "0x…"
randomHex(nBytes) → string
computeDescHash(salt, {title, category, description, locationHint}) → "0x…"
encryptVault(vaultObj, passphrase) → encryptedFileObj
decryptVault(encryptedFileObj, passphrase) → vaultObj   // throws "Wrong passphrase" on GCM auth failure
downloadJson(obj, filename)
readJsonFile(file) → obj
```

### 5.8 Vault integrity cross-check (heir side)
After decrypting, for **every version** in the vault, recompute `computeDescHash(salt, fields)` and compare with the on-chain `descHash` for that `assetId`/`version`. Also compare `fileHash`. Show per-version badge:
- ✅ "Matches on-chain record"
- ❌ "Vault entry does not match chain — possibly edited"
- ⚠️ "On-chain version missing from vault" (exists on chain but not in vault file)

This proves the vault file itself wasn't doctored by whoever held it.

---

## 6. Frontend — `web/`

### 6.1 File structure
```
web/
  index.html
  package.json            (vite, ethers)
  src/
    main.js               app bootstrap, tab routing, polling loop
    config.js             CHAIN, CONTRACT_ADDRESS
    abi.json
    chain.js              provider/signer, network switching, contract instances, error decoding
    crypto.js             §5.1–5.4
    vault.js              §5.5–5.8, in-memory vault state
    ui/
      common.js           toasts, modal, formatters (address short, time, countdown), Snowtrace links
      owner.js
      heir.js
      verify.js
```

### 6.2 Chain layer (`chain.js`)
- **Read provider:** `new ethers.JsonRpcProvider(CHAIN.rpcUrl)` — works without a wallet (Verify tab must work without MetaMask).
- **Write:** `new ethers.BrowserProvider(window.ethereum)` → `getSigner()`.
- `connectWallet()`: `eth_requestAccounts`; if chainId ≠ 43113 call `wallet_switchEthereumChain`, on error 4902 call `wallet_addEthereumChain` with `CHAIN` params.
- Listen to `accountsChanged` and `chainChanged` → re-render.
- Show a red "Wrong network — Switch to Fuji" banner when needed.
- **Error decoding:** decode custom errors via `contract.interface.parseError` and map to friendly messages (e.g. `VaultUnlocked` → "The register has been unlocked; owner actions are frozen.").
- Every tx: toast "Pending…" with Snowtrace link `${explorer}/tx/${hash}` → "Confirmed ✓" after `tx.wait()`.

### 6.3 Global layout
- Header: app name **Wirasat**, tagline "A tamper-proof family register", Connect Wallet button / connected address (shortened) + role badge (`Owner` / `Heir` / `Visitor`).
- Status card (always visible, from `getStatus()`, polled every 3 s):
  - State pill: **LOCKED** (green, owner active) or **UNLOCKED** (amber).
  - Countdown `mm:ss` to unlock (client-side tick between polls), last check-in time, asset count, heir count.
  - Link to contract on Snowtrace.
- Tabs: **Owner | Heir | Verify**. Default tab by role (owner → Owner, heir → Heir, else Verify). Owner and Heir tabs show a friendly "Connect as the owner/an heir to use this" message for other roles.

### 6.4 Owner tab
1. **Vault panel** (must be set up before adding assets):
   - "Create new vault" → passphrase + confirm (min 8 chars, warn: "If you lose this, heirs cannot read the register").
   - "Load existing vault" → file picker + passphrase.
   - Vault is held decrypted **in memory**. Autosave the **encrypted** vault to `localStorage` (key `wirasat:vault:<contract>`) after every change as convenience; offer "Restore from browser".
   - **"Export vault"** button → downloads `wirasat.vault.json`. Show a persistent warning badge "Unexported changes" until exported after the last change.
   - Helper text: "Give this file to your heirs and the passphrase to a trusted person (sealed envelope)."
2. **Check-in button** — big, prominent; shows countdown.
3. **Add asset form:** title, category (select), description (textarea), location hint, file picker (any type).
   - On submit: hash file + compute salted descHash in browser (show the two hashes as they're computed — demo moment) → `addAsset` → read `assetId` from `AssetAdded` event → append to vault → autosave.
4. **Asset list:** card per asset showing latest version's title/category, version count; expand to a **timeline** of all versions (version #, on-chain timestamp, fileHash short, title from vault). Button "Add new version" → same form prefilled → `updateAsset` → append version to vault.
5. **Heirs panel:** list from `getHeirs()` with acknowledgment status; add heir (address input, validate with `ethers.isAddress`); remove heir.
6. **Danger zone:** "Release to heirs now" → custom confirm modal (no `window.confirm`) → `releaseToHeirs()`.
7. After unlock: all owner controls disabled with banner "Register unlocked — owner actions are frozen."

### 6.5 Heir tab
- **Locked state:** large banner "The register is locked while the owner is active", live countdown, owner's last check-in time. Note: "You can already see that N assets are registered" (assetCount is public).
- **Unlocked state:**
  1. "Load vault file" + passphrase → decrypt → run §5.8 cross-check.
  2. **Register view:** cards per asset (title, category, description, location hint, latest version), integrity badge, expandable full version timeline with on-chain timestamps.
  3. If any on-chain asset is missing from the vault: show it as "Unknown asset #id — registered on <date> but not in this vault file".
  4. **Acknowledge** button: "I confirm I have seen the full register" → `acknowledge()`. Show acknowledged time afterwards.
  5. **Acknowledgments list:** every heir with ✓ + time or "Not yet".

### 6.6 Verify tab (works without wallet)
- Drag-and-drop zone + file picker.
- Hash in browser → `lookupFile(hash)`:
  - Found → big green card "✅ Verified original — Asset #id, version v, registered <date/time>", plus the hash and Snowtrace contract link. If a vault is loaded, also show the asset title.
  - Not found → big red card "❌ No match — this file was modified or never registered."
- Show the computed hash in monospace either way.

### 6.7 UX rules
- No `alert()` / `confirm()` / `prompt()` — use in-page modals and toasts.
- All times shown in local time, format `28 Nov 2026, 10:42:15`.
- Disable buttons while a tx is pending.
- Clean, calm design: white/stone background, emerald accent, rounded cards. Must look good on a projector.

---

## 7. Repository layout
```
wirasat/
  README.md                setup, deploy, run, demo script, honest limits
  SPEC.md                  this file
  .gitignore               node_modules, out, cache, broadcast, .env
  contracts/
    foundry.toml
    .env.example
    src/FamilyAssetRegister.sol
    test/FamilyAssetRegister.t.sol
    script/Deploy.s.sol
  web/
    (see §6.1)
  demo/
    README.md              how to prepare sample docs + a tampered copy
```

---

## 8. Security & privacy checklist (verify before demo)
- [ ] No plaintext descriptions, names, values or file contents in any transaction (check one on Snowtrace).
- [ ] Description hashes are salted; salts only inside encrypted vault.
- [ ] Files never uploaded anywhere; hashing is local.
- [ ] Wrong passphrase shows a clean error, not a crash.
- [ ] `.env` / private keys not committed.
- [ ] README states: on-chain data is public; UI gating is not secrecy; encryption is.

---

## 9. Build order (milestones + acceptance criteria)

**M1 — Contract + tests.** Implement §4 exactly. ✅ `forge build` and `forge test` pass all §4.9 tests. Contract compiles in Remix unchanged.

**M2 — Deploy script.** ✅ Deploys to Fuji with interval from env; ABI exported to `web/src/abi.json`; README documents both Foundry and Remix paths.

**M3 — Web skeleton + chain layer.** Vite app, header, wallet connect, Fuji switching, status card polling `getStatus()`, tabs, role detection. ✅ Status card shows live countdown from the deployed contract.

**M4 — Crypto + vault modules.** §5 functions. ✅ A small in-browser self-test (dev-only button or console function `wirasatSelfTest()`) verifies: encrypt→decrypt round-trip, wrong passphrase rejected, descHash deterministic for same salt/fields.

**M5 — Owner tab.** §6.4 complete. ✅ Can create vault, add asset, add version, see timeline, add/remove heir, check in, export vault, release.

**M6 — Verify tab.** §6.6. ✅ Original file → green; one-byte-edited copy → red.

**M7 — Heir tab.** §6.5 incl. cross-check and acknowledge. ✅ Locked before timer; unlocks live when countdown hits 0; vault decrypts; badges correct; acknowledgment recorded.

**M8 — Polish + README.** Error messages, empty states, demo script and honest limits in README.

**Scope-cut rules if short on time:** (1) drop localStorage autosave; (2) drop the vault cross-check badges; (3) if vault encryption breaks, ship a plaintext "demo-mode vault" clearly labelled as such. Never cut: append-only history, heir unlock, Verify tab.

---

## 10. Demo script (for README)
1. **Hook (0:00–0:30):** scattered records, sibling disputes, daughters never told. Not a legal settlement — a shared, tamper-proof truth.
2. **Owner (0:30–1:10):** create vault, register `House_Deed.pdf` and `Gold_Inventory.png` (show hashes computed in browser). Update the deed → v1 and v2 both visible. Open tx on Snowtrace: only hashes public.
3. **Heir locked (1:10–1:40):** switch to heir wallet → LOCKED, countdown running.
4. **Unlock (1:40–2:05):** countdown hits 0 → UNLOCKED. Load vault + passphrase → register appears with ✅ integrity badges.
5. **Tamper check (2:05–2:25):** Verify tab: edited PDF → ❌; original → ✅ with registration time.
6. **Acknowledge (2:25–2:40):** daughter acknowledges → recorded on-chain.
7. **Close (2:40–3:00):** honest limits + roadmap.

Deploy the demo contract with `CHECKIN_INTERVAL=120` and start the demo right after the owner's last action so the countdown lands at step 4. Keep `releaseToHeirs()` as the backup if timing slips.

---

## 11. Honest limits (README + pitch slide)
- A matching hash proves a file is **unchanged since registration** — not that it is genuine or that the owner held legal title.
- Inactivity is a **proxy**, not proof of death.
- Losing the owner's wallet key or the vault passphrase loses access; production needs recovery.
- In the demo, the timer decides **when**; the passphrase holder decides **who** can read. Contract views are public.
- Pakistani law and Islamic succession rules still govern distribution; courts and registries decide ownership.

## 12. Roadmap (pitch slide only — not built)
Trustless key release (Lit Protocol / Shamir shares to guardians) · 2-of-3 guardian confirmation with challenge window · witnessed entries · faraid share calculator · Urdu UI · social login & WhatsApp check-ins for elderly owners.
