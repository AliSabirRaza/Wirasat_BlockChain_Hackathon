# Wirasat — A Tamper-Proof Family Asset Register

> **It is a record, not a legal instrument.** Wirasat does not decide inheritance shares or legal ownership.

Wirasat gives a family a shared, append-only register of asset records anchored on **Avalanche Fuji C-Chain**, paired with a client-side **AES-GCM encrypted vault file** (`wirasat.vault.json`).

---

## Security & Privacy Model

- **On-chain data is public.** View functions are not access-controlled because every value stored on-chain is either a `bytes32` SHA-256 hash, a wallet address, or a block timestamp.
- **UI gating is not secrecy — encryption is.** `canHeirAccess(address)` is a *signal* for the UI indicating when the owner's inactivity timer has expired (or manual release was triggered). Secrecy comes from client-side PBKDF2 + AES-GCM encryption of `wirasat.vault.json` and salted `descHash` values.
- **Files never leave the browser.** Document hashing (`SHA-256`) and vault encryption/decryption run strictly in the browser via `crypto.subtle`.

---

## Repository Layout

```text
wirasat/
  README.md
  SPEC.md
  contracts/
    foundry.toml
    .env.example
    src/FamilyAssetRegister.sol
    test/FamilyAssetRegister.t.sol
    script/Deploy.s.sol
  web/
    index.html
    package.json
    src/
      main.js
      config.js
      abi.json
      chain.js
      crypto.js
      vault.js
      ui/{common.js,owner.js,heir.js,verify.js}
  demo/
    README.md
```

---

## 1. Smart Contract — Build, Test & Deploy

### Option A: Foundry (`forge`)

```bash
cd contracts
cp .env.example .env
# Edit .env with your FUJI_RPC, PRIVATE_KEY, and CHECKIN_INTERVAL=120

forge build
forge test -vv

# Deploy to Avalanche Fuji
forge script script/Deploy.s.sol --rpc-url $FUJI_RPC --private-key $PRIVATE_KEY --broadcast
```

Export ABI if you modify the contract:

```bash
jq '.abi' out/FamilyAssetRegister.sol/FamilyAssetRegister.json > ../web/src/abi.json
```

### Option B: Remix IDE (Zero Local Tooling)

1. Open [Remix IDE](https://remix.ethereum.org/) and paste `contracts/src/FamilyAssetRegister.sol` (it has zero external imports).
2. Compile with Solidity **`0.8.20`** (or newer `^0.8.20`).
3. Under **Deploy & Run Transactions**, select **Injected Provider - MetaMask** on **Avalanche Fuji C-Chain** (`Chain ID 43113`).
4. Enter `120` (2 minutes for demo) as the `intervalSeconds` constructor argument and click **Deploy**.
5. Copy the deployed contract address into `web/src/config.js` (`CONTRACT_ADDRESS`).

---

## 2. Run the Web App

```bash
cd web
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

To run the in-browser crypto self-test, open DevTools Console and run:

```js
await wirasatSelfTest()
```

---

## 3. Demo Script (3 Minutes)

See [demo/README.md](demo/README.md) for full document prep and step-by-step walkthrough:

1. **Hook (0:00–0:30):** Scattered records, document tampering disputes, and heirs never told. Wirasat creates a shared, tamper-evident truth.
2. **Owner (0:30–1:10):** Create encrypted vault, register `House_Deed_v1.pdf` and `Gold_Inventory.png`, append `House_Deed_v2.pdf`, add heir, export `wirasat.vault.json`, and inspect the tx on Snowtrace (only hashes visible).
3. **Heir Locked (1:10–1:40):** Switch MetaMask to the heir wallet — register shows **LOCKED** with live countdown.
4. **Unlock & Verify Vault (1:40–2:05):** Countdown reaches `00:00` -> **UNLOCKED**. Load `wirasat.vault.json` + passphrase -> see full history and `✅ Matches on-chain record` badges.
5. **Tamper Check (2:05–2:25):** On the **Verify** tab (no wallet needed), drop a 1-byte-modified file (`❌ No match`) vs. the original (`✅ Verified original`).
6. **Acknowledge (2:25–2:40):** Heir clicks **I confirm I have seen the full register** -> timestamped on-chain.
7. **Close (2:40–3:00):** Honest limits and future roadmap.

---

## Honest Limits

- A matching hash proves a file is **unchanged since registration** — not that the document was genuine or that the owner held legal title.
- Inactivity is a **proxy**, not proof of death.
- Losing the owner's wallet key or the vault passphrase loses access; production requires a recovery path.
- In this hackathon build, the timer decides **when** the UI unlocks; the vault file + passphrase decide **who** can read. Contract view functions are public.
- Pakistani law and Islamic succession rules still govern distribution; courts and registries decide ownership.
