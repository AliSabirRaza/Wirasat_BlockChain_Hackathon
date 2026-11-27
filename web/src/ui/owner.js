import { ethers } from "ethers";
import { CONTRACT_ADDRESS } from "../config.js";
import { sendTx } from "../chain.js";
import {
  computeDescHash,
  downloadJson,
  encryptVault,
  randomHex,
  readJsonFile,
  sha256File,
} from "../crypto.js";
import {
  CATEGORIES,
  appendVersionToOwnerVault,
  autosaveOwnerVault,
  createEmptyVault,
  findVaultAsset,
  getOwnerPassphrase,
  getOwnerVault,
  getSavedEncryptedVaultFromBrowser,
  hasSavedVaultInBrowser,
  hasUnexportedChanges,
  markVaultExported,
  openEncryptedVault,
  setOwnerVault,
} from "../vault.js";
import {
  escapeHtml,
  formatCountdown,
  formatDateTime,
  shortAddr,
  shortHash,
  showConfirmModal,
  showToast,
} from "./common.js";

const uiState = {
  busy: false,
  vaultMode: "create", // "create" | "load" | "restore"
  vaultError: "",
  editingAssetId: null, // null for new asset, number for add-version
  expandedAssets: new Set(),
  lastComputed: null, // { fileHash, descHash, fileName }
};

async function computeDraftHashes({ file, title, category, description, locationHint }) {
  const fileHash = await sha256File(file);
  const salt = randomHex(16);
  const descHash = await computeDescHash(salt, { title, category, description, locationHint });
  return { fileHash, descHash, salt };
}

export function renderOwnerTab(container, ctx) {
  const { status, wallet, onChainAssets, heirs, onRefresh } = ctx;

  if (!status) {
    container.innerHTML = `
      <div class="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-600">
        Connect to Avalanche Fuji with a configured contract address to manage the register.
      </div>
    `;
    return;
  }

  const isOwner =
    wallet.address &&
    status.owner &&
    wallet.address.toLowerCase() === status.owner.toLowerCase();

  if (!isOwner) {
    container.innerHTML = `
      <div class="rounded-2xl border border-stone-200 bg-white p-8 text-center space-y-2">
        <p class="text-base font-medium text-stone-800">Connect as the owner to use this</p>
        <p class="text-sm text-stone-500">
          Owner wallet: <span class="font-mono">${escapeHtml(shortAddr(status.owner))}</span>
          ${wallet.address ? ` · Connected: <span class="font-mono">${escapeHtml(shortAddr(wallet.address))}</span>` : ""}
        </p>
      </div>
    `;
    return;
  }

  const unlocked = Boolean(status.unlocked);
  const vault = getOwnerVault();
  const hasSavedBrowser = hasSavedVaultInBrowser(CONTRACT_ADDRESS);
  const unexported = hasUnexportedChanges();

  const frozenBanner = unlocked
    ? `
      <div class="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm font-medium text-amber-900">
        Register unlocked — owner actions are frozen.
      </div>
    `
    : "";

  const vaultSection = !vault
    ? renderVaultSetupCard(hasSavedBrowser)
    : renderActiveVaultCard(vault, unexported);

  const checkInSection = `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h3 class="text-base font-semibold text-stone-900">Owner Heartbeat</h3>
        <p class="text-sm text-stone-600 mt-0.5">
          ${
            unlocked
              ? "Timer expired or register manually released."
              : `Time remaining before heirs unlock: <span class="font-mono font-semibold text-emerald-700" data-live-countdown>${escapeHtml(
                  formatCountdown(ctx.liveRemaining)
                )}</span>`
          }
        </p>
      </div>
      <button
        type="button"
        id="owner-checkin-btn"
        ${unlocked || uiState.busy ? "disabled" : ""}
        class="rounded-xl px-6 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed shadow-sm"
      >
        Check In Now
      </button>
    </div>
  `;

  const assetFormSection = renderAssetFormCard(vault, unlocked);
  const assetListSection = renderAssetListCard(vault, onChainAssets, unlocked);
  const heirsSection = renderHeirsCard(heirs, unlocked);
  const dangerSection = `
    <div class="rounded-2xl border border-rose-200 bg-rose-50/50 p-6 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h3 class="text-base font-semibold text-rose-900">Danger Zone</h3>
          <p class="text-sm text-rose-700 mt-0.5">
            Immediately unlock the register for all named heirs. This cannot be undone.
          </p>
        </div>
        <button
          type="button"
          id="owner-release-btn"
          ${unlocked || uiState.busy ? "disabled" : ""}
          class="rounded-xl px-5 py-2.5 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-45 disabled:cursor-not-allowed"
        >
          Release to heirs now
        </button>
      </div>
    </div>
  `;

  container.innerHTML = `
    <div class="space-y-6">
      ${frozenBanner}
      ${vaultSection}
      ${checkInSection}
      ${assetFormSection}
      ${assetListSection}
      ${heirsSection}
      ${dangerSection}
    </div>
  `;

  bindOwnerEvents(container, ctx);
}

function renderVaultSetupCard(hasSavedBrowser) {
  const mode = uiState.vaultMode;
  const tabBtn = (id, label) => `
    <button type="button" data-vault-mode="${id}" class="px-3 py-1.5 rounded-lg text-xs font-semibold ${
      mode === id ? "bg-emerald-700 text-white" : "bg-stone-100 text-stone-700 hover:bg-stone-200"
    }">
      ${escapeHtml(label)}
    </button>
  `;

  let body = "";
  if (mode === "create") {
    body = `
      <form id="vault-create-form" class="space-y-3">
        <div class="grid sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Vault Passphrase (min 8 chars)</label>
            <input type="password" name="passphrase" minlength="8" required
              class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none" />
          </div>
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Confirm Passphrase</label>
            <input type="password" name="confirm" minlength="8" required
              class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none" />
          </div>
        </div>
        <p class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          If you lose this passphrase, heirs cannot read the register. There is no password reset.
        </p>
        <button type="submit" class="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
          Create Encrypted Vault
        </button>
      </form>
    `;
  } else if (mode === "load") {
    body = `
      <form id="vault-load-form" class="space-y-3">
        <div class="grid sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Select wirasat.vault.json</label>
            <input type="file" name="vaultFile" accept=".json" required
              class="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm bg-white" />
          </div>
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Vault Passphrase</label>
            <input type="password" name="passphrase" required
              class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none" />
          </div>
        </div>
        <button type="submit" class="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
          Unlock &amp; Load Vault
        </button>
      </form>
    `;
  } else if (mode === "restore") {
    body = `
      <form id="vault-restore-form" class="space-y-3">
        <div>
          <label class="block text-xs font-medium text-stone-600 mb-1">Passphrase for browser-saved vault</label>
          <input type="password" name="passphrase" required
            class="w-full max-w-sm rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none" />
        </div>
        <button type="submit" class="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
          Restore from Browser
        </button>
      </form>
    `;
  }

  return `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base font-semibold text-stone-900">1. Encrypted Family Vault</h3>
          <p class="text-sm text-stone-600">Set up or open your off-chain vault before adding assets.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          ${tabBtn("create", "Create new vault")}
          ${tabBtn("load", "Load existing vault")}
          ${hasSavedBrowser ? tabBtn("restore", "Restore from browser") : ""}
        </div>
      </div>
      ${
        uiState.vaultError
          ? `<div class="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">${escapeHtml(
              uiState.vaultError
            )}</div>`
          : ""
      }
      ${body}
    </div>
  `;
}

function renderActiveVaultCard(vault, unexported) {
  return `
    <div class="rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            Vault Unlocked in Memory
          </span>
          <span class="text-sm text-stone-600">${vault.assets.length} asset(s) stored</span>
          ${
            unexported
              ? `<span class="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">Unexported changes</span>`
              : `<span class="inline-flex items-center rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-600">Exported</span>`
          }
        </div>
        <button type="button" id="owner-export-vault-btn"
          class="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
          Export vault (.vault.json)
        </button>
      </div>
      <p class="text-xs text-stone-500">
        Give this file to your heirs and the passphrase to a trusted person (sealed envelope).
      </p>
    </div>
  `;
}

function renderAssetFormCard(vault, unlocked) {
  const isEditing = uiState.editingAssetId !== null;
  let prefill = { title: "", category: CATEGORIES[0], description: "", locationHint: "" };
  if (isEditing && vault) {
    const asset = findVaultAsset(vault, uiState.editingAssetId);
    const latest = asset?.versions?.[asset.versions.length - 1];
    if (latest) {
      prefill = {
        title: latest.title || "",
        category: latest.category || CATEGORIES[0],
        description: latest.description || "",
        locationHint: latest.locationHint || "",
      };
    }
  }

  const disabledAttr = !vault || unlocked || uiState.busy ? "disabled" : "";

  return `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="text-base font-semibold text-stone-900">
            ${isEditing ? `Add New Version — Asset #${uiState.editingAssetId}` : "2. Register New Asset"}
          </h3>
          <p class="text-xs text-stone-500 mt-0.5">
            Only SHA-256 hashes go on-chain. Plaintext details stay encrypted in your vault.
          </p>
        </div>
        ${
          isEditing
            ? `<button type="button" id="owner-cancel-edit-btn" class="text-xs font-semibold text-stone-600 hover:text-stone-900 underline">Cancel update</button>`
            : ""
        }
      </div>

      ${
        !vault
          ? `<p class="text-sm text-stone-500">Create or load a vault above to enable asset registration.</p>`
          : ""
      }

      <form id="owner-asset-form" class="space-y-4">
        <div class="grid sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Asset Title</label>
            <input type="text" name="title" required ${disabledAttr} value="${escapeHtml(prefill.title)}"
              placeholder="e.g. House — Model Town"
              class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm disabled:bg-stone-100" />
          </div>
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Category</label>
            <select name="category" ${disabledAttr}
              class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm bg-white disabled:bg-stone-100">
              ${CATEGORIES.map(
                (cat) =>
                  `<option value="${escapeHtml(cat)}" ${
                    cat === prefill.category ? "selected" : ""
                  }>${escapeHtml(cat)}</option>`
              ).join("")}
            </select>
          </div>
        </div>

        <div>
          <label class="block text-xs font-medium text-stone-600 mb-1">Description (stored only in encrypted vault)</label>
          <textarea name="description" rows="2" required ${disabledAttr}
            placeholder="e.g. Original sale deed, 1 kanal, registry #..."
            class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm disabled:bg-stone-100">${escapeHtml(
              prefill.description
            )}</textarea>
        </div>

        <div class="grid sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Physical Location / Account Hint</label>
            <input type="text" name="locationHint" required ${disabledAttr} value="${escapeHtml(
              prefill.locationHint
            )}"
              placeholder="e.g. Steel almirah, top drawer"
              class="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm disabled:bg-stone-100" />
          </div>
          <div>
            <label class="block text-xs font-medium text-stone-600 mb-1">Supporting Document (hashed locally)</label>
            <input type="file" name="file" required ${disabledAttr}
              class="w-full rounded-xl border border-stone-300 px-3 py-1.5 text-sm bg-white disabled:bg-stone-100" />
          </div>
        </div>

        <div id="owner-hash-preview" class="${
          uiState.lastComputed ? "" : "hidden"
        } rounded-xl bg-stone-50 border border-stone-200 p-3 space-y-1 text-xs">
          <div class="font-medium text-stone-600">Computed On-Chain Hashes (zero plaintext):</div>
          <div class="font-mono break-all text-stone-800">fileHash: <span id="preview-file-hash">${escapeHtml(
            uiState.lastComputed?.fileHash || ""
          )}</span></div>
          <div class="font-mono break-all text-stone-800">descHash: <span id="preview-desc-hash">${escapeHtml(
            uiState.lastComputed?.descHash || ""
          )}</span></div>
        </div>

        <button type="submit" ${disabledAttr}
          class="rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed">
          ${isEditing ? "Append New Version On-Chain" : "Hash & Register Asset On-Chain"}
        </button>
      </form>
    </div>
  `;
}

function renderAssetListCard(vault, onChainAssets, unlocked) {
  if (!onChainAssets || onChainAssets.length === 0) {
    return `
      <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <h3 class="text-base font-semibold text-stone-900">3. Registered Assets</h3>
        <p class="text-sm text-stone-500 mt-1">No assets registered on-chain yet.</p>
      </div>
    `;
  }

  const cards = onChainAssets
    .map((chainAsset) => {
      const id = Number(chainAsset.assetId);
      const vaultAsset = findVaultAsset(vault, id);
      const latestVault = vaultAsset?.versions?.[vaultAsset.versions.length - 1];
      const expanded = uiState.expandedAssets.has(id);

      const timelineHtml = expanded
        ? `
          <div class="mt-4 border-t border-stone-200 pt-3 space-y-2">
            ${chainAsset.versions
              .map((cv, idx) => {
                const vv = vaultAsset?.versions?.[idx];
                return `
                  <div class="rounded-xl bg-stone-50 border border-stone-200 p-3 text-xs space-y-1">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-semibold text-stone-800">Version ${cv.version}${
                        vv ? ` — ${escapeHtml(vv.title)}` : ""
                      }</span>
                      <span class="text-stone-500">${escapeHtml(formatDateTime(cv.timestamp))}</span>
                    </div>
                    ${vv?.description ? `<p class="text-stone-600">${escapeHtml(vv.description)}</p>` : ""}
                    <div class="font-mono text-stone-500">fileHash: ${escapeHtml(shortHash(cv.fileHash))}</div>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
        : "";

      return `
        <div class="rounded-2xl border border-stone-200 p-4 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-mono text-xs text-stone-500">#${id}</span>
                <span class="font-semibold text-stone-900">
                  ${latestVault ? escapeHtml(latestVault.title) : `Asset #${id} (not in loaded vault)`}
                </span>
                ${
                  latestVault
                    ? `<span class="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">${escapeHtml(
                        latestVault.category
                      )}</span>`
                    : ""
                }
                <span class="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                  ${chainAsset.versions.length} version(s)
                </span>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" data-toggle-asset="${id}"
                class="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
                ${expanded ? "Hide timeline" : "Timeline"}
              </button>
              <button type="button" data-update-asset="${id}" ${!vault || unlocked || uiState.busy ? "disabled" : ""}
                class="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-45 disabled:cursor-not-allowed">
                Add new version
              </button>
            </div>
          </div>
          ${timelineHtml}
        </div>
      `;
    })
    .join("");

  return `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
      <h3 class="text-base font-semibold text-stone-900">3. Registered Assets (${onChainAssets.length})</h3>
      <div class="space-y-3">${cards}</div>
    </div>
  `;
}

function renderHeirsCard(heirs, unlocked) {
  const listHtml =
    !heirs || heirs.length === 0
      ? `<p class="text-sm text-stone-500">No heirs added yet.</p>`
      : `<div class="divide-y divide-stone-200 border border-stone-200 rounded-xl overflow-hidden">
          ${heirs
            .map(
              (h) => `
              <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-white text-sm">
                <div class="space-y-0.5">
                  <div class="font-mono text-stone-800">${escapeHtml(h.address)}</div>
                  <div class="text-xs ${h.acknowledgedAt ? "text-emerald-700 font-medium" : "text-stone-500"}">
                    ${
                      h.acknowledgedAt
                        ? `✓ Acknowledged ${escapeHtml(formatDateTime(h.acknowledgedAt))}`
                        : "Not yet acknowledged"
                    }
                  </div>
                </div>
                <button type="button" data-remove-heir="${escapeHtml(h.address)}" ${
                  unlocked || uiState.busy ? "disabled" : ""
                }
                  class="rounded-lg border border-rose-200 px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-45 disabled:cursor-not-allowed">
                  Remove
                </button>
              </div>
            `
            )
            .join("")}
        </div>`;

  return `
    <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
      <h3 class="text-base font-semibold text-stone-900">4. Named Heirs (${heirs?.length || 0})</h3>
      <form id="owner-add-heir-form" class="flex flex-col sm:flex-row gap-2">
        <input type="text" name="heirAddress" placeholder="0x... heir wallet address" required ${
          unlocked || uiState.busy ? "disabled" : ""
        }
          class="flex-1 rounded-xl border border-stone-300 px-3 py-2 text-sm font-mono disabled:bg-stone-100" />
        <button type="submit" ${unlocked || uiState.busy ? "disabled" : ""}
          class="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-45 disabled:cursor-not-allowed">
          Add Heir
        </button>
      </form>
      ${listHtml}
    </div>
  `;
}

function bindOwnerEvents(container, ctx) {
  const { wallet, onRefresh, rerender } = ctx;

  container.querySelectorAll("[data-vault-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.vaultMode = btn.getAttribute("data-vault-mode");
      uiState.vaultError = "";
      rerender();
    });
  });

  container.querySelector("#vault-create-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pass = String(fd.get("passphrase") || "");
    const confirm = String(fd.get("confirm") || "");
    if (pass.length < 8) {
      uiState.vaultError = "Passphrase must be at least 8 characters.";
      rerender();
      return;
    }
    if (pass !== confirm) {
      uiState.vaultError = "Passphrases do not match.";
      rerender();
      return;
    }
    uiState.vaultError = "";
    const vault = createEmptyVault(wallet.address, CONTRACT_ADDRESS);
    setOwnerVault(vault, pass, { markDirty: true });
    autosaveOwnerVault();
    showToast("Encrypted vault created in memory.", { type: "success" });
    rerender();
  });

  container.querySelector("#vault-load-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const file = fd.get("vaultFile");
    const pass = String(fd.get("passphrase") || "");
    try {
      const encObj = await readJsonFile(file);
      const vault = await openEncryptedVault(encObj, pass, CONTRACT_ADDRESS);
      uiState.vaultError = "";
      setOwnerVault(vault, pass, { markDirty: false });
      await autosaveOwnerVault();
      showToast("Vault decrypted and loaded.", { type: "success" });
      rerender();
    } catch (err) {
      uiState.vaultError = err.message || "Could not unlock vault.";
      rerender();
    }
  });

  container.querySelector("#vault-restore-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pass = String(fd.get("passphrase") || "");
    try {
      const encObj = getSavedEncryptedVaultFromBrowser(CONTRACT_ADDRESS);
      const vault = await openEncryptedVault(encObj, pass, CONTRACT_ADDRESS);
      uiState.vaultError = "";
      setOwnerVault(vault, pass, { markDirty: false });
      showToast("Vault restored from browser storage.", { type: "success" });
      rerender();
    } catch (err) {
      uiState.vaultError = err.message || "Could not restore vault.";
      rerender();
    }
  });

  container.querySelector("#owner-export-vault-btn")?.addEventListener("click", async () => {
    const vault = getOwnerVault();
    const pass = getOwnerPassphrase();
    if (!vault || !pass) return;
    try {
      const encrypted = await encryptVault(vault, pass);
      downloadJson(encrypted, "wirasat.vault.json");
      markVaultExported();
      showToast("Downloaded wirasat.vault.json", { type: "success" });
      rerender();
    } catch (err) {
      showToast(err.message || "Export failed", { type: "error" });
    }
  });

  container.querySelector("#owner-checkin-btn")?.addEventListener("click", async () => {
    uiState.busy = true;
    rerender();
    try {
      await sendTx("Check in", (c) => c.checkIn());
      await onRefresh();
    } catch {
      // handled in sendTx
    } finally {
      uiState.busy = false;
      rerender();
    }
  });

  container.querySelector("#owner-cancel-edit-btn")?.addEventListener("click", () => {
    uiState.editingAssetId = null;
    uiState.lastComputed = null;
    rerender();
  });

  container.querySelector("#owner-asset-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get("title") || "").trim();
    const category = String(fd.get("category") || "").trim();
    const description = String(fd.get("description") || "").trim();
    const locationHint = String(fd.get("locationHint") || "").trim();
    const file = fd.get("file");

    if (!file || file.size === 0) {
      showToast("Please select a supporting document file.", { type: "error" });
      return;
    }

    uiState.busy = true;
    rerender();

    try {
      const { fileHash, descHash, salt } = await computeDraftHashes({
        file,
        title,
        category,
        description,
        locationHint,
      });
      uiState.lastComputed = { fileHash, descHash, fileName: file.name };

      if (uiState.editingAssetId !== null) {
        const targetId = uiState.editingAssetId;
        const { receipt, contract } = await sendTx(`Update Asset #${targetId}`, (c) =>
          c.updateAsset(targetId, fileHash, descHash)
        );
        let versionNum = null;
        for (const log of receipt.logs) {
          try {
            const parsed = contract.interface.parseLog(log);
            if (parsed?.name === "AssetUpdated") {
              versionNum = Number(parsed.args.version);
              break;
            }
          } catch {
            // ignore non-contract logs
          }
        }
        const existing = findVaultAsset(getOwnerVault(), targetId);
        const nextVersion = versionNum || (existing?.versions?.length || 0) + 1;
        appendVersionToOwnerVault(targetId, {
          version: nextVersion,
          title,
          category,
          description,
          locationHint,
          fileName: file.name,
          salt,
          fileHash,
          descHash,
          recordedAt: new Date().toISOString(),
        });
        await autosaveOwnerVault();
        uiState.editingAssetId = null;
      } else {
        const { receipt, contract } = await sendTx("Register Asset", (c) =>
          c.addAsset(fileHash, descHash)
        );
        let assetId = null;
        for (const log of receipt.logs) {
          try {
            const parsed = contract.interface.parseLog(log);
            if (parsed?.name === "AssetAdded") {
              assetId = Number(parsed.args.assetId);
              break;
            }
          } catch {
            // ignore non-contract logs
          }
        }
        if (assetId === null) {
          assetId = Number(await contract.assetCount()) - 1;
        }
        appendVersionToOwnerVault(assetId, {
          version: 1,
          title,
          category,
          description,
          locationHint,
          fileName: file.name,
          salt,
          fileHash,
          descHash,
          recordedAt: new Date().toISOString(),
        });
        await autosaveOwnerVault();
      }

      await onRefresh();
    } catch {
      // toast already shown by sendTx
    } finally {
      uiState.busy = false;
      rerender();
    }
  });

  container.querySelectorAll("[data-toggle-asset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.getAttribute("data-toggle-asset"));
      if (uiState.expandedAssets.has(id)) {
        uiState.expandedAssets.delete(id);
      } else {
        uiState.expandedAssets.add(id);
      }
      rerender();
    });
  });

  container.querySelectorAll("[data-update-asset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.editingAssetId = Number(btn.getAttribute("data-update-asset"));
      uiState.lastComputed = null;
      rerender();
      container.querySelector("#owner-asset-form")?.scrollIntoView({ behavior: "smooth" });
    });
  });

  container.querySelector("#owner-add-heir-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const addr = String(fd.get("heirAddress") || "").trim();
    if (!ethers.isAddress(addr)) {
      showToast("Please enter a valid EVM wallet address.", { type: "error" });
      return;
    }
    uiState.busy = true;
    rerender();
    try {
      await sendTx("Add Heir", (c) => c.addHeir(addr));
      await onRefresh();
    } catch {
      // handled in sendTx
    } finally {
      uiState.busy = false;
      rerender();
    }
  });

  container.querySelectorAll("[data-remove-heir]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const addr = btn.getAttribute("data-remove-heir");
      const confirmed = await showConfirmModal({
        title: "Remove Heir",
        message: `Remove ${addr} from the named heirs list?`,
        confirmLabel: "Remove Heir",
        danger: true,
      });
      if (!confirmed) return;

      uiState.busy = true;
      rerender();
      try {
        await sendTx("Remove Heir", (c) => c.removeHeir(addr));
        await onRefresh();
      } catch {
        // handled in sendTx
      } finally {
        uiState.busy = false;
        rerender();
      }
    });
  });

  container.querySelector("#owner-release-btn")?.addEventListener("click", async () => {
    const confirmed = await showConfirmModal({
      title: "Release Register to Heirs Now?",
      message:
        "This immediately unlocks the register for all named heirs and freezes all owner actions permanently. Are you sure?",
      confirmLabel: "Release Permanently",
      danger: true,
    });
    if (!confirmed) return;

    uiState.busy = true;
    rerender();
    try {
      await sendTx("Release to Heirs", (c) => c.releaseToHeirs());
      await onRefresh();
    } catch {
      // handled in sendTx
    } finally {
      uiState.busy = false;
      rerender();
    }
  });
}
