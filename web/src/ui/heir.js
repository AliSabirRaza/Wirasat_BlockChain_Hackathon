import { CONTRACT_ADDRESS } from "../config.js";
import { sendTx } from "../chain.js";
import { readJsonFile } from "../crypto.js";
import {
  clearHeirVault,
  crossCheckVaultWithChain,
  getHeirVault,
  openEncryptedVault,
  setHeirVault,
} from "../vault.js";
import {
  escapeHtml,
  formatCountdown,
  formatDateTime,
  shortAddr,
  shortHash,
} from "./common.js";

const heirUi = {
  busy: false,
  error: "",
  crossCheck: null,
  expandedAssets: new Set(),
};

async function refreshCrossCheck(onChainAssets) {
  const vault = getHeirVault();
  if (!vault) {
    heirUi.crossCheck = null;
    return;
  }
  heirUi.crossCheck = await crossCheckVaultWithChain(vault, onChainAssets || []);
}

export function renderHeirTab(container, ctx) {
  const { status, wallet, heirs, onChainAssets, onRefresh, rerender } = ctx;

  if (!status) {
    container.innerHTML = `
      <div class="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-600">
        Connect to Avalanche Fuji with a configured contract address to view heir access.
      </div>
    `;
    return;
  }

  const connectedHeir =
    wallet.address &&
    heirs?.find((h) => h.address.toLowerCase() === wallet.address.toLowerCase());

  if (!connectedHeir) {
    container.innerHTML = `
      <div class="rounded-2xl border border-stone-200 bg-white p-8 text-center space-y-2">
        <p class="text-base font-medium text-stone-800">Connect as an heir to use this</p>
        <p class="text-sm text-stone-500">
          ${
            wallet.address
              ? `Connected wallet <span class="font-mono">${escapeHtml(
                  shortAddr(wallet.address)
                )}</span> is not on the named heirs list.`
              : "Connect your MetaMask wallet to check whether you are listed as an heir."
          }
        </p>
      </div>
    `;
    return;
  }

  if (!status.unlocked) {
    container.innerHTML = `
      <div class="rounded-2xl border border-emerald-200 bg-white p-8 shadow-sm space-y-4">
        <div class="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
          LOCKED — Owner Active
        </div>
        <h2 class="text-xl font-semibold text-stone-900">
          The register is locked while the owner is active
        </h2>
        <div class="grid sm:grid-cols-2 gap-4 pt-2">
          <div class="rounded-xl bg-stone-50 border border-stone-200 p-4">
            <div class="text-xs text-stone-500 uppercase tracking-wide">Countdown to Unlock</div>
            <div class="text-2xl font-mono font-bold text-stone-900 mt-1" data-live-countdown>
              ${escapeHtml(formatCountdown(ctx.liveRemaining))}
            </div>
          </div>
          <div class="rounded-xl bg-stone-50 border border-stone-200 p-4">
            <div class="text-xs text-stone-500 uppercase tracking-wide">Owner Last Check-In</div>
            <div class="text-sm font-medium text-stone-800 mt-2">
              ${escapeHtml(formatDateTime(status.lastCheckIn))}
            </div>
          </div>
        </div>
        <p class="text-sm text-stone-600">
          You can already see that <span class="font-semibold text-stone-900">${status.assetCount}</span> asset(s) are registered on-chain.
        </p>
      </div>
    `;
    return;
  }

  const vault = getHeirVault();
  const ackTimestamp = Number(connectedHeir.acknowledgedAt || 0);

  container.innerHTML = `
    <div class="space-y-6">
      <div class="rounded-2xl border border-amber-300 bg-amber-50 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span class="inline-flex items-center rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
            UNLOCKED — Heir Access Active
          </span>
          <p class="text-sm text-amber-900 mt-1">
            Load the family <span class="font-mono">wirasat.vault.json</span> file and passphrase to decrypt and cross-check every record against Avalanche Fuji.
          </p>
        </div>
        ${
          ackTimestamp > 0
            ? `<div class="rounded-xl bg-emerald-100 border border-emerald-300 px-4 py-2 text-xs font-semibold text-emerald-900">
                ✓ Acknowledged on ${escapeHtml(formatDateTime(ackTimestamp))}
              </div>`
            : `<button type="button" id="heir-ack-btn" ${heirUi.busy ? "disabled" : ""}
                class="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-45">
                I confirm I have seen the full register
              </button>`
        }
      </div>

      ${renderHeirVaultLoader(vault)}
      ${vault ? renderHeirRegisterView(onChainAssets) : ""}
      ${renderHeirAcknowledgmentsCard(heirs)}
    </div>
  `;

  bindHeirEvents(container, { onChainAssets, onRefresh, rerender });
}

function renderHeirVaultLoader(vault) {
  if (vault) {
    return `
      <div class="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-sm font-semibold text-stone-900">Vault Decrypted (${vault.assets.length} asset entries)</div>
          <div class="text-xs text-stone-500">Cross-checked against live on-chain SHA-256 records.</div>
        </div>
        <button type="button" id="heir-unload-vault-btn"
          class="rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
          Load a different vault file
        </button>
      </div>
    `;
  }

  return `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
      <h3 class="text-base font-semibold text-stone-900">Load &amp; Decrypt Family Vault</h3>
      ${
        heirUi.error
          ? `<div class="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">${escapeHtml(
              heirUi.error
            )}</div>`
          : ""
      }
      <form id="heir-vault-form" class="grid sm:grid-cols-3 gap-3 items-end">
        <div>
          <label class="block text-xs font-medium text-stone-600 mb-1">Vault File (.vault.json)</label>
          <input type="file" name="vaultFile" accept=".json" required
            class="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm bg-white" />
        </div>
        <div>
          <label class="block text-xs font-medium text-stone-600 mb-1">Passphrase</label>
          <input type="password" name="passphrase" required
            class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm" />
        </div>
        <div>
          <button type="submit"
            class="w-full rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
            Decrypt Vault
          </button>
        </div>
      </form>
    </div>
  `;
}

function badgePill(status, text) {
  if (status === "match") {
    return `<span class="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">✅ ${escapeHtml(
      text
    )}</span>`;
  }
  if (status === "missing") {
    return `<span class="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">⚠️ ${escapeHtml(
      text
    )}</span>`;
  }
  return `<span class="inline-flex items-center rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800">❌ ${escapeHtml(
    text
  )}</span>`;
}

function renderHeirRegisterView(onChainAssets) {
  const checks = heirUi.crossCheck;
  if (!checks) {
    return `
      <div class="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">
        Verifying vault entries against on-chain hashes…
      </div>
    `;
  }

  if (checks.length === 0) {
    return `
      <div class="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">
        No assets were registered on-chain (${onChainAssets?.length || 0}).
      </div>
    `;
  }

  const cards = checks
    .map((assetReport) => {
      if (assetReport.missingAsset) {
        return `
          <div class="rounded-2xl border border-amber-300 bg-amber-50 p-5 space-y-1">
            <div class="font-semibold text-amber-900">
              Unknown asset #${assetReport.assetId} — registered on ${escapeHtml(
                formatDateTime(assetReport.firstTimestamp)
              )} but not in this vault file
            </div>
            <p class="text-xs text-amber-800">
              This asset exists on-chain (${assetReport.versions.length} version(s)), so an updated vault file may exist.
            </p>
          </div>
        `;
      }

      const latestCheck = assetReport.versions[assetReport.versions.length - 1];
      const latestVault = latestCheck?.vaultVersion;
      const expanded = heirUi.expandedAssets.has(assetReport.assetId);

      const timelineHtml = expanded
        ? `
          <div class="mt-4 border-t border-stone-200 pt-3 space-y-2">
            ${assetReport.versions
              .map((v) => {
                const vv = v.vaultVersion;
                const cv = v.chainVersion;
                return `
                  <div class="rounded-xl bg-stone-50 border border-stone-200 p-3 text-xs space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-semibold text-stone-800">Version ${v.version}${
                        vv ? ` — ${escapeHtml(vv.title)}` : ""
                      }</span>
                      <div class="flex items-center gap-2 flex-wrap">
                        ${badgePill(v.status, v.badge)}
                        <span class="text-stone-500">${escapeHtml(
                          cv ? formatDateTime(cv.timestamp) : "Not on chain"
                        )}</span>
                      </div>
                    </div>
                    ${vv?.description ? `<p class="text-stone-700">${escapeHtml(vv.description)}</p>` : ""}
                    ${
                      vv?.locationHint
                        ? `<p class="text-stone-500">Location: ${escapeHtml(vv.locationHint)}</p>`
                        : ""
                    }
                    ${
                      cv
                        ? `<div class="font-mono text-stone-500">On-chain fileHash: ${escapeHtml(
                            shortHash(cv.fileHash)
                          )}</div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>
        `
        : "";

      return `
        <div class="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="space-y-1">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-mono text-xs text-stone-500">#${assetReport.assetId}</span>
                <h4 class="text-base font-semibold text-stone-900">
                  ${latestVault ? escapeHtml(latestVault.title) : `Asset #${assetReport.assetId}`}
                </h4>
                ${
                  latestVault
                    ? `<span class="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">${escapeHtml(
                        latestVault.category
                      )}</span>`
                    : ""
                }
                ${latestCheck ? badgePill(latestCheck.status, latestCheck.badge) : ""}
              </div>
              ${
                latestVault?.description
                  ? `<p class="text-sm text-stone-700">${escapeHtml(latestVault.description)}</p>`
                  : ""
              }
              ${
                latestVault?.locationHint
                  ? `<p class="text-xs text-stone-500">Location / Hint: ${escapeHtml(latestVault.locationHint)} · File: ${escapeHtml(
                      latestVault.fileName || "—"
                    )}</p>`
                  : ""
              }
            </div>
            <button type="button" data-heir-toggle="${assetReport.assetId}"
              class="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
              ${expanded ? "Hide history" : `Full history (${assetReport.versions.length})`}
            </button>
          </div>
          ${timelineHtml}
        </div>
      `;
    })
    .join("");

  return `
    <div class="space-y-3">
      <h3 class="text-base font-semibold text-stone-900">Decrypted Family Asset Register</h3>
      ${cards}
    </div>
  `;
}

function renderHeirAcknowledgmentsCard(heirs) {
  return `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-3">
      <h3 class="text-base font-semibold text-stone-900">Heir Acknowledgments</h3>
      <div class="divide-y divide-stone-200 border border-stone-200 rounded-xl overflow-hidden">
        ${(heirs || [])
          .map(
            (h) => `
            <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm bg-white">
              <span class="font-mono text-stone-800">${escapeHtml(h.address)}</span>
              <span class="${
                h.acknowledgedAt ? "text-emerald-700 font-semibold" : "text-stone-500"
              }">
                ${
                  h.acknowledgedAt
                    ? `✓ ${escapeHtml(formatDateTime(h.acknowledgedAt))}`
                    : "Not yet"
                }
              </span>
            </div>
          `
          )
          .join("")}
      </div>
    </div>
  `;
}

function bindHeirEvents(container, { onChainAssets, onRefresh, rerender }) {
  container.querySelector("#heir-vault-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const file = fd.get("vaultFile");
    const pass = String(fd.get("passphrase") || "");
    try {
      const encObj = await readJsonFile(file);
      const vault = await openEncryptedVault(encObj, pass, CONTRACT_ADDRESS);
      setHeirVault(vault);
      heirUi.error = "";
      await refreshCrossCheck(onChainAssets);
      rerender();
    } catch (err) {
      heirUi.error = err.message || "Could not decrypt vault.";
      rerender();
    }
  });

  container.querySelector("#heir-unload-vault-btn")?.addEventListener("click", () => {
    clearHeirVault();
    heirUi.crossCheck = null;
    heirUi.error = "";
    rerender();
  });

  container.querySelector("#heir-ack-btn")?.addEventListener("click", async () => {
    heirUi.busy = true;
    rerender();
    try {
      await sendTx("Acknowledge Register", (c) => c.acknowledge());
      await onRefresh();
    } catch {
      // toast handled by sendTx
    } finally {
      heirUi.busy = false;
      rerender();
    }
  });

  container.querySelectorAll("[data-heir-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.getAttribute("data-heir-toggle"));
      if (heirUi.expandedAssets.has(id)) {
        heirUi.expandedAssets.delete(id);
      } else {
        heirUi.expandedAssets.add(id);
      }
      rerender();
    });
  });
}

export async function syncHeirCrossCheckIfLoaded(onChainAssets) {
  if (getHeirVault()) {
    await refreshCrossCheck(onChainAssets);
  }
}
