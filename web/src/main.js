import { CONTRACT_ADDRESS } from "./config.js";
import {
  connectWallet,
  ensureFujiNetwork,
  fetchAllOnChainAssets,
  fetchHeirsWithAcknowledgments,
  getReadContract,
  getWalletState,
  isContractConfigured,
  subscribeWalletEvents,
  syncWalletState,
} from "./chain.js";
import { runCryptoSelfTest } from "./crypto.js";
import {
  escapeHtml,
  formatCountdown,
  formatDateTime,
  shortAddr,
  showToast,
  snowtraceAddressUrl,
} from "./ui/common.js";
import { renderHeirTab, syncHeirCrossCheckIfLoaded } from "./ui/heir.js";
import { renderOwnerTab } from "./ui/owner.js";
import { renderVerifyTab } from "./ui/verify.js";

// Expose M4 in-browser crypto self-test
window.wirasatSelfTest = runCryptoSelfTest;

const appState = {
  activeTab: "verify",
  tabChosenManually: false,
  wallet: getWalletState(),
  status: null,
  liveRemaining: 0,
  onChainAssets: [],
  heirs: [],
  rpcError: "",
  lastSignature: "",
};

function detectRole() {
  const addr = appState.wallet.address?.toLowerCase();
  if (!addr || !appState.status) return "Visitor";
  if (appState.status.owner.toLowerCase() === addr) return "Owner";
  if (appState.heirs.some((h) => h.address.toLowerCase() === addr)) return "Heir";
  return "Visitor";
}

function syncDefaultTabForRole(role) {
  if (appState.tabChosenManually) return;
  if (role === "Owner") appState.activeTab = "owner";
  else if (role === "Heir") appState.activeTab = "heir";
  else appState.activeTab = "verify";
}

function buildStateSignature(status, assets, heirs) {
  return JSON.stringify({
    unlocked: status?.unlocked,
    released: status?.released,
    lastCheckIn: status?.lastCheckIn,
    assetCount: status?.assetCount,
    heirCount: status?.heirCount,
    assetsLen: assets?.map((a) => a.versions.length),
    heirs,
  });
}

async function refreshChainData({ forceRender = false } = {}) {
  if (!isContractConfigured()) {
    appState.status = null;
    appState.onChainAssets = [];
    appState.heirs = [];
    appState.rpcError = "";
    if (forceRender) renderApp();
    return;
  }

  try {
    const contract = getReadContract();
    const raw = await contract.getStatus();
    const nextStatus = {
      owner: raw[0],
      lastCheckIn: Number(raw[1]),
      interval: Number(raw[2]),
      released: Boolean(raw[3]),
      unlocked: Boolean(raw[4]),
      timeRemaining: Number(raw[5]),
      assetCount: Number(raw[6]),
      heirCount: Number(raw[7]),
    };

    const [nextAssets, nextHeirs] = await Promise.all([
      fetchAllOnChainAssets(),
      fetchHeirsWithAcknowledgments(),
    ]);

    await syncHeirCrossCheckIfLoaded(nextAssets);

    const nextSig = buildStateSignature(nextStatus, nextAssets, nextHeirs);
    const changed = nextSig !== appState.lastSignature;

    appState.status = nextStatus;
    appState.liveRemaining = nextStatus.timeRemaining;
    appState.onChainAssets = nextAssets;
    appState.heirs = nextHeirs;
    appState.rpcError = "";
    appState.lastSignature = nextSig;

    const role = detectRole();
    syncDefaultTabForRole(role);

    if (forceRender || changed) {
      renderApp();
    } else {
      updateCountdownNodes();
    }
  } catch (err) {
    appState.rpcError = err.message || "Unable to reach Avalanche Fuji RPC.";
    if (forceRender) renderApp();
  }
}

function updateCountdownNodes() {
  const formatted = formatCountdown(appState.liveRemaining);
  document.querySelectorAll("[data-live-countdown]").forEach((el) => {
    el.textContent = formatted;
  });
}

function renderStatusCard() {
  if (!isContractConfigured()) {
    return `
      <div class="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
        <strong>Contract not configured:</strong> Deploy <span class="font-mono">FamilyAssetRegister.sol</span> to Avalanche Fuji and set <span class="font-mono">CONTRACT_ADDRESS</span> in <span class="font-mono">web/src/config.js</span>. The <strong>Verify</strong> tab file hasher still works locally.
      </div>
    `;
  }

  if (appState.rpcError && !appState.status) {
    return `
      <div class="rounded-2xl border border-rose-300 bg-rose-50 p-5 text-sm text-rose-900">
        Failed to load contract status from Fuji: ${escapeHtml(appState.rpcError)}
      </div>
    `;
  }

  const s = appState.status;
  if (!s) {
    return `
      <div class="rounded-2xl border border-stone-200 bg-white p-5 text-sm text-stone-500">
        Loading register status from Avalanche Fuji…
      </div>
    `;
  }

  const unlocked = Boolean(s.unlocked);
  const pill = unlocked
    ? `<span class="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">UNLOCKED</span>`
    : `<span class="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">LOCKED</span>`;

  return `
    <section class="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-3 flex-wrap">
          ${pill}
          <span class="text-sm text-stone-600">
            ${unlocked ? "Heir access open" : "Owner active"}
          </span>
        </div>
        <a href="${escapeHtml(snowtraceAddressUrl(CONTRACT_ADDRESS))}" target="_blank" rel="noopener noreferrer"
           class="text-xs font-semibold text-emerald-700 underline hover:text-emerald-900">
          Contract on Snowtrace (${escapeHtml(shortAddr(CONTRACT_ADDRESS))}) ↗
        </a>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-4 pt-4 border-t border-stone-100">
        <div>
          <div class="text-xs text-stone-500 uppercase tracking-wide">Time to Unlock</div>
          <div class="text-lg font-mono font-bold text-stone-900 mt-0.5" data-live-countdown>
            ${escapeHtml(unlocked ? "00:00" : formatCountdown(appState.liveRemaining))}
          </div>
        </div>
        <div>
          <div class="text-xs text-stone-500 uppercase tracking-wide">Last Check-In</div>
          <div class="text-sm font-medium text-stone-800 mt-1">${escapeHtml(formatDateTime(s.lastCheckIn))}</div>
        </div>
        <div>
          <div class="text-xs text-stone-500 uppercase tracking-wide">Registered Assets</div>
          <div class="text-lg font-semibold text-stone-900 mt-0.5">${s.assetCount}</div>
        </div>
        <div>
          <div class="text-xs text-stone-500 uppercase tracking-wide">Named Heirs</div>
          <div class="text-lg font-semibold text-stone-900 mt-0.5">${s.heirCount}</div>
        </div>
      </div>
    </section>
  `;
}

function renderApp() {
  const root = document.getElementById("app");
  if (!root) return;

  const role = detectRole();
  const roleBadgeClass =
    role === "Owner"
      ? "bg-emerald-100 text-emerald-800"
      : role === "Heir"
      ? "bg-amber-100 text-amber-900"
      : "bg-stone-100 text-stone-700";

  const wrongNetBanner = appState.wallet.wrongNetwork
    ? `
      <div class="bg-rose-600 text-white px-4 py-2.5">
        <div class="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2 text-sm">
          <span class="font-medium">Wrong network — Switch to Fuji (Avalanche Testnet)</span>
          <button type="button" id="switch-fuji-btn"
            class="rounded-lg bg-white px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50">
            Switch to Fuji
          </button>
        </div>
      </div>
    `
    : "";

  const tabButton = (id, label) => {
    const active = appState.activeTab === id;
    return `
      <button type="button" data-tab="${id}"
        class="px-4 py-2 rounded-xl text-sm font-semibold transition ${
          active
            ? "bg-emerald-700 text-white shadow-sm"
            : "text-stone-600 hover:text-stone-900 hover:bg-stone-200/60"
        }">
        ${escapeHtml(label)}
      </button>
    `;
  };

  root.innerHTML = `
    ${wrongNetBanner}
    <header class="border-b border-stone-200 bg-white">
      <div class="max-w-5xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-xl font-bold tracking-tight text-stone-900">Wirasat</h1>
          <p class="text-xs text-stone-500">A tamper-proof family register</p>
        </div>
        <div class="flex items-center gap-3 flex-wrap">
          ${
            appState.wallet.address
              ? `
                <span class="rounded-full px-3 py-1 text-xs font-semibold ${roleBadgeClass}">${escapeHtml(
                  role
                )}</span>
                <span class="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 font-mono text-xs text-stone-800">
                  ${escapeHtml(shortAddr(appState.wallet.address))}
                </span>
              `
              : `
                <button type="button" id="connect-wallet-btn"
                  class="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
                  Connect Wallet
                </button>
              `
          }
        </div>
      </div>
    </header>

    <main class="max-w-5xl mx-auto px-4 py-6 space-y-6">
      ${renderStatusCard()}

      <nav class="flex items-center gap-2 border-b border-stone-200 pb-3">
        ${tabButton("owner", "Owner")}
        ${tabButton("heir", "Heir")}
        ${tabButton("verify", "Verify")}
      </nav>

      <div id="tab-content"></div>

      <footer class="pt-4 pb-8 text-center text-xs text-stone-400">
        Wirasat is a tamper-evident record, not a legal instrument. Files never leave your browser.
      </footer>
    </main>
  `;

  root.querySelector("#connect-wallet-btn")?.addEventListener("click", async () => {
    try {
      appState.wallet = await connectWallet();
      appState.tabChosenManually = false;
      await refreshChainData({ forceRender: true });
    } catch (err) {
      showToast(err.message || "Could not connect wallet.", { type: "error" });
    }
  });

  root.querySelector("#switch-fuji-btn")?.addEventListener("click", async () => {
    try {
      await ensureFujiNetwork();
      appState.wallet = await syncWalletState();
      renderApp();
    } catch (err) {
      showToast(err.message || "Could not switch network.", { type: "error" });
    }
  });

  root.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.activeTab = btn.getAttribute("data-tab");
      appState.tabChosenManually = true;
      renderApp();
    });
  });

  const tabContainer = root.querySelector("#tab-content");
  const ctx = {
    status: appState.status,
    liveRemaining: appState.liveRemaining,
    wallet: appState.wallet,
    onChainAssets: appState.onChainAssets,
    heirs: appState.heirs,
    onRefresh: () => refreshChainData({ forceRender: true }),
    rerender: () => renderApp(),
  };

  if (appState.activeTab === "owner") {
    renderOwnerTab(tabContainer, ctx);
  } else if (appState.activeTab === "heir") {
    renderHeirTab(tabContainer, ctx);
  } else {
    renderVerifyTab(tabContainer, ctx);
  }
}

async function bootstrap() {
  appState.wallet = await syncWalletState();
  subscribeWalletEvents(async (nextWallet) => {
    appState.wallet = nextWallet;
    appState.tabChosenManually = false;
    await refreshChainData({ forceRender: true });
  });

  renderApp();
  await refreshChainData({ forceRender: true });

  // Poll getStatus() every 3 seconds (§6.3)
  setInterval(() => {
    refreshChainData({ forceRender: false });
  }, 3000);

  // Smooth client-side 1-second countdown tick between RPC polls
  setInterval(() => {
    if (appState.status && !appState.status.unlocked && appState.liveRemaining > 0) {
      appState.liveRemaining = Math.max(0, appState.liveRemaining - 1);
      updateCountdownNodes();
      if (appState.liveRemaining === 0) {
        refreshChainData({ forceRender: true });
      }
    }
  }, 1000);
}

bootstrap();
