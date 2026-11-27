import { CHAIN } from "../config.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function shortAddr(addr) {
  if (!addr || addr.length < 10) return addr || "";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function shortHash(hash) {
  if (!hash || hash.length < 16) return hash || "";
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats unix seconds or Date in local time: "28 Nov 2026, 10:42:15" (§6.7).
 */
export function formatDateTime(unixSecondsOrDate) {
  if (!unixSecondsOrDate) return "—";
  const d =
    unixSecondsOrDate instanceof Date
      ? unixSecondsOrDate
      : new Date(Number(unixSecondsOrDate) * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  const day = String(d.getDate()).padStart(2, "0");
  const month = MONTHS[d.getMonth()];
  const year = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hh}:${mm}:${ss}`;
}

export function formatCountdown(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = sec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function snowtraceAddressUrl(address) {
  return `${CHAIN.explorer}/address/${address}`;
}

export function snowtraceTxUrl(txHash) {
  return `${CHAIN.explorer}/tx/${txHash}`;
}

function ensureToastRoot() {
  let root = document.getElementById("wirasat-toast-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "wirasat-toast-root";
    root.className = "fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0";
    document.body.appendChild(root);
  }
  return root;
}

export function showToast(message, { type = "info", linkUrl = "", linkLabel = "", duration = 4500 } = {}) {
  const root = ensureToastRoot();
  const palette = {
    info: "bg-white border-stone-200 text-stone-800",
    pending: "bg-white border-amber-300 text-stone-800",
    success: "bg-emerald-50 border-emerald-300 text-emerald-900",
    error: "bg-rose-50 border-rose-300 text-rose-900",
  };

  const el = document.createElement("div");
  el.className = `pointer-events-auto rounded-xl border px-4 py-3 shadow-lg text-sm transition-all ${palette[type] || palette.info}`;
  el.innerHTML = `
    <div class="flex items-start justify-between gap-3">
      <div class="space-y-1">
        <p class="font-medium leading-snug">${escapeHtml(message)}</p>
        ${
          linkUrl
            ? `<a href="${escapeHtml(linkUrl)}" target="_blank" rel="noopener noreferrer" class="inline-block text-xs font-medium text-emerald-700 underline hover:text-emerald-800">${escapeHtml(linkLabel || "View on Snowtrace")} ↗</a>`
            : ""
        }
      </div>
      <button type="button" class="text-stone-400 hover:text-stone-700 text-base leading-none" aria-label="Close">×</button>
    </div>
  `;

  const remove = () => {
    el.remove();
  };
  el.querySelector("button")?.addEventListener("click", remove);
  root.appendChild(el);

  if (duration > 0) {
    setTimeout(remove, duration);
  }

  return {
    update(newMsg, opts = {}) {
      const nextType = opts.type || type;
      el.className = `pointer-events-auto rounded-xl border px-4 py-3 shadow-lg text-sm transition-all ${palette[nextType] || palette.info}`;
      const p = el.querySelector("p");
      if (p) p.textContent = newMsg;
      const existingLink = el.querySelector("a");
      if (opts.linkUrl) {
        if (existingLink) {
          existingLink.href = opts.linkUrl;
          existingLink.textContent = `${opts.linkLabel || "View on Snowtrace"} ↗`;
        }
      }
      const nextDuration = opts.duration ?? 4500;
      if (nextDuration > 0) {
        setTimeout(remove, nextDuration);
      }
    },
    close: remove,
  };
}

/**
 * Custom in-page confirmation modal (no window.confirm).
 */
export function showConfirmModal({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4";
    overlay.innerHTML = `
      <div class="w-full max-w-md rounded-2xl bg-white border border-stone-200 p-6 shadow-xl space-y-4">
        <h3 class="text-lg font-semibold text-stone-900">${escapeHtml(title)}</h3>
        <p class="text-sm text-stone-600 leading-relaxed">${escapeHtml(message)}</p>
        <div class="flex items-center justify-end gap-3 pt-2">
          <button type="button" data-action="cancel" class="rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50">
            ${escapeHtml(cancelLabel)}
          </button>
          <button type="button" data-action="confirm" class="rounded-xl px-4 py-2 text-sm font-semibold text-white ${
            danger ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-700 hover:bg-emerald-800"
          }">
            ${escapeHtml(confirmLabel)}
          </button>
        </div>
      </div>
    `;

    const cleanup = (result) => {
      overlay.remove();
      resolve(result);
    };

    overlay.querySelector('[data-action="cancel"]').addEventListener("click", () => cleanup(false));
    overlay.querySelector('[data-action="confirm"]').addEventListener("click", () => cleanup(true));
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) cleanup(false);
    });

    document.body.appendChild(overlay);
  });
}
