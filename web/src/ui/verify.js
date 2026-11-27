import { CONTRACT_ADDRESS } from "../config.js";
import { getReadContract, isContractConfigured } from "../chain.js";
import { sha256File } from "../crypto.js";
import { findVaultAsset, getHeirVault, getOwnerVault } from "../vault.js";
import { escapeHtml, formatDateTime, snowtraceAddressUrl } from "./common.js";

const verifyState = {
  fileName: "",
  fileSize: 0,
  fileHash: "",
  loading: false,
  error: "",
  record: null, // { exists, assetId, version, timestamp, matchedTitle }
};

function findLoadedAssetTitle(assetId) {
  const vault = getHeirVault() || getOwnerVault();
  const asset = findVaultAsset(vault, assetId);
  if (!asset?.versions?.length) return "";
  return asset.versions[asset.versions.length - 1].title || "";
}

async function handleVerifyFile(file, rerender) {
  if (!file) return;
  verifyState.fileName = file.name;
  verifyState.fileSize = file.size;
  verifyState.fileHash = "";
  verifyState.error = "";
  verifyState.record = null;
  verifyState.loading = true;
  rerender();

  try {
    const hash = await sha256File(file);
    verifyState.fileHash = hash;

    if (!isContractConfigured()) {
      verifyState.error =
        "File hashed locally, but CONTRACT_ADDRESS is not configured in web/src/config.js yet.";
      return;
    }

    const contract = getReadContract();
    const rec = await contract.lookupFile(hash);
    const exists = Boolean(rec.exists);
    const assetId = Number(rec.assetId);
    verifyState.record = {
      exists,
      assetId,
      version: Number(rec.version),
      timestamp: Number(rec.timestamp),
      matchedTitle: exists ? findLoadedAssetTitle(assetId) : "",
    };
  } catch (err) {
    verifyState.error = err.message || "Could not query Avalanche Fuji RPC.";
  } finally {
    verifyState.loading = false;
    rerender();
  }
}

export function renderVerifyTab(container, { rerender }) {
  const resultHtml = (() => {
    if (verifyState.loading) {
      return `
        <div class="rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-600">
          Computing SHA-256 in your browser and checking Avalanche Fuji…
        </div>
      `;
    }
    if (!verifyState.fileHash && !verifyState.error) return "";

    const hashBox = verifyState.fileHash
      ? `
        <div class="rounded-xl bg-stone-100 border border-stone-200 p-4 space-y-1">
          <div class="text-xs font-medium uppercase tracking-wide text-stone-500">
            Computed SHA-256 (${escapeHtml(verifyState.fileName)})
          </div>
          <div class="font-mono text-xs sm:text-sm break-all text-stone-800">${escapeHtml(verifyState.fileHash)}</div>
        </div>
      `
      : "";

    if (verifyState.error) {
      return `
        <div class="space-y-4">
          ${hashBox}
          <div class="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
            ${escapeHtml(verifyState.error)}
          </div>
        </div>
      `;
    }

    if (verifyState.record?.exists) {
      const { assetId, version, timestamp, matchedTitle } = verifyState.record;
      return `
        <div class="space-y-4">
          <div class="rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-6 space-y-3">
            <div class="text-lg font-semibold text-emerald-900">
              ✅ Verified original — Asset #${assetId}, version ${version}, registered ${escapeHtml(
                formatDateTime(timestamp)
              )}
            </div>
            ${
              matchedTitle
                ? `<p class="text-sm font-medium text-emerald-800">Vault title: ${escapeHtml(matchedTitle)}</p>`
                : ""
            }
            <p class="text-sm text-emerald-800">
              This exact file byte-for-byte matches the hash anchored on Avalanche Fuji.
            </p>
            <div class="pt-1">
              <a href="${escapeHtml(snowtraceAddressUrl(CONTRACT_ADDRESS))}" target="_blank" rel="noopener noreferrer"
                 class="inline-flex items-center gap-1 text-sm font-semibold text-emerald-800 underline hover:text-emerald-950">
                Inspect contract on Snowtrace ↗
              </a>
            </div>
          </div>
          ${hashBox}
        </div>
      `;
    }

    return `
      <div class="space-y-4">
        <div class="rounded-2xl border-2 border-rose-400 bg-rose-50 p-6 space-y-2">
          <div class="text-lg font-semibold text-rose-900">
            ❌ No match — this file was modified or never registered.
          </div>
          <p class="text-sm text-rose-800">
            Changing even a single byte changes the SHA-256 fingerprint. Verify you have the exact original file.
          </p>
        </div>
        ${hashBox}
      </div>
    `;
  })();

  container.innerHTML = `
    <div class="space-y-6">
      <div class="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4">
        <div>
          <h2 class="text-lg font-semibold text-stone-900">Verify Document Authenticity</h2>
          <p class="text-sm text-stone-600 mt-1">
            Check whether a document matches the original file registered on-chain. Works without a wallet; files never leave your browser.
          </p>
        </div>

        <label
          id="verify-dropzone"
          class="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 px-6 py-12 text-center cursor-pointer transition hover:border-emerald-500 hover:bg-emerald-50/40"
        >
          <input id="verify-file-input" type="file" class="hidden" />
          <div class="text-3xl mb-2">📄</div>
          <p class="text-base font-medium text-stone-800">Drag &amp; drop a document here, or click to select</p>
          <p class="text-xs text-stone-500 mt-1">PDF, PNG, JPG, DOCX, or any file — hashed locally via WebCrypto SHA-256</p>
        </label>
      </div>

      ${resultHtml}
    </div>
  `;

  const input = container.querySelector("#verify-file-input");
  const dropzone = container.querySelector("#verify-dropzone");

  input?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handleVerifyFile(file, rerender);
  });

  dropzone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("border-emerald-500", "bg-emerald-50");
  });

  dropzone?.addEventListener("dragleave", () => {
    dropzone.classList.remove("border-emerald-500", "bg-emerald-50");
  });

  dropzone?.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("border-emerald-500", "bg-emerald-50");
    const file = e.dataTransfer?.files?.[0];
    if (file) handleVerifyFile(file, rerender);
  });
}
