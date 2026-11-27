# Wirasat Demo Preparation Guide

Prepare two clean wallets on **Avalanche Fuji C-Chain** (`chainId: 43113`), each funded with a small amount of test AVAX from the Avalanche / Core testnet faucet:
- **Wallet A (Owner):** deploys `FamilyAssetRegister(120)` and registers assets.
- **Wallet B (Heir):** added by Wallet A via `addHeir`.

## Sample Documents

Create a local `docs/` folder (do not commit real personal documents) with 2–3 realistic sample files:

1. **`House_Deed_v1.pdf`** (or `.txt` / `.png`) — e.g. a mock sale deed for a 1-kanal house in Model Town.
2. **`House_Deed_v2.pdf`** — an updated scan or revised document (used to demonstrate append-only `updateAsset`, keeping `v1` intact).
3. **`Gold_Inventory.png`** — e.g. a sample photo or inventory sheet for family gold/jewellery.
4. **`House_Deed_v1_TAMPERED.pdf`** — duplicate `House_Deed_v1.pdf`, open in a text/hex editor (or append a single space/character), and save. Even a 1-byte edit changes the SHA-256 hash completely.

## Quick 3-Minute Demo Flow

1. Deploy `FamilyAssetRegister` with `CHECKIN_INTERVAL=120` (2 minutes).
2. Put the deployed address into `web/src/config.js` (`CONTRACT_ADDRESS`).
3. **Owner Tab (Wallet A):**
   - Create an encrypted vault with a passphrase (min 8 chars).
   - Add `House_Deed_v1.pdf` and `Gold_Inventory.png` (show computed `fileHash` and `descHash` in the UI).
   - Click **Add new version** on Asset #0 and submit `House_Deed_v2.pdf` -> expand **Timeline** to show both `v1` and `v2`.
   - Add **Wallet B** as an heir.
   - Click **Export vault (.vault.json)** so `wirasat.vault.json` is saved locally.
   - Open the latest transaction on **Snowtrace Fuji** to show that only `bytes32` hashes appear on-chain—zero plaintext descriptions or names.
4. **Heir Tab (Switch MetaMask to Wallet B):**
   - Observe the **LOCKED** state and live `mm:ss` countdown ticking down.
5. **Unlock + Decrypt:**
   - Once the 2-minute countdown hits `00:00` (or use **Release to heirs now** as backup), the Heir tab unlocks automatically.
   - Load `wirasat.vault.json` + passphrase -> view all assets and `✅ Matches on-chain record` integrity badges.
6. **Verify Tab (No Wallet Required):**
   - Drag `House_Deed_v1_TAMPERED.pdf` -> **❌ No match**.
   - Drag `House_Deed_v1.pdf` -> **✅ Verified original — Asset #0, version 1**.
7. **Acknowledge (Wallet B on Heir Tab):**
   - Click **I confirm I have seen the full register** -> recorded permanently on-chain.
