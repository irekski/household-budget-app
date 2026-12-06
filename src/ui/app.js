import { renderMonth, openShiftForm } from "./monthview.js";
import { attachForms, askDelete } from "./forms.js";
import { installSheetMotion, installDetailsMotion } from "./motion.js";
import { isFunEntry, isShiftItem, groceryCapOf, countsAsCash, summarize, simulate, buildInputs, perMonth, activeOn, toMs, toIso, dateLabel, shortLabel, payoffEstimate, DAY_MS, monthlyView, paychequeView, isRentItem, HORIZONS } from "../engine.js";

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (n === null || n === undefined || !isFinite(n) ? "–" : (Math.round(n) < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-CA"));
const cents = (n) => (n === null || n === undefined || !isFinite(n) ? "–" : (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const d = (iso, y) => (iso ? dateLabel(toMs(iso), y) : "–");
const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");
const GROUP_META = {
  income: { title: "Income", one: "income", hint: "Deposits into joint chequing 1001." },
  bill: { title: "Bills", one: "bill", hint: "Regular bills from chequing 1001." },
  subscription: { title: "Subscriptions", one: "subscription", hint: "From sample statements, Jul 27 to Oct 22, 2026." },
  debt: { title: "Debts", one: "debt payment", hint: "Payments, balances and payoff estimates. Dated plans only count in their months." },
  account: { title: "Accounts", one: "account", hint: "Balances as last read. The projection starts from the accounts marked \"counts as cash\" (joint chequing 1001 plus savings 1003)." },
  oneoff: { title: "One-offs", one: "one-off", hint: "Single expenses or income added by you or the bots." },
};
const CATS = ["Housing", "Insurance", "Utilities and phone", "Taxes", "Debts", "Subscriptions", "Groceries", "Eating out", "Takeout and extras", "Fun money", "Hobby", "Car", "Health", "Gifts", "Travel", "Shopping", "Other"];
const COLORS = ["--c1", "--c2", "--c3", "--c4", "--c5", "--c6", "--c7", "--c8", "--c9", "--c10"];

const state = { month: null, rerender: () => render(), setGroceryCap: (amount) => mutate(() => api("/api/grocery-cap", { method: "PUT", body: JSON.stringify({ amount }) }), amount === null ? "Grocery cap removed" : "Grocery cap saved"), setFunCap: (amount) => mutate(() => api("/api/fun-cap", { method: "PUT", body: JSON.stringify({ amount }) }), amount === null ? "Fun money budget removed" : "Fun money budget saved"), setEatingOutCap: (amount) => mutate(() => api("/api/eating-out-cap", { method: "PUT", body: JSON.stringify({ amount }) }), amount === null ? "Eating out cap removed" : "Eating out cap saved"), setShoppingCap: (amount) => mutate(() => api("/api/shopping-cap", { method: "PUT", body: JSON.stringify({ amount }) }), amount === null ? "Shopping cap removed" : "Shopping cap saved"), shiftCall: async (method, id, body, msg, raise) => {
  const run = () => api("/api/shifts" + (id ? "/" + encodeURIComponent(id) : ""), { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!raise) return mutate(run, msg);
  await run(); await load(); toast(msg, true);
}, data: null, whatIf: {}, tab: "month", listGroup: "bill", catPeriod: "avg", logMonth: null, summary: null, busy: false, monthMode: "month", open: new Set() };
const TABS = ["month", "lists", "activity", "home", "plan", "months"];
const FORECAST_TABS = ["home", "plan", "months"];
function forecastNav() {
  const t = state.tab;
  return `<div class="fc-nav"><a href="#month" class="back">‹ Month</a><div class="seg" role="tablist">${[["home", "Forecast"], ["plan", "What if"], ["months", "Month by month"]].map(([k, l]) => `<button role="tab" data-fc="${k}" class="${k === t ? "active" : ""}">${l}</button>`).join("")}</div></div>`;
}

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", "X-Requested-With": "budget-app", ...(opts.headers || {}) }, credentials: "same-origin" });
  if (r.status === 401) { location.reload(); throw new Error("Signed out"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong");
  return j;
}
async function load() {
  state.data = await api("/api/data");
  // The grocery cap lives in its own setting; the engine reads it as plan.groceryCap.
  if (state.data.groceryCap?.amount > 0) state.data.plan = { ...(state.data.plan || {}), groceryCap: state.data.groceryCap.amount };
  recompute();
  render();
}
function items() { return state.data.items; }
function hasWhatIf() { return Object.keys(state.whatIf).length > 0; }
function recompute() {
  const D = state.data;
  state.summary = summarize(D.items, D.plan, state.whatIf, D.today);
  $("#whatif-banner").hidden = !hasWhatIf();
}
let toastTimer;
function toast(msg, undo) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" id="toast-undo">Undo</button>' : ""}`;
  t.hidden = false;
  if (undo) $("#toast-undo").onclick = () => { t.hidden = true; doUndo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), undo ? 6000 : 3500);
}
async function mutate(fn, msg) {
  try { await fn(); await load(); if (msg) toast(msg, true); }
  catch (e) { toast(e.message); await load().catch(() => {}); }
}
async function doUndo() {
  try { const r = await api("/api/undo", { method: "POST", body: "{}" }); await load(); toast("Undid: " + r.undid.summary.slice(0, 80)); }
  catch (e) { toast(e.message); }
}

// ---------- effective plan values (saved + what-if) ----------
function eff() {
  const D = state.data, w = state.whatIf, p = { ...D.plan, ...w };
  const card = D.items.find((i) => i.role === "card");
  return { ...p, rate: w.rate ?? card?.apr, card };
}

// ---------- chart ----------
function balanceChart(sim, marks) {
  const wrap = document.createElement("div");
  wrap.className = "chart-wrap";
  const W = Math.max(300, Math.min(1100, $("#view").clientWidth - 40)), H = W < 500 ? 210 : 260;
  const padL = 46, padR = 10, padT = 14, padB = 26;
  const pts = sim.days;
  const vals = pts.map((p) => p.balance);
  let lo = Math.min(0, ...vals), hi = Math.max(1000, ...vals);
  lo = Math.floor(lo / 1000) * 1000; hi = Math.ceil(hi / 1000) * 1000;
  const x = (i) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  let path = "";
  pts.forEach((p, i) => (path += (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.balance).toFixed(1)));
  const area = path + `L${x(pts.length - 1).toFixed(1)} ${y(lo)}L${x(0)} ${y(lo)}Z`;
  const step = (hi - lo) / 1000 > 8 ? 2000 : 1000;
  let grid = "";
  for (let v = lo; v <= hi; v += step) grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--chart-grid)"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10.5" fill="var(--muted)">${v === 0 ? "$0" : (v < 0 ? "-$" : "$") + Math.abs(v / 1000) + "k"}</text>`;
  let months = "";
  const ticks = pts.filter((p) => p.date.endsWith("-01")).length;
  const every = Math.max(1, Math.ceil(34 / ((W - padL - padR) / Math.max(1, ticks))));
  let tickNo = 0;
  pts.forEach((p, i) => { if (p.date.endsWith("-01")) { const mo = Number(p.date.slice(5, 7)); const lab = mo === 1 ? p.date.slice(0, 4) : shortLabel(toMs(p.date)).split(" ")[0]; months += `<line x1="${x(i)}" x2="${x(i)}" y1="${H - padB}" y2="${H - padB + 4}" stroke="var(--muted)"/>` + (tickNo++ % every === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(lab)}</text>` : ""); } });
  let markSvg = "";
  for (const m of marks) {
    const i = pts.findIndex((p) => p.date >= m.date);
    if (i < 0) continue;
    markSvg += `<line x1="${x(i)}" x2="${x(i)}" y1="${padT}" y2="${H - padB}" stroke="${m.color}" stroke-dasharray="4 3"/><text x="${x(i) + 4}" y="${padT + 10 + (m.row || 0) * 13}" font-size="10.5" fill="${m.color}">${esc(m.label)}</text>`;
  }
  const li = pts.findIndex((p) => p.date === sim.lowDate);
  const zero = lo < 0 ? `<line x1="${padL}" x2="${W - padR}" y1="${y(0)}" y2="${y(0)}" stroke="var(--bad)"/>` : "";
  const cushion = `<line x1="${padL}" x2="${W - padR}" y1="${y(1000)}" y2="${y(1000)}" stroke="var(--warn)" stroke-dasharray="2 4"/>`;
  wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Day-by-day balance of joint chequing through ${esc(d(sim.end, true))}. Lowest ${esc(money(sim.low))} on ${esc(d(sim.lowDate, true))}.">
    ${grid}${months}${zero}${cushion}
    <path d="${area}" fill="var(--chart-fill)"/><path d="${path}" fill="none" stroke="var(--chart)" stroke-width="2" stroke-linejoin="round"/>
    ${markSvg}
    ${li >= 0 ? `<circle cx="${x(li)}" cy="${y(sim.low)}" r="4.5" fill="var(--surface)" stroke="${sim.low < 0 ? "var(--bad)" : "var(--warn)"}" stroke-width="2"/>` : ""}
    <line class="cursor" x1="0" x2="0" y1="${padT}" y2="${H - padB}" stroke="var(--muted)" visibility="hidden"/>
    <circle class="dot" r="4" fill="var(--chart)" visibility="hidden"/>
  </svg><div class="chart-tip" hidden></div>`;
  const svg = wrap.querySelector("svg"), tip = wrap.querySelector(".chart-tip"), cur = wrap.querySelector(".cursor"), dot = wrap.querySelector(".dot");
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - padL) / (W - padL - padR)) * (pts.length - 1))));
    const p = pts[i];
    cur.setAttribute("x1", x(i)); cur.setAttribute("x2", x(i)); cur.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.balance)); dot.setAttribute("visibility", "visible");
    tip.hidden = false; tip.textContent = d(p.date, true) + ": " + money(p.balance);
    tip.style.left = Math.min(Math.max((x(i) / W) * r.width, 70), r.width - 70) + "px";
  };
  const leave = () => { tip.hidden = true; cur.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
  svg.addEventListener("mousemove", move); svg.addEventListener("touchmove", move, { passive: true }); svg.addEventListener("touchstart", move, { passive: true });
  svg.addEventListener("mouseleave", leave); svg.addEventListener("touchend", () => setTimeout(leave, 1500));
  return wrap;
}
function bars(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="bars">${rows.map((r, i) => `<div class="bar-row"><span>${esc(r.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${((r.value / max) * 100).toFixed(1)}%;background:var(${COLORS[i % COLORS.length]})"></div></div><span class="amt">${money(r.value)}</span></div>`).join("")}</div>`;
}

// ---------- views ----------
function metric(label, value, detail, tone) { return `<div class="metric ${tone || ""}"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>${detail ? `<div class="detail">${esc(detail)}</div>` : ""}</div>`; }
function kv(rows) { return `<div class="kv">${rows.map(([k, v, tone]) => `<div><span>${esc(k)}</span><span class="${tone ? "tone-" + tone : ""}">${esc(v)}</span></div>`).join("")}</div>`; }
const weekly = (v) => (v === null ? "nothing" : money(v) + "/week");

function renderHome(el) {
  const S = state.summary, sim = S.sim, e = eff();
  const thisIn = S.thisMonth.in, thisOut = S.thisMonth.out;
  const monthName = new Date(toMs(S.monthKey + "-01")).toLocaleString("en-CA", { month: "long", timeZone: "UTC" });
  const fromDay = S.monthKey === sim.start.slice(0, 7) ? `${monthName.slice(0, 3)} ${Number(sim.start.slice(8))} to ${new Date(Date.UTC(+S.monthKey.slice(0, 4), +S.monthKey.slice(5), 0)).getUTCDate()}` : monthName;
  const projected = S.today > sim.start;
  el.innerHTML = `<div class="stack">
    <p class="lead">${sim.low < 0 ? `With this plan the account <strong class="tone-bad">goes below zero</strong>: lowest ${money(sim.low)} on ${d(sim.lowDate, true)}.` : `With this plan the account stays above zero through ${d(sim.end, true)}. Lowest point <strong>${money(sim.low)}</strong> on ${d(sim.lowDate, true)}.`}</p>
    <div class="metrics">
      ${metric("Balance today", cents(S.balanceToday), projected ? `Projected from ${cents(S.inp.startBalance)} (${cashLine(S.inp)}) on ${d(sim.start)}` : `${cashLine(S.inp)}, as of ${d(sim.start)}`)}
      ${metric("Next low point", money(S.nextLow.low), "on " + d(S.nextLow.date) + ", lowest in 30 days", S.nextLow.low < 0 ? "bad" : S.nextLow.low < 1000 ? "warn" : "")}
      ${metric("This month", (thisIn - thisOut < 0 ? "-" : "+") + money(Math.abs(thisIn - thisOut)).replace("-", ""), `${fromDay}: in ${money(thisIn)}, out ${money(thisOut)}`, thisIn - thisOut < 0 ? "bad" : "")}
      ${metric("Safe weekly spend", S.budgets.current.cushion === null ? "None" : money(S.budgets.current.cushion), `Takeout and extras that keep $1,000+. Above $0: up to ${weekly(S.budgets.current.zero)}`, S.budgets.current.cushion === null ? "warn" : "")}
    </div>
    <section class="card"><div class="card-head"><h2>Balance through ${esc(d(sim.end, true))}</h2><span class="muted small">Cash: ${esc((S.inp.cash || []).map((a) => shortAcct(a.label)).join(" + "))}</span></div><div id="chart-slot"></div>
      <div class="legend"><span><i style="border-color:var(--warn);border-top-style:dotted"></i>$1,000 cushion</span><span>Tap or hover for any day</span></div>
    </section>
    ${cashCard(S.inp)}
    <div class="grid2">
      <section class="card"><div class="card-head"><h2>Low points</h2></div>${kv([
        ["Lowest before January", `${money(sim.lowBefore)} on ${d(sim.lowBeforeDate)}`, sim.lowBefore < 0 ? "bad" : sim.lowBefore < 1000 ? "warn" : ""],
        ["Lowest, January to " + d(sim.end).split(" ")[0], sim.lowAfter === null ? "–" : `${money(sim.lowAfter)} on ${d(sim.lowAfterDate)}`, sim.lowAfter < 0 ? "bad" : sim.lowAfter < 1000 ? "warn" : ""],
        ["Balance on Dec 31", money(sim.yearEnd)],
        ["Balance on " + d(sim.end, true), money(sim.endBalance)],
        ["Days below zero", String(sim.daysNegative), sim.daysNegative ? "bad" : ""],
        ["Maple Store card paid off", sim.payoff || "–"],
      ])}</section>
      <section class="card"><div class="card-head"><h2>Takeout budgets</h2><span class="muted small">Minimum card payment</span></div>${kv([
        ["Keeps the account above $0", weekly(S.budgets.zero)],
        ["Keeps it above $1,000", S.budgets.cushion === null ? "Not reachable" : weekly(S.budgets.cushion), S.budgets.cushion === null ? "warn" : ""],
        ["Low point with no takeout at all", money(S.budgets.floor)],
      ])}<p class="muted small">Groceries ${money(e.grocery)} every ${e.groceryEvery} days from ${d(e.groceryFirst)} (assumed). No fuel line is modelled.</p></section>
    </div>
    <section class="card"><div class="card-head"><h2>Spending by category</h2><select id="cat-period" style="width:auto;min-height:36px">${periodOptions(sim)}</select></div><div id="cat-slot"></div></section>
    ${openQuestions()}
  </div>`;
  const marks = [];
  $("#chart-slot", el).appendChild(balanceChart(sim, marks));
  $("#upd-balance", el)?.addEventListener("click", () => state.openBalanceForm());
  $("#cat-period", el).onchange = (ev) => { state.catPeriod = ev.target.value; renderCats(); };
  renderCats();
}
function periodOptions(sim) {
  const keys = Object.keys(sim.months);
  return [`<option value="avg">Average month (${esc(keys.length > 1 ? keys[1] : "")} on)</option>`, ...keys.map((k) => `<option value="${k}">${esc(new Date(toMs(k + "-01")).toLocaleString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }))}${k === sim.start.slice(0, 7) ? " (from the " + ordinal(+sim.start.slice(8)) + ")" : ""}</option>`)]
    .map((o) => o.replace(`value="${state.catPeriod}"`, `value="${state.catPeriod}" selected`)).join("");
}
function renderCats() {
  const sim = state.summary.sim, slot = $("#cat-slot");
  if (!slot) return;
  const keys = Object.keys(sim.months);
  let cat = {};
  if (state.catPeriod === "avg") {
    const full = keys.slice(1);
    for (const k of full) for (const [c, v] of Object.entries(sim.months[k].cat)) cat[c] = (cat[c] || 0) + v / full.length;
  } else cat = sim.months[state.catPeriod]?.cat || {};
  const rows = Object.entries(cat).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
  const total = rows.reduce((s, r) => s + r.value, 0);
  slot.innerHTML = rows.length ? bars(rows) + `<p class="muted small">Total out ${money(total)}${state.catPeriod === "avg" ? " in an average month" : ""}. Debts include the Maple Store card payment and any extra.</p>` : `<p class="empty">Nothing goes out in this period.</p>`;
}
function openQuestions() {
  const q = state.data.notes?.openQuestions || [];
  return q.length ? `<section class="card"><div class="card-head"><h2>Still to confirm</h2><span class="muted small">From the helper</span></div><ul class="plain">${q.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : "";
}

// ---------- what-if ----------
function slider(id, label, val, min, max, step, fmt, hint) {
  return `<div class="slider"><label for="${id}"><span>${esc(label)}</span><output id="${id}-out">${esc(fmt(val))}</output></label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}">${hint ? `<div class="hint">${esc(hint)}</div>` : ""}</div>`;
}
function sw(id, label, on) { return `<div class="toggle-line"><label for="${id}">${esc(label)}</label><span class="switch"><input type="checkbox" id="${id}" ${on ? "checked" : ""}><span></span></span></div>`; }
function renderPlan(el) {
  const e = eff(), S = state.summary, sim = S.sim;
  el.innerHTML = `<div class="stack">
    <p class="lead">Move anything here to see what happens. Nothing is saved until you tap <strong>Save as my plan</strong>.</p>
    <div class="metrics" id="wi-metrics"></div>
    <section class="card"><div class="sliders">
      ${slider("wi-grocery", "Grocery run (every 2 months)", e.grocery, 0, 1200, 25, cents, "Usually $600 to $800")}
      ${slider("wi-takeout", "Takeout and extras per week", e.takeout, 0, 500, 5, money)}
      ${slider("wi-extra", "Extra Maple Store card payment / month", e.extra, 0, 1500, 50, money, "On top of the " + cents(e.card?.amount) + " minimum")}
      <div>${sw("wi-rollover", "After the card is paid, send its payment to the line of credit", e.rollover)}</div>
      <div class="field-row"><div><label for="wi-rate">Card interest rate %</label><input type="number" id="wi-rate" step="0.01" min="0" max="60" value="${esc(e.rate)}"></div>${horizonField("wi-horizon")}</div>
    </div>
    <div class="sheet-actions"><button class="btn" id="wi-reset">Reset to saved</button><button class="btn primary" id="wi-save">Save as my plan</button></div>
    </section>
    <section class="card"><div class="card-head"><h2>Month by month</h2><a class="btn small" href="#months">Open</a></div><div id="wi-months"></div></section>
    <section class="card"><div class="card-head"><h2>Paying off the Maple Store card</h2></div><div id="wi-payoff"></div></section>
  </div>`;
  const bind = (id, key, conv = Number) => {
    const inp = $("#" + id, el);
    const ev = inp.type === "checkbox" || inp.tagName === "SELECT" || inp.type === "date" ? "change" : "input";
    inp.addEventListener(ev, () => {
      const v = inp.type === "checkbox" ? inp.checked : conv(inp.value);
      if (inp.type === "date" && !inp.value) return;
      state.whatIf[key] = v;
      const out = $("#" + id + "-out", el); if (out) out.textContent = (key === "grocery" ? cents : money)(v);
      scheduleWhatIf();
    });
  };
  bind("wi-grocery", "grocery"); bind("wi-takeout", "takeout"); bind("wi-extra", "extra");;
  bind("wi-rollover", "rollover"); bind("wi-rate", "rate"); bind("wi-horizon", "planEnd", String);
  $("#wi-reset", el).onclick = resetWhatIf; $("#wi-save", el).onclick = saveWhatIf;
  renderWhatIfResults();
}
let wiTimer;
function scheduleWhatIf() { clearTimeout(wiTimer); wiTimer = setTimeout(() => { recompute(); renderWhatIfResults(); }, 60); }
function renderWhatIfResults() {
  const S = state.summary, sim = S.sim, e = eff();
  const m = $("#wi-metrics"); if (!m) return;
  m.innerHTML = metric("Lowest point", money(sim.low), "on " + d(sim.lowDate, true), sim.low < 0 ? "bad" : sim.low < 1000 ? "warn" : "") +
    metric("Balance on " + d(sim.end), money(sim.endBalance), sim.daysNegative ? sim.daysNegative + " days below zero" : "never below zero", sim.endBalance < 0 ? "bad" : "") +
    metric("Card paid off", sim.payoff || "–", "about " + money(sim.interest) + " interest") +
    metric("Safe weekly spend", S.budgets.current.cushion === null ? "None" : money(S.budgets.current.cushion), "keeps $1,000+; above $0 up to " + weekly(S.budgets.current.zero), S.budgets.current.cushion === null ? "warn" : "");
  renderMonthsTeaser();
  const rec = S.recommendedExtra;
  const inp = buildInputs(items(), state.data.plan, state.whatIf);
  const recRun = simulate(inp, { extra: rec ?? 0, detail: false });
  const rows = [0, 25, 50, 75, 100].map((w) => {
    const r = simulate(inp, { takeout: w, extra: 0, detail: false });
    return `<tr><td>${money(w)}</td><td class="r ${r.lowBefore < 0 ? "tone-bad" : ""}">${money(r.lowBefore)}</td><td class="r ${r.lowAfter < 0 ? "tone-bad" : ""}">${money(r.lowAfter)}</td></tr>`;
  }).join("");
  $("#wi-payoff").innerHTML = `<p>${rec === null ? `No extra payment keeps the account above $1,000 with these settings, so pay the ${cents(e.card?.amount)} minimum for now.` : rec === 0 ? `Pay the ${cents(e.card?.amount)} minimum, with no extra for now.` : `The largest extra that keeps the account above $1,000 is <strong>${money(rec)} a month</strong> (${cents((e.card?.amount || 0) + rec)} on the ${ordinal(e.card?.schedule?.days?.[0] || 12)}). The card would be paid off in ${esc(recRun.payoff)} with about ${money(recRun.interest)} in interest.`}</p>
    <p class="muted small">Card balance ${cents(e.card?.balance)} at ${esc(e.rate)}%${e.card?.aprAssumed ? " (assumed rate)" : ""}. The flight plan's final payment on Nov 17 frees up its monthly amount from December.</p>
    <div class="scroll-x"><table class="table"><thead><tr><th>Takeout / week</th><th class="r">Low before Jan</th><th class="r">Low Jan–${esc(d(sim.end).split(" ")[0])}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function resetWhatIf() { state.whatIf = {}; recompute(); render(); }
async function saveWhatIf() {
  const w = state.whatIf;
  if (!hasWhatIf()) { toast("Nothing changed"); return; }
  await mutate(() => api("/api/plan", { method: "PUT", body: JSON.stringify(w) }), "Saved as your plan");
  state.whatIf = {}; recompute(); render();
}

// ---------- month by month / by paycheque ----------
function horizonField(id) {
  const cur = state.summary.inp.plan.planEnd;
  const opts = [...new Set([...HORIZONS, cur])].sort();
  return `<div><label for="${id}">Projection through</label><select id="${id}">${opts.map((h) => `<option value="${h}" ${h === cur ? "selected" : ""}>${esc(d(h, true))}</option>`).join("")}</select></div>`;
}
const monthName = (k, short) => new Date(toMs(k + "-01")).toLocaleString("en-CA", { month: short ? "short" : "long", year: "numeric", timeZone: "UTC" });
function views() {
  const S = state.summary;
  if (!S._views) S._views = { mv: monthlyView(S.inp, S.sim), pv: paychequeView(S.inp, S.sim) };
  return S._views;
}
// Starting cash: which accounts make up the forecast's opening balance.
const shortAcct = (label) => (String(label).match(/\b(\d{4})\b/) || [])[1] || label;
function cashLine(inp) {
  const c = inp.cash || [];
  if (c.length <= 1) return (c[0]?.label || "No cash account") ;
  return c.map((a) => shortAcct(a.label) + " " + cents(a.balance)).join(" + ");
}
function cashCard(inp) {
  const c = inp.cash || [];
  return `<section class="card" id="start-cash"><div class="card-head"><h2>Starting balance</h2><span class="muted small">${esc(d(inp.start, true))}</span></div>${kv([
    ...c.map((a) => [a.label + (a.asOf && a.asOf !== inp.start ? " (as of " + d(a.asOf) + ")" : ""), cents(a.balance)]),
    ["Total the forecast starts from", cents(inp.startBalance)],
  ])}<p class="muted small">Every account marked "counts as cash" (Lists → Accounts). Moving money between them doesn't change the forecast.</p>
    <button type="button" class="btn small" id="upd-balance">Update a balance</button></section>`;
}
function rentNote(mv) {
  if (mv.rent.length) return `Rent: ${mv.rent.map((r) => `${esc(r.label)} ${cents(r.amount)} on the ${r.days.map(ordinal).join(" & ")}`).join(", ")}.`;
  const off = items().filter((i) => isRentItem(i) && !i.on);
  return `<span class="tone-bad">${off.length ? `Rent (${esc(off.map((i) => i.label).join(", "))}) is switched off in Lists, so it isn't counted.` : "No rent found. Add a monthly bill named Rent, or in the Housing category, under Lists → Bills."}</span>`;
}
function renderMonthsTeaser() {
  const box = $("#wi-months"); if (!box) return;
  const { mv, pv } = views();
  const fail = mv.rows.filter((r) => r.pass === false), full = fail.filter((r) => !r.partial);
  const neg = pv.rows.filter((r) => r.belowZero), rentMiss = pv.rows.filter((r) => r.rentShort);
  box.innerHTML = kv([
    ["Months where pay doesn't cover the month's bills plus next month's rent", fail.length ? `${fail.length} of ${mv.rows.length}${fail[0] ? " (first " + monthName(fail[0].month, true) + (fail[0].partial ? ", partial" : "") + ")" : ""}` : "None", fail.length ? "bad" : "good"],
    ...(full.length !== fail.length ? [["Full months failing", String(full.length), full.length ? "bad" : "good"]] : []),
    ["Pay periods that go below $0", neg.length ? String(neg.length) + " (first " + d(neg[0].from) + ")" : "None", neg.length ? "bad" : "good"],
    ["Pay periods that can't cover rent on the 1st", rentMiss.length ? String(rentMiss.length) : "None", rentMiss.length ? "bad" : "good"],
  ]) + `<p class="muted small">${rentNote(mv)} Updates live as you move the sliders.</p>`;
}
function statusPill(r) {
  if (r.status === "unknown") return `<span class="pill">no rent found</span>`;
  return r.pass ? `<span class="pill good">✓ Pass</span>` : `<span class="pill bad">✗ Fail</span>`;
}
function entryRows(list, emptyText) {
  return list.length ? `<div class="entries">${list.map((x) => `<div><span class="e-date">${esc(d(x.date))}</span><span class="e-label">${esc(x.label)}</span><span class="e-amt ${x.amount >= 0 ? "tone-good" : ""}">${x.amount >= 0 ? "+" : ""}${esc(cents(x.amount))}</span></div>`).join("")}</div>` : `<p class="muted small">${esc(emptyText)}</p>`;
}
function spreadRow(spread, from, to) {
  return spread > 0.005 ? `<div class="entries"><div><span class="e-date">${esc(d(from))}–${esc(d(to))}</span><span class="e-label">Takeout and extras (spread daily)</span><span class="e-amt">${esc(cents(-spread))}</span></div></div>` : "";
}
function monthCard(r, mv) {
  const key = "m" + r.month, open = state.open.has(key);
  const partial = r.partial ? `partial: ${d(r.from)} to ${d(r.to)}` : "";
  const tone = r.pass === false ? "bad" : "";
  const mn = monthName(r.month, true), sign = (n) => (n >= 0 ? "+" : "-") + money(Math.abs(n));
  const after = r.afterNextRent === null ? "–" : sign(r.afterNextRent);
  return `<details class="mrow ${tone}" data-key="${key}" ${open ? "open" : ""}><summary>
      <span class="m-name"><strong>${esc(monthName(r.month))}</strong>${partial ? `<span class="pill warn">${esc(partial)}</span>` : ""}</span>
      <span class="m-c r tone-good" data-l="In">+${esc(money(r.moneyIn))}</span>
      <span class="m-c r" data-l="Out">-${esc(money(r.moneyOut))}</span>
      <span class="m-c r" data-l="Left"><span class="${r.net < 0 ? "tone-bad" : ""}">${esc(sign(r.net))}</span></span>
      <span class="m-c r" data-l="Rent ${esc(d(r.nextRentDate))}">${r.nextRent === null ? "–" : "-" + esc(money(r.nextRent))}</span>
      <span class="m-c r" data-l="After setting aside rent"><strong class="${r.pass === false ? "tone-bad" : r.pass ? "tone-good" : ""}">${esc(after)}</strong></span>
      <span class="m-status">${statusPill(r)}</span>
      <span class="m-pay small muted">Chequing ${esc(money(r.start))} on ${esc(d(r.from))} → ${esc(money(r.end))} on ${esc(d(r.to))}</span>
    </summary><div class="m-body"><div class="m-cols"><div>
      ${kv([
        ["Money in during " + mn + (r.partial ? " (partial)" : ""), "+" + cents(r.moneyIn), "good"],
        ["Money out during " + mn + (r.rentThisMonth ? ` (incl. rent ${money(r.rentThisMonth)})` : ""), "-" + cents(r.moneyOut)],
        ["Left (in − out)", (r.net >= 0 ? "+" : "") + cents(r.net), r.net < 0 ? "bad" : "good"],
        ["Set aside: rent on " + d(r.nextRentDate, true), r.nextRent === null ? "not found" : "-" + cents(r.nextRent)],
        ["Left after setting aside next rent", r.afterNextRent === null ? "–" : (r.afterNextRent >= 0 ? "+" : "") + cents(r.afterNextRent), r.pass === false ? "bad" : "good"],
      ])}</div><div>
      <h3>Chequing balance</h3>
      ${kv([
        ["At the start" + (r.month === mv.rows[0].month ? " (bank balance " + d(r.from) + ")" : " (" + d(r.from) + ")"), cents(r.start)],
        ["At the end (" + d(r.to) + ")", cents(r.end), r.end < 0 ? "bad" : ""],
      ])}
      ${r.partial && r.month === mv.rows[0].month ? `<p class="muted small">Partial month: only money in and out from ${esc(d(r.from))} on is counted; the balance already in chequing isn't counted as "in".</p>` : ""}</div></div>
      <details class="sub"><summary>Everything in ${esc(mn)}</summary>${entryRows(r.entries, "Nothing in or out.")}${spreadRow(r.spread, r.from, r.to)}</details>
    </div></details>`;
}
function payCard(r, n, pv) {
  const key = "p" + r.from, open = state.open.has(key);
  const tone = r.belowZero || r.rentShort ? "bad" : r.left < 1000 ? "warn" : "";
  const flags = [r.belowZero ? `<span class="pill bad">below $0, low ${esc(money(r.low))} ${esc(d(r.lowDate))}</span>` : "",
    ...r.rentChecks.map((c) => c.covered ? `<span class="pill">rent ${esc(d(c.date))} covered</span>` : `<span class="pill bad">can't cover rent ${esc(d(c.date))}: short ${esc(money(-c.gap))}</span>`)].join("");
  const title = r.isPay ? d(r.from) : "Now (" + d(r.from) + ")";
  return `<details class="prow ${tone}" data-key="${key}" ${open ? "open" : ""}><summary>
      <span class="m-name"><strong>${esc(title)}</strong><span class="muted small">to ${esc(d(r.to))}${r.nextPay ? "" : " (end)"}</span></span>
      <span class="m-c r" data-l="Going in">${esc(money(r.goingIn))}</span>
      <span class="m-c r tone-good" data-l="Pay">${r.payTotal ? "+" + esc(money(r.payTotal)) : "–"}</span>
      <span class="m-c r" data-l="Bills">-${esc(money(r.moneyOut))}</span>
      <span class="m-c r" data-l="Left"><strong class="${r.left < 0 ? "tone-bad" : ""}">${esc(money(r.left))}</strong></span>
      <span class="m-pays small muted">${r.pays.length ? esc(r.pays.map((x) => x.label).join(" + ")) : "Balance before the next pay"}</span>
      <span class="m-flags">${flags}</span>
    </summary><div class="m-body"><div class="m-cols"><div>
      ${kv([["Going in" + (r.isPay ? " (end of " + d(toIso(toMs(r.from) - DAY_MS)) + ")" : " (bank balance)"), cents(r.goingIn)], ...r.pays.map((x) => [x.label, "+" + cents(x.amount), "good"]), ...r.otherIn.map((x) => [x.label + " (" + d(x.date) + ")", "+" + cents(x.amount), "good"]), ["Bills before the next pay", "-" + cents(r.moneyOut)], ["Left before the next pay" + (r.nextPay ? " (" + d(r.nextPay) + ")" : ""), cents(r.left), r.left < 0 ? "bad" : ""], ["Lowest in this period", money(r.low) + " on " + d(r.lowDate), r.low < 0 ? "bad" : ""]])}</div><div>
      <h3>Bills due ${esc(d(r.from))} to ${esc(d(r.to))}</h3>${entryRows(r.bills, "No bills in this period.")}${spreadRow(r.spread, r.from, r.to)}
    </div></div></div></details>`;
}
function renderMonths(el) {
  const S = state.summary, sim = S.sim, { mv, pv } = views(), byPay = state.monthMode === "pay";
  const fail = mv.rows.filter((r) => r.pass === false), pass = mv.rows.filter((r) => r.pass);
  const head = byPay
    ? `<div class="mhead p"><span>Pay date</span><span class="r">Going in</span><span class="r">Pay</span><span class="r">Bills</span><span class="r">Left</span><span>Flags</span></div>`
    : `<div class="mhead"><span>Month</span><span class="r">In</span><span class="r">Out</span><span class="r">Left</span><span class="r">Next rent</span><span class="r">After setting aside rent</span><span>Pass?</span></div>`;
  el.innerHTML = `<div class="stack">
    <div class="seg" role="tablist"><button role="tab" data-m="month" class="${byPay ? "" : "active"}">Monthly</button><button role="tab" data-m="pay" class="${byPay ? "active" : ""}">By paycheque</button></div>
    ${hasWhatIf() ? `<p class="banner-inline">Showing your unsaved what-if. <a href="#plan">Change it</a> or tap Reset above.</p>` : ""}
    <p class="lead">${byPay ? "Each pay date to the day before the next. Bills listed are the ones due before the next pay." : !mv.rent.length ? "Each month: money in must pay that month's bills and leave next month's rent set aside." : fail.length ? `<strong class="tone-bad">${fail.length} of ${mv.rows.length} month${mv.rows.length > 1 ? "s" : ""}</strong> fail: the month's pay doesn't cover its bills and leave next month's rent set aside.` : "Every month's pay covers its bills and leaves next month's rent set aside."}</p>
    <section class="card"><div class="card-head"><div><h2>${byPay ? "By paycheque" : "Month by month"} through ${esc(d(sim.end, true))}</h2><div class="muted small">${rentNote(mv)} Starts from the cash balance of ${esc(cents(S.inp.startBalance))}${(S.inp.cash || []).length > 1 ? " (" + esc(cashLine(S.inp)) + ")" : ""} on ${esc(d(sim.start, true))}.</div></div><div class="m-hz">${horizonField("m-horizon")}</div></div>
      <div class="mlist ${byPay ? "pay" : ""}">${head}${byPay ? pv.rows.map((r, n) => payCard(r, n, pv)).join("") : mv.rows.map((r) => monthCard(r, mv)).join("")}</div>
      <p class="muted small">${byPay ? "Red: the balance dips below $0, or the money on hand the morning of the 1st (plus that day's deposits) doesn't cover rent. Amber: less than $1,000 left." : "The rule: money in during the month must pay everything that goes out that month (rent, groceries, all bills) and still leave the rent due on the 1st of next month. Left = In − Out; After setting aside rent = Left − next month's rent. Red rows fail. The grey line is the chequing balance at the start and end of the month."} Tap a row for its line items.</p>
    </section>
  </div>`;
  el.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { state.monthMode = b.dataset.m; render(); }));
  el.querySelectorAll("details.mrow, details.prow").forEach((x) => x.addEventListener("toggle", () => { x.open ? state.open.add(x.dataset.key) : state.open.delete(x.dataset.key); }));
  const hz = $("#m-horizon", el);
  hz.onchange = () => { state.whatIf.planEnd = hz.value; recompute(); render(); };
}

// ---------- lists ----------
function whenText(it) {
  const s = it.schedule || {};
  let t = s.type === "monthly" ? s.days.map(ordinal).join(" & ") + " monthly" : s.type === "biweekly" ? "Every 2 weeks from " + d(s.anchor) : s.type === "weekly" ? "Weekly from " + d(s.anchor) : s.type === "once" ? d(s.date, true) : "";
  if (it.from) t += ", from " + d(it.from, true);
  if (it.until) t += ", until " + d(it.until, true);
  return t;
}
function renderLists(el) {
  const g = state.listGroup;
  const list = items().filter((i) => i.group === g);
  const meta = GROUP_META[g];
  const sim = state.summary.sim;
  const _n = new Date(toMs(sim.start) + 60 * DAY_MS); const normalT = Date.UTC(_n.getUTCFullYear(), _n.getUTCMonth(), 15);
  const total = list.filter((i) => i.on && i.group !== "account" && i.group !== "oneoff" && activeOn(i, normalT)).reduce((s, i) => s + perMonth(i), 0);
  let head = g === "account" ? accountTotals(list) : g === "oneoff" ? `${list.length} entr${list.length === 1 ? "y" : "ies"}` : `${money(total)} in a normal month (${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][new Date(normalT).getUTCMonth()]} ${new Date(normalT).getUTCFullYear()}, switched-on items)`;
  el.innerHTML = `<div class="stack">
    <div class="seg" role="tablist">${Object.entries(GROUP_META).map(([k, m]) => `<button role="tab" data-g="${k}" class="${k === g ? "active" : ""}">${esc(m.title)}</button>`).join("")}</div>
    <section class="card"><div class="card-head"><div><h2>${esc(meta.title)}</h2><div class="muted small">${esc(meta.hint)}</div></div><button class="btn small primary" id="add-item">+ Add ${esc(meta.one)}</button></div>
      <div class="muted small" style="margin-bottom:6px">${esc(head)}</div>
      <div class="list">${list.length ? list.map(rowHtml).join("") : `<p class="empty">Nothing here yet.</p>`}</div>
    </section>
    ${g === "account" ? extrasHtml() : ""}
    ${g === "subscription" && state.data.notes?.leftOut ? `<section class="card"><p class="small muted" style="margin:0">${esc(state.data.notes.leftOut)}</p></section>` : ""}
  </div>`;
  el.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { state.listGroup = b.dataset.g; render(); }));
  $("#add-item", el).onclick = () => openEditor(null, g);
  el.querySelectorAll(".row").forEach((r) => {
    r.onclick = (ev) => { if (ev.target.closest(".switch")) return; const it = items().find((i) => i.id === r.dataset.id); if (isShiftItem(it)) openShiftForm(state, it); else openEditor(it); };
    const t = r.querySelector(".switch input");
    if (t) t.onchange = () => mutate(() => api("/api/items/" + encodeURIComponent(r.dataset.id), { method: "PATCH", body: JSON.stringify({ on: t.checked }) }), (t.checked ? "Switched on: " : "Switched off: ") + r.querySelector(".row-title").textContent.trim());
  });
}
function rowHtml(it) {
  const sim = state.summary.sim;
  let sub = whenText(it), amt = cents(it.amount), pills = "";
  if (it.group === "account") { sub = (it.kind === "liability" ? "Owed" : "Asset") + " · as of " + d(it.asOf, true); amt = cents(it.balance); if (it.role === "primary") pills += `<span class="pill">projection start</span>`; if (countsAsCash(it)) pills += `<span class="pill good">counts as cash</span>`; }
  if (it.group === "oneoff") { amt = (it.direction === "in" ? "+" : "-") + cents(it.amount); sub += " · " + (it.category || ""); if (isFunEntry(it)) pills += `<span class="pill">tracking only</span>`; }
  if (it.group === "income") amt = "+" + amt;
  if (isShiftItem(it)) { pills += `<span class="pill good">picked-up shift</span>`; sub = "Paid " + d(it.schedule?.date, true) + (it.shiftDate ? " · worked " + d(it.shiftDate, true) : "") + (it.hours ? " · " + it.hours + " h" : ""); }
  if (it.group === "debt") {
    const bits = [];
    if (it.balance !== undefined) bits.push(cents(it.balance) + " owed");
    if (it.apr !== undefined) bits.push(it.apr + "%" + (it.aprAssumed ? " (assumed)" : ""));
    if (it.role === "card") bits.push("paid off " + (sim.payoff || "–"));
    else if (it.balance !== undefined) { const p = payoffEstimate(it.balance, it.amount, it.apr); if (p) bits.push(p.months === Infinity ? "never paid off at this payment" : "paid off in ~" + p.months + " mo" + (it.apr === undefined ? " (rate unknown, interest left out)" : "")); }
    if (bits.length) sub += " · " + bits.join(" · ");
  }
  if (it.paidFrom) {
    const src = items().find((a) => a.id === it.paidFrom);
    sub += " · " + (it.group === "income" ? "into " : "from ") + (src ? src.label : it.paidFrom);
  }
  if (it.note) sub += " — " + it.note;
  const toggle = it.group === "account" ? "" : `<span class="switch" title="Count this in the projection"><input type="checkbox" aria-label="Include ${esc(it.label)}" ${it.on ? "checked" : ""}><span></span></span>`;
  return `<div class="row ${it.on || it.group === "account" ? "" : "off"}" data-id="${esc(it.id)}"><div><div class="row-title">${esc(it.label)}${pills}</div><div class="row-sub">${esc(sub)}</div></div><div class="row-amt">${esc(amt)}</div>${toggle || "<span></span>"}</div>`;
}
function accountTotals(list) {
  const a = list.filter((i) => i.kind !== "liability").reduce((s, i) => s + i.balance, 0), l = list.filter((i) => i.kind === "liability").reduce((s, i) => s + i.balance, 0);
  return `Assets ${money(a)} · Owed ${money(l)} · Net ${money(a - l)}`;
}
function extrasHtml() {
  const n = state.data.notes || {};
  const c = n.credit;
  return `<div class="grid2">${c ? `<section class="card"><div class="card-head"><h2>Credit report</h2><span class="muted small">${esc(c.source)}</span></div>${kv([["Credit score", c.score + " (" + c.band + ")"], ["Card utilization", c.utilization, "warn"], ["On-time payments", c.onTime], ["Collections or derogatory marks", String(c.collections)]])}<p class="muted small">Keeping card balances under 30% of their limits helps a credit score most.</p></section>` : ""}</div>`;
}

// ---------- editor sheet ----------
function openEditor(it, group) {
  const g = it ? it.group : group;
  const isNew = !it;
  const s = it?.schedule || { type: g === "oneoff" ? "once" : "monthly", days: [1] };
  const f = $("#sheet-form");
  const sched = g === "account" ? "" : `
    <div class="field-row"><div><label for="f-stype">How often</label><select id="f-stype" ${g === "oneoff" ? "disabled" : ""}>
      <option value="monthly" ${s.type === "monthly" ? "selected" : ""}>Monthly</option><option value="biweekly" ${s.type === "biweekly" ? "selected" : ""}>Every 2 weeks</option><option value="weekly" ${s.type === "weekly" ? "selected" : ""}>Weekly</option><option value="once" ${s.type === "once" ? "selected" : ""}>Once</option></select></div>
    <div id="f-when-days"><label for="f-days">Day(s) of month</label><input type="text" id="f-days" inputmode="numeric" placeholder="e.g. 5, 20" value="${esc((s.days || []).join(", "))}"></div>
    <div id="f-when-date"><label for="f-date" id="f-date-label">Date</label><input type="date" id="f-date" value="${esc(s.anchor || s.date || state.data.today)}"></div></div>
    ${g === "oneoff" ? "" : `<p class="muted small" id="f-sched-help" style="margin:0">For twice a month (like the 5th and 20th), choose Monthly and enter both days, e.g. 5, 20. Every 2 weeks needs a first date. Weekend and holiday deposits already shift to the previous business day.</p>
    <div class="chip-row" id="f-presets"><button type="button" data-preset="monthly">Monthly</button><button type="button" data-preset="5-20">5th &amp; 20th</button><button type="button" data-preset="biweekly">Every 2 weeks</button><button type="button" data-preset="weekly">Weekly</button></div>
    <div class="field-row"><div><label for="f-from">Starts (optional)</label><input type="date" id="f-from" value="${esc(it?.from || "")}"></div><div><label for="f-until">Ends (optional)</label><input type="date" id="f-until" value="${esc(it?.until || "")}"></div></div>`}`;
  f.innerHTML = `<h2>${isNew ? "Add " + esc(GROUP_META[g].one) : "Edit " + esc(it.label)}</h2>
    ${g === "oneoff" ? `<div class="kind-toggle"><button type="button" data-dir="out" class="${(it?.direction || "out") === "out" ? "active" : ""}">Expense</button><button type="button" data-dir="in" class="${it?.direction === "in" ? "active" : ""}">Income</button></div>` : ""}
    <div><label for="f-label">Name</label><input type="text" id="f-label" maxlength="120" required value="${esc(it?.label || "")}"></div>
    ${g === "account" ? `<div class="field-row"><div><label for="f-balance">Balance</label><input type="number" id="f-balance" step="0.01" inputmode="decimal" required value="${esc(it?.balance ?? "")}"></div><div><label for="f-kind">Type</label><select id="f-kind" ${it?.role === "primary" ? "disabled" : ""}><option value="asset" ${it?.kind !== "liability" ? "selected" : ""}>Asset</option><option value="liability" ${it?.kind === "liability" ? "selected" : ""}>Owed</option></select></div></div>
      <div><label for="f-asof">Balance as of</label><input type="date" id="f-asof" value="${esc(it?.asOf || state.data.today)}"></div>${it?.role === "primary" ? `<p class="muted small" style="margin:0">The projection starts on this date. Update the balance and date after checking the bank.</p>` : ""}
      ${sw("f-cash", "Counts as cash (part of the forecast's starting balance)", it ? countsAsCash(it) : false)}`
      : `<div class="field-row"><div><label for="f-amount">Amount</label><input type="number" id="f-amount" step="0.01" min="0" inputmode="decimal" required value="${esc(it?.amount ?? "")}"></div><div><label for="f-cat">Category</label><input type="text" id="f-cat" list="cat-list" value="${esc(it?.category || (g === "subscription" ? "Subscriptions" : g === "debt" ? "Debts" : g === "income" ? "Income" : ""))}"><datalist id="cat-list">${CATS.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div></div>`}
    ${g !== "account" ? `<div><label for="f-paid">${g === "income" ? "Deposited into" : "Paid from"}</label><select id="f-paid"><option value="">Not specified</option>${items().filter((a) => a.group === "account" && a.kind !== "liability").map((a) => `<option value="${esc(a.id)}" ${it?.paidFrom === a.id ? "selected" : ""}>${esc(a.label)}</option>`).join("")}</select><p class="muted small" style="margin:4px 0 0">Label only — the forecast still starts from every account marked “counts as cash.”</p></div>` : ""}
    ${sched}
    ${g === "debt" ? `<div class="field-row"><div><label for="f-dbal">Balance owed (optional)</label><input type="number" id="f-dbal" step="0.01" min="0" value="${esc(it?.balance ?? "")}"></div><div><label for="f-apr">Interest rate % (optional)</label><input type="number" id="f-apr" step="0.01" min="0" value="${esc(it?.apr ?? "")}"></div></div>` : ""}
    <div><label for="f-note">Note</label><textarea id="f-note" maxlength="500">${esc(it?.note || "")}</textarea></div>
    ${g === "account" ? "" : sw("f-on", "Count it in the projection", it ? it.on : true)}
    <p class="error" id="f-error" hidden></p>
    <div class="sheet-actions">${!isNew && it.role !== "primary" ? `<button type="button" class="btn danger" id="f-delete">Delete</button>` : ""}<span class="spacer"></span><button type="button" class="btn" id="f-cancel">Cancel</button><button type="submit" class="btn primary" id="f-save">${isNew ? "Add" : "Save"}</button></div>`;
  let dir = it?.direction || "out";
  f.querySelectorAll(".kind-toggle button").forEach((b) => (b.onclick = () => { dir = b.dataset.dir; f.querySelectorAll(".kind-toggle button").forEach((x) => x.classList.toggle("active", x === b)); }));
  const syncSched = () => {
    const st = $("#f-stype", f); if (!st) return;
    const t = st.value;
    $("#f-when-days", f).hidden = t !== "monthly";
    $("#f-when-date", f).hidden = t === "monthly";
    $("#f-date-label", f).textContent = t === "once" ? "Date" : "First date";
  };
  if ($("#f-stype", f)) { $("#f-stype", f).onchange = syncSched; syncSched(); }
  f.querySelectorAll("#f-presets button").forEach((b) => (b.onclick = () => {
    const p = b.dataset.preset;
    if (p === "5-20") { $("#f-stype", f).value = "monthly"; $("#f-days", f).value = "5, 20"; }
    else { $("#f-stype", f).value = p; }
    syncSched();
  }));
  const dlg = $("#sheet");
  $("#f-cancel", f).onclick = () => dlg.close();
  if ($("#f-delete", f)) $("#f-delete", f).onclick = () => askDelete(`Delete "${it.label}"?`, async () => {
    dlg.close();
    await mutate(() => api("/api/items/" + encodeURIComponent(it.id), { method: "DELETE" }), "Deleted " + it.label);
  }, "Delete " + it.label + "?");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $("#f-error", f); err.hidden = true;
    const v = (id) => $("#" + id, f)?.value;
    const body = { group: g, label: v("f-label"), note: v("f-note") || "" };
    if (g === "account") { body.balance = v("f-balance"); body.asOf = v("f-asof"); if (it?.role !== "primary") body.kind = v("f-kind"); body.counts_as_cash = (body.kind || it?.kind || "asset") !== "liability" && $("#f-cash", f).checked; }
    else {
      body.amount = v("f-amount"); body.category = v("f-cat");
      const t = g === "oneoff" ? "once" : v("f-stype");
      body.schedule = t === "monthly" ? { type: t, days: String(v("f-days")).split(/[^0-9]+/).filter(Boolean).map(Number) } : t === "once" ? { type: t, date: v("f-date") } : { type: t, anchor: v("f-date") };
      if (g !== "oneoff") { body.from = v("f-from") || null; body.until = v("f-until") || null; }
      body.on = $("#f-on", f).checked;
      if (g === "oneoff") body.direction = dir;
      body.paidFrom = v("f-paid") || "";
      if (g === "debt") { body.balance = v("f-dbal"); body.apr = v("f-apr"); if (it?.apr !== undefined && String(it.apr) === body.apr) delete body.apr; }
    }
    try {
      $("#f-save", f).disabled = true;
      if (isNew) await api("/api/items", { method: "POST", body: JSON.stringify(body) });
      else await api("/api/items/" + encodeURIComponent(it.id), { method: "PATCH", body: JSON.stringify(body) });
      dlg.close();
      await load();
      toast((isNew ? "Added " : "Saved ") + body.label, true);
    } catch (e) { err.textContent = e.message; err.hidden = false; $("#f-save", f).disabled = false; }
  };
  dlg.showModal();
  if (isNew) setTimeout(() => $("#f-label", f).focus(), 50);
}

function openQuickAdd(opts) {
  if (state.openSpendForm) return state.openSpendForm(opts || {});
  openQuickAddLegacy();
}
function openQuickAddLegacy() {
  const f = $("#sheet-form"), dlg = $("#sheet");
  let dir = "out";
  f.innerHTML = `<h2>Quick add</h2>
    <div class="kind-toggle"><button type="button" data-dir="out" class="active">Expense</button><button type="button" data-dir="in">Income</button></div>
    <div><label for="q-amount">Amount</label><input type="number" id="q-amount" step="0.01" min="0" inputmode="decimal" required placeholder="0.00"></div>
    <div><label for="q-label">What was it?</label><input type="text" id="q-label" maxlength="120" required placeholder="e.g. Car repair"></div>
    <div class="field-row"><div><label for="q-date">Date</label><input type="date" id="q-date" value="${esc(state.data.today)}"></div><div><label for="q-cat">Category</label><input type="text" id="q-cat" list="q-cats" value="Other"><datalist id="q-cats">${CATS.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div></div>
    <p class="muted small" style="margin:0">One-offs count in the projection on their date. Expenses dated on or before the chequing balance date (${esc(d(state.summary.sim.start, true))}) are already in that balance and are not subtracted again.</p>
    <p class="error" id="q-error" hidden></p>
    <div class="sheet-actions"><span class="spacer"></span><button type="button" class="btn" id="q-cancel">Cancel</button><button type="submit" class="btn primary" id="q-save">Add</button></div>`;
  f.querySelectorAll(".kind-toggle button").forEach((b) => (b.onclick = () => { dir = b.dataset.dir; f.querySelectorAll(".kind-toggle button").forEach((x) => x.classList.toggle("active", x === b)); $("#q-cat", f).value = dir === "in" ? "Income" : "Other"; }));
  $("#q-cancel", f).onclick = () => dlg.close();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      $("#q-save", f).disabled = true;
      await api("/api/transactions", { method: "POST", body: JSON.stringify({ kind: dir === "in" ? "income" : "expense", amount: $("#q-amount", f).value, label: $("#q-label", f).value, date: $("#q-date", f).value, category: $("#q-cat", f).value }) });
      dlg.close(); await load(); toast("Added " + $("#q-label", f).value, true);
    } catch (e) { $("#q-error", f).textContent = e.message; $("#q-error", f).hidden = false; $("#q-save", f).disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => $("#q-amount", f).focus(), 50);
}

// ---------- activity ----------
function renderActivity(el) {
  const log = state.data.log;
  const fmtTs = (ts) => new Date(ts).toLocaleString("en-CA", { timeZone: "UTC", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const canUndo = log.some((l) => l.undoable && !l.undone);
  el.innerHTML = `<div class="stack">
    <section class="card"><div class="card-head"><div><h2>Activity</h2><div class="muted small">Every change, who made it and when. Newest first.</div></div><button class="btn small" id="act-undo" ${canUndo ? "" : "disabled"}>Undo last change</button></div>
      <div>${log.map((l) => `<div class="log-item ${l.undone ? "undone" : ""}"><div class="log-meta"><span class="log-who">${esc(l.actor)}</span><span>${esc(fmtTs(l.ts))}</span><span class="pill">${esc(l.action)}</span>${l.undone ? '<span class="pill warn">undone</span>' : ""}</div><div class="log-text">${esc(l.summary)}</div></div>`).join("") || '<p class="empty">No changes yet.</p>'}</div>
    </section>
    <section class="card"><div class="card-head"><h2>Every deposit and bill</h2><select id="log-month" style="width:auto;min-height:36px"></select></div><div id="ledger" class="scroll-x"></div><p class="muted small">Takeout and extras${groceryCapOf(state.data.plan) ? " and the rest of the grocery cap" : ""} are spread evenly across each day and not listed.</p></section>
  </div>`;
  $("#act-undo", el).onclick = doUndo;
  const sim = state.summary.sim, keys = Object.keys(sim.months);
  state.logMonth ||= keys[Math.min(1, keys.length - 1)];
  const sel = $("#log-month", el);
  sel.innerHTML = keys.map((k) => `<option value="${k}" ${k === state.logMonth ? "selected" : ""}>${esc(new Date(toMs(k + "-01")).toLocaleString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }))}</option>`).join("");
  const draw = () => {
    const rows = sim.log.filter((r) => r.date.startsWith(state.logMonth));
    $("#ledger", el).innerHTML = `<table class="table"><thead><tr><th>Date</th><th>Item</th><th class="r">Amount</th><th class="r">Balance</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(d(r.date))}</td><td>${esc(r.label)}</td><td class="r ${r.amount >= 0 ? "tone-good" : ""}">${r.amount >= 0 ? "+" : ""}${esc(cents(r.amount))}</td><td class="r ${r.balance < 0 ? "tone-bad" : ""}">${esc(money(r.balance))}</td></tr>`).join("")}</tbody></table>`;
  };
  sel.onchange = () => { state.logMonth = sel.value; draw(); };
  draw();
}

// ---------- shell ----------
function render() {
  const el = $("#view");
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab || (b.dataset.tab === "month" && FORECAST_TABS.includes(state.tab))));
  if (state.tab === "month") renderMonth(el, state);
  else ({ home: renderHome, plan: renderPlan, months: renderMonths, lists: renderLists, activity: renderActivity })[state.tab](el);
  if (FORECAST_TABS.includes(state.tab)) {
    el.insertAdjacentHTML("afterbegin", forecastNav());
    el.querySelectorAll("[data-fc]").forEach((b) => (b.onclick = () => setTab(b.dataset.fc)));
  }
  const canUndo = state.data.log.some((l) => l.undoable && !l.undone);
  $("#undo-btn").disabled = !canUndo;
}
function setTab(t) { state.tab = t; if (location.hash !== "#" + t) history.replaceState(null, "", "#" + t); render(); window.scrollTo(0, 0); }
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
$("#undo-btn").onclick = doUndo;
installSheetMotion($("#sheet"));
installDetailsMotion(document);
attachForms({ api, load, toast, state, items, openEditor, CATS });
// + button: a small menu with every add/log action (replaces the quick-action row on Month).
const fab = $("#fab"), fabMenu = $("#fab-menu");
let fabTimer = null;
const fabReduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function setFabMenu(open, focusFab) {
  clearTimeout(fabTimer);
  fab.classList.toggle("open", open);
  fab.setAttribute("aria-expanded", String(open));
  if (open) {
    fabMenu.hidden = false;
    fabMenu.getBoundingClientRect(); // start the transition from the hidden pose
    fabMenu.classList.add("show");
    fabMenu.querySelector("button")?.focus({ preventScroll: true });
  } else if (!fabMenu.hidden) {
    fabMenu.classList.remove("show");
    fabTimer = setTimeout(() => { fabMenu.hidden = true; }, fabReduce() ? 0 : 200);
    if (focusFab) fab.focus({ preventScroll: true });
  }
}
const fabActions = {
  spend: () => state.openSpendForm ? state.openSpendForm({}) : openQuickAdd(),
  fun: () => state.openSpendForm?.({ category: "Fun money" }),
  shift: () => openShiftForm(state, null),
  income: () => openEditor(null, "income"),
  bill: () => openEditor(null, "bill"),
  balance: () => state.openBalanceForm?.(),
};
fab.onclick = (ev) => { ev.stopPropagation(); setFabMenu(!fab.classList.contains("open")); };
fabMenu.querySelectorAll("[data-add]").forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); setFabMenu(false); fabActions[b.dataset.add]?.(); }));
document.addEventListener("click", (ev) => { if (fab.classList.contains("open") && !fabMenu.contains(ev.target)) setFabMenu(false); });
document.addEventListener("keydown", (ev) => {
  if (!fab.classList.contains("open")) return;
  if (ev.key === "Escape") { ev.preventDefault(); setFabMenu(false, true); return; }
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    const bs = [...fabMenu.querySelectorAll("button")], i = bs.indexOf(document.activeElement);
    bs[(i + (ev.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length].focus(); ev.preventDefault();
  }
});
$("#banner-reset").onclick = resetWhatIf;
$("#banner-save").onclick = saveWhatIf;
$("#logout-btn").onclick = async () => { await fetch("/api/logout", { method: "POST", headers: { "X-Requested-With": "budget-app" } }); location.reload(); };
const theme = localStorage.getItem("theme");
if (theme) document.documentElement.dataset.theme = theme;
$("#theme-btn").onclick = () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "light" : "dark";
  localStorage.setItem("theme", document.documentElement.dataset.theme);
};
// Month grid goes 1 <-> 2 columns at 820px: re-render so the pinned masonry columns are rebuilt.
for (const q of ["(min-width: 820px)", "(min-width: 1180px)"]) matchMedia(q).addEventListener("change", () => { if (state.tab === "month" && state.data) render(); });
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => state.tab === "home" && render(), 200); });
const params = new URLSearchParams(location.search);
const h = location.hash.slice(1);
if (TABS.includes(h)) state.tab = h;
if (h === "forecast") state.tab = "home";
if (/^\d{4}-\d{2}$/.test(params.get("month") || "")) state.month = params.get("month");
if (params.get("mode") === "pay") state.monthMode = "pay";
if (params.get("list") && GROUP_META[params.get("list")]) state.listGroup = params.get("list");
load().catch((e) => ($("#view").innerHTML = `<p class="pad error">${esc(e.message)}</p>`));
setInterval(() => { if (!document.hidden && !$("#sheet").open && !hasWhatIf()) load().catch(() => {}); }, 60000);
addEventListener("hashchange", () => { const t = location.hash.slice(1) === "forecast" ? "home" : location.hash.slice(1); if (TABS.includes(t) && t !== state.tab && state.data) { state.tab = t; render(); } });
