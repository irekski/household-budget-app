// Edit-layout dragging for the Month widget grid (one CSS grid; cards span columns/rows). The whole card is the
// handle in edit mode: it lifts and follows the finger/mouse, a placeholder with the same span holds its slot,
// the other cards slide out of the way (FLIP), and the page auto-scrolls near the top/bottom edge.
// Keyboard: focus a card's handle, then arrow keys move it one place earlier/later.
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SLIDE_MS = 200;

export function wireLayoutDrag(el, state, saveOrder, { grid: gridSel = "#m-grid", attr = "card" } = {}) {
  const grid = el.querySelector(gridSel);
  const sel = `:scope > [data-${attr}]`;
  if (!grid || !grid.classList.contains("editing")) return;
  const cards = () => [...grid.querySelectorAll(sel)];
  const orderNow = () => cards().filter((c) => !c.classList.contains("dragging")).map((c) => c.dataset[attr]);
  const flip = (mutate, skip) => {
    const els = cards().filter((c) => c !== skip);
    const before = new Map(els.map((c) => [c, c.getBoundingClientRect()]));
    mutate();
    if (reduce()) return;
    els.forEach((c) => {
      const a = before.get(c), b = c.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: SLIDE_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
  };
  let drag = null;
  const place = () => {
    if (!drag) return;
    const { x, y, ph, card } = drag;
    for (const c of cards()) {
      if (c === card) continue;
      const r = c.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      // Reading order: top-left half of a card = before it, bottom-right half = after it.
      const before = (x - r.left) / r.width + (y - r.top) / r.height < 1;
      const ref = before ? c : c.nextElementSibling;
      if (ph.nextElementSibling === ref || ph === ref) return;
      flip(() => grid.insertBefore(ph, ref), card);
      return;
    }
  };
  const tick = () => {
    if (!drag) return;
    const edge = 70, vh = innerHeight;
    let v = 0;
    if (drag.y < edge) v = -Math.ceil((edge - drag.y) / 5);
    else if (drag.y > vh - edge) v = Math.ceil((drag.y - (vh - edge)) / 5);
    if (v) { scrollBy(0, v); place(); }
    drag.raf = requestAnimationFrame(tick);
  };
  const start = (card, ev) => {
    const r = card.getBoundingClientRect();
    const ph = document.createElement("div");
    ph.className = "drag-ph";
    ph.style.gridColumn = card.style.gridColumn; ph.style.gridRow = card.style.gridRow;
    if (!card.style.gridRow) ph.style.height = r.height + "px";
    grid.insertBefore(ph, card);
    drag = { card, ph, x: ev.clientX, y: ev.clientY, dx: ev.clientX - r.left, dy: ev.clientY - r.top, raf: 0 };
    Object.assign(card.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: "0", zIndex: "40" });
    card.classList.add("dragging");
    document.body.classList.add("is-dragging");
    drag.raf = requestAnimationFrame(tick);
  };
  const move = (ev) => {
    if (!drag) return;
    ev.preventDefault();
    drag.x = ev.clientX; drag.y = ev.clientY;
    drag.card.style.left = ev.clientX - drag.dx + "px";
    drag.card.style.top = ev.clientY - drag.dy + "px";
    place();
  };
  const end = () => {
    if (!drag) return;
    const { card, ph, raf } = drag;
    cancelAnimationFrame(raf);
    drag = null;
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    const from = card.getBoundingClientRect();
    const keep = { gridColumn: card.style.gridColumn, gridRow: card.style.gridRow };
    ph.replaceWith(card);
    card.removeAttribute("style");
    Object.assign(card.style, keep);
    card.classList.remove("dragging");
    document.body.classList.remove("is-dragging");
    const to = card.getBoundingClientRect();
    if (!reduce()) card.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(1.02)` }, { transform: "none" }], { duration: SLIDE_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
    saveOrder(orderNow());
  };
  cards().forEach((card) => {
    card.addEventListener("pointerdown", (ev) => {
      if (drag || (ev.button !== undefined && ev.button !== 0) || ev.target.closest(".size-btn")) return;
      ev.preventDefault();
      try { card.setPointerCapture?.(ev.pointerId); } catch (_) {}
      start(card, ev);
      addEventListener("pointermove", move, { passive: false });
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
    });
    const h = card.querySelector(".drag-handle");
    if (h) h.addEventListener("keydown", (ev) => {
      let done = false;
      if ((ev.key === "ArrowUp" || ev.key === "ArrowLeft") && card.previousElementSibling) { flip(() => grid.insertBefore(card, card.previousElementSibling)); done = true; }
      else if ((ev.key === "ArrowDown" || ev.key === "ArrowRight") && card.nextElementSibling) { flip(() => grid.insertBefore(card.nextElementSibling, card)); done = true; }
      if (done) {
        ev.preventDefault();
        const id = card.dataset[attr];
        saveOrder(orderNow());
        const nh = el.querySelector(`[data-${attr}="${id}"] .drag-handle`);
        nh?.focus({ preventScroll: true });
        nh?.closest(`[data-${attr}]`)?.scrollIntoView({ block: "nearest", behavior: reduce() ? "auto" : "smooth" });
      }
    });
  });
}
