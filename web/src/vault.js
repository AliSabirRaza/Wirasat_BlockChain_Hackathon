import { CHAIN, CONTRACT_ADDRESS } from "./config.js";
import { computeDescHash, decryptVault, encryptVault } from "./crypto.js";

export const CATEGORIES = [
  "Property",
  "Shares & Investments",
  "Gold & Jewellery",
  "Business Stake",
  "Bank Account",
  "Vehicle",
  "Other",
];

// In-memory decrypted vault state for Owner and Heir tabs
const state = {
  ownerVault: null,
  ownerPassphrase: null,
  unexportedChanges: false,
  heirVault: null,
};

export function vaultStorageKey(contractAddress = CONTRACT_ADDRESS) {
  return `wirasat:vault:${String(contractAddress).toLowerCase()}`;
}

export function createEmptyVault(ownerAddress, contractAddress = CONTRACT_ADDRESS) {
  return {
    schema: "wirasat-vault/1",
    chainId: CHAIN.chainId,
    contract: contractAddress,
    owner: ownerAddress,
    createdAt: new Date().toISOString(),
    assets: [],
  };
}

export function getOwnerVault() {
  return state.ownerVault;
}

export function getOwnerPassphrase() {
  return state.ownerPassphrase;
}

export function hasUnexportedChanges() {
  return state.unexportedChanges;
}

export function setOwnerVault(vaultObj, passphrase, { markDirty = false } = {}) {
  state.ownerVault = vaultObj;
  state.ownerPassphrase = passphrase;
  state.unexportedChanges = markDirty;
}

export function markVaultExported() {
  state.unexportedChanges = false;
}

export function getHeirVault() {
  return state.heirVault;
}

export function setHeirVault(vaultObj) {
  state.heirVault = vaultObj;
}

export function clearHeirVault() {
  state.heirVault = null;
}

export function hasSavedVaultInBrowser(contractAddress = CONTRACT_ADDRESS) {
  try {
    return Boolean(localStorage.getItem(vaultStorageKey(contractAddress)));
  } catch {
    return false;
  }
}

export function getSavedEncryptedVaultFromBrowser(contractAddress = CONTRACT_ADDRESS) {
  const raw = localStorage.getItem(vaultStorageKey(contractAddress));
  if (!raw) return null;
  return JSON.parse(raw);
}

export async function autosaveOwnerVault() {
  if (!state.ownerVault || !state.ownerPassphrase) return null;
  const encrypted = await encryptVault(state.ownerVault, state.ownerPassphrase);
  try {
    localStorage.setItem(
      vaultStorageKey(state.ownerVault.contract),
      JSON.stringify(encrypted)
    );
  } catch {
    // NOTE: Ignore localStorage quota/availability errors in private browsing.
  }
  return encrypted;
}

export function appendVersionToOwnerVault(assetId, versionEntry) {
  if (!state.ownerVault) {
    throw new Error("Create or load a vault first");
  }
  let asset = state.ownerVault.assets.find((a) => Number(a.assetId) === Number(assetId));
  if (!asset) {
    asset = { assetId: Number(assetId), versions: [] };
    state.ownerVault.assets.push(asset);
  }
  asset.versions.push(versionEntry);
  state.unexportedChanges = true;
}

export function validateVaultTarget(encryptedFileObj, contractAddress = CONTRACT_ADDRESS) {
  if (!encryptedFileObj || encryptedFileObj.schema !== "wirasat-vault-enc/1") {
    throw new Error("Invalid vault file format");
  }
  if (Number(encryptedFileObj.chainId) !== Number(CHAIN.chainId)) {
    throw new Error(
      `This vault is for chain ID ${encryptedFileObj.chainId}, not Avalanche Fuji (${CHAIN.chainId}).`
    );
  }
  if (
    encryptedFileObj.contract &&
    contractAddress &&
    encryptedFileObj.contract.toLowerCase() !== contractAddress.toLowerCase()
  ) {
    throw new Error(
      `This vault belongs to a different contract (${encryptedFileObj.contract}).`
    );
  }
}

export async function openEncryptedVault(encryptedFileObj, passphrase, contractAddress = CONTRACT_ADDRESS) {
  validateVaultTarget(encryptedFileObj, contractAddress);
  return decryptVault(encryptedFileObj, passphrase);
}

export function findVaultAsset(vaultObj, assetId) {
  if (!vaultObj?.assets) return null;
  return vaultObj.assets.find((a) => Number(a.assetId) === Number(assetId)) || null;
}

/**
 * Cross-checks decrypted vault versions against on-chain Version[] records (§5.8).
 * Returns per-asset verification report for the Heir tab.
 */
export async function crossCheckVaultWithChain(vaultObj, onChainAssets) {
  const results = [];

  for (const chainAsset of onChainAssets) {
    const assetId = Number(chainAsset.assetId);
    const chainVersions = chainAsset.versions || [];
    const vaultAsset = findVaultAsset(vaultObj, assetId);

    if (!vaultAsset) {
      results.push({
        assetId,
        missingAsset: true,
        firstTimestamp: chainVersions[0] ? Number(chainVersions[0].timestamp) : 0,
        versions: chainVersions.map((cv, idx) => ({
          version: idx + 1,
          status: "missing",
          badge: "On-chain version missing from vault",
          chainVersion: cv,
          vaultVersion: null,
        })),
      });
      continue;
    }

    const versionChecks = [];
    const maxLen = Math.max(chainVersions.length, vaultAsset.versions.length);

    for (let i = 0; i < maxLen; i++) {
      const versionNum = i + 1;
      const cv = chainVersions[i] || null;
      const vv = vaultAsset.versions.find((v) => Number(v.version) === versionNum) || vaultAsset.versions[i] || null;

      if (cv && !vv) {
        versionChecks.push({
          version: versionNum,
          status: "missing",
          badge: "On-chain version missing from vault",
          chainVersion: cv,
          vaultVersion: null,
        });
        continue;
      }

      if (!cv && vv) {
        versionChecks.push({
          version: versionNum,
          status: "mismatch",
          badge: "Vault entry does not match chain — possibly edited",
          chainVersion: null,
          vaultVersion: vv,
        });
        continue;
      }

      const recomputedDescHash = await computeDescHash(vv.salt || "", {
        title: vv.title,
        category: vv.category,
        description: vv.description,
        locationHint: vv.locationHint,
      });

      const descMatches =
        recomputedDescHash.toLowerCase() === String(cv.descHash).toLowerCase();
      const fileMatches =
        String(vv.fileHash || "").toLowerCase() === String(cv.fileHash).toLowerCase();

      if (descMatches && fileMatches) {
        versionChecks.push({
          version: versionNum,
          status: "match",
          badge: "Matches on-chain record",
          chainVersion: cv,
          vaultVersion: vv,
        });
      } else {
        versionChecks.push({
          version: versionNum,
          status: "mismatch",
          badge: "Vault entry does not match chain — possibly edited",
          chainVersion: cv,
          vaultVersion: vv,
        });
      }
    }

    results.push({
      assetId,
      missingAsset: false,
      firstTimestamp: chainVersions[0] ? Number(chainVersions[0].timestamp) : 0,
      versions: versionChecks,
    });
  }

  return results;
}
