import { ethers } from "ethers";
import ABI from "./abi.json";
import { CHAIN, CONTRACT_ADDRESS } from "./config.js";
import { showToast, snowtraceTxUrl } from "./ui/common.js";

const ERROR_MESSAGES = {
  NotOwner: "Only the register owner can perform this action.",
  NotHeir: "This connected wallet is not listed as an heir.",
  VaultUnlocked: "The register has been unlocked; owner actions are frozen.",
  VaultLocked: "The register is still locked while the owner is active.",
  InvalidInterval: "Check-in interval must be greater than zero.",
  InvalidHash: "File hash and description hash cannot be zero.",
  AssetNotFound: "That asset ID was not found on-chain.",
  ZeroAddress: "Wallet address cannot be the zero address.",
  OwnerCannotBeHeir: "The owner wallet cannot also be added as an heir.",
  AlreadyHeir: "That wallet address is already listed as an heir.",
  NotAnHeir: "That wallet address is not currently listed as an heir.",
  AlreadyAcknowledged: "You have already acknowledged seeing this register.",
};

const readProvider = new ethers.JsonRpcProvider(CHAIN.rpcUrl);
const readInterface = new ethers.Interface(ABI);

let walletAddress = null;
let walletChainId = null;
let listenersBound = false;

export function isContractConfigured() {
  return ethers.isAddress(CONTRACT_ADDRESS) && CONTRACT_ADDRESS !== ethers.ZeroAddress;
}

export function getReadContract() {
  if (!isContractConfigured()) {
    throw new Error("Contract address is not configured in web/src/config.js");
  }
  return new ethers.Contract(CONTRACT_ADDRESS, ABI, readProvider);
}

export async function getWriteContract() {
  if (!isContractConfigured()) {
    throw new Error("Contract address is not configured in web/src/config.js");
  }
  if (!window.ethereum) {
    throw new Error("MetaMask (or an EIP-1193 wallet) is required for transactions.");
  }
  await ensureFujiNetwork();
  const browserProvider = new ethers.BrowserProvider(window.ethereum);
  const signer = await browserProvider.getSigner();
  return new ethers.Contract(CONTRACT_ADDRESS, ABI, signer);
}

export function getWalletState() {
  return {
    address: walletAddress,
    chainId: walletChainId,
    hasProvider: Boolean(window.ethereum),
    wrongNetwork: Boolean(walletAddress && walletChainId !== null && walletChainId !== CHAIN.chainId),
  };
}

export async function syncWalletState() {
  if (!window.ethereum) {
    walletAddress = null;
    walletChainId = null;
    return getWalletState();
  }
  try {
    const [accounts, chainHex] = await Promise.all([
      window.ethereum.request({ method: "eth_accounts" }),
      window.ethereum.request({ method: "eth_chainId" }),
    ]);
    walletAddress = accounts?.[0] ? ethers.getAddress(accounts[0]) : null;
    walletChainId = chainHex ? parseInt(chainHex, 16) : null;
  } catch {
    walletAddress = null;
    walletChainId = null;
  }
  return getWalletState();
}

export function subscribeWalletEvents(onChange) {
  if (!window.ethereum || listenersBound) return;
  listenersBound = true;

  window.ethereum.on("accountsChanged", async (accounts) => {
    walletAddress = accounts?.[0] ? ethers.getAddress(accounts[0]) : null;
    await syncWalletState();
    onChange(getWalletState());
  });

  window.ethereum.on("chainChanged", async (chainHex) => {
    walletChainId = chainHex ? parseInt(chainHex, 16) : null;
    await syncWalletState();
    onChange(getWalletState());
  });
}

export async function ensureFujiNetwork() {
  if (!window.ethereum) {
    throw new Error("MetaMask is not installed.");
  }
  const currentHex = await window.ethereum.request({ method: "eth_chainId" });
  const currentId = parseInt(currentHex, 16);
  if (currentId === CHAIN.chainId) {
    walletChainId = currentId;
    return;
  }

  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CHAIN.chainIdHex }],
    });
    walletChainId = CHAIN.chainId;
  } catch (err) {
    if (err?.code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN.chainIdHex,
            chainName: CHAIN.chainName,
            rpcUrls: [CHAIN.rpcUrl],
            blockExplorerUrls: [CHAIN.explorer],
            nativeCurrency: CHAIN.currency,
          },
        ],
      });
      walletChainId = CHAIN.chainId;
    } else {
      throw err;
    }
  }
}

export async function connectWallet() {
  if (!window.ethereum) {
    throw new Error("No browser wallet found. Please install MetaMask.");
  }
  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  walletAddress = accounts?.[0] ? ethers.getAddress(accounts[0]) : null;
  await ensureFujiNetwork();
  await syncWalletState();
  return getWalletState();
}

export function decodeContractError(err) {
  if (!err) return "Transaction failed.";
  if (err.code === 4001 || err.code === "ACTION_REJECTED") {
    return "Transaction cancelled in MetaMask.";
  }

  const candidateData = [
    err.data,
    err?.info?.error?.data,
    err?.error?.data,
    err?.cause?.data,
  ].find((d) => typeof d === "string" && d.startsWith("0x"));

  if (candidateData) {
    try {
      const parsed = readInterface.parseError(candidateData);
      if (parsed && ERROR_MESSAGES[parsed.name]) {
        return ERROR_MESSAGES[parsed.name];
      }
      if (parsed) {
        return `Contract reverted: ${parsed.name}`;
      }
    } catch {
      // fall through
    }
  }

  if (err.reason && ERROR_MESSAGES[err.reason]) {
    return ERROR_MESSAGES[err.reason];
  }

  return err.shortMessage || err.reason || err.message || "Transaction failed.";
}

/**
 * Executes a write tx with consistent Pending -> Confirmed toast lifecycle (§6.2).
 */
export async function sendTx(label, invokeFn) {
  let toast = null;
  try {
    const contract = await getWriteContract();
    const tx = await invokeFn(contract);
    toast = showToast(`${label}: Pending…`, {
      type: "pending",
      linkUrl: snowtraceTxUrl(tx.hash),
      linkLabel: "Track on Snowtrace",
      duration: 0,
    });
    const receipt = await tx.wait();
    toast.update(`${label}: Confirmed ✓`, {
      type: "success",
      linkUrl: snowtraceTxUrl(tx.hash),
      linkLabel: "View on Snowtrace",
      duration: 5000,
    });
    return { tx, receipt, contract };
  } catch (err) {
    const friendly = decodeContractError(err);
    if (toast) {
      toast.update(`${label} failed: ${friendly}`, { type: "error", duration: 6000 });
    } else {
      showToast(friendly, { type: "error", duration: 6000 });
    }
    throw new Error(friendly);
  }
}

export async function fetchAllOnChainAssets() {
  const contract = getReadContract();
  const count = Number(await contract.assetCount());
  const assets = [];
  for (let id = 0; id < count; id++) {
    const versions = await contract.getAssetHistory(id);
    assets.push({
      assetId: id,
      versions: versions.map((v, idx) => ({
        version: idx + 1,
        fileHash: v.fileHash,
        descHash: v.descHash,
        timestamp: Number(v.timestamp),
      })),
    });
  }
  return assets;
}

export async function fetchHeirsWithAcknowledgments() {
  const contract = getReadContract();
  const heirs = await contract.getHeirs();
  const rows = await Promise.all(
    heirs.map(async (addr) => {
      const ack = Number(await contract.acknowledgedAt(addr));
      return { address: addr, acknowledgedAt: ack };
    })
  );
  return rows;
}
