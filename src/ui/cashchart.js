// Cash flow chart: projected chequing balance (area, red below $0) plus money in / out bars, for 30 days,
// 3 months or 6 months. Every number comes straight from the engine's one daily projection (sim.days / sim.log),
// the same run the CLI summary uses; nothing here projects on its own.
import { toMs, toIso, DAY_MS } from "../engine.js";

export const RANGES = { "30d": { label: "30 days", days: 30 }, "3m": { label: "3 months", months: 3 }, "6m": { label: "6 months", months: 6 } };
// Saved choices from before "1 year" became "6 months" map to the longest range.
const LEGACY_RANGES = { "1y": "6m" };
export const RANGE_KEY = "budget-cashflow-range-v1";
export function loadRange() { try { const v = localStorage.getItem(RANGE_KEY), r = LEGACY_RANGES[v] || v; return RANGES[r] ? r : "30d"; } catch (_) { return "30d"; } }
export function saveRange(r) { try { if (RANGES[r]) localStorage.setItem(RANGE_KEY, r); } catch (_) {} }

// Last day of the range starting at `from` (inclusive): 30 days, or the day before the same date N months later.
export function rangeEnd(from, range) {
  const R = RANGES[range] || RANGES["30d"];
  if (R.days) return toIso(toMs(from) + (R.days - 1) * DAY_MS);
  const d = new Date(toMs(from)), y = d.getUTCFullYear(), m = d.getUTCMonth() + R.months, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toIso(Date.UTC(y, m, Math.min(day, last)) - DAY_MS);
}

// Per-day series for the chart. `spread` is the part of the day's change that isn't a listed entry
// (takeout & extras and the rest of a grocery cap, which the engine spreads evenly over the days).
export function chartSeries(sim, from, range) {
  const want = rangeEnd(from, range);
  const to = want < sim.end ? want : sim.end;
  const idx = sim.days.findIndex((x) => x.date >= from);
  const days = [];
  if (idx < 0) return { from, to, want, truncated: true, days, buckets: [], weekly: false };
  const byDate = {};
  for (const e of sim.log) if (e.date >= from && e.date <= to) (byDate[e.date] ||= []).push(e);
  for (let k = idx; k < sim.days.length && sim.days[k].date <= to; k++) {
    const { date, balance } = sim.days[k];
    const prev = k === 0 ? null : sim.days[k - 1].balance;
    const items = (byDate[date] || []).map((e) => ({ label: e.label, amount: e.amount, src: e.src, cat: e.cat }));
    const moneyIn = items.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
    const listedOut = items.filter((e) => e.amount < 0).reduce((s, e) => s - e.amount, 0);
    let spread = prev === null ? 0 : prev + moneyIn - listedOut - balance;
    if (Math.abs(spread) < 0.005) spread = 0;
    days.push({ date, balance, items, in: moneyIn, out: listedOut + spread, spread });
  }
  const weekly = days.length > 120;
  const buckets = [];
  for (let i = 0; i < days.length; i += weekly ? 7 : 1) {
    const part = days.slice(i, i + (weekly ? 7 : 1));
    buckets.push({ from: part[0].date, to: part[part.length - 1].date, i0: i, i1: i + part.length - 1, in: part.reduce((s, x) => s + x.in, 0), out: part.reduce((s, x) => s + x.out, 0) });
  }
  return { from, to, want, truncated: want > sim.end, days, buckets, weekly };
}

export function rangeStats(series) {
  const ds = series.days;
  if (!ds.length) return null;
  const low = ds.reduce((a, b) => (b.balance < a.balance ? b : a), ds[0]);
  return { start: ds[0], end: ds[ds.length - 1], low, in: ds.reduce((s, x) => s + x.in, 0), out: ds.reduce((s, x) => s + x.out, 0), below0: ds.filter((x) => x.balance < 0).length };
}

// "Nice" axis ticks covering [lo, hi], always including 0.
export function niceTicks(lo, hi, count = 4) {
  lo = Math.min(lo, 0); hi = Math.max(hi, 0);
  if (hi - lo < 1) hi = lo + 100;
  const raw = (hi - lo) / count, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || 10 * p;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}
export function axisMoney(v) {
  const a = Math.abs(v), s = v < 0 ? "\u2212$" : "$";
  if (a >= 1000) { const k = a / 1000; return s + (k >= 10 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)) + "k"; }
  return s + Math.round(a);
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDay = (iso) => MON[+iso.slice(5, 7) - 1] + " " + +iso.slice(8, 10);
const fmtLong = (iso) => { const d = new Date(toMs(iso)); return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()] + ", " + fmtDay(iso) + (iso.slice(0, 4) !== String(new Date().getFullYear()) ? " " + iso.slice(0, 4) : ""); };
const cents = (n) => (n < 0 ? "\u2212" : "") + "$" + Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n) => (n >= 0 ? "+" : "\u2212") + "$" + Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Date ticks: weekly for 30 days, every two weeks for 3 months, month starts for 6 months.
export function dateTicks(days, range) {
  const out = [];
  days.forEach((d, i) => {
    const dom = +d.date.slice(8, 10);
    if (range === "6m") { if (dom === 1) out.push({ i, label: d.date.slice(5, 7) === "01" ? "Jan \u2019" + d.date.slice(2, 4) : MON[+d.date.slice(5, 7) - 1] }); }
    else if (range === "3m") { if (dom === 1 || dom === 15) out.push({ i, label: fmtDay(d.date) }); }
    else if (i % 7 === 0) out.push({ i, label: fmtDay(d.date) });
  });
  return out;
}

// Card markup (the chart itself is drawn into .cc-plot once the card is in the page, at its real pixel width).
export function cashChartCard(sim, from, range, sub) {
  const s = chartSeries(sim, from, range), st = rangeStats(s);
  const seg = Object.entries(RANGES).map(([k, r]) => `<button type="button" role="radio" aria-checked="${k === range}" data-cc-range="${k}" class="${k === range ? "on" : ""}">${r.label}</button>`).join("");
  const note = s.truncated ? `<p class="muted small cc-note">The projection only runs to ${esc(fmtDay(s.to))} ${s.to.slice(0, 4)}, so this range stops there.</p>` : "";
  const foot = st ? `<div class="cf-foot"><span>Start <b>${esc(cents(st.start.balance))}</b></span><span>Low <b class="${st.low.balance < 0 ? "tone-bad" : ""}">${esc(cents(st.low.balance))}</b> ${esc(fmtDay(st.low.date))}</span><span>End <b>${esc(cents(st.end.balance))}</b></span></div>` : "";
  return `<section class="card cf cc" data-card="cashflow" data-from="${esc(from)}" data-range="${esc(range)}"><div class="card-head"><h2>Cash flow</h2><span class="muted small">${esc(fmtDay(s.from))} \u2013 ${esc(fmtDay(s.to))}${s.to.slice(0, 4) !== s.from.slice(0, 4) ? " " + s.to.slice(0, 4) : ""} \u00b7 projected</span></div>
    <div class="cc-bar"><div class="lay-seg cc-seg" role="radiogroup" aria-label="Range">${seg}</div>
      <ul class="cc-legend" aria-label="Legend"><li><i class="sw bal"></i>Balance</li><li><i class="sw neg"></i>Below $0</li><li><i class="sw in"></i>Money in</li><li><i class="sw out"></i>Money out</li></ul></div>
    <div class="cc-plot" tabindex="0" role="application" aria-label="Projected chequing balance, ${esc(RANGES[range].label)}. Use left and right arrows to read each day." aria-describedby="cc-live"></div>
    <p id="cc-live" class="sr-only" aria-live="polite"></p>
    ${note}${foot}
  </section>`;
}

const reduce = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const NS = "http://www.w3.org/2000/svg";

// Draw the SVG for `series` into `plot` at its current size. Returns geometry used by the hover layer.
export function drawCashChart(plot, s, range, animate = true) {
  const W = Math.max(240, Math.round(plot.clientWidth || 320));
  const H = Math.max(170, Math.round(plot.clientHeight || 220));
  const L = 44, R = 8, T = 8, flowH = Math.max(36, Math.round(H * 0.22)), gap = 20, B = 18;
  const mainB = H - B - flowH - gap; // bottom of balance panel
  const ds = s.days, n = ds.length;
  if (n < 2) { plot.innerHTML = `<p class="muted small">Not enough projection to draw.</p>`; return null; }
  const vals = ds.map((d) => d.balance);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const x = (i) => L + (i / (n - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (mainB - T);
  const y0 = y(0);
  const fx = (v) => v.toFixed(1);
  const line = ds.map((d, i) => (i ? "L" : "M") + fx(x(i)) + " " + fx(y(d.balance))).join("");
  const area = `${line}L${fx(x(n - 1))} ${fx(y0)}L${fx(x(0))} ${fx(y0)}Z`;
  const id = "cc" + Math.random().toString(36).slice(2, 7);
  let g = "";
  for (const t of ticks) g += `<line class="cc-grid${t === 0 ? " zero" : ""}" x1="${L}" x2="${W - R}" y1="${fx(y(t))}" y2="${fx(y(t))}"/><text class="cc-yl${t === 0 ? " zero" : ""}" x="${L - 6}" y="${fx(y(t) + 3.5)}">${esc(axisMoney(t))}</text>`;
  const dt = dateTicks(ds, range);
  let lastR = -Infinity; // skip a date label that would overlap the previous one (narrow phones, 1-year range)
  for (const t of dt) {
    const half = t.label.length * 3.1 + 4, px = x(t.i);
    const show = px - half > lastR + 4 && px + half <= W;
    if (show) lastR = px + half;
    g += `<line class="cc-vgrid" x1="${fx(px)}" x2="${fx(px)}" y1="${T}" y2="${H - B}"/>${show ? `<text class="cc-xl" x="${fx(px)}" y="${H - 4}">${esc(t.label)}</text>` : ""}`;
  }
  // flow panel: bars up (in) / down (out) from a middle baseline, own scale.
  const fMid = mainB + gap + flowH / 2, maxF = Math.max(1, ...s.buckets.map((b) => Math.max(b.in, b.out)));
  const step = (W - L - R) / (n - 1), bw = Math.max(1.5, Math.min(14, (s.weekly ? 7 : 1) * step * 0.7));
  let bars = "";
  for (const b of s.buckets) {
    const cx = (x(b.i0) + x(b.i1)) / 2;
    const hIn = (b.in / maxF) * (flowH / 2), hOut = (b.out / maxF) * (flowH / 2);
    if (hIn > 0.2) bars += `<rect class="cc-in" data-b="${b.i0}" x="${fx(cx - bw / 2)}" y="${fx(fMid - hIn)}" width="${fx(bw)}" height="${fx(hIn)}" rx="1"/>`;
    if (hOut > 0.2) bars += `<rect class="cc-out" data-b="${b.i0}" x="${fx(cx - bw / 2)}" y="${fx(fMid)}" width="${fx(bw)}" height="${fx(hOut)}" rx="1"/>`;
  }
  const flowLab = `<text class="cc-yl" x="${L - 6}" y="${fx(fMid - flowH / 2 + 8)}">${esc(axisMoney(maxF))}</text><text class="cc-yl" x="${L - 6}" y="${fx(fMid + 3.5)}">${s.weekly ? "/wk" : "/day"}</text><line class="cc-grid" x1="${L}" x2="${W - R}" y1="${fx(fMid)}" y2="${fx(fMid)}"/>`;
  plot.innerHTML = `<svg class="cc-svg${animate && !reduce() ? " anim" : ""}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <defs><clipPath id="${id}-pos"><rect x="0" y="0" width="${W}" height="${fx(y0)}"/></clipPath><clipPath id="${id}-neg"><rect x="0" y="${fx(y0)}" width="${W}" height="${fx(Math.max(0, mainB - y0 + 1))}"/></clipPath></defs>
    ${g}
    <g class="cc-series"><path class="cc-area" d="${area}" clip-path="url(#${id}-pos)"/><path class="cc-area neg" d="${area}" clip-path="url(#${id}-neg)"/>
    <path class="cc-ln" d="${line}" clip-path="url(#${id}-pos)"/><path class="cc-ln neg" d="${line}" clip-path="url(#${id}-neg)"/></g>
    <line class="cc-zero" x1="${L}" x2="${W - R}" y1="${fx(y0)}" y2="${fx(y0)}"/>
    <g class="cc-bars">${bars}</g>${flowLab}
    <line class="cc-guide" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="cc-dot" r="4.5" cx="0" cy="0" visibility="hidden"/>
  </svg><div class="cc-tip" role="dialog" aria-label="Day details" hidden></div>`;
  if (animate && !reduce()) plot.querySelectorAll(".cc-series, .cc-bars").forEach((g, k) => g.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 450, delay: k * 120, easing: "ease" }));
  return { x, y, n, L, R, W, H, T, B };
}

export function tipHtml(d) {
  const rows = d.items.map((e) => `<li><span>${esc(e.label)}</span><b class="${e.amount >= 0 ? "tone-good" : ""}">${esc(signed(e.amount))}</b></li>`).join("");
  const spread = d.spread > 0.004 ? `<li class="muted"><span>Takeout, extras &amp; groceries (spread daily)</span><b>${esc(signed(-d.spread))}</b></li>` : d.spread < -0.004 ? `<li class="muted"><span>Other adjustments</span><b>${esc(signed(-d.spread))}</b></li>` : "";
  return `<div class="cc-tip-h">${esc(fmtLong(d.date))}</div>${rows || spread ? `<ul>${rows}${spread}</ul>` : `<p class="muted small">No bills or deposits.</p>`}<div class="cc-tip-b"><span>Projected balance</span><b class="${d.balance < 0 ? "tone-bad" : ""}">${esc(cents(d.balance))}</b></div>`;
}

// Hover (mouse), tap (touch/pen) and keyboard day details. Re-draws on resize.
export function wireCashChart(card, s, range) {
  const plot = card.querySelector(".cc-plot");
  if (!plot) return;
  let geo = drawCashChart(plot, s, range), cur = -1, pinned = false;
  const live = card.querySelector("#cc-live");
  const hide = () => {
    cur = -1; pinned = false;
    const tip = plot.querySelector(".cc-tip"); if (tip) { tip.classList.remove("show"); tip.hidden = true; }
    plot.querySelector(".cc-guide")?.setAttribute("visibility", "hidden"); plot.querySelector(".cc-dot")?.setAttribute("visibility", "hidden");
    plot.querySelectorAll(".cc-bars .hl").forEach((r) => r.classList.remove("hl"));
  };
  const show = (i) => {
    if (!geo) return;
    i = Math.max(0, Math.min(geo.n - 1, i)); cur = i;
    const d = s.days[i], px = geo.x(i), py = geo.y(d.balance);
    const gl = plot.querySelector(".cc-guide"), dot = plot.querySelector(".cc-dot"), tip = plot.querySelector(".cc-tip");
    gl.setAttribute("x1", px); gl.setAttribute("x2", px); gl.setAttribute("visibility", "visible");
    dot.setAttribute("cx", px); dot.setAttribute("cy", py); dot.setAttribute("visibility", "visible"); dot.classList.toggle("neg", d.balance < 0);
    plot.querySelectorAll(".cc-bars .hl").forEach((r) => r.classList.remove("hl"));
    const b = s.buckets.find((bk) => i >= bk.i0 && i <= bk.i1); if (b) plot.querySelectorAll(`.cc-bars [data-b="${b.i0}"]`).forEach((r) => r.classList.add("hl"));
    tip.innerHTML = tipHtml(d); tip.hidden = false;
    // Fixed to the viewport so a long day never gets clipped by the card (cards scroll inside on wide screens).
    const pr = plot.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = innerHeight;
    const tw = tip.offsetWidth, th = tip.offsetHeight, ax = pr.left + px, ay = pr.top + py;
    let left = ax + 14; if (left + tw > vw - 8) left = ax - tw - 14; if (left < 8) left = Math.max(8, Math.min(vw - tw - 8, ax - tw / 2));
    let top = Math.max(8, Math.min(ay - th / 2, vh - th - 8));
    if (left <= ax && ax <= left + tw) top = ay - th - 14 >= 8 ? ay - th - 14 : Math.min(vh - th - 8, ay + 14);
    tip.style.left = Math.round(left) + "px"; tip.style.top = Math.round(top) + "px";
    requestAnimationFrame(() => tip.classList.add("show"));
    if (live) live.textContent = `${fmtLong(d.date)}: balance ${cents(d.balance)}${d.items.length ? ", " + d.items.map((e) => e.label + " " + signed(e.amount)).join(", ") : ""}`;
  };
  const idxAt = (ev) => { const r = plot.getBoundingClientRect(); const px = ev.clientX - r.left; return Math.round(((px - geo.L) / (geo.W - geo.L - geo.R)) * (geo.n - 1)); };
  const inPlot = (ev) => { const r = plot.getBoundingClientRect(); const px = ev.clientX - r.left; return px >= geo.L - 6 && !ev.target.closest(".cc-tip"); };
  plot.addEventListener("pointermove", (ev) => { if (ev.pointerType === "mouse" && geo && !pinned && inPlot(ev)) show(idxAt(ev)); });
  plot.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse" && !pinned) hide(); });
  plot.addEventListener("click", (ev) => {
    if (!geo || ev.target.closest(".cc-tip")) return;
    if (!inPlot(ev)) { hide(); return; }
    const i = idxAt(ev);
    if (pinned && i === cur) hide(); else { show(i); pinned = true; }
  });
  plot.addEventListener("keydown", (ev) => {
    if (!geo) return;
    const k = ev.key, step = range === "6m" ? 7 : 1;
    let i = cur < 0 ? 0 : cur;
    if (k === "ArrowRight") i += cur < 0 ? 0 : step; else if (k === "ArrowLeft") i -= cur < 0 ? 0 : step;
    else if (k === "Home") i = 0; else if (k === "End") i = geo.n - 1;
    else if (k === "Escape") { if (cur >= 0) { hide(); ev.stopPropagation(); } return; }
    else return;
    ev.preventDefault(); show(i); pinned = true;
  });
  plot.addEventListener("blur", () => { if (!plot.matches(":hover")) hide(); });
  const onDoc = (ev) => { if (!plot.isConnected) return document.removeEventListener("pointerdown", onDoc, true); if (cur >= 0 && !plot.contains(ev.target)) hide(); };
  document.addEventListener("pointerdown", onDoc, true);
  const onKey = (ev) => { if (!plot.isConnected) return document.removeEventListener("keydown", onKey); if (ev.key === "Escape" && cur >= 0) hide(); };
  document.addEventListener("keydown", onKey);
  const onScroll = (ev) => { if (!plot.isConnected) return removeEventListener("scroll", onScroll, true); if (cur >= 0 && !(ev.target instanceof Element && ev.target.closest?.(".cc-tip"))) hide(); };
  addEventListener("scroll", onScroll, { capture: true, passive: true });
  if (typeof ResizeObserver === "function") {
    let w = plot.clientWidth, h = plot.clientHeight;
    const ro = new ResizeObserver(() => { if (!plot.isConnected) return ro.disconnect(); if (Math.abs(plot.clientWidth - w) < 2 && Math.abs(plot.clientHeight - h) < 2) return; w = plot.clientWidth; h = plot.clientHeight; const keep = cur; geo = drawCashChart(plot, s, range, false); if (keep >= 0) show(keep); });
    ro.observe(plot);
  }
  plot._cc = { show, hide, series: s };
}
