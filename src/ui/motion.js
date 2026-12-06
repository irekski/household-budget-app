// Motion + layout helpers: animated sheet (dialog) open/close, animated <details> expand/collapse,
// and a column-locked masonry so collapsing one card never reshuffles the others.
const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const SHEET_OUT_MS = 200;
const DETAILS_MS = 240;

// The sheet slides up (phone) / fades in (desktop) via CSS on [open]; closing adds .closing,
// waits for the out-animation, then really closes. Restores the page scroll position on close.
export function installSheetMotion(dlg) {
  if (!dlg || dlg._motion) return;
  dlg._motion = true;
  const nativeShow = HTMLDialogElement.prototype.showModal;
  const nativeClose = HTMLDialogElement.prototype.close;
  let timer = null, y = 0, x = 0;
  const finish = (v) => {
    clearTimeout(timer); timer = null;
    dlg.removeEventListener("animationend", onEnd);
    dlg.classList.remove("closing");
    if (dlg.open) nativeClose.call(dlg, v);
    if (Math.abs(scrollY - y) > 1 || Math.abs(scrollX - x) > 1) scrollTo(x, y);
  };
  let pendingValue;
  const onEnd = (e) => { if (e.target === dlg) finish(pendingValue); };
  dlg.showModal = function () {
    if (dlg.classList.contains("closing")) {
      // A new form is opening while the old one animates out: keep the dialog open.
      clearTimeout(timer); timer = null;
      dlg.removeEventListener("animationend", onEnd);
      dlg.classList.remove("closing");
    }
    if (!dlg.open) { y = scrollY; x = scrollX; nativeShow.call(dlg); }
    const body = dlg.querySelector("form");
    if (body) body.scrollTop = 0;
  };
  dlg.close = function (v) {
    if (!dlg.open || dlg.classList.contains("closing")) return;
    if (reduceMotion()) { finish(v); return; }
    pendingValue = v;
    dlg.classList.add("closing");
    dlg.addEventListener("animationend", onEnd);
    timer = setTimeout(() => finish(v), SHEET_OUT_MS + 80);
  };
  // Esc: animate out instead of snapping shut.
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); dlg.close(); });
  // Tap on the dimmed backdrop closes too (the dialog box itself covers its own area).
  dlg.addEventListener("click", (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dlg.close();
  });
}

// Smooth expand/collapse for every <details> on the page (event delegation, so re-renders are covered).
export function installDetailsMotion(root = document) {
  root.addEventListener("click", (e) => {
    if (e.defaultPrevented) return;
    const s = e.target.closest && e.target.closest("summary");
    if (!s) return;
    const ctl = e.target.closest("button, a, input, select, textarea, label");
    if (ctl && ctl !== s && s.contains(ctl)) return; // buttons inside a summary do their own thing
    const det = s.parentElement;
    if (!det || det.tagName !== "DETAILS" || det.querySelector(":scope > summary") !== s) return;
    if (reduceMotion() || typeof det.animate !== "function") return;
    e.preventDefault();
    toggleDetails(det);
  });
}

export function toggleDetails(det) {
  const closing = det.open && !det._closing;
  const from = det.getBoundingClientRect().height;
  if (det._anim) { det._anim.onfinish = null; det._anim.cancel(); det._anim = null; }
  // Measure both end states synchronously (no paint in between).
  const wasOpen = det.open;
  det.open = false; const shut = det.getBoundingClientRect().height;
  det.open = true; const full = det.getBoundingClientRect().height;
  det.open = wasOpen || !closing;
  const to = closing ? shut : full;
  det._closing = closing;
  det.style.overflow = "hidden";
  det.style.boxSizing = "border-box";
  const kids = [...det.children].filter((c) => c.tagName !== "SUMMARY");
  const a = det.animate({ height: [from + "px", to + "px"] }, { duration: DETAILS_MS, easing: "cubic-bezier(.2,.7,.2,1)" });
  kids.forEach((k) => k.animate({ opacity: closing ? [1, 0] : [0, 1] }, { duration: DETAILS_MS, easing: "ease", fill: "none" }));
  det._anim = a;
  const clean = () => { det.style.overflow = ""; det.style.boxSizing = ""; det._anim = null; };
  a.onfinish = () => { if (det._closing) det.open = false; det._closing = false; clean(); };
  a.oncancel = () => { det.style.overflow = ""; det.style.boxSizing = ""; };
}
