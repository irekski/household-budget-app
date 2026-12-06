// Renders the month-to-month dashboard (Dollarwise-style: one key number, a category ring,
// thin category bars, an expected-income list, a bills calendar with colour-coded dots and a cash-flow card).
import { monthBudget, shiftMonth, monthKeyOf, bucketOf, incomeActuals } from "./month.js";
import { wireLayoutDrag } from "./layoutdrag.js";
import { stripVariant, stripFigures } from "./stripfig.js";
import { holidaysBetween, holidayWork, holidayBank } from "../holidays.js";
import { cashChartCard, chartSeries, wireCashChart, loadRange, saveRange } from "./cashchart.js";
import { leftAfterRent } from "../engine.js";
import { toMs, toIso, DAY_MS, dateLabel, groceryStatus, groceryIgnored, funStatus, eatingOutStatus, shoppingStatus, shiftStatus, isShiftItem, cyclePaydaysAfter, incomeLandsOn, SHIFT_WHO } from "../engine.js";

// Flip to false to ship with the classic two-column Month layout (cashflow-v11 style). Grid = eatout-cap-grid-v12c.
export const ENABLE_MONTH_GRID = true;
// The grid summary strip used to show a "Before <next payday>" cell (lowest chequing from today to
// the day before the next deposit). that slot was replaced with Shopping. The computation
// and classic-layout "Lowest chequing balance before the <date> pay" banner are unchanged.
// Set this true to put the Before-payday cell back in the strip (Shopping stays in Spending trackers).
export const SHOW_BEFORE_PAY_CELL = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (!isFinite(n) ? "–" : (Math.round(n) < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-CA"));
const cents = (n) => (!isFinite(n) ? "–" : (n < -0.004 ? "-$" : "$") + Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const signed = (n) => (n >= 0 ? "+" : "-") + money(Math.abs(n)).replace("-", "");
const d = (iso, y) => (iso ? dateLabel(toMs(iso), y) : "–");
const dow = (iso) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(toMs(iso)).getUTCDay()];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthTitle = (k) => new Date(toMs(k + "-01")).toLocaleString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" });

// Pastel category colours and small line icons (24px viewBox, stroke = currentColor).
const CAT = {
  Housing: ["#3fbf9f", "M3 11l9-7 9 7M5 10v10h14V10"],
  Debts: ["#f3a24f", "M3 6h18v12H3zM3 10h18M7 15h4"],
  Insurance: ["#6f9ef0", "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"],
  "Utilities and phone": ["#f2c94c", "M13 2L4 14h7l-1 8 9-12h-7z"],
  Groceries: ["#7fcf8a", "M3 4h2l2.5 11h11L21 7H6.5M9 20a1 1 0 100-2 1 1 0 000 2zM17 20a1 1 0 100-2 1 1 0 000 2z"],
  Subscriptions: ["#a98bf0", "M4 5h16v11H4zM9 20h6M10 8.5v4l3.5-2z"],
  Taxes: ["#9aa6b8", "M6 2h9l4 4v16H6zM9 11h7M9 15h7M9 7h3"],
  Savings: ["#4fc3d9", "M5 11a7 6 0 0114 0v3l-2 2v3h-3v-2h-4v2H7v-3l-2-2zM15 9h.01"],
  "Takeout and extras": ["#f07f6e", "M6 2v8a2 2 0 004 0V2M8 10v12M17 2c-2 2-2 6 0 8v12"],
  "Eating out": ["#ef8f6a", "M4 10h16v2H4zM7 4h2v6H7zM15 4h2v6h-2zM8 14v6M16 14v6"],
  Shopping: ["#d4a06a", "M6 7h12l-1 13H7L6 7zM9 7V5a3 3 0 016 0v2"],
  Car: ["#c79a6b", "M5 16l1.5-5h11L19 16M4 16h16v3H4zM7 19v2M17 19v2"],
  Business: ["#8f9cf0", "M4 8h16v11H4zM9 8V5h6v3"],
};
const catColor = (c) => (CAT[c] || ["#b4bcc6"])[0];
const icon = (c) => `<span class="cat-ico" style="--cc:${catColor(c)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${(CAT[c] || [0, "M12 12m-4 0a4 4 0 108 0 4 4 0 10-8 0"])[1]}"/></svg></span>`;
const BUCKET = { needs: ["Needs", "#3fbf9f", 50], wants: ["Wants", "#f2c94c", 30], save: ["Debt & savings", "#6f9ef0", 20] };

// Segmented ring: each category is a slice of the month's income (or of the bills, if bills are bigger).
function ring(m) {
  const R = 92, cx = 120, cy = 112, sweep = 250, start = -125, gap = 1.6;
  const rows = Object.entries(m.cat).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]);
  const scale = Math.max(m.totalIn, m.totalOut) || 1;
  const pt = (a) => { const r = ((a - 90) * Math.PI) / 180; return [cx + R * Math.cos(r), cy + R * Math.sin(r)]; };
  const arc = (a0, a1) => { const [x0, y0] = pt(a0), [x1, y1] = pt(a1); return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  let a = start, segs = "";
  for (const [c, v] of rows) {
    const w = (v / scale) * sweep;
    if (w > gap + 0.5) segs += `<path d="${arc(a + gap / 2, a + w - gap / 2)}" stroke="${catColor(c)}"><title>${esc(c)} ${esc(money(v))}</title></path>`;
    a += w;
  }
  const track = `<path d="${arc(start, start + sweep)}" class="ring-track"/>`;
  const over = m.totalOut > m.totalIn;
  return `<svg class="ring" viewBox="0 0 240 200" role="img" aria-label="Bills ${esc(money(m.totalOut))} of ${esc(money(m.totalIn))} coming in">
    ${track}<g class="ring-segs">${segs}</g>
    <text x="120" y="86" class="ring-k">${over ? "Short this month" : "Left this month"}</text>
    <text x="120" y="124" class="ring-v ${over ? "bad" : ""}">${esc(signed(m.left))}</text>
    <text x="120" y="148" class="ring-s">${esc(money(m.totalOut))} out of ${esc(money(m.totalIn))} in</text>
  </svg>`;
}

function entryLine(e, today) {
  const past = today && e.date < today;
  return `<li class="bill ${past ? "past" : ""} ${e.kind === "in" ? "in" : ""}">
    <span class="day"><b>${esc(String(Number(e.date.slice(8))))}</b><i>${esc(dow(e.date))}</i></span>
    ${e.kind === "in" ? `<span class="cat-ico in-ico"><svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg></span>` : icon(e.cat)}
    <span class="bill-name">${esc(e.label)}<small>${esc(e.kind === "in" ? "Deposit" : e.cat)}${past ? " · paid" : e.date === today ? " · today" : ""}</small></span>
    <span class="bill-amt">${e.kind === "in" ? "+" : ""}${esc(cents(e.kind === "in" ? e.amount : -e.amount))}</span></li>`;
}

function cashFlow(m, sim) {
  const days = sim.days.filter((x) => x.date >= m.first && x.date <= m.last);
  const W = 320, H = 92, pad = 4;
  let chart = "";
  if (days.length > 1) {
    const vals = days.map((x) => x.balance), lo = Math.min(0, ...vals), hi = Math.max(1, ...vals);
    const x = (i) => pad + (i / (days.length - 1)) * (W - 2 * pad), y = (v) => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * pad);
    const line = days.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.balance).toFixed(1)).join("");
    const zero = lo < 0 ? `<line x1="0" x2="${W}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="zero"/>` : "";
    chart = `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chequing balance through ${esc(monthTitle(m.key))}">${zero}<path d="${line}L${x(days.length - 1)} ${H}L${x(0)} ${H}Z" class="area"/><path d="${line}" class="ln"/></svg>`;
  }
  const lowD = days.reduce((a, b) => (b.balance < a.balance ? b : a), days[0] || { balance: NaN });
  const max = Math.max(m.totalIn, m.totalOut, 1);
  return `<section class="card cf" data-card="cashflow"><div class="card-head"><h2>Cash flow</h2><span class="muted small">${esc(monthTitle(m.key))} · full month</span></div>
    <div class="cf-big ${m.left < 0 ? "tone-bad" : "tone-good"}">${esc(signed(m.left))}</div>
    <div class="cf-bars"><div><span>In</span><div class="hbar"><i class="in" style="width:${((m.totalIn / max) * 100).toFixed(1)}%"></i></div><b>${esc(money(m.totalIn))}</b></div>
      <div><span>Out</span><div class="hbar"><i class="out" style="width:${((m.totalOut / max) * 100).toFixed(1)}%"></i></div><b>${esc(money(m.totalOut))}</b></div></div>
    ${m.start >= m.first && m.start <= m.last && m.receivedIn > 0.5 ? `<p class="muted small cf-note">In includes ${esc(money(m.receivedIn))} already received by ${esc(d(m.start))}; Out includes bills already paid.</p>` : ""}
    ${days.length ? `${chart}<div class="cf-foot"><span>Chequing ${esc(d(days[0].date))}: <b>${esc(money(days[0].balance))}</b></span><span>Lowest: <b class="${lowD.balance < 0 ? "tone-bad" : ""}">${esc(money(lowD.balance))}</b> ${esc(d(lowD.date))}</span><span>${esc(d(days[days.length - 1].date))}: <b class="${days[days.length - 1].balance < 0 ? "tone-bad" : ""}">${esc(money(days[days.length - 1].balance))}</b></span></div>` : `<p class="muted small">No balance yet for this month (it's before the bank balance date).</p>`}
    <div class="quick-acts"><button type="button" class="btn small" data-qa="balance">Update chequing</button><button type="button" class="btn small" data-qa="spend">Log a spend</button></div>
  </section>`;
}

// Bills calendar: a month grid with colour-coded dots (category colours; paydays get a green pill).
const PAY_COLOR = "#16a34a";
const longDay = (iso) => new Date(toMs(iso)).toLocaleString("en-CA", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
const shortDay = (iso) => new Date(toMs(iso)).toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const byDate = (m) => { const o = {}; for (const e of m.entries) (o[e.date] = o[e.date] || []).push(e); return o; };
const sortDay = (list) => [...list].sort((a, b) => (a.kind === b.kind ? Math.abs(b.amount) - Math.abs(a.amount) : a.kind === "in" ? -1 : 1));
const sums = (list) => ({ inn: list.filter((e) => e.kind === "in").reduce((s, e) => s + e.amount, 0), out: list.filter((e) => e.kind === "out").reduce((s, e) => s - e.amount, 0) });

export function defaultCalDay(m, today, prev) {
  if (prev && prev >= m.first && prev <= m.last) return prev;
  const dates = [...new Set(m.entries.map((e) => e.date))].sort();
  if (today >= m.first && today <= m.last) return dates.includes(today) ? today : dates.find((x) => x > today) || today;
  return dates[0] || m.first;
}

function dayLabel(iso, list, today, hols = []) {
  const { inn, out } = sums(list);
  const n = list.length;
  const parts = [shortDay(iso), ...hols.map((h) => `${h.name} (${h.kind === "stat" ? "Ontario stat holiday" : h.kind === "civic" ? "Civic Holiday" : "federal holiday"}, ${h.bankClosed ? "banks closed" : "banks open"})`), n ? `${n} item${n === 1 ? "" : "s"}` : "nothing due"];
  if (inn > 0.004) parts.push(`${money(inn)} in`);
  if (out > 0.004) parts.push(`${money(out)} out`);
  if (iso === today) parts.push("today"); else if (iso < today) parts.push("past");
  return parts.join(", ");
}

function calDots(list) {
  const pay = list.some((e) => e.kind === "in");
  const cols = [...new Set(sortDay(list).filter((e) => e.kind === "out").map((e) => catColor(e.cat)))];
  const shown = cols.slice(0, pay ? 2 : 3); // one line, so "+N" never spills under the square
  return `<span class="cal-dots" aria-hidden="true">${pay ? `<i class="dot pay" style="background:${PAY_COLOR}"></i>` : ""}${shown.map((c) => `<i class="dot" style="background:${c}"></i>`).join("")}${cols.length > shown.length ? `<i class="dot-more">+${cols.length - shown.length}</i>` : ""}</span>`;
}

// Busy days (e.g. the 20th: pay and six bills) show the first few rows and fold the rest.
const KEY_OPEN = { v: false }; // colour-key popover stays open across re-renders until closed
export const DAY_COLLAPSE_AT = 5, DAY_SHOW = 4;
const DAY_OPEN = new Set(); // days whose folded rows are expanded (kept across re-renders and refreshes)
// Holiday rows for the day details and the Key: name, whether people are off work, whether banks are open.
const holNote = (hols) => hols.length ? `<ul class="cal-hols">${hols.map((h) => `<li class="hol-${h.kind}${h.bankClosed ? " bank-closed" : ""}"><i class="hol-mark" aria-hidden="true"></i><span><b>${esc(h.name)}</b><small>${esc(holidayWork(h))} · ${esc(holidayBank(h))}</small></span></li>`).join("")}</ul>` : "";
function dayPanel(iso, list, today, hols = []) {
  const items = sortDay(list || []);
  const { inn, out } = sums(items);
  const status = (e) => (iso < today ? (e.kind === "in" ? "Received" : "Paid") : iso === today ? "Today" : "Upcoming");
  const st = (e) => status(e).toLowerCase();
  const row = (e) => `<li class="ci ${e.kind === "in" ? "in" : ""} ${iso < today ? "past" : ""} ${e.shift ? "shift-edit" : ""}"${e.shift && e.id ? ` data-shift="${esc(e.id)}" tabindex="0" role="button" aria-label="Edit or delete this shift (${esc(e.label)})"` : ""}>
        ${e.kind === "in" ? `<span class="cat-ico in-ico" style="--cc:${PAY_COLOR}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></span>` : icon(e.cat)}
        <span class="bill-name">${esc(e.label)}<small>${esc(e.kind === "in" ? (e.shift ? SHIFT_WHO + "'s picked-up shift pay" : "Payday / deposit") : e.cat)}${e.due ? ` · <span class="moved">due ${esc(shortDay(e.due))}, comes out the next business day</span>` : ""}</small></span>
        <span class="ci-r"><span class="bill-amt">${e.kind === "in" ? "+" : ""}${esc(cents(e.kind === "in" ? e.amount : -e.amount))}</span><span class="st st-${st(e)}">${esc(status(e))}</span></span></li>`;
  const fold = items.length > DAY_COLLAPSE_AT;
  const first = fold ? items.slice(0, DAY_SHOW) : items, rest = fold ? items.slice(DAY_SHOW) : [];
  const restOut = rest.filter((e) => e.kind !== "in").reduce((a, e) => a + Math.abs(e.amount), 0);
  const restIn = rest.filter((e) => e.kind === "in").reduce((a, e) => a + e.amount, 0);
  const restSum = [restIn > 0.004 ? "+" + cents(restIn) : "", restOut > 0.004 ? cents(restOut) + " out" : ""].filter(Boolean).join(" · ");
  return `<div class="cal-day-head"><h3>${esc(longDay(iso))}${iso === today ? ' <span class="chip">Today</span>' : ""}</h3>
      <span class="muted small">${items.length ? `${inn > 0.004 ? `<b class="tone-good">+${esc(cents(inn))}</b> in · ` : ""}${esc(cents(out))} out` : ""}</span></div>
    ${holNote(hols)}
    ${items.length ? `<ul class="cal-items">${first.map(row).join("")}</ul>${fold ? `<details class="ci-more" data-day="${iso}" ${DAY_OPEN.has(iso) ? "open" : ""}><summary><span class="more-l">Show ${rest.length} more${restSum ? ` · ${esc(restSum)}` : ""}</span><span class="less-l">Show less</span></summary><ul class="cal-items">${rest.map(row).join("")}</ul></details>` : ""}`
      : `<p class="muted small cal-empty">Nothing planned on this day.</p>`}`;
}

function calendar(m, today, isNow, sel) {
  const map = byDate(m), hol = holidaysBetween(m.first, m.last);
  const lead = new Date(toMs(m.first)).getUTCDay();
  const n = Math.round((toMs(m.last) - toMs(m.first)) / DAY_MS) + 1;
  let cells = "";
  for (let i = 0; i < lead; i++) cells += `<span class="cal-pad" aria-hidden="true"></span>`;
  for (let k = 0; k < n; k++) {
    const iso = toIso(toMs(m.first) + k * DAY_MS), list = map[iso] || [];
    const cls = ["cal-d", iso === today ? "today" : "", iso < today ? "past" : "", iso === sel ? "sel" : "", list.some((e) => e.kind === "in") ? "payday" : "", list.length ? "has" : "", hol[iso] ? "hol" : ""].filter(Boolean).join(" ");
    const hl = hol[iso] || [];
    cells += `<button type="button" class="${cls}" data-date="${iso}" aria-pressed="${iso === sel}" tabindex="${iso === sel ? 0 : -1}" aria-label="${esc(dayLabel(iso, list, today, hl))}"${hl.length ? ` title="${esc(hl.map((h) => `${h.name}: ${h.bankClosed ? "banks closed" : "banks open"}`).join("; "))}"` : ""}><span class="cal-n">${k + 1}</span>${hl.length ? `<i class="cal-hol${hl.some((h) => h.bankClosed && !h.weekend) ? " bank" : ""}" aria-hidden="true"></i>` : ""}${list.length ? calDots(list) : ""}</button>`;
  }
  const out = m.entries.filter((e) => e.kind === "out");
  const paid = isNow ? out.filter((e) => e.date < today) : [];
  const toCome = isNow ? out.filter((e) => e.date >= today) : out;
  const total = (l) => money(l.reduce((s, e) => s - e.amount, 0));
  const usedCats = [...new Set(out.map((e) => e.cat))].sort((a, b) => (m.cat[b] || 0) - (m.cat[a] || 0));
  return `<section class="card cal-card" data-card="calendar"><div class="card-head"><h2>Bills calendar</h2><span class="cal-head-r"><span class="muted small">${isNow ? `${toCome.length} to come · ${esc(total(toCome))}` : `${out.length} bills · ${esc(total(out))}`}</span><button type="button" class="key-btn${KEY_OPEN.v ? " on" : ""}" data-legend-btn aria-expanded="${KEY_OPEN.v}" aria-controls="cal-key" title="Colour key"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>Key</span></button></span></div>
    <div class="key-pop${KEY_OPEN.v ? " show" : ""}" id="cal-key" role="dialog" aria-label="Calendar colour key"${KEY_OPEN.v ? "" : " hidden"}><div class="cal-legend"><span><i class="dot pay" style="background:${PAY_COLOR}"></i>Payday / deposit</span>${usedCats.map((c) => `<span><i class="dot" style="background:${catColor(c)}"></i>${esc(c)}</span>`).join("")}<span><i class="hol-key" aria-hidden="true"></i>Holiday</span></div><p class="muted small key-note">Dots on a day are its bills, coloured by category. Tap a day for the list. Bills due on a weekend or bank holiday come out the next business day; pay lands the business day before.</p>${Object.keys(hol).length ? `<div class="key-hols"><p class="small key-hols-h">Holidays this month</p>${holNote(Object.entries(hol).flatMap(([dt, hs]) => hs.map((h) => ({ ...h, name: `${shortDay(dt)}: ${h.name}` }))))}</div>` : ""}</div>
    <div class="cal-week" aria-hidden="true">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => `<span>${x}</span>`).join("")}</div>
    <div class="cal-grid" role="group" aria-label="${esc(monthTitle(m.key))}. Use the arrow keys to move between days." id="cal-grid">${cells}</div>
    <div class="cal-panel" id="cal-day" aria-live="polite">${dayPanel(sel, map[sel], today, hol[sel] || [])}</div>
    ${isNow && paid.length ? `<p class="muted small cal-foot">Paid so far this month: ${paid.length} · ${esc(total(paid))} (dimmed days). Takeout and extras are spread over the month, so they aren't on a date.</p>` : `<p class="muted small cal-foot">Takeout and extras are spread over the month, so they aren't on a date.</p>`}
  </section>`;
}

function wireCalendar(el, m, today, state) {
  const grid = el.querySelector("#cal-grid"); if (!grid) return;
  const map = byDate(m), panel = el.querySelector("#cal-day"), hol = holidaysBetween(m.first, m.last);
  const btns = [...grid.querySelectorAll(".cal-d")];
  const select = (b, focus) => {
    for (const x of btns) { const on = x === b; x.classList.toggle("sel", on); x.setAttribute("aria-pressed", String(on)); x.tabIndex = on ? 0 : -1; }
    state.calSel = b.dataset.date;
    panel.innerHTML = dayPanel(b.dataset.date, map[b.dataset.date], today, hol[b.dataset.date] || []);
    if (focus) b.focus();
  };
  grid.addEventListener("click", (ev) => {
    const b = ev.target.closest(".cal-d"); if (!b) return;
    select(b, false);
    // On phones, bring the day's items up if they're below the fold (keeps the tapped row of the calendar in view).
    if (window.matchMedia("(max-width: 640px)").matches) {
      const r = panel.getBoundingClientRect();
      if (r.top > innerHeight * 0.62) scrollBy({ top: r.top - innerHeight * 0.4, behavior: "smooth" });
    }
  });
  grid.addEventListener("keydown", (ev) => {
    const i = btns.indexOf(document.activeElement); if (i < 0) return;
    const dow = new Date(toMs(btns[i].dataset.date)).getUTCDay();
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -dow, End: 6 - dow }[ev.key];
    if (step === undefined) return;
    ev.preventDefault();
    select(btns[Math.max(0, Math.min(btns.length - 1, i + step))], true);
  });
}

// Expected income: each deposit date in the month with whose pay it is and the amount (no bill deductions).
const nth = (n) => (n % 100 >= 11 && n % 100 <= 13 ? n + "th" : n + (["th", "st", "nd", "rd"][n % 10] || "th"));
function scheduleText(it) {
  const s = it?.schedule || {};
  if (s.type === "biweekly") return "Every 2 weeks";
  if (s.type === "weekly") return "Weekly";
  if (s.type === "monthly") return (s.days || []).length > 1 ? `Twice a month (${s.days.map(nth).join(" & ")})` : `Monthly (${nth((s.days || [])[0])})`;
  if (s.type === "once") return "One-time";
  return "";
}
const shiftText = (it) => (isShiftItem(it) ? `Picked-up shift${it.shiftDate ? " · worked " + d(it.shiftDate) : ""}${it.hours ? " · " + it.hours + " h" : ""}${incomeLandsOn(it.schedule.date) !== it.schedule.date ? " · due " + d(it.schedule.date) : ""}` : "");
function incomeList(m, items, today) {
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const { rows, totals: t } = incomeActuals(m, items, today);
  const mon = monthTitle(m.key).split(" ")[0];
  const sd = (iso) => `${MONTHS_SHORT[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;
  const diffCell = (v) => v === null ? `<span class="ea-diff muted">\u2014</span>` : `<span class="ea-diff ${Math.abs(v) < 0.005 ? "muted" : v > 0 ? "tone-good" : "tone-bad"}">${Math.abs(v) < 0.005 ? "$0.00" : (v > 0 ? "+" : "\u2212") + esc(cents(Math.abs(v)))}</span>`;
  const row = (r) => {
    const sh = isShiftItem(byId[r.id]);
    const act = r.actual
      ? `<span class="ea-act"><b>${esc(cents(r.actual.amount))}</b><small>${esc(sd(r.actual.date))}${r.actual.auto ? " \u00b7 logged" : ""}</small></span>`
      : r.inBalance ? `<span class="ea-act"><i class="ea-pend" title="Dated before the ${esc(d(m.start))} balance update, so it's already in your balance. Record the amount to compare.">Not recorded</i></span>`
      : `<span class="ea-act"><i class="ea-pend ${r.late ? "late" : ""}">Pending${r.late ? " \u00b7 late" : ""}</i></span>`;
    const hook = sh ? ` data-shift="${esc(r.id)}" tabindex="0" role="button" aria-label="Edit or delete this shift (${esc(r.label)})"`
      : !r.oneoff && byId[r.id]?.group === "income" ? ` data-rec="${esc(r.id)}" data-for="${esc(r.expectedDate)}" tabindex="0" role="button" aria-label="${esc(r.label)}, expected ${esc(sd(r.expectedDate))}: ${r.actual ? "edit the received amount" : "record what came in"}"` : "";
    return `<li class="ea-row ${r.actual ? "got" : "pend"} ${r.late ? "late" : ""} ${sh ? "shift-edit" : ""} ${r.expectedDate === today ? "is-today" : ""}"${hook}>
      <span class="ea-name">${esc(r.label)}${r.orphan ? ' <small class="muted">(not on the schedule)</small>' : ""}</span>
      <span class="ea-exp">${r.expected === null ? '<span class="muted">\u2014</span>' : `<b>${esc(cents(r.expected))}</b><small>${esc(sd(r.expectedDate))} ${esc(dow(r.expectedDate))}</small>`}</span>
      ${act}${diffCell(r.diff)}</li>`;
  };
  const head = `<li class="ea-row ea-head" aria-hidden="true"><span>Income</span><span>Expected</span><span>Actual</span><span>Diff</span></li>`;
  const total = `<li class="ea-row ea-total"><span class="ea-name">Total ${esc(mon)}</span><span class="ea-exp"><b>${esc(cents(t.expected))}</b><small>${rows.length} expected</small></span><span class="ea-act"><b>${esc(cents(t.actual))}</b><small>${t.receivedCount} in${t.pendingCount ? ` \u00b7 ${esc(money(t.pending))} pending` : ""}</small></span>${diffCell(t.receivedCount ? t.diff : null)}</li>`;
  return `<section class="card inc-card ea-card" data-card="income"><div class="card-head"><h2>Expected income</h2><span class="muted small">${t.receivedCount} of ${rows.length} in${t.pendingCount ? ` \u00b7 ${t.pendingCount} pending` : ""}</span></div>
    ${rows.length ? `<ul class="ea-list" aria-label="Expected versus actual income">${head}${rows.map(row).join("")}${total}</ul>
    <p class="muted small ea-note">Diff compares what came in with what was expected, for deposits already in. Tap a line to record what actually landed. It's a record only: the forecast still follows the schedule and your balances.</p>` : '<p class="empty">No income expected this month.</p>'}
  </section>`;
}
// Record / correct / clear what an income actually paid (same endpoint as `budget received`).
function openReceivedSheet(state, id, forDate) {
  const it = state.data.items.find((x) => x.id === id); if (!it) return;
  const rec = it.actuals?.[forDate];
  const today = state.data.today || toIso(Date.now());
  const f = document.querySelector("#sheet-form"), dlg = document.querySelector("#sheet");
  f.innerHTML = `<h2>${esc(it.label)}</h2>
    <p class="muted small" style="margin:0">Expected ${esc(cents(Number(it.amount)))} on ${esc(d(forDate))}.</p>
    <div><label for="rec-amt">Amount that came in</label><div class="gro-row"><span class="gro-dollar">$</span><input id="rec-amt" inputmode="decimal" autocomplete="off" value="${rec ? rec.amount : it.amount}"></div></div>
    <div><label for="rec-date">Date it landed</label><input id="rec-date" type="date" value="${rec?.date || (forDate < today ? forDate : today)}"></div>
    <p class="error" id="rec-err" role="alert" hidden></p>
    <div class="sheet-actions">${rec ? `<button type="button" class="btn danger" id="rec-clear">Clear</button>` : ""}<span class="spacer"></span><button type="button" class="btn" id="rec-cancel">Cancel</button><button type="submit" class="btn primary">Save</button></div>`;
  const err = f.querySelector("#rec-err"), amt = f.querySelector("#rec-amt");
  const fail = (e) => { err.textContent = e.message || String(e); err.hidden = false; };
  f.querySelector("#rec-cancel").onclick = () => dlg.close();
  const clr = f.querySelector("#rec-clear");
  if (clr) clr.onclick = async () => { try { await state._api(`/api/income/${encodeURIComponent(id)}/received?for=${forDate}`, { method: "DELETE" }); dlg.close(); await state._load(); state._toast("Cleared, shows as Pending", true); } catch (e) { fail(e); } };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = Number(String(amt.value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(v) || v < 0) return fail(new Error("Enter the amount that came in."));
    try {
      await state._api(`/api/income/${encodeURIComponent(id)}/received`, { method: "POST", body: JSON.stringify({ amount: v, date: f.querySelector("#rec-date").value || undefined, for: forDate }) });
      dlg.close(); await state._load(); state._toast("Saved what came in", true);
    } catch (e) { fail(e); }
  };
  dlg.showModal();
  setTimeout(() => { amt.focus(); amt.select?.(); }, 50);
}
function wireIncomeActuals(el, state) {
  if (el._incAct) return; el._incAct = true;
  const go = (ev) => { const r = ev.target.closest("[data-rec]"); if (!r || r.closest(".mgrid.editing")) return; ev.preventDefault(); openReceivedSheet(state, r.dataset.rec, r.dataset.for); };
  el.addEventListener("click", go);
  el.addEventListener("keydown", (ev) => { if ((ev.key === "Enter" || ev.key === " ") && ev.target.closest?.("[data-rec]")) go(ev); });
}

// Groceries: spent so far (spend entries with category Groceries) against one monthly cap the owner can edit.
const perText = (it) => { const s = it.schedule || {}; return s.type === "weekly" ? "/wk" : s.type === "biweekly" ? "/2 wks" : s.type === "monthly" ? "/mo" : ""; };
function groStores(g) {
  const st = g.stores || [];
  if (!st.length) return "";
  const top = st[0].amount || 1;
  return `<div class="gro-stores" aria-label="Spent by store"><h3 class="gro-sub">By store</h3><ul>${st.map((x) => `<li><span class="gro-sn">${esc(x.store)}${x.count > 1 ? ` <i class="muted">×${x.count}</i>` : ""}</span><span class="gro-sb" aria-hidden="true"><i style="width:${Math.max(3, (x.amount / top) * 100).toFixed(1)}%"></i></span><b>${esc(cents(x.amount))}</b></li>`).join("")}</ul></div>`;
}
function groceryCard(m, plan, today, editing) {
  const g = groceryStatus(m.inp.lines, m.inp.plan, m.key, today);
  const mon = monthTitle(m.key).split(" ")[0];
  const when = g.state === "past" ? `${mon} · final` : g.state === "future" ? `${mon} · not started` : `${g.daysLeft} day${g.daysLeft === 1 ? "" : "s"} left`;
  const pencil = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>`;
  const form = `<form class="gro-form" id="gro-form" ${editing ? "" : "hidden"}>
      <label for="gro-input">Monthly grocery cap</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="gro-input" name="cap" inputmode="decimal" autocomplete="off" value="${g.cap ?? ""}" placeholder="250" aria-describedby="gro-help">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="gro-cancel">Cancel</button></div>
      <p class="muted small" id="gro-help">Same cap every month. ${g.cap !== null ? `<button type="button" class="linkish" id="gro-clear">Remove the cap</button>` : ""}</p>
      <p class="error" id="gro-err" role="alert" hidden></p></form>`;
  if (g.cap === null) {
    return `<section class="card gro-card gro-none" id="gro-card" data-card="groceries"><div class="card-head"><h2>Groceries</h2><span class="muted small">${esc(when)}</span></div>
      <p class="muted small">No monthly cap yet. Set one to track grocery spending against it; the forecast then uses the cap instead of the dated grocery items.</p>
      ${g.spent > 0 ? `<p class="gro-spent-only"><b>${esc(cents(g.spent))}</b> spent in ${esc(mon)}</p>` : ""}${groStores(g)}
      <button type="button" class="btn small" id="gro-edit" ${editing ? "hidden" : ""}>Set a monthly cap</button>${form}</section>`;
  }
  const pct = Math.min(100, (g.spent / g.cap) * 100);
  const big = g.level === "over" ? `<b>${esc(cents(g.over))}</b><span>over the ${esc(money(g.cap))} cap</span>` : `<b>${esc(cents(g.remaining))}</b><span>${g.state === "past" ? "left unspent" : "left"} of ${esc(money(g.cap))}</span>`;
  const status = g.level === "over" ? "Over the cap" : g.level === "near" ? "Close to the cap" : "Under the cap";
  const rows = g.entries.slice(-6).reverse();
  const ignored = groceryIgnored(m.inp.lines);
  const run = Number(plan?.grocery) > 0 ? [`Grocery run ${money(Number(plan.grocery))} every ${Number(plan.groceryEvery) || 61} days`] : [];
  const skip = [...ignored.map((i) => `${i.label} ${cents(i.amount)}${perText(i)}`), ...run];
  const forecast = g.state === "past" ? "" : g.remaining > 0 ? `The forecast spreads the ${esc(cents(g.remaining))} left evenly over ${g.state === "future" ? "the month" : "the days left (about " + esc(cents(g.perDayLeft)) + " a day)"}.` : "Nothing more is set aside this month; new grocery spends still count.";
  return `<section class="card gro-card gro-${g.level}" id="gro-card" data-card="groceries"><div class="card-head"><h2>Groceries</h2><span class="muted small">${esc(when)}</span></div>
    <div class="gro-top"><div class="gro-big" aria-live="polite">${big}</div>
      <button type="button" class="gro-cap" id="gro-edit" ${editing ? "hidden" : ""} aria-label="Change the monthly grocery cap (now ${esc(cents(g.cap))})">Cap ${esc(money(g.cap))} ${pencil}</button></div>
    ${form}
    <div class="gro-bar" role="progressbar" aria-label="Groceries: ${esc(cents(g.spent))} spent of ${esc(cents(g.cap))}. ${status}." aria-valuemin="0" aria-valuemax="${g.cap}" aria-valuenow="${Math.min(g.spent, g.cap)}"><i style="width:${pct.toFixed(1)}%"></i></div>
    <div class="gro-meta"><span><b>${esc(cents(g.spent))}</b> spent</span><span class="gro-status">${esc(status)}</span></div>
    ${groStores(g)}
    ${rows.length ? `<ul class="gro-list">${rows.map((e) => `<li><span class="gro-d">${esc(d(e.date))}</span><span class="gro-l">${esc(e.label)}</span><b>${esc(cents(e.amount))}</b></li>`).join("")}</ul>${g.entries.length > rows.length ? `<p class="muted small">+ ${g.entries.length - rows.length} earlier</p>` : ""}` : `<p class="muted small">No grocery spends logged in ${esc(mon)} yet. Log one with the category Groceries.</p>`}
    <p class="muted small gro-foot">${forecast}${skip.length ? ` While the cap is on, the forecast leaves out: ${esc(skip.join(", "))}.` : ""}</p>
  </section>`;
}
function wireGroceries(el, state) {
  const form = el.querySelector("#gro-form"); if (!form) return;
  const edit = el.querySelector("#gro-edit"), input = el.querySelector("#gro-input"), err = el.querySelector("#gro-err");
  const open = (on) => { state.groEditing = on; form.hidden = !on; if (edit) edit.hidden = on; if (err) err.hidden = true; if (on && input) { input.focus(); input.select(); } else edit?.focus(); };
  edit?.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); open(true); });
  el.querySelector("#gro-cancel")?.addEventListener("click", () => open(false));
  form.addEventListener("keydown", (ev) => { if (ev.key === "Escape") open(false); });
  el.querySelector("#gro-clear")?.addEventListener("click", () => { state.groEditing = false; state.setGroceryCap(null); });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const v = Number(String(input.value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(v) || v < 1 || v > 10000) { err.textContent = "Enter an amount from $1 to $10,000."; err.hidden = false; input.focus(); return; }
    state.groEditing = false;
    state.setGroceryCap(Math.round(v * 100) / 100);
  });
}

// Fun money envelope: tracking only. Spends logged with the category "Fun money" are already in the bank
// balance, so they never touch the forecast; this card just totals them against an optional monthly budget.
function funCard(items, cap, key, today, editing) {
  const g = funStatus(items, cap, key, today);
  const mon = monthTitle(key).split(" ")[0];
  const when = g.state === "past" ? `${mon} · final` : g.state === "future" ? `${mon} · not started` : `${mon} so far`;
  const pencil = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>`;
  const form = `<form class="gro-form" id="fun-form" ${editing ? "" : "hidden"}>
      <label for="fun-input">Monthly Fun money budget</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="fun-input" name="cap" inputmode="decimal" autocomplete="off" value="${g.cap ?? ""}" placeholder="100" aria-describedby="fun-help">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="fun-cancel">Cancel</button></div>
      <p class="muted small" id="fun-help">Same every month. Tracking only — doesn't change the forecast. ${g.cap !== null ? `<button type="button" class="linkish" id="fun-clear">Remove the budget</button>` : ""}</p>
      <p class="error" id="fun-err" role="alert" hidden></p></form>`;
  let capBlock = "";
  if (g.cap !== null) {
    const pct = Math.min(100, (g.spent / g.cap) * 100);
    const status = g.level === "over" ? `Over budget by ${cents(g.over)}` : g.level === "near" ? `Close to the budget · ${cents(g.remaining)} left` : `${cents(g.remaining)} left`;
    capBlock = `<div class="gro-bar" role="progressbar" aria-label="Fun money: ${esc(cents(g.spent))} of ${esc(cents(g.cap))} budget. ${esc(status)}." aria-valuemin="0" aria-valuemax="${g.cap}" aria-valuenow="${Math.min(g.spent, g.cap)}"><i style="width:${pct.toFixed(1)}%"></i></div>
    <div class="gro-meta"><span><b>${esc(cents(g.spent))}</b> of ${esc(money(g.cap))} budget</span><span class="gro-status">${esc(status)}</span></div>`;
  }
  const rows = g.entries.slice(-8).reverse();
  const list = rows.length ? `<ul class="gro-list fun-list">${rows.map((e) => `<li><span class="gro-d">${esc(d(e.date))}</span><span class="gro-l">${esc(e.label)}</span><b>-${esc(cents(e.amount))}</b></li>`).join("")}</ul>${g.entries.length > rows.length ? `<p class="muted small">+ ${g.entries.length - rows.length} earlier</p>` : ""}` : `<p class="muted small">Nothing logged in ${esc(mon)}. Log a spend with the category Fun money.</p>`;
  return `<section class="card gro-card fun-card gro-${g.level}" id="fun-card" data-card="fun"><div class="card-head"><h2>Fun money</h2><span class="muted small">${esc(when)}</span></div>
    <div class="gro-top"><div class="gro-big" aria-live="polite"><b>${esc(cents(g.spent))}</b><span>${g.cap !== null ? `of ${esc(money(g.cap))} budget` : `spent in ${esc(mon)}`}</span></div>
      <button type="button" class="gro-cap" id="fun-edit" ${editing ? "hidden" : ""} aria-label="${g.cap !== null ? `Change the monthly Fun money budget (now ${esc(cents(g.cap))})` : "Set a monthly Fun money budget"}">${g.cap !== null ? `Budget ${esc(money(g.cap))}` : "Set budget"} ${pencil}</button></div>
    ${form}${capBlock}${list}
    <p class="muted small gro-foot">Tracking only: these are already in the bank balance, so the forecast leaves them out.</p>
  </section>`;
}
function wireFun(el, state) {
  const form = el.querySelector("#fun-form"); if (!form) return;
  const edit = el.querySelector("#fun-edit"), input = el.querySelector("#fun-input"), err = el.querySelector("#fun-err");
  const open = (on) => { state.funEditing = on; form.hidden = !on; if (edit) edit.hidden = on; if (err) err.hidden = true; if (on && input) { input.focus(); input.select(); } else edit?.focus(); };
  edit?.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); open(true); });
  el.querySelector("#fun-cancel")?.addEventListener("click", () => open(false));
  form.addEventListener("keydown", (ev) => { if (ev.key === "Escape") open(false); });
  el.querySelector("#fun-clear")?.addEventListener("click", () => { state.funEditing = false; state.setFunCap(null); });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const v = Number(String(input.value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(v) || v < 1 || v > 10000) { err.textContent = "Enter an amount from $1 to $10,000."; err.hidden = false; input.focus(); return; }
    state.funEditing = false;
    state.setFunCap(Math.round(v * 100) / 100);
  });
}

// Eating out log: one-off spends with category "Eating out". Still counts in the forecast (not tracking-only).
// Optional display-only monthly cap (settings eatingOutCap) — UI like Groceries; does NOT change the forecast.
// Place = the spend's "what" text (label); known apps/restaurants group when the label starts with them.
function eoPlaces(g) {
  const st = g.places || [];
  if (!st.length) return "";
  const top = st[0].amount || 1;
  return `<div class="gro-stores eo-places" aria-label="Spent by place"><h3 class="gro-sub">By place</h3><ul>${st.map((x) => `<li><span class="gro-sn">${esc(x.place)}${x.count > 1 ? ` <i class="muted">×${x.count}</i>` : ""}</span><span class="gro-sb" aria-hidden="true"><i style="width:${Math.max(3, (x.amount / top) * 100).toFixed(1)}%"></i></span><b>${esc(cents(x.amount))}</b></li>`).join("")}</ul></div>`;
}
function eatingOutCard(items, cap, key, today, editing) {
  const g = eatingOutStatus(items, cap, key, today);
  const mon = monthTitle(key).split(" ")[0];
  const when = g.state === "past" ? `${mon} · final` : g.state === "future" ? `${mon} · not started` : `${g.daysLeft} day${g.daysLeft === 1 ? "" : "s"} left`;
  const pencil = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>`;
  const form = `<form class="gro-form" id="eo-form" ${editing ? "" : "hidden"}>
      <label for="eo-input">Monthly Eating out cap</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="eo-input" name="cap" inputmode="decimal" autocomplete="off" value="${g.cap ?? ""}" placeholder="150" aria-describedby="eo-help">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="eo-cancel">Cancel</button></div>
      <p class="muted small" id="eo-help">Same cap every month. Display only — the forecast still counts every Eating out spend. ${g.cap !== null ? `<button type="button" class="linkish" id="eo-clear">Remove the cap</button>` : ""}</p>
      <p class="error" id="eo-err" role="alert" hidden></p></form>`;
  const rows = g.entries.slice(-8).reverse();
  const list = rows.length
    ? `<ul class="gro-list">${rows.map((e) => `<li><span class="gro-d">${esc(d(e.date))}</span><span class="gro-l">${esc(e.label)}</span><b>${esc(cents(e.amount))}</b></li>`).join("")}</ul>${g.entries.length > rows.length ? `<p class="muted small">+ ${g.entries.length - rows.length} earlier</p>` : ""}`
    : `<p class="muted small">No eating-out spends logged in ${esc(mon)} yet. Log one with the category Eating out.</p>`;
  const foot = `These spends still count in the forecast and Cash flow like any other one-off.`;
  if (g.cap === null) {
    return `<section class="card gro-card eo-card gro-none" id="eo-card" data-card="eating-out"><div class="card-head"><h2>Eating out</h2><span class="muted small">${esc(when)}</span></div>
      <div class="gro-top"><div class="gro-big" aria-live="polite"><b>${esc(cents(g.spent))}</b><span>spent in ${esc(mon)}</span></div>
        <button type="button" class="btn small" id="eo-edit" ${editing ? "hidden" : ""}>Set a monthly cap</button></div>
      ${form}${eoPlaces(g)}${list}
      <p class="muted small gro-foot">${foot}</p>
    </section>`;
  }
  const pct = Math.min(100, (g.spent / g.cap) * 100);
  const big = g.level === "over" ? `<b>${esc(cents(g.over))}</b><span>over the ${esc(money(g.cap))} cap</span>` : `<b>${esc(cents(g.remaining))}</b><span>${g.state === "past" ? "left unspent" : "left"} of ${esc(money(g.cap))}</span>`;
  const status = g.level === "over" ? "Over the cap" : g.level === "near" ? "Close to the cap" : "Under the cap";
  return `<section class="card gro-card eo-card gro-${g.level}" id="eo-card" data-card="eating-out"><div class="card-head"><h2>Eating out</h2><span class="muted small">${esc(when)}</span></div>
    <div class="gro-top"><div class="gro-big" aria-live="polite">${big}</div>
      <button type="button" class="gro-cap" id="eo-edit" ${editing ? "hidden" : ""} aria-label="Change the monthly Eating out cap (now ${esc(cents(g.cap))})">Cap ${esc(money(g.cap))} ${pencil}</button></div>
    ${form}
    <div class="gro-bar" role="progressbar" aria-label="Eating out: ${esc(cents(g.spent))} spent of ${esc(cents(g.cap))}. ${status}." aria-valuemin="0" aria-valuemax="${g.cap}" aria-valuenow="${Math.min(g.spent, g.cap)}"><i style="width:${pct.toFixed(1)}%"></i></div>
    <div class="gro-meta"><span><b>${esc(cents(g.spent))}</b> spent</span><span class="gro-status">${esc(status)}</span></div>
    ${eoPlaces(g)}${list}
    <p class="muted small gro-foot">${foot}</p>
  </section>`;
}
function wireEatingOut(el, state) {
  const form = el.querySelector("#eo-form"); if (!form) return;
  const edit = el.querySelector("#eo-edit"), input = el.querySelector("#eo-input"), err = el.querySelector("#eo-err");
  const open = (on) => { state.eoEditing = on; form.hidden = !on; if (edit) edit.hidden = on; if (err) err.hidden = true; if (on && input) { input.focus(); input.select(); } else edit?.focus(); };
  edit?.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); open(true); });
  el.querySelector("#eo-cancel")?.addEventListener("click", () => open(false));
  form.addEventListener("keydown", (ev) => { if (ev.key === "Escape") open(false); });
  el.querySelector("#eo-clear")?.addEventListener("click", () => { state.eoEditing = false; state.setEatingOutCap(null); });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const v = Number(String(input.value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(v) || v < 1 || v > 10000) { err.textContent = "Enter an amount from $1 to $10,000."; err.hidden = false; input.focus(); return; }
    state.eoEditing = false;
    state.setEatingOutCap(Math.round(v * 100) / 100);
  });
}

// Shopping log: one-off spends with category "Shopping". Still counts in the forecast (not tracking-only).
// Optional display-only monthly cap (settings shoppingCap) — UI like Eating out; does NOT change the forecast.
// Store = the spend's "what" text (label); known shops group when the label starts with them.
function shopStores(g) {
  const st = g.stores || [];
  if (!st.length) return "";
  const top = st[0].amount || 1;
  return `<div class="gro-stores shop-stores" aria-label="Spent by store"><h3 class="gro-sub">By store</h3><ul>${st.map((x) => `<li><span class="gro-sn">${esc(x.store)}${x.count > 1 ? ` <i class="muted">×${x.count}</i>` : ""}</span><span class="gro-sb" aria-hidden="true"><i style="width:${Math.max(3, (x.amount / top) * 100).toFixed(1)}%"></i></span><b>${esc(cents(x.amount))}</b></li>`).join("")}</ul></div>`;
}
function shoppingCard(items, cap, key, today, editing) {
  const g = shoppingStatus(items, cap, key, today);
  const mon = monthTitle(key).split(" ")[0];
  const when = g.state === "past" ? `${mon} · final` : g.state === "future" ? `${mon} · not started` : `${g.daysLeft} day${g.daysLeft === 1 ? "" : "s"} left`;
  const pencil = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>`;
  const form = `<form class="gro-form" id="shop-form" ${editing ? "" : "hidden"}>
      <label for="shop-input">Monthly Shopping cap</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="shop-input" name="cap" inputmode="decimal" autocomplete="off" value="${g.cap ?? ""}" placeholder="200" aria-describedby="shop-help">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="shop-cancel">Cancel</button></div>
      <p class="muted small" id="shop-help">Same cap every month. Display only — the forecast still counts every Shopping spend. ${g.cap !== null ? `<button type="button" class="linkish" id="shop-clear">Remove the cap</button>` : ""}</p>
      <p class="error" id="shop-err" role="alert" hidden></p></form>`;
  const rows = g.entries.slice(-8).reverse();
  const list = rows.length
    ? `<ul class="gro-list">${rows.map((e) => `<li><span class="gro-d">${esc(d(e.date))}</span><span class="gro-l">${esc(e.label)}</span><b>${esc(cents(e.amount))}</b></li>`).join("")}</ul>${g.entries.length > rows.length ? `<p class="muted small">+ ${g.entries.length - rows.length} earlier</p>` : ""}`
    : `<p class="muted small">No shopping spends logged in ${esc(mon)} yet. Log one with the category Shopping.</p>`;
  const foot = `These spends still count in the forecast and Cash flow like any other one-off.`;
  if (g.cap === null) {
    return `<section class="card gro-card shop-card gro-none" id="shop-card" data-card="shopping"><div class="card-head"><h2>Shopping</h2><span class="muted small">${esc(when)}</span></div>
      <div class="gro-top"><div class="gro-big" aria-live="polite"><b>${esc(cents(g.spent))}</b><span>spent in ${esc(mon)}</span></div>
        <button type="button" class="btn small" id="shop-edit" ${editing ? "hidden" : ""}>Set a monthly cap</button></div>
      ${form}${shopStores(g)}${list}
      <p class="muted small gro-foot">${foot}</p>
    </section>`;
  }
  const pct = Math.min(100, (g.spent / g.cap) * 100);
  const big = g.level === "over" ? `<b>${esc(cents(g.over))}</b><span>over the ${esc(money(g.cap))} cap</span>` : `<b>${esc(cents(g.remaining))}</b><span>${g.state === "past" ? "left unspent" : "left"} of ${esc(money(g.cap))}</span>`;
  const status = g.level === "over" ? "Over the cap" : g.level === "near" ? "Close to the cap" : "Under the cap";
  return `<section class="card gro-card shop-card gro-${g.level}" id="shop-card" data-card="shopping"><div class="card-head"><h2>Shopping</h2><span class="muted small">${esc(when)}</span></div>
    <div class="gro-top"><div class="gro-big" aria-live="polite">${big}</div>
      <button type="button" class="gro-cap" id="shop-edit" ${editing ? "hidden" : ""} aria-label="Change the monthly Shopping cap (now ${esc(cents(g.cap))})">Cap ${esc(money(g.cap))} ${pencil}</button></div>
    ${form}
    <div class="gro-bar" role="progressbar" aria-label="Shopping: ${esc(cents(g.spent))} spent of ${esc(cents(g.cap))}. ${status}." aria-valuemin="0" aria-valuemax="${g.cap}" aria-valuenow="${Math.min(g.spent, g.cap)}"><i style="width:${pct.toFixed(1)}%"></i></div>
    <div class="gro-meta"><span><b>${esc(cents(g.spent))}</b> spent</span><span class="gro-status">${esc(status)}</span></div>
    ${shopStores(g)}${list}
    <p class="muted small gro-foot">${foot}</p>
  </section>`;
}
function wireShopping(el, state) {
  const form = el.querySelector("#shop-form"); if (!form) return;
  const edit = el.querySelector("#shop-edit"), input = el.querySelector("#shop-input"), err = el.querySelector("#shop-err");
  const open = (on) => { state.shopEditing = on; form.hidden = !on; if (edit) edit.hidden = on; if (err) err.hidden = true; if (on && input) { input.focus(); input.select(); } else edit?.focus(); };
  edit?.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); open(true); });
  el.querySelector("#shop-cancel")?.addEventListener("click", () => open(false));
  form.addEventListener("keydown", (ev) => { if (ev.key === "Escape") open(false); });
  el.querySelector("#shop-clear")?.addEventListener("click", () => { state.shopEditing = false; state.setShoppingCap(null); });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const v = Number(String(input.value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(v) || v < 1 || v > 10000) { err.textContent = "Enter an amount from $1 to $10,000."; err.hidden = false; input.focus(); return; }
    state.shopEditing = false;
    state.setShoppingCap(Math.round(v * 100) / 100);
  });
}

// Shift income (Sam's picked-up shifts): real income, counted in the forecast on each pay date
// (moved to the business day before on weekends and bank holidays). Month = the month the pay lands in.
const fmtHours = (h) => (h === null || h === undefined || h === "" ? "–" : (Math.round(Number(h) * 100) / 100) + "\u00a0h");
function shiftCard(items, key, today, start) {
  const s = shiftStatus(items, key, start);
  const mon = monthTitle(key).split(" ")[0];
  const pencil = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>`;
  const bin = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`;
  const rows = s.shifts.map((e) => `<li class="shf-row ${e.on ? "" : "off"} ${e.lands < today ? "past" : ""}" data-id="${esc(e.id)}">
      <div class="shf-main"><span class="shf-when"><b>${esc(d(e.shiftDate))}</b>${e.hours !== null ? ` <span class="muted">· ${esc(fmtHours(e.hours))}</span>` : ""}</span>
        <span class="shf-pay muted small">Paid ${esc(shortDay(e.lands))}${e.moved ? ` (due ${esc(d(e.paid))})` : ""}${e.beforeBalance ? " · already in the bank balance" : ""}${e.on ? "" : " · switched off"}${e.note ? " · " + esc(e.note) : ""}</span></div>
      <b class="shf-amt">+${esc(cents(e.amount))}</b>
      <span class="shf-act"><button type="button" class="icon-btn" data-act="edit" aria-label="Edit the ${esc(d(e.shiftDate))} shift">${pencil}</button><button type="button" class="icon-btn danger" data-act="delete" aria-label="Delete the ${esc(d(e.shiftDate))} shift">${bin}</button></span></li>`).join("");
  return `<section class="card shf-card" id="shf-card" data-card="shifts"><div class="card-head"><h2>Shift income</h2><span class="muted small">${esc(SHIFT_WHO)} · picked-up shifts</span></div>
    <div class="gro-top"><div class="gro-big"><b>+${esc(cents(s.total))}</b><span>paid in ${esc(mon)} · ${s.count} shift${s.count === 1 ? "" : "s"}${s.hours !== null ? " · " + esc(fmtHours(s.hours)) : ""}</span></div>
      <button type="button" class="btn primary small" id="shf-add">+ Log a shift</button></div>
    ${rows ? `<ul class="shf-list">${rows}</ul>` : `<p class="muted small">No shifts paid in ${esc(mon)}. When ${esc(SHIFT_WHO)} picks one up, tap <b>Log a shift</b>.</p>`}
    <p class="muted small gro-foot">Each shift counts as income in the forecast on its pay date (the business day before if that's a weekend or bank holiday), and shows in Expected income and on the calendar.</p>
  </section>`;
}
export function openShiftForm(state, sh) {
  const D = state.data, f = document.querySelector("#sheet-form"), dlg = document.querySelector("#sheet");
  const isNew = !sh;
  const pay = D.items.find((i) => i.id === "pay-b");
  const v0 = { date: sh?.shiftDate || D.today, hours: sh?.hours ?? "", amount: sh?.amount ?? "", paid: sh?.schedule?.date || "", note: sh?.note || "" };
  f.innerHTML = `<h2>${isNew ? "Log a shift" : "Edit shift"}</h2>
    <p class="muted small" style="margin:0">${esc(SHIFT_WHO)}'s picked-up shift. It's added to the forecast as income on the pay date.</p>
    <div class="field-row"><div><label for="s-date">Shift date</label><input type="date" id="s-date" required value="${esc(v0.date)}"></div>
      <div><label for="s-hours">Hours <span class="muted">(optional)</span></label><input type="number" id="s-hours" step="0.25" min="0.25" max="48" inputmode="decimal" placeholder="e.g. 8" value="${esc(v0.hours)}"></div></div>
    <div class="field-row"><div><label for="s-amount">Expected pay</label><input type="number" id="s-amount" step="0.01" min="0.01" inputmode="decimal" required placeholder="0.00" value="${esc(v0.amount)}"></div>
      <div><label for="s-paid">Pay date</label><input type="date" id="s-paid" required value="${esc(v0.paid)}"></div></div>
    <div class="shf-hint" id="s-hint"></div>
    <div><label for="s-note">Note <span class="muted">(optional)</span></label><input type="text" id="s-note" maxlength="500" placeholder="e.g. night shift, 4 West" value="${esc(v0.note)}"></div>
    <p class="error" id="s-error" role="alert" hidden></p>
    <div class="sheet-actions">${isNew ? "" : `<button type="button" class="btn danger" id="s-delete">Delete</button>`}<span class="spacer"></span><button type="button" class="btn" id="s-cancel">Cancel</button><button type="submit" class="btn primary" id="s-save">${isNew ? "Log shift" : "Save"}</button></div>`;
  const $f = (id) => f.querySelector("#" + id);
  const hint = () => {
    const date = $f("s-date").value, paid = $f("s-paid").value;
    const days = date ? cyclePaydaysAfter(pay, date, 3) : [];
    const lands = paid ? incomeLandsOn(paid) : "";
    $f("s-hint").innerHTML = `${days.length ? `<span class="muted small">Their regular paydays after this shift:</span> ${days.map((x) => `<button type="button" class="chip link" data-paid="${x}">${esc(shortDay(x))}</button>`).join(" ")}` : ""}${lands && lands !== paid ? `<p class="muted small">That's not a business day, so the forecast counts it on ${esc(shortDay(lands))}.</p>` : ""}`;
    $f("s-hint").querySelectorAll("[data-paid]").forEach((b) => (b.onclick = () => { $f("s-paid").value = b.dataset.paid; hint(); }));
  };
  $f("s-date").addEventListener("change", hint); $f("s-paid").addEventListener("change", hint); hint();
  $f("s-cancel").onclick = () => dlg.close();
  if ($f("s-delete")) $f("s-delete").onclick = () => state.askDelete(`Delete the ${d(sh.shiftDate)} shift?`, async () => { dlg.close(); await state.shiftCall("DELETE", sh.id, null, "Deleted the " + d(sh.shiftDate) + " shift"); }, "Delete shift?");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $f("s-error"); err.hidden = true;
    const body = { date: $f("s-date").value, hours: $f("s-hours").value === "" ? null : $f("s-hours").value, amount: $f("s-amount").value, paid: $f("s-paid").value, note: $f("s-note").value };
    const bad = !body.date ? "Enter the shift date." : !(Number(body.amount) > 0) ? "Enter the expected pay." : !body.paid ? "Enter the pay date." : body.paid < body.date ? "The pay date is before the shift." : "";
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    $f("s-save").disabled = true;
    try { await state.shiftCall(isNew ? "POST" : "PATCH", sh?.id, body, (isNew ? "Logged the " : "Saved the ") + d(body.date) + " shift", true); dlg.close(); }
    catch (e) { err.textContent = e.message; err.hidden = false; $f("s-save").disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => (isNew ? $f("s-amount") : $f("s-date")).focus(), 50);
}
function wireShifts(el, state) {
  const card = el.querySelector("#shf-card"); if (!card) return;
  card.querySelector("#shf-add").onclick = () => openShiftForm(state, null);
  card.querySelectorAll(".shf-row").forEach((r) => {
    const sh = state.data.items.find((i) => i.id === r.dataset.id);
    r.querySelector('[data-act="edit"]').onclick = () => openShiftForm(state, sh);
    r.querySelector('[data-act="delete"]').onclick = () => state.askDelete(`Delete the ${d(sh.shiftDate)} shift (${cents(sh.amount)})?`, async () => { await state.shiftCall("DELETE", sh.id, null, "Deleted the " + d(sh.shiftDate) + " shift"); }, "Delete shift?");
  });
}




function plusMinusPct(n) {
  if (n === null || n === undefined || !isFinite(n)) return "";
  const abs = Math.abs(n).toFixed(1) + "%";
  return n > 0.004 ? "+" + abs : n < -0.004 ? "\u2212" + abs : abs;
}
function investCard(invest) {
  const inv = invest || { hasSnapshots: false, accounts: [], rooms: [] };
  const asOf = inv.asOf ? `As of ${esc(d(inv.asOf))}` : "";
  if (!inv.hasSnapshots) {
    return `<section class="card inv-card" id="inv-card" data-card="investments"><div class="card-head"><h2>Investments</h2><span class="muted small">RRSP \u00b7 Goal fund \u00b7 TFSA</span></div>
      <p class="muted small inv-empty">No snapshot yet.</p>
      ${investActions()}
    </section>`;
  }
  const gainCls = inv.gain > 0.004 ? "tone-good" : inv.gain < -0.004 ? "tone-bad" : "";
  const gainLbl = `${inv.gain > 0.004 ? "+" : ""}${esc(cents(inv.gain))}${inv.gainPct !== null ? ` <small>${esc(plusMinusPct(inv.gainPct))}</small>` : ""}`;
  const rows = (inv.accounts || []).map((a) => {
    if (!a.hasSnapshot) {
      return `<li><div><span class="inv-an">${esc(a.label)}</span><div class="inv-as">No snapshot yet</div></div><div class="inv-av muted">\u2014</div></li>`;
    }
    const gCls = a.current.gain > 0.004 ? "tone-good" : a.current.gain < -0.004 ? "tone-bad" : "";
    const g = `${a.current.gain > 0.004 ? "+" : ""}${cents(a.current.gain)}${a.current.gainPct !== null ? " \u00b7 " + plusMinusPct(a.current.gainPct) : ""}`;
    return `<li><div><span class="inv-an">${esc(a.label)}</span><div class="inv-as">Book ${esc(cents(a.current.book))}${a.asOf ? ` \u00b7 ${esc(d(a.asOf))}` : ""}</div></div><div class="inv-av"><b>${esc(cents(a.current.market))}</b><small class="${gCls}">${esc(g)}</small></div></li>`;
  }).join("");
  const roomLines = (inv.rooms || []).length
    ? `<div class="inv-notes">${inv.rooms.map((r) => `<p>${esc(r.label)} room ${esc(cents(r.amount))}${r.asOf ? ` as of ${esc(d(r.asOf))}` : ""}${r.note ? ` \u00b7 ${esc(r.note)}` : ""}</p>`).join("")}</div>`
    : "";
  return `<section class="card inv-card" id="inv-card" data-card="investments"><div class="card-head"><h2>Investments</h2><span class="muted small">${esc(asOf)}</span></div>
    <div class="inv-totals">
      <div><span>Invested (book)</span><b>${esc(cents(inv.book))}</b></div>
      <div><span>Market value</span><b>${esc(cents(inv.market))}</b></div>
      <div><span>Gain / loss</span><b class="${gainCls}">${gainLbl}</b></div>
    </div>
    <ul class="inv-accts">${rows}</ul>
    ${roomLines}
    <p class="muted small inv-foot">Registered accounts \u2014 not counted in the chequing forecast.</p>
    ${investActions(inv)}
  </section>`;
}
function investActions(inv) {
  const snaps = (inv?.snapshots || []).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 6);
  const contribs = (inv?.contributions || []).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 6);
  const hist = (snaps.length || contribs.length)
    ? `<details class="inv-hist" data-key="inv-hist"><summary>History</summary>
        ${snaps.length ? `<h3 class="gro-sub">Snapshots</h3><ul class="inv-hist-list">${snaps.map((s) => `<li><span>${esc(s.date)} · ${esc(s.account)}</span><span class="inv-hist-act"><button type="button" class="linkish" data-inv-edit="snapshot" data-id="${esc(s.id)}">Edit</button><button type="button" class="linkish danger" data-inv-del="snapshot" data-id="${esc(s.id)}">Delete</button></span></li>`).join("")}</ul>` : ""}
        ${contribs.length ? `<h3 class="gro-sub">Contributions</h3><ul class="inv-hist-list">${contribs.map((s) => `<li><span>${esc(s.date)} · ${esc(s.account)} · ${esc(s.source)} ${esc(cents(s.amount))}</span><span class="inv-hist-act"><button type="button" class="linkish" data-inv-edit="contrib" data-id="${esc(s.id)}">Edit</button><button type="button" class="linkish danger" data-inv-del="contrib" data-id="${esc(s.id)}">Delete</button></span></li>`).join("")}</ul>` : ""}
      </details>`
    : "";
  return `<div class="inv-actions quick-acts">
    <button type="button" class="btn small" data-inv="snapshot">Log snapshot</button>
    <button type="button" class="btn small" data-inv="contrib">Log contribution</button>
    <button type="button" class="btn small" data-inv="room">Set room</button>
  </div>${hist}`;
}
function wireInvest(el, state) {
  const card = el.querySelector("#inv-card"); if (!card) return;
  card.querySelector('[data-inv="snapshot"]')?.addEventListener("click", () => state.openInvestSnapshot?.());
  card.querySelector('[data-inv="contrib"]')?.addEventListener("click", () => state.openInvestContribution?.());
  card.querySelector('[data-inv="room"]')?.addEventListener("click", () => state.openInvestRoom?.());
  card.querySelectorAll("[data-inv-edit]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    if (b.dataset.invEdit === "snapshot") state.openInvestSnapshot?.({ id: b.dataset.id });
    else state.openInvestContribution?.({ id: b.dataset.id });
  }));
  card.querySelectorAll("[data-inv-del]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const inv = state.data.invest || {};
    if (b.dataset.invDel === "snapshot") {
      const s = (inv.snapshots || []).find((x) => x.id === b.dataset.id);
      state.askDelete?.(`Delete the ${s?.account || ""} snapshot from ${s?.date || ""}?`, async () => {
        await state._api("/api/invest/snapshots/" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
        await state._load(); state._toast("Deleted snapshot", true);
      }, "Delete snapshot?");
    } else {
      const s = (inv.contributions || []).find((x) => x.id === b.dataset.id);
      state.askDelete?.(`Delete the ${s?.account || ""} contribution of ${cents(s?.amount)} from ${s?.source || ""}?`, async () => {
        await state._api("/api/invest/contributions/" + encodeURIComponent(b.dataset.id), { method: "DELETE" });
        await state._load(); state._toast("Deleted contribution", true);
      }, "Delete contribution?");
    }
  }));
}
// ---- Categories donut: pure SVG ring (one stroked circle per slice, pathLength=100) + tappable legend. ----
function donutCard(rows, totalOut, state) {
  const sum = rows.reduce((a, [, v]) => a + v, 0);
  const sel = rows.some(([c]) => c === state.catSel) ? state.catSel : null;
  let off = 0;
  const segs = rows.map(([c, v]) => {
    const pct = sum ? (v / sum) * 100 : 0;
    const len = Math.max(0, pct - (rows.length > 1 && pct > 1.2 ? 0.6 : 0));
    const seg = `<circle class="dn-seg ${sel === c ? "sel" : ""}" data-cat="${esc(c)}" cx="50" cy="50" r="38" pathLength="100" stroke="${catColor(c)}" stroke-dasharray="${len.toFixed(3)} ${(100 - len).toFixed(3)}" stroke-dashoffset="${(-off).toFixed(3)}"><title>${esc(c)}: ${esc(money(v))} (${Math.round(pct)}%)</title></circle>`;
    off += pct;
    return seg;
  }).join("");
  const legend = rows.map(([c, v]) => `<li><button type="button" class="dn-leg ${sel === c ? "sel" : ""}" data-cat="${esc(c)}" aria-pressed="${sel === c}"><i style="background:${catColor(c)}"></i><span class="dn-name">${esc(c)}</span><b>${esc(money(v))}</b><small>${sum ? Math.round((v / sum) * 100) : 0}%</small></button></li>`).join("");
  const anim = state._donutShown ? "" : "anim";
  state._donutShown = true;
  return `<section class="card cats-card dn-card" data-card="categories" data-sum="${sum}" data-total="${esc(money(totalOut))}"><div class="card-head"><h2>Categories</h2><span class="muted small">${esc(money(totalOut))} out</span></div>
    ${rows.length ? `<div class="dn-wrap ${sel ? "has-sel" : ""}"><div class="dn-chart ${anim}"><svg viewBox="0 0 100 100" role="img" aria-label="Spending by category, ${esc(money(totalOut))} out"><circle class="dn-track" cx="50" cy="50" r="38"/><g class="dn-ring">${segs}</g></svg>
      <div class="dn-center" aria-live="polite"></div></div>
      <ul class="dn-legend">${legend}</ul></div>` : '<p class="muted small">Nothing goes out this month.</p>'}
  </section>`;
}
function wireDonut(el, state) {
  const card = el.querySelector(".dn-card"); if (!card) return;
  const sum = Number(card.dataset.sum) || 0, total = card.dataset.total;
  const center = card.querySelector(".dn-center"); if (!center) return;
  const amounts = Object.fromEntries([...card.querySelectorAll(".dn-leg")].map((b) => [b.dataset.cat, b.querySelector("b").textContent]));
  const values = {};
  card.querySelectorAll(".dn-seg").forEach((c) => { values[c.dataset.cat] = Number(c.getAttribute("stroke-dasharray").split(" ")[0]); });
  const paint = () => {
    const sel = state.catSel && amounts[state.catSel] ? state.catSel : null;
    card.querySelector(".dn-wrap").classList.toggle("has-sel", !!sel);
    card.querySelectorAll("[data-cat]").forEach((x) => { const on = x.dataset.cat === sel; x.classList.toggle("sel", on); if (x.tagName === "BUTTON") x.setAttribute("aria-pressed", String(on)); });
    const pct = sel ? card.querySelector(`.dn-leg[data-cat="${CSS.escape(sel)}"] small`).textContent : "";
    center.innerHTML = sel
      ? `<b>${esc(amounts[sel])}</b><span>${esc(pct)} · ${esc(sel)}</span>`
      : `<b>${esc(total)}</b><span>out this month</span>`;
  };
  card.querySelectorAll("[data-cat]").forEach((x) => x.addEventListener("click", (ev) => { ev.stopPropagation(); state.catSel = state.catSel === x.dataset.cat ? null : x.dataset.cat; paint(); }));
  card.querySelector("svg").addEventListener("click", (ev) => { if (!ev.target.closest(".dn-seg") && state.catSel) { state.catSel = null; paint(); } });
  paint();
}

function wireQuickActs(el, state) {
  el.querySelectorAll("[data-qa]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const k = b.dataset.qa;
    if (k === "balance") state.openBalanceForm?.();
    else if (k === "spend") state.openSpendForm?.();
    else if (k === "fun") state.openSpendForm?.({ category: "Fun money" });
    else if (k === "bill") state.openEditor?.(null, "bill");
    else if (k === "income") state.openEditor?.(null, "income");
  }));
  const logMap = { gro: "Groceries", eo: "Eating out", shop: "Shopping", fun: "Fun money" };
  el.querySelectorAll("[data-log]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    state.openSpendForm?.({ category: logMap[b.dataset.log] });
  }));
}

// ---- Month layout prefs (order, sizes, columns, tiles per row, hidden cards/tiles). Display only: nothing here
// changes any calculation. Order lives in its own key (unchanged from before); the rest in one prefs object.
const ORDER_KEY = "budget-month-card-order-v2";
const PREFS_KEY = "budget-month-prefs-v1";
export const CARD_IDS = ["cashflow", "calendar", "trackers", "investments", "income", "shifts", "categories"];
const CARD_LABELS = { cashflow: "Cash flow", calendar: "Bills calendar", trackers: "Spending trackers", investments: "Investments", income: "Expected income", shifts: "Shift income", categories: "Categories" };
export const TILE_IDS = ["left", "in", "out", "shopping", "groceries", "eatingout", "fun"];
// Strip B and C (C is the default) add a Cash now tile after Going out; ?strip=a or ?strip=default leave it out.
export const tileIds = () => (["b", "c"].includes(stripVariant()) ? ["left", "in", "out", "cash", "shopping", "groceries", "eatingout", "fun"] : TILE_IDS);
const TILE_LABELS = { left: "Left this month", in: "Coming in", out: "Going out", shopping: SHOW_BEFORE_PAY_CELL ? "Before payday" : "Shopping", groceries: "Groceries", eatingout: "Eating out", fun: "Fun money", cash: "Cash now" };
export const DEFAULT_PREFS = { cols: 2, tiles: 0, hidden: ["shifts", "tile:fun"], sizes: { cashflow: "2x1", calendar: "1x2", trackers: "1x1", investments: "1x2", income: "1x2", shifts: "1x1", categories: "2x1" } };
const SIZES = ["1x1", "2x1", "1x2", "2x2", "3x1"];
// A saved tile order plus any tiles it doesn't know yet (e.g. "Cash now"), each placed right after its default neighbour.
export function mergeOrder(saved, IDS) {
  const out = saved.filter((id, i) => IDS.includes(id) && saved.indexOf(id) === i);
  IDS.forEach((id, i) => { if (out.includes(id)) return; const prev = IDS.slice(0, i).reverse().find((x) => out.includes(x)); out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, id); });
  return out;
}
export function layoutPrefs() {
  const IDS = tileIds();
  let p = null;
  try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null"); } catch (_) {}
  p = p && typeof p === "object" ? p : {};
  return {
    cols: p.cols === 3 ? 3 : 2,
    tiles: [2, 3, 6].includes(p.tiles) ? p.tiles : 0,
    hidden: Array.isArray(p.hidden) ? [...p.hidden.filter((x) => typeof x === "string"), ...(p.knowsFunTile ? [] : ["tile:fun"])] : [...DEFAULT_PREFS.hidden],
    sizes: { ...DEFAULT_PREFS.sizes, ...(p.sizes && typeof p.sizes === "object" ? Object.fromEntries(Object.entries(p.sizes).filter(([, v]) => SIZES.includes(v))) : {}) },
    tileOrder: Array.isArray(p.tileOrder) ? mergeOrder(p.tileOrder, IDS) : [...IDS],
    tileSizes: p.tileSizes && typeof p.tileSizes === "object" ? Object.fromEntries(Object.entries(p.tileSizes).filter(([k, v]) => IDS.includes(k) && (v === "1x1" || v === "2x1"))) : {},
  };
}
function savePrefs(p) { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...p, knowsFunTile: true })); } catch (_) {} }
function loadCardOrder() {
  try {
    const o = JSON.parse(localStorage.getItem(ORDER_KEY) || "null");
    if (Array.isArray(o) && o.length) { const seen = new Set(o); return [...o.filter((id) => CARD_IDS.includes(id)), ...CARD_IDS.filter((id) => !seen.has(id))]; }
  } catch (_) {}
  return [...CARD_IDS];
}
// Drag only sees visible cards: keep hidden ones in their old slots so showing them again puts them back.
function saveCardOrder(visibleOrder) {
  const prev = loadCardOrder(), hidden = new Set(layoutPrefs().hidden), vis = [...visibleOrder], out = [];
  for (const id of prev) out.push(hidden.has(id) || !vis.length ? id : vis.shift());
  for (const id of vis) if (!out.includes(id)) out.push(id);
  try { localStorage.setItem(ORDER_KEY, JSON.stringify(out.filter((x, i) => out.indexOf(x) === i))); } catch (_) {}
}
function resetLayout() { try { localStorage.removeItem(ORDER_KEY); localStorage.removeItem(PREFS_KEY); localStorage.removeItem("budget-month-card-cols-v1"); } catch (_) {} }
// Phones: 1 column. 3 columns only when the screen is wide enough (else 2).
function effectiveCols(want) {
  if (typeof matchMedia !== "function" || !matchMedia("(min-width: 820px)").matches) return 1;
  return want === 3 && matchMedia("(min-width: 1180px)").matches ? 3 : 2;
}
function cardSize(prefs, id, cols) {
  let sz = prefs.sizes[id] || "1x1";
  if (sz === "3x1" && cols < 3) sz = "2x1";
  return sz;
}
const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
// Re-render after a layout change and FLIP every card/tile from its old box to its new one.
function relayout(el, state, change, leavingSel, skipFlipFor) {
  const sel = "[data-card],[data-tile]";
  const keyOf = (n) => (n.dataset.card ? "c:" + n.dataset.card : "t:" + n.dataset.tile);
  const go = () => {
    const before = new Map([...el.querySelectorAll(sel)].map((n) => [keyOf(n), n.getBoundingClientRect()]));
    const focusId = document.activeElement?.id;
    change();
    state.rerender();
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    if (reduceMotion()) return;
    el.querySelectorAll(sel).forEach((n) => {
      const a = before.get(keyOf(n)), b = n.getBoundingClientRect();
      if (!a) { n.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" }); return; }
      const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / (b.width || 1), sy = a.height / (b.height || 1);
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;
      n.animate([{ transformOrigin: "0 0", transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
  };
  const leaving = leavingSel && el.querySelector(leavingSel);
  if (leaving && !reduceMotion()) {
    leaving.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.92)" }], { duration: 170, easing: "ease-in", fill: "forwards" }).onfinish = go;
  } else go();
}
function wireLayoutPanel(el, state) {
  const panel = el.querySelector("#lay-panel");
  if (panel) {
    panel.querySelectorAll("[data-pref]").forEach((b) => (b.onclick = () => relayout(el, state, () => { const p = layoutPrefs(); p[b.dataset.pref] = Number(b.dataset.val); savePrefs(p); })));
    panel.querySelectorAll("[data-vis]").forEach((c) => (c.onchange = () => {
      const id = c.dataset.vis, on = c.checked;
      const leaving = on ? null : id.startsWith("tile:") ? `[data-tile="${id.slice(5)}"]` : `[data-card="${id}"]`;
      relayout(el, state, () => { const p = layoutPrefs(); const h = new Set(p.hidden); on ? h.delete(id) : h.add(id); p.hidden = [...h]; savePrefs(p); }, leaving);
    }));
  }
  el.querySelectorAll("[data-size-for]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const id = b.dataset.sizeFor, cols = effectiveCols(layoutPrefs().cols);
    const cycle = cols >= 3 ? SIZES : SIZES.slice(0, 4);
    relayout(el, state, () => { const p = layoutPrefs(); const cur = cardSize(p, id, cols); p.sizes[id] = cycle[(cycle.indexOf(cur) + 1) % cycle.length]; savePrefs(p); });
    el.querySelector(`[data-size-for="${id}"]`)?.focus({ preventScroll: true });
  }));
  el.querySelectorAll("[data-size-for]").forEach((b) => b.addEventListener("pointerdown", (ev) => ev.stopPropagation()));
}
// Shift pay rows (calendar day panel, Expected income) open the shift form for edit/delete.
function wireShiftEdits(el, state) {
  if (el._shiftEdits) return;
  el._shiftEdits = true;
  // Colour-key popovers ([data-legend-btn] toggles the .key-pop in the same card); closed by outside tap, Esc or the button.
  const keyOpen = () => el.querySelector(".key-pop.show");
  const setKey = (btn, open) => {
    const pop = btn?.closest("[data-card], section")?.querySelector(".key-pop"); if (!pop) return;
    clearTimeout(pop._t);
    btn.setAttribute("aria-expanded", String(open));
    btn.classList.toggle("on", open); KEY_OPEN.v = open;
    if (open) { pop.hidden = false; pop.getBoundingClientRect(); pop.classList.add("show"); }
    else { pop.classList.remove("show"); pop._t = setTimeout(() => { pop.hidden = true; }, reduceMotion() ? 0 : 180); }
  };
  const closeKeys = (except) => el.querySelectorAll("[data-legend-btn].on").forEach((b) => b !== except && setKey(b, false));
  el.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-legend-btn]");
    if (b) { ev.stopPropagation(); closeKeys(b); setKey(b, !b.classList.contains("on")); return; }
    if (keyOpen() && !ev.target.closest(".key-pop")) closeKeys();
  });
  document.addEventListener("click", (ev) => { if (keyOpen() && !el.contains(ev.target)) closeKeys(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && keyOpen()) { const b = el.querySelector("[data-legend-btn].on"); closeKeys(); b?.focus({ preventScroll: true }); } });
  el.addEventListener("toggle", (ev) => { const t = ev.target; if (t.classList && t.classList.contains("ci-more")) (t.open ? DAY_OPEN.add(t.dataset.day) : DAY_OPEN.delete(t.dataset.day)); }, true);
  const open = (t) => { const sh = state.data.items.find((i) => i.id === t.dataset.shift && isShiftItem(i)); if (sh) openShiftForm(state, sh); };
  el.addEventListener("click", (ev) => { const t = ev.target.closest("[data-shift]"); if (t && el.contains(t) && !t.closest(".mgrid.editing")) open(t); });
  el.addEventListener("keydown", (ev) => { const t = ev.target.closest && ev.target.closest("[data-shift]"); if (t && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); open(t); } });
}

// ---- Summary tiles: tap a tracker tile to edit its cap; tap a total to jump to its card (or see a breakdown). ----
const CAPS = {
  groceries: { title: "Monthly grocery cap", set: "setGroceryCap", note: "Same every month.", ph: "250" },
  eatingout: { title: "Monthly Eating out cap", set: "setEatingOutCap", note: "Display only \u2014 spends still count in the forecast.", ph: "150" },
  shopping: { title: "Monthly Shopping cap", set: "setShoppingCap", note: "Display only \u2014 spends still count in the forecast.", ph: "200" },
  fun: { title: "Monthly Fun money budget", set: "setFunCap", note: "Tracking only: doesn't change the forecast.", ph: "100" },
};
function openCapSheet(state, kind, cap) {
  const c = CAPS[kind], f = document.querySelector("#sheet-form"), dlg = document.querySelector("#sheet");
  f.innerHTML = `<h2>${esc(c.title)}</h2>
    <div><label for="cap-input">Cap</label><div class="gro-row"><span class="gro-dollar">$</span><input id="cap-input" inputmode="decimal" value="${cap ?? ""}" placeholder="${c.ph}"></div></div>
    <p class="muted small" style="margin:0">${esc(c.note)}</p>
    <p class="error" id="cap-err" role="alert" hidden></p>
    <div class="sheet-actions">${cap !== null && cap !== undefined ? `<button type="button" class="btn danger" id="cap-clear">Remove cap</button>` : ""}<span class="spacer"></span><button type="button" class="btn" id="cap-cancel">Cancel</button><button type="submit" class="btn primary" id="cap-save">Save</button></div>`;
  const input = f.querySelector("#cap-input"), err = f.querySelector("#cap-err");
  f.querySelector("#cap-cancel").onclick = () => dlg.close();
  const clr = f.querySelector("#cap-clear"); if (clr) clr.onclick = () => { dlg.close(); state[c.set](null); };
  f.onsubmit = (ev) => {
    ev.preventDefault();
    const v = Number(String(input.value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(v) || v < 1 || v > 10000) { err.textContent = "Enter an amount from $1 to $10,000."; err.hidden = false; input.focus(); return; }
    dlg.close();
    state[c.set](Math.round(v * 100) / 100);
  };
  dlg.showModal();
  setTimeout(() => { input.focus(); input.select?.(); }, 50);
}
function openBreakdown(title, rows, total) {
  const f = document.querySelector("#sheet-form"), dlg = document.querySelector("#sheet");
  f.innerHTML = `<h2>${esc(title)}</h2>
    <ul class="bd-list">${rows.map(([l, v]) => `<li><span>${esc(l)}</span><b>${esc(v)}</b></li>`).join("") || '<li class="muted">Nothing this month.</li>'}</ul>
    ${total ? `<div class="bd-total"><span>${esc(total[0])}</span><b>${esc(total[1])}</b></div>` : ""}
    <div class="sheet-actions"><span class="spacer"></span><button type="submit" class="btn primary" id="bd-close">Close</button></div>`;
  f.onsubmit = (ev) => { ev.preventDefault(); dlg.close(); };
  dlg.showModal();
  setTimeout(() => f.querySelector("#bd-close").focus(), 50);
}
// "Left after <rent day> rent" breakdown: same sheet as the other tile breakdowns, itemised, with the cap editors.
function openLeftSheet(state, R, eo, shop) {
  const f = document.querySelector("#sheet-form"), dlg = document.querySelector("#sheet");
  const line = (l, v, cls = "") => `<li class="${cls}"><span>${l}</span><b>${esc(v)}</b></li>`;
  const sub = (l, v) => `<li class="bd-sub"><span>${l}</span><b>${esc(v)}</b></li>`;
  const capLine = (lab, room, st, kind) => st.cap === null ? line(`− ${lab} room <small class="muted">no cap set</small>`, "$0.00") :
    line(`− ${lab} room <small class="muted">${esc(cents(st.cap))} cap, ${esc(cents(st.spent))} spent this month</small>`, "−" + cents(room));
  f.innerHTML = `<h2>Left after the ${esc(d(R.rentDate))} rent</h2>
    <p class="muted small" style="margin:0">From the forecast: everything from ${esc(d(R.from))} (your balance date) through ${esc(d(R.rentDate))}, when ${esc(R.rentLabel)} (${esc(cents(R.rent))}) comes out.</p>
    <ul class="bd-list lar-list">
      ${line(`Cash now <small class="muted">${esc(R.cashAccounts.map((a) => a.label.replace(/\s*\(.*\)$/, "")).join(" + "))}, as of ${esc(d(R.from))}</small>`, cents(R.cash), "bd-head")}
      ${R.inBalance?.length ? R.inBalance.map((x) => sub(`${esc(d(x.date))} · ${esc(x.label)} <small class="muted">received ${esc(d(x.receivedOn))}, already in cash now</small>`, cents(x.actual))).join("") : ""}
      ${line(`+ Pay still coming <small class="muted">${R.pay.length} deposit${R.pay.length === 1 ? "" : "s"}</small>`, "+" + cents(R.payIn), "bd-head")}
      ${R.pay.map((x) => sub(`${esc(d(x.date))} · ${esc(x.label)}${x.actual !== null ? ` <small class="tone-good">received (expected ${esc(cents(x.expected))})</small>` : ""}`, "+" + cents(x.amount))).join("")}
      ${line(`− Bills through ${esc(d(R.rentDate))} <small class="muted">${R.bills.length} payment${R.bills.length === 1 ? "" : "s"}, rent included</small>`, "−" + cents(R.billsOut), "bd-head")}
      ${R.bills.map((x) => sub(`${esc(d(x.date))} · ${esc(x.label)}${x.rent ? " <small>(rent)</small>" : ""}`, "−" + cents(x.amount))).join("")}
      ${line(`− Groceries room <small class="muted">${R.groceryCap ? `rest of the ${esc(cents(R.groceryCap))} cap, spread daily like the forecast` : "no grocery cap"}</small>`, "−" + cents(R.grocery))}
      ${R.takeout > 0.004 ? line(`− Takeout and extras <small class="muted">spread daily</small>`, "−" + cents(R.takeout)) : ""}
      ${capLine("Eating out", R.eatingOutRoom, eo, "eatingout")}
      ${capLine("Shopping", R.shoppingRoom, shop, "shopping")}
    </ul>
    <div class="bd-total"><span>= Left after ${esc(d(R.rentDate))} rent</span><b class="${R.left < 0 ? "tone-bad" : ""}">${esc(cents(R.left))}</b></div>
    <p class="muted small" style="margin:0">Forecast balance on ${esc(d(R.rentDate))}: ${esc(cents(R.forecastOnRentDay))}. Eating out and Shopping caps aren't in the forecast, so their room is taken off here${R.actualDiff ? `; recorded pay differs from expected by ${esc(cents(R.actualDiff))}` : ""}. Fun money isn't counted.</p>
    <div class="sheet-actions"><button type="button" class="btn" data-lar-cap="eatingout">Eating out cap</button><button type="button" class="btn" data-lar-cap="shopping">Shopping cap</button><span class="spacer"></span><button type="submit" class="btn primary" id="bd-close">Close</button></div>`;
  f.onsubmit = (ev) => { ev.preventDefault(); dlg.close(); };
  f.querySelectorAll("[data-lar-cap]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.larCap; openCapSheet(state, k, (k === "eatingout" ? eo : shop).cap); }));
  dlg.showModal();
  setTimeout(() => f.querySelector("#bd-close").focus(), 50);
}
function wireTiles(el, state, { m, gro, eo, shop, fun, catRows, LR }) {
  const strip = el.querySelector("#sum-strip");
  if (!strip) return;
  if (strip.classList.contains("editing")) {
    strip.querySelectorAll("[data-tile-size-for]").forEach((b) => {
      b.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      b.addEventListener("click", (ev) => { ev.stopPropagation(); const id = b.dataset.tileSizeFor; relayout(el, state, () => { const p = layoutPrefs(); p.tileSizes[id] = (p.tileSizes[id] || "1x1") === "1x1" ? "2x1" : "1x1"; savePrefs(p); }); el.querySelector(`[data-tile-size-for="${id}"]`)?.focus({ preventScroll: true }); });
    });
    return;
  }
  const jump = (card, title, rows, total) => {
    const c = el.querySelector(`[data-card="${card}"]`);
    if (!c) return openBreakdown(title, rows, total);
    c.scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" });
    c.classList.remove("flash"); void c.offsetWidth; c.classList.add("flash");
    setTimeout(() => c.classList.remove("flash"), 1600);
  };
  const incRows = () => { const by = {}; m.entries.filter((e) => e.kind === "in").forEach((e) => { by[e.label] = (by[e.label] || 0) + e.amount; }); return Object.entries(by).sort((a, b) => b[1] - a[1]).map(([l, v]) => [l, "+" + cents(v)]); };
  const act = {
    left: () => LR ? openLeftSheet(state, LR, eo, shop) : jump("cashflow", "Left this month", [["Coming in", "+" + money(m.totalIn)], ["Going out", "\u2212" + money(m.totalOut)]], ["Left this month", signed(m.left)]),
    in: () => jump("income", "Coming in", incRows(), ["Total", "+" + money(m.totalIn)]),
    out: () => jump("categories", "Going out", catRows.map(([c, v]) => [c, money(v)]), ["Total", money(m.totalOut)]),
    shopping: () => (SHOW_BEFORE_PAY_CELL ? jump("cashflow", "Cash flow", [], null) : openCapSheet(state, "shopping", shop.cap)),
    groceries: () => openCapSheet(state, "groceries", gro.cap),
    eatingout: () => openCapSheet(state, "eatingout", eo.cap),
    fun: () => openCapSheet(state, "fun", fun.cap),
    cash: () => { const S = state.summary, a = S.inp.cash || []; openBreakdown(`Cash now (as of ${d(S.inp.start)})`, a.map((x) => [x.label, cents(Number(x.balance))]), ["Total", cents(S.inp.startBalance)]); },
  };
  strip.querySelectorAll("[data-tile]").forEach((t) => {
    t.addEventListener("click", () => act[t.dataset.tile]?.());
    t.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); act[t.dataset.tile]?.(); } });
  });
}

// Cash flow chart: draw it, and swap the range in place (keeps the card's edit-layout controls and the page scroll).
function wireCash(el, sim) {
  const card = el.querySelector('[data-card="cashflow"].cc');
  if (!card) return;
  wireCashChart(card, chartSeries(sim, card.dataset.from, card.dataset.range), card.dataset.range);
  card.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-cc-range]");
    if (!b || b.dataset.ccRange === card.dataset.range) return;
    const r = b.dataset.ccRange; saveRange(r);
    const tmp = document.createElement("div"); tmp.innerHTML = cashChartCard(sim, card.dataset.from, r);
    const fresh = tmp.firstElementChild;
    [...card.children].forEach((c) => { if (!c.matches(".size-btn, .drag-handle")) c.remove(); });
    card.append(...fresh.children);
    card.dataset.range = r;
    wireCashChart(card, chartSeries(sim, card.dataset.from, r), r);
    card.querySelector(`[data-cc-range="${r}"]`)?.focus({ preventScroll: true });
  });
  card.addEventListener("keydown", (ev) => {
    const b = ev.target.closest("[data-cc-range]"); if (!b || !["ArrowLeft", "ArrowRight"].includes(ev.key)) return;
    const all = [...card.querySelectorAll("[data-cc-range]")], i = all.indexOf(b) + (ev.key === "ArrowRight" ? 1 : -1);
    if (all[i]) { ev.preventDefault(); all[i].click(); }
  });
}

export function renderMonth(el, state) {

  const D = state.data, S = state.summary, sim = S.sim;
  const today = D.today;
  const key = state.month || monthKeyOf(today);
  const m = monthBudget(D.items, D.plan, state.whatIf, key, today);
  const isNow = key === monthKeyOf(today);
  const lastKey = monthKeyOf(sim.end);

  // Before the next pay: the lowest projected chequing balance (today to the day before the next deposit).
  let safe = "";
  if (isNow) {
    const nextPay = [...new Set(sim.log.filter((x) => x.src === "income" && x.date > today).map((x) => x.date))].sort()[0];
    if (nextPay) {
      const span = sim.days.filter((x) => x.date >= today && x.date < nextPay);
      const low = span.reduce((a, b) => Math.min(a, b.balance), Infinity);
      const due = sim.log.filter((x) => x.date > today && x.date < nextPay && x.amount < 0);
      const dueSum = due.reduce((s, x) => s - x.amount, 0);
      safe = `<div class="safe ${low < 0 ? "bad" : ""}"><div><span class="k">${low < 0 ? "Chequing goes short before the" : "Lowest chequing balance before the"} ${esc(d(nextPay))} pay</span><span class="v">${esc(money(Math.abs(low)))}</span></div>
        <div class="safe-sub">Chequing today ${esc(cents(S.balanceToday))}${due.length ? ` · ${due.length} bill${due.length === 1 ? "" : "s"} (${esc(money(dueSum))}) due before then` : " · no bills due before then"}</div></div>`;
    }
  }

  const catRows = Object.entries(m.cat).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]);
  const catMax = Math.max(1, ...catRows.map(([, v]) => v));
  const calSel = defaultCalDay(m, today, state.calSel);
  const inc = m.totalIn || 1;
  const gro = groceryStatus(m.inp.lines, m.inp.plan, m.key, today);
  const eo = eatingOutStatus(D.items, D.eatingOutCap, key, today);
  const shop = shoppingStatus(D.items, D.shoppingCap, key, today);
  const fun = funStatus(D.items, D.funCap, key, today);
  // Strip C's "Left after <rent day> rent": from the engine's own run, minus this month's Eating out / Shopping room.
  const LR = isNow && stripVariant() === "c" ? leftAfterRent(S.inp, sim, D.items, { today, eatingOutRoom: eo.cap !== null ? eo.remaining : 0, shoppingRoom: shop.cap !== null ? shop.remaining : 0 }) : null;

  // Compact cap chip for the summary strip / tracker rows.
  const capChip = (spent, cap, level) => {
    if (cap === null) return `<b>${esc(cents(spent))}</b>`;
    const pct = Math.min(100, (spent / cap) * 100);
    return `<b>${esc(cents(spent))}</b><span class="sum-of">/ ${esc(money(cap))}</span><span class="sum-bar gro-${level || "ok"}" aria-hidden="true"><i style="width:${pct.toFixed(1)}%"></i></span>`;
  };

  // ---- Classic two-column layout (cashflow-v11 style). Used when ENABLE_MONTH_GRID is false. ----
  const renderClassic = () => {
    el.innerHTML = `<div class="month">
    <div class="month-nav">
      <button class="nav-btn" id="m-prev" aria-label="Previous month" ${key <= shiftMonth(monthKeyOf(sim.start), -1) ? "disabled" : ""}>‹</button>
      <div class="month-name"><b>${esc(monthTitle(key))}</b>${isNow ? '<span class="chip">This month</span>' : `<button class="chip link" id="m-today">Back to this month</button>`}</div>
      <button class="nav-btn" id="m-next" aria-label="Next month" ${key >= lastKey ? "disabled" : ""}>›</button>
    </div>
    <div class="mgrid classic" id="m-grid">
      <div class="col">
        <section class="hero">${ring(m)}
          <div class="hero-stats"><div><span>Coming in</span><b>${esc(money(m.totalIn))}</b></div><div><span>Going out</span><b>${esc(money(m.totalOut))}</b></div><div><span>Pay dates</span><b>${new Set(m.entries.filter((e) => e.kind === "in").map((e) => e.date)).size}</b></div></div>
          ${safe}
        </section>
        ${groceryCard(m, D.plan, today, state.groEditing)}
        ${eatingOutCard(D.items, D.eatingOutCap, key, today, state.eoEditing)}
        ${shoppingCard(D.items, D.shoppingCap, key, today, state.shopEditing)}
        ${funCard(D.items, D.funCap, key, today, state.funEditing)}
        ${investCard(D.invest)}
        ${incomeList(m, D.items, today)}
        ${shiftCard(D.items, key, today, sim.start)}
      </div>
      <div class="col">
        ${calendar(m, today, isNow, calSel)}
        <section class="card"><div class="card-head"><h2>Spending categories</h2><span class="muted small">Planned for the month</span></div>
          <div class="split" role="img" aria-label="Needs, wants, debt and savings as a share of income">${Object.entries(BUCKET).map(([k, [, col]]) => `<i style="flex:${Math.max(0.0001, m.buckets[k])};background:${col}"></i>`).join("")}${m.left > 0 ? `<i class="rest" style="flex:${m.left}"></i>` : ""}</div>
          <div class="split-legend">${Object.entries(BUCKET).map(([k, [lab, col, target]]) => `<span><i style="background:${col}"></i>${esc(lab)} <b>${Math.round((m.buckets[k] / inc) * 100)}%</b><small>guide ${target}%</small></span>`).join("")}</div>
          <ul class="cats">${catRows.map(([c, v]) => `<li>${icon(c)}<div class="cat-main"><div class="cat-top"><span>${esc(c)}</span><span><b>${esc(money(v))}</b><small>${Math.round((v / inc) * 100)}% of income</small></span></div><div class="cbar"><i style="width:${((v / catMax) * 100).toFixed(1)}%;background:${catColor(c)}"></i></div></div></li>`).join("") || '<li class="empty">Nothing goes out this month.</li>'}</ul>
        </section>
        ${cashFlow(m, sim)}
      </div>
    </div>
    <p class="forecast-link"><a href="#forecast">Long-range forecast and what-ifs →</a></p>
  </div>`;
  };

  // ---- Compact spending-trackers card (Groceries + Eating out + Fun money in one). ----
  const trackerRow = (id, title, spent, cap, level, entries, editId, extra) => {
    const pct = cap ? Math.min(100, (spent / cap) * 100) : 0;
    const right = cap === null
      ? `<span class="tr-amt"><b>${esc(cents(spent))}</b></span>`
      : `<span class="tr-amt"><b class="${level === "over" ? "tone-bad" : level === "near" ? "tone-warn" : ""}">${esc(cents(spent))}</b><span class="muted"> / ${esc(money(cap))}</span></span>`;
    const bar = cap === null ? "" : `<div class="tr-bar gro-${level}" role="progressbar" aria-valuenow="${Math.min(spent, cap)}" aria-valuemin="0" aria-valuemax="${cap}"><i style="width:${pct.toFixed(1)}%"></i></div>`;
    const rows = (entries || []).slice(-5).reverse();
    const body = rows.length
      ? `<ul class="tr-list">${rows.map((e) => `<li><span>${esc(d(e.date))}</span><span class="tr-l">${esc(e.label)}</span><b>${esc(cents(e.amount))}</b></li>`).join("")}</ul>`
      : `<p class="muted small tr-empty">Nothing logged yet.</p>`;
    return `<details class="tr-row gro-${level || "none"}" data-tr="${id}" ${state.open?.has("tr-" + id) ? "open" : ""} data-key="tr-${id}">
      <summary><span class="tr-name">${esc(title)}</span>${bar}${right}${editId ? `<button type="button" class="tr-edit" id="${editId}" aria-label="Edit ${esc(title)} cap">Edit cap</button>` : ""}<span class="tr-acts"><button type="button" class="tr-log" data-log="${id}" aria-label="Log ${esc(title)}">Log</button></span></summary>
      ${extra || ""}${body}
    </details>`;
  };

  const spendingTrackers = () => {
    const groForm = `<form class="gro-form tr-form" id="gro-form" ${state.groEditing ? "" : "hidden"}>
      <label for="gro-input">Monthly grocery cap</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="gro-input" name="cap" inputmode="decimal" value="${gro.cap ?? ""}" placeholder="250">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="gro-cancel">Cancel</button></div>
      <p class="muted small">${gro.cap !== null ? `<button type="button" class="linkish" id="gro-clear">Remove the cap</button>` : "Same every month."}</p>
      <p class="error" id="gro-err" role="alert" hidden></p></form>`;
    const eoForm = `<form class="gro-form tr-form" id="eo-form" ${state.eoEditing ? "" : "hidden"}>
      <label for="eo-input">Monthly Eating out cap</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="eo-input" name="cap" inputmode="decimal" value="${eo.cap ?? ""}" placeholder="150">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="eo-cancel">Cancel</button></div>
      <p class="muted small">Display only — spends still count in the forecast. ${eo.cap !== null ? `<button type="button" class="linkish" id="eo-clear">Remove the cap</button>` : ""}</p>
      <p class="error" id="eo-err" role="alert" hidden></p></form>`;
    const shopForm = `<form class="gro-form tr-form" id="shop-form" ${state.shopEditing ? "" : "hidden"}>
      <label for="shop-input">Monthly Shopping cap</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="shop-input" name="cap" inputmode="decimal" value="${shop.cap ?? ""}" placeholder="200">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="shop-cancel">Cancel</button></div>
      <p class="muted small">Display only — spends still count in the forecast. ${shop.cap !== null ? `<button type="button" class="linkish" id="shop-clear">Remove the cap</button>` : ""}</p>
      <p class="error" id="shop-err" role="alert" hidden></p></form>`;
    const funForm = `<form class="gro-form tr-form" id="fun-form" ${state.funEditing ? "" : "hidden"}>
      <label for="fun-input">Monthly Fun money budget</label>
      <div class="gro-row"><span class="gro-dollar">$</span><input id="fun-input" name="cap" inputmode="decimal" value="${fun.cap ?? ""}" placeholder="100">
        <button type="submit" class="btn primary small">Save</button><button type="button" class="btn small" id="fun-cancel">Cancel</button></div>
      <p class="muted small">Tracking only. ${fun.cap !== null ? `<button type="button" class="linkish" id="fun-clear">Remove the budget</button>` : ""}</p>
      <p class="error" id="fun-err" role="alert" hidden></p></form>`;
    return `<section class="card trackers-card" id="trackers-card" data-card="trackers"><div class="card-head"><h2>Spending trackers</h2><span class="muted small">${esc(monthTitle(key).split(" ")[0])}</span></div>
      ${trackerRow("gro", "Groceries", gro.spent, gro.cap, gro.level, gro.entries, "gro-edit", groForm)}
      ${trackerRow("eo", "Eating out", eo.spent, eo.cap, eo.level, eo.entries, "eo-edit", eoForm)}
      ${trackerRow("shop", "Shopping", shop.spent, shop.cap, shop.level, shop.entries, "shop-edit", shopForm)}
      ${trackerRow("fun", "Fun money", fun.spent, fun.cap, fun.level, fun.entries, "fun-edit", funForm)}
    </section>`;
  };

  // Slim cash-flow (no duplicate In/Out big bars when summary strip is present).
  const cashFlowSlim = () => {
    const days = sim.days.filter((x) => x.date >= m.first && x.date <= m.last);
    const W = 320, H = 72, pad = 4;
    let chart = "";
    if (days.length > 1) {
      const vals = days.map((x) => x.balance), lo = Math.min(0, ...vals), hi = Math.max(1, ...vals);
      const x = (i) => pad + (i / (days.length - 1)) * (W - 2 * pad), y = (v) => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * pad);
      const line = days.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.balance).toFixed(1)).join("");
      const zero = lo < 0 ? `<line x1="0" x2="${W}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="zero"/>` : "";
      chart = `<svg class="spark slim" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chequing balance through ${esc(monthTitle(m.key))}">${zero}<path d="${line}L${x(days.length - 1)} ${H}L${x(0)} ${H}Z" class="area"/><path d="${line}" class="ln"/></svg>`;
    }
    const lowD = days.reduce((a, b) => (b.balance < a.balance ? b : a), days[0] || { balance: NaN });
    const startBal = days[0]?.balance, endBal = days[days.length - 1]?.balance;
    return `<section class="card cf slim" data-card="cashflow"><div class="card-head"><h2>Cash flow</h2><span class="muted small">${esc(monthTitle(m.key))}</span></div>
      ${chart}
      <div class="cf-foot"><span>Start <b>${esc(cents(startBal))}</b></span><span>Low <b>${esc(cents(lowD?.balance))}</b> ${lowD?.date ? esc(d(lowD.date)) : ""}</span><span>End <b>${esc(cents(endBal))}</b></span></div>
      <div class="quick-acts"><button type="button" class="btn small" data-qa="balance">Update chequing</button><button type="button" class="btn small" data-qa="spend">Log a spend</button></div>
    </section>`;
  };

  const summaryStrip = () => {
    // Before-payday cell (kept for easy restore via SHOW_BEFORE_PAY_CELL): lowest projected
    // chequing balance from today to the day before the next deposit. Label looks like "Before Nov 13".
    let lowLabel = "–", lowVal = "–";
    if (isNow) {
      const nextPay = [...new Set(sim.log.filter((x) => x.src === "income" && x.date > today).map((x) => x.date))].sort()[0];
      if (nextPay) {
        const span = sim.days.filter((x) => x.date >= today && x.date < nextPay);
        const low = span.reduce((a, b) => Math.min(a, b.balance), Infinity);
        lowLabel = `Before ${d(nextPay)}`;
        lowVal = money(Math.abs(low));
      }
    }
    const beforeCell = `<div class="sum-cell" data-tile="shopping"><span>${esc(lowLabel)}</span><b>${esc(lowVal)}</b></div>`;
    const shoppingCell = `<div class="sum-cell track" data-tile="shopping"><span>Shopping</span>${capChip(shop.spent, shop.cap, shop.level)}</div>`;
    const V = stripVariant(), F = V ? stripFigures(m, S, today) : null;
    const bar = (part, whole, cls = "") => `<span class="sum-bar ${cls}" aria-hidden="true"><i style="width:${(whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0).toFixed(1)}%"></i></span>`;
    const sub = (t, cls = "") => `<span class="sum-sub ${cls}">${t}</span>`;
    const sparkSvg = (vals) => {
      if (vals.length < 2) return "";
      const lo = Math.min(0, ...vals), hi = Math.max(1, ...vals), W = 100, H = 22;
      const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * W).toFixed(1)},${(H - 1 - ((v - lo) / (hi - lo || 1)) * (H - 2)).toFixed(1)}`).join(" ");
      const z = lo < 0 ? `<line x1="0" x2="${W}" y1="${(H - 1 - ((0 - lo) / (hi - lo)) * (H - 2)).toFixed(1)}" y2="${(H - 1 - ((0 - lo) / (hi - lo)) * (H - 2)).toFixed(1)}" class="z"/>` : "";
      return `<svg class="sum-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${z}<polyline points="${pts}"/></svg>`;
    };
    const paySub = (p) => !p ? "" : p.inDays === 0 ? "Payday today" : `Payday in ${p.inDays} day${p.inDays === 1 ? "" : "s"}`;
    const caps = LR ? LR.grocery + LR.takeout + LR.eatingOutRoom + LR.shoppingRoom : 0;
    const leftAfter = LR && `<div class="sum-cell main sv lar ${LR.left < 0 ? "bad" : ""}" data-tile="left" data-explain="Cash now ${esc(cents(LR.cash))} + pay still coming ${esc(cents(LR.payIn))} − bills through the ${esc(d(LR.rentDate))} rent ${esc(cents(LR.billsOut))} − groceries, eating out and shopping room ${esc(cents(caps))}"><span>Left after ${esc(d(LR.rentDate))} rent</span><b>${esc(signed(LR.left))}</b>${
      sub(`<em class="tone-good">+${esc(money(LR.payIn))}</em> pay · <em>−${esc(money(LR.billsOut))}</em> bills`)}${sub(`<em>−${esc(money(caps))}</em> groceries, eating out &amp; shopping room`)}</div>`;
    const tiles = V ? {
      left: leftAfter || `<div class="sum-cell main sv ${m.left < 0 ? "bad" : ""}" data-tile="left"><span>Left this month</span><b>${esc(signed(m.left))}</b>${
        V === "c" && isNow ? sub(`Day ${F.dayOf} of ${F.days}`) + bar(F.dayOf, F.days, "neutral") : ""}${
        isNow || m.first > today ? sub(`To come <em class="tone-good">+${esc(money(F.inToCome))}</em> · <em>−${esc(money(F.outToCome))}</em>`) : sub("Month closed")}</div>`,
      in: `<div class="sum-cell sv" data-tile="in"><span>Coming in</span><b>${esc(money(m.totalIn))}</b>${sub(`Received ${esc(money(F.received))} of ${esc(money(F.totalIn))}`)}${bar(F.received, F.totalIn, "good")}</div>`,
      out: `<div class="sum-cell sv" data-tile="out" data-explain="Bills paid so far, out of this month's dated bills. Going out also includes takeout and groceries spread over the month."><span>Going out</span><b>${esc(money(m.totalOut))}</b>${sub(`Paid ${esc(money(F.paid))} of ${esc(money(F.billsTotal))} bills`)}${bar(F.paid, F.billsTotal, "out")}</div>`,
      cash: `<div class="sum-cell sv cash" data-tile="cash" data-explain="${esc(F.accounts.map((a) => `${a.label} ${cents(a.balance)}`).join(" + "))} (as of ${esc(d(F.asOf))})"><span>Cash now</span><b>${esc(cents(F.cash))}</b>${V === "c" ? sparkSvg(F.spark) : ""}${
        F.low ? sub(`Low <em class="${F.low.amount < 0 ? "tone-bad" : ""}">${esc(cents(F.low.amount))}</em> ${esc(d(F.low.date))}`) : ""}${F.payday ? sub(esc(paySub(F.payday))) : ""}${V === "c" && F.spare ? sub(`Spare till payday <em class="${F.spare.amount < 0 ? "tone-bad" : ""}">${esc(cents(F.spare.amount))}</em>`) : ""}</div>`,
    } : {
      left: `<div class="sum-cell main ${m.left < 0 ? "bad" : ""}" data-tile="left"><span>Left this month</span><b>${esc(signed(m.left))}</b></div>`,
      in: `<div class="sum-cell" data-tile="in"><span>Coming in</span><b>${esc(money(m.totalIn))}</b></div>`,
      out: `<div class="sum-cell" data-tile="out"><span>Going out</span><b>${esc(money(m.totalOut))}</b></div>`,
    };
    Object.assign(tiles, {
      shopping: SHOW_BEFORE_PAY_CELL ? beforeCell : shoppingCell,
      groceries: `<div class="sum-cell track" data-tile="groceries"><span>Groceries</span>${capChip(gro.spent, gro.cap, gro.level)}</div>`,
      eatingout: `<div class="sum-cell track" data-tile="eatingout"><span>Eating out</span>${capChip(eo.spent, eo.cap, eo.level)}</div>`,
      fun: `<div class="sum-cell track" data-tile="fun"><span>Fun money</span>${capChip(fun.spent, fun.cap, fun.level)}</div>`,
    });
    const prefs = layoutPrefs();
    const hidden = new Set(prefs.hidden);
    const editing = !!state.layoutEditing;
    const shown = prefs.tileOrder.filter((id) => !hidden.has("tile:" + id) && tiles[id]);
    if (!shown.length) return "";
    const per = prefs.tiles;
    const TILE_HINT = { left: "Show Cash flow", in: "Show Expected income", out: "Show Categories", shopping: SHOW_BEFORE_PAY_CELL ? "Show Cash flow" : "Edit the Shopping cap", groceries: "Edit the grocery cap", eatingout: "Edit the Eating out cap", fun: "Edit the Fun money budget", cash: "See the accounts" };
    if (LR) TILE_HINT.left = "See the breakdown";
    const tileLabel = (id) => (id === "left" && LR ? `Left after ${d(LR.rentDate)} rent` : TILE_LABELS[id]);
    const deco = (id) => {
      const sz = prefs.tileSizes[id] || "1x1";
      const attrs = (editing ? "" : ` role="button" tabindex="0" title="${esc(TILE_HINT[id])}" aria-label="${esc(tileLabel(id))}: ${esc(TILE_HINT[id])}"`) + (sz === "2x1" ? ` style="grid-column: span 2"` : "");
      const btn = editing ? `<button type="button" class="size-btn tile-size" data-tile-size-for="${id}" aria-label="Tile size ${sz === "2x1" ? "wide" : "normal"}. Tap to change.">${sz.replace("x", "\u00d7")}</button>` : "";
      return tiles[id].replace(/^<div class="([^"]*)" data-tile="([^"]*)"([^>]*)>/, (a, cls, t, rest) => {
        // a tile's own explanation (data-explain) joins the hint so it isn't lost behind the generic title
        const ex = (rest.match(/data-explain="([^"]*)"/) || [])[1];
        const at = ex && !editing ? attrs.replace(/title="([^"]*)"/, `title="${ex}. $1"`) : attrs;
        return `<div class="${cls} tile-sz-${sz}" data-tile="${t}"${rest}${at}>${btn}`;
      });
    };
    return `<div class="sum-strip ${per ? "tiles-" + per : ""} ${V ? "sv-" + V + " sv-row" : ""} ${editing ? "editing" : ""}" id="sum-strip" role="group" aria-label="Month summary">
      ${shown.map(deco).join("\n      ")}
    </div>`;
  };

  // ---- Widget grid: summary strip + real CSS grid (2 or 3 columns on wide screens) with sized cards. ----
  const renderGrid = () => {
    const prefs = layoutPrefs();
    const editing = !!state.layoutEditing;
    const hidden = new Set(prefs.hidden);
    const order = loadCardOrder().filter((id) => !hidden.has(id));
    const cols = effectiveCols(prefs.cols);
    const handle = `<button type="button" class="drag-handle" aria-label="Drag to rearrange (arrow keys move it)" title="Drag"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h.01M8 12h.01M8 18h.01M16 6h.01M16 12h.01M16 18h.01"/></svg></button>`;
    const decorate = (id, html) => {
      const sz = cardSize(prefs, id, cols);
      const [w, h] = sz.split("x").map(Number);
      const span = cols > 1 ? ` style="grid-column: span ${Math.min(w, cols)}; grid-row: span ${h}"` : "";
      const extra = editing ? `${handle}<button type="button" class="size-btn" data-size-for="${id}" aria-label="Card size ${sz.replace("x", " by ")}. Tap to change." title="Change size">${sz.replace("x", "\u00d7")}</button>` : "";
      return html.replace(/(<(?:section|div)\b[^>]*?)\bclass="([^"]*)"([^>]*data-card="[^"]*"[^>]*)>/, (all, a, cls, b) => `${a}class="${cls} sz-w${Math.min(w, cols)} sz-h${h}"${b}${span}>${extra}`);
    };
    // Cash flow chart starts today (or on the 1st of a future month being viewed); it never shows the past.
    const chartFrom = m.first > today ? m.first : today;
    const cards = {
      cashflow: () => cashChartCard(sim, chartFrom, loadRange()),
      calendar: () => calendar(m, today, isNow, calSel),
      trackers: () => spendingTrackers(),
      investments: () => investCard(D.invest),
      income: () => incomeList(m, D.items, today),
      shifts: () => shiftCard(D.items, key, today, sim.start),
      categories: () => donutCard(catRows, m.totalOut, state),
    };
    const gridHtml = order.map((id) => decorate(id, cards[id]())).join("\n");
    const sw = (id, label, on) => `<label class="lay-sw"><span>${esc(label)}</span><span class="switch"><input type="checkbox" id="vis-${id.replace(":", "-")}" data-vis="${id}" ${on ? "checked" : ""}><span></span></span></label>`;
    const seg = (pref, opts, cur, label) => `<div class="lay-seg" role="group" aria-label="${esc(label)}">${opts.map(([v, t]) => `<button type="button" data-pref="${pref}" data-val="${v}" aria-pressed="${String(cur) === String(v)}" class="${String(cur) === String(v) ? "on" : ""}">${esc(t)}</button>`).join("")}</div>`;
    const panel = editing ? `<div class="lay-panel" id="lay-panel">
      <div class="lay-line lay-cols-line"><span class="lay-lab">Columns</span>${seg("cols", [[2, "2"], [3, "3"]], prefs.cols, "Columns on wide screens")}<small class="muted">Phones always use one column${prefs.cols === 3 && cols < 3 ? "; this screen is too narrow for 3" : ""}.</small></div>
      <div class="lay-line"><span class="lay-lab">Summary tiles per row <small class="muted">(wide screens)</small></span>${seg("tiles", [[0, "Auto"], [2, "2"], [3, "3"], [6, "6"]], prefs.tiles || 0, "Summary tiles per row")}</div>
      <div class="lay-line lay-vis"><span class="lay-lab">Cards</span><div class="lay-sws">${CARD_IDS.map((id) => sw(id, CARD_LABELS[id], !hidden.has(id))).join("")}</div></div>
      <div class="lay-line lay-vis"><span class="lay-lab">Summary tiles</span><div class="lay-sws">${tileIds().map((id) => sw("tile:" + id, TILE_LABELS[id], !hidden.has("tile:" + id))).join("")}</div></div>
      <p class="muted small" style="margin:0">Drag cards and summary tiles to move them. Tiles are 1\u00d71 or 2\u00d71; tap a tile (outside Edit layout) to edit its cap or jump to its card. For cards, the size button cycles 1\u00d71, 2\u00d71 (wide), 1\u00d72 (tall), 2\u00d72 (large)${cols === 3 ? " and 3\u00d71 (full width)" : ""}. Hiding a card only hides it here; every total stays the same.</p>
    </div>` : "";
    el.innerHTML = `<div class="month month-grid-v2">
    <div class="month-nav">
      <button class="nav-btn" id="m-prev" aria-label="Previous month" ${key <= shiftMonth(monthKeyOf(sim.start), -1) ? "disabled" : ""}>‹</button>
      <div class="month-name"><b>${esc(monthTitle(key))}</b>${isNow ? '<span class="chip">This month</span>' : `<button class="chip link" id="m-today">Back to this month</button>`}</div>
      <button class="nav-btn" id="m-next" aria-label="Next month" ${key >= lastKey ? "disabled" : ""}>›</button>
    </div>
    ${summaryStrip()}
    <div class="layout-bar subtle">
      <button type="button" class="btn ghost small ${editing ? "primary" : ""}" id="layout-edit" aria-pressed="${editing ? "true" : "false"}">${editing ? "Done" : "Edit layout"}</button>
      <button type="button" class="btn ghost small" id="layout-reset" ${editing ? "" : "hidden"}>Reset</button>
    </div>
    ${panel}
    <div class="mgrid wgrid cols-${cols} ${editing ? "editing" : ""}" id="m-grid">${gridHtml || '<p class="muted small">All cards are hidden. Tap Edit layout to show some.</p>'}</div>
    <p class="forecast-link"><a href="#forecast">Long-range forecast and what-ifs →</a></p>
  </div>`;
  };

  if (ENABLE_MONTH_GRID) renderGrid();
  else renderClassic();

  const go = (k) => { state.month = k; state.rerender(); };
  el.querySelector("#m-prev").onclick = () => go(shiftMonth(key, -1));
  el.querySelector("#m-next").onclick = () => go(shiftMonth(key, 1));
  const t = el.querySelector("#m-today"); if (t) t.onclick = () => go(monthKeyOf(today));
  const le = el.querySelector("#layout-edit");
  if (le) le.onclick = () => { state.layoutEditing = !state.layoutEditing; state.rerender(); };
  const lr = el.querySelector("#layout-reset");
  if (lr) lr.onclick = () => relayout(el, state, () => resetLayout());
  wireLayoutPanel(el, state);
  wireCalendar(el, m, today, state);
  // Cap editors: classic uses full cards; grid uses tracker forms with same ids
  wireGroceries(el, state);
  wireEatingOut(el, state);
  wireShopping(el, state);
  wireFun(el, state);
  wireShifts(el, state);
  wireInvest(el, state);
  wireQuickActs(el, state);
  wireDonut(el, state);
  wireCash(el, sim);
  if (ENABLE_MONTH_GRID) wireLayoutDrag(el, state, (order) => relayout(el, state, () => saveCardOrder(order), null, true));
  if (ENABLE_MONTH_GRID) wireLayoutDrag(el, state, (order) => relayout(el, state, () => { const p = layoutPrefs(); const visSet = new Set(order), vis = [...order]; p.tileOrder = p.tileOrder.map((id) => (visSet.has(id) ? vis.shift() : id)); savePrefs(p); }), { grid: "#sum-strip", attr: "tile" });
  wireTiles(el, state, { m, gro, eo, shop, fun, catRows, LR });
  wireShiftEdits(el, state);
  wireIncomeActuals(el, state);
  el.querySelectorAll("details[data-key]").forEach((x) => x.addEventListener("toggle", () => (x.open ? state.open.add(x.dataset.key) : state.open.delete(x.dataset.key))));
}
