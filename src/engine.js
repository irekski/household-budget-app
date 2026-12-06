// Business days and holidays live in ./holidays.js (shared with the Bills calendar's holiday markers).
import { easterSunday, paymentHolidays, isBusinessDay, prevBusinessDay, nextBusinessDay } from "./holidays.js";
export { easterSunday, paymentHolidays, isBusinessDay, prevBusinessDay, nextBusinessDay };
// Projection engine. Shared by the Worker (API summaries) and the browser app.
// A daily cash-flow walk from the
// balance date to the plan end, with outflows starting the day after the balance date.

export const DAY_MS = 86400000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const EXTRA_OPTIONS = [0, 250, 500, 750, 1000, 1500];

export function toMs(iso) {
  if (!iso) return undefined;
  const [y, m, d] = String(iso).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}
export function toIso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
export function dateLabel(ms, withYear) {
  const d = new Date(ms);
  return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + (withYear ? ", " + d.getUTCFullYear() : "");
}
export function shortLabel(ms) {
  const d = new Date(ms);
  return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + (d.getUTCFullYear() !== 2026 ? " '" + String(d.getUTCFullYear()).slice(2) : "");
}
export function monthYear(ms) {
  const d = new Date(ms);
  return MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear();
}

export function activeOn(item, t) {
  const from = toMs(item.from), until = toMs(item.until);
  return (from === undefined || t >= from) && (until === undefined || t <= until);
}

// Is a recurring item due on day t (UTC midnight ms)?
export function dueOn(item, t, dom, opts = {}) {
  if (!activeOn(item, t)) return false;
  const s = item.schedule || {};
  if (s.type === "biweekly") {
    const a = toMs(s.anchor);
    return t >= a && Math.round((t - a) / DAY_MS) % 14 === 0;
  }
  if (s.type === "weekly") {
    const a = toMs(s.anchor);
    return t >= a && Math.round((t - a) / DAY_MS) % 7 === 0;
  }
  if (s.type === "monthly") {
    const days = s.days || [];
    if (days.indexOf(dom) >= 0) return true;
    // A bill on the 29th-31st falls on the last day of shorter months.
    const last = new Date(t + DAY_MS).getUTCDate() === 1;
    return last && days.some((d) => d > dom);
  }
  if (s.type === "once") return toMs(s.date) === t;
  return false;
}

// ---- Payments Canada business days --------------------------------------------------------------
// Bank deposits (ACSS/Lynx) don't settle on weekends or on the federal holidays in Payments Canada
// Rule 2: New Year's Day, Good Friday, Victoria Day, Canada Day, Labour Day, National Day for Truth and
// Reconciliation, Thanksgiving, Remembrance Day, Christmas Day, Boxing Day. When one falls on a Saturday
// or Sunday, the substitute weekday (the next weekday not already closed) is closed instead.
// Provincial-only days (Family Day, Civic Holiday, Easter Monday, Saint-Jean-Baptiste) are NOT closures.
// Checked against payments.ca/system-closure-schedule (2026, 2027) and canada-holidays.ca (2028).
// Bills, subscriptions and debts on a weekend or Payments Canada holiday come out on the NEXT business day
// (repeatedly, so a bill may move into the next month), mirroring income. One-off spends are logged on their real
// dates and never move. Returns how many scheduled payments come out on day t (normally 0 or 1).
export function outDueCount(item, t) {
  if (payRule.exactDates) return dueOn(item, t, new Date(t).getUTCDate()) ? 1 : 0;
  if (!isBusinessDay(t)) return 0;
  let n = 0;
  for (let k = 0; k <= 10; k++) {
    const s = t - k * DAY_MS;
    if (dueOn(item, s, new Date(s).getUTCDate()) && nextBusinessDay(s) === t) n++;
    if (k > 0 && isBusinessDay(s)) break; // anything earlier would come out on s or before, never on t
  }
  return n;
}
export function billLandsOn(iso) { const t = toMs(iso); return toIso(payRule.exactDates ? t : nextBusinessDay(t)); }
// Income lands on its scheduled day, or the business day before when that day is a weekend or a
// Payments Canada holiday (repeatedly, so it may move into the previous month). Returns how many
// scheduled pays land on day t (normally 0 or 1).
// Test hook only (parity checks, which pays on the exact scheduled day).
export const payRule = { exactDates: false };
export function incomeDueCount(item, t) {
  if (payRule.exactDates) return dueOn(item, t, new Date(t).getUTCDate()) ? 1 : 0;
  if (!isBusinessDay(t)) return 0;
  let n = 0;
  for (let k = 0; k <= 10; k++) {
    const s = t + k * DAY_MS;
    if (dueOn(item, s, new Date(s).getUTCDate()) && prevBusinessDay(s) === t) n++;
    if (k > 0 && isBusinessDay(s)) break; // anything later would land on s or after, never on t
  }
  return n;
}

// ---- Grocery cap ------------------------------------------------------------------------------
// One monthly cap (plan.groceryCap, stored in its own settings key and passed in by the worker/UI).
// With a cap: actual Groceries spends (one-off "out" entries, category Groceries) count as they're
// logged, and whatever is left of the cap in a month (cap - spent, floored at 0) is spread evenly over
// that month's remaining days (from the balance date on, today included). Dated Groceries items
// (bills like the weekly top-ups) and the plan's every-61-days grocery run are ignored, so nothing
// is counted twice. Without a cap nothing changes.
export const GROCERY_CAT = "Groceries";
export const isGroceryCat = (c) => typeof c === "string" && c.trim().toLowerCase() === "groceries";
export const isGrocerySpend = (l) => l.group === "oneoff" && l.direction !== "in" && isGroceryCat(l.category);
export function groceryCapOf(plan) { const c = Number(plan?.groceryCap); return Number.isFinite(c) && c > 0 ? Math.round(c * 100) / 100 : null; }
// Items the forecast skips while a cap is on (data is untouched).
export function groceryIgnored(lines) { return lines.filter((l) => l.group !== "oneoff" && l.group !== "income" && l.group !== "account" && isGroceryCat(l.category)); }
// Spent per month: { "YYYY-MM": amount }, from the switched-on spend entries.
export function grocerySpent(lines) {
  const out = {};
  for (const l of lines) if (isGrocerySpend(l) && l.schedule?.type === "once" && l.schedule.date) { const k = l.schedule.date.slice(0, 7); out[k] = Math.round(((out[k] || 0) + Number(l.amount)) * 100) / 100; }
  return out;
}
// The amount still reserved for groceries on day t (0 before the balance date). Cents add up exactly to the month's remainder.
export function groceryReserveOn(cap, spent, startMs, t) {
  if (!cap || t < startMs) return 0;
  const d = new Date(t), y = d.getUTCFullYear(), mo = d.getUTCMonth();
  const first = Math.max(Date.UTC(y, mo, 1), startMs), last = Date.UTC(y, mo + 1, 0);
  const n = Math.round((last - first) / DAY_MS) + 1, k = Math.round((t - first) / DAY_MS);
  const key = toIso(t).slice(0, 7);
  const left = Math.max(0, Math.round((cap - (spent[key] || 0)) * 100));
  return (Math.round((left * (k + 1)) / n) - Math.round((left * k) / n)) / 100;
}
// What the Groceries card shows for month key (YYYY-MM), as of todayIso.
// Per-store totals from each Groceries spend's "what" text (the label): trimmed, case-insensitive; blank = "Other".
export const GROCERY_STORES = ["MegaMart", "Fresh Market", "Corner Mart", "Valley Foods", "Harvest Co", "Green Basket"];
export function groceryStores(entries) {
  const by = new Map();
  for (const e of entries || []) {
    const raw = String(e.label ?? "").trim().replace(/\s+/g, " ");
    const blank = !raw || /^one-off expense$/i.test(raw); // the API's placeholder when no "what" was given
    const k = blank ? "\u0000other" : raw.toLowerCase();
    const name = !blank ? GROCERY_STORES.find((n) => n.toLowerCase() === k) || raw : "Other";
    const g = by.get(k) || { store: name, amount: 0, count: 0 };
    g.amount += Number(e.amount) || 0; g.count++; by.set(k, g);
  }
  const total = [...by.values()].reduce((t, g) => t + g.amount, 0);
  return [...by.values()].map((g) => ({ ...g, amount: Math.round(g.amount * 100) / 100, share: total > 0 ? Math.round((g.amount / total) * 1000) / 1000 : 0 }))
    .sort((a, b) => b.amount - a.amount || a.store.localeCompare(b.store));
}
export function groceryStatus(lines, plan, key, todayIso) {
  const cap = groceryCapOf(plan);
  const spent = grocerySpent(lines)[key] || 0;
  const [y, m] = key.split("-").map(Number);
  const last = toIso(Date.UTC(y, m, 0)), first = `${key}-01`;
  const state = todayIso > last ? "past" : todayIso < first ? "future" : "current";
  const daysLeft = state === "past" ? 0 : state === "future" ? Number(last.slice(8)) : Number(last.slice(8)) - Number(todayIso.slice(8)) + 1;
  const remaining = cap === null ? null : Math.round((cap - spent) * 100) / 100;
  const ratio = cap ? spent / cap : 0;
  const level = cap === null ? "none" : spent > cap + 0.004 ? "over" : ratio >= 0.8 ? "near" : "ok";
  const entries = lines.filter((l) => isGrocerySpend(l) && l.schedule?.date?.startsWith(key)).map((l) => ({ id: l.id, date: l.schedule.date, label: l.label, amount: Number(l.amount) })).sort((a, b) => (a.date < b.date ? -1 : 1));
  return { month: key, cap, spent, remaining, over: remaining !== null && remaining < 0 ? -remaining : 0, level, state, daysLeft, perDayLeft: cap !== null && daysLeft > 0 && remaining > 0 ? Math.round((remaining / daysLeft) * 100) / 100 : 0, entries, stores: groceryStores(entries) };
}

// ---- Fun money envelope (tracking only) ------------------------------------------------------------
// One-off spends with the category "Fun money" are only tracked: they're already in the bank balance that gets
// set from the bank app, so buildInputs() drops them and the forecast, balances, lows and month totals never
// see them. The Fun money card shows the month's spend against an optional monthly budget (settings key "funCap").
export const FUN_CAT = "Fun money";
export const isFunCat = (c) => typeof c === "string" && c.trim().toLowerCase() === "fun money";
export const isFunEntry = (l) => !!l && l.group === "oneoff" && isFunCat(l.category);
const r2 = (n) => Math.round(n * 100) / 100;
export function funCapOf(v) { const c = Number(v && typeof v === "object" ? v.amount : v); return v !== null && v !== undefined && Number.isFinite(c) && c > 0 ? r2(c) : null; }
// What the Fun money card shows for month key (YYYY-MM): items = all stored items (switched-off ones are skipped).
export function funStatus(items, capIn, key, todayIso) {
  const cap = funCapOf(capIn);
  const [y, m] = key.split("-").map(Number);
  const last = toIso(Date.UTC(y, m, 0)), first = `${key}-01`;
  const state = todayIso > last ? "past" : todayIso < first ? "future" : "current";
  const daysLeft = state === "past" ? 0 : state === "future" ? Number(last.slice(8)) : Number(last.slice(8)) - Number(todayIso.slice(8)) + 1;
  const entries = (items || []).filter((l) => l.on !== false && isFunEntry(l) && l.direction !== "in" && l.schedule?.type === "once" && l.schedule.date?.startsWith(key))
    .map((l) => ({ id: l.id, date: l.schedule.date, label: l.label, amount: Number(l.amount) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const spent = r2(entries.reduce((s, e) => s + e.amount, 0));
  const remaining = cap === null ? null : r2(cap - spent);
  const level = cap === null ? "none" : spent > cap + 0.004 ? "over" : spent / cap >= 0.8 ? "near" : "ok";
  return { month: key, trackingOnly: true, cap, spent, remaining, over: remaining !== null && remaining < 0 ? -remaining : 0, level, state, daysLeft, entries };
}

// ---- Eating out log (tracking display only; still counts in the forecast) ----------------------
// One-off spends with category "Eating out" (restaurants, DashDine, etc.) already hit the forecast
// like any other one-off. This helpers only totals them for the month card / CLI: spent, entries,
// and a per-place breakdown from each spend's "what" text (the label), same idea as grocery stores.
// Optional monthly cap on spent (settings key "eatingOutCap") is display-only — never changes the forecast.
export const EATING_OUT_CAT = "Eating out";
export const isEatingOutCat = (c) => typeof c === "string" && c.trim().toLowerCase() === "eating out";
export const isEatingOutSpend = (l) => !!l && l.group === "oneoff" && l.direction !== "in" && isEatingOutCat(l.category);
export const EATING_OUT_PLACES = ["DashDine", "RoadEats", "CartLine", "RunMeal", "Fooddash", "BurgerBarn", "Cup & Cone", "Bean Bar", "Root Stand", "Sub Stop", "Slice Shop", "Noodle House", "Taco Town", "Pita Place"];
export function eatingOutPlaces(entries) {
  const by = new Map();
  for (const e of entries || []) {
    const raw = String(e.label ?? "").trim().replace(/\s+/g, " ");
    const blank = !raw || /^one-off expense$/i.test(raw);
    const lower = blank ? "" : raw.toLowerCase();
    let name = "Other", key = "\u0000other";
    if (!blank) {
      const known = EATING_OUT_PLACES.find((n) => {
        const nk = n.toLowerCase();
        return lower === nk || lower.startsWith(nk + " ") || lower.startsWith(nk + "(") || lower.startsWith(nk + "-");
      });
      name = known || raw; key = known ? known.toLowerCase() : lower;
    }
    const g = by.get(key) || { place: name, amount: 0, count: 0 };
    g.amount += Number(e.amount) || 0; g.count++; by.set(key, g);
  }
  const total = [...by.values()].reduce((t, g) => t + g.amount, 0);
  return [...by.values()].map((g) => ({ ...g, amount: Math.round(g.amount * 100) / 100, share: total > 0 ? Math.round((g.amount / total) * 1000) / 1000 : 0 }))
    .sort((a, b) => b.amount - a.amount || a.place.localeCompare(b.place));
}
export function eatingOutCapOf(v) { const c = Number(v && typeof v === "object" ? v.amount : v); return v !== null && v !== undefined && Number.isFinite(c) && c > 0 ? Math.round(c * 100) / 100 : null; }
// Cap is display-only (settings key eatingOutCap). Unlike the grocery cap it does NOT change the forecast:
// Eating out spends still count in balances / Cash flow exactly as before.
export function eatingOutStatus(items, capIn, key, todayIso) {
  const cap = eatingOutCapOf(capIn);
  const [y, m] = key.split("-").map(Number);
  const last = toIso(Date.UTC(y, m, 0)), first = `${key}-01`;
  const state = todayIso > last ? "past" : todayIso < first ? "future" : "current";
  const daysLeft = state === "past" ? 0 : state === "future" ? Number(last.slice(8)) : Number(last.slice(8)) - Number(todayIso.slice(8)) + 1;
  const entries = (items || []).filter((l) => l.on !== false && isEatingOutSpend(l) && l.schedule?.type === "once" && l.schedule.date?.startsWith(key))
    .map((l) => ({ id: l.id, date: l.schedule.date, label: l.label, amount: Number(l.amount) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const spent = Math.round(entries.reduce((s, e) => s + e.amount, 0) * 100) / 100;
  const remaining = cap === null ? null : Math.round((cap - spent) * 100) / 100;
  const level = cap === null ? "none" : spent > cap + 0.004 ? "over" : spent / cap >= 0.8 ? "near" : "ok";
  return { month: key, trackingOnly: false, cap, spent, remaining, over: remaining !== null && remaining < 0 ? -remaining : 0, level, state, daysLeft, perDayLeft: cap !== null && daysLeft > 0 && remaining > 0 ? Math.round((remaining / daysLeft) * 100) / 100 : 0, entries, places: eatingOutPlaces(entries) };
}

// ---- Shopping log (tracking display only; still counts in the forecast) -------------------------
// One-off spends with category "Shopping" already hit the forecast like any other one-off
// (same as Eating out, not tracking-only like Fun money). This totals them for the month card / CLI:
// spent, entries, and a per-store breakdown from each spend's "what" text (the label).
// Optional monthly cap on spent (settings key "shoppingCap") is display-only — never changes the forecast.
export const SHOPPING_CAT = "Shopping";
export const isShoppingCat = (c) => typeof c === "string" && c.trim().toLowerCase() === "shopping";
export const isShoppingSpend = (l) => !!l && l.group === "oneoff" && l.direction !== "in" && isShoppingCat(l.category);
export const SHOPPING_STORES = ["ShopSphere", "Gadget Barn", "Bargain Rack", "Value Rack", "Build Depot", "Flatpack", "Dollar Dock", "Maple Store", "Harbor Dept", "Sport Spot", "Home Nest", "Paper Plus", "Page Turner", "Glow Bar", "Bargainly", "Fashnova", "Roomly", "MegaMart", "Fresh Market"];
export function shoppingStores(entries) {
  const by = new Map();
  for (const e of entries || []) {
    const raw = String(e.label ?? "").trim().replace(/\s+/g, " ");
    const blank = !raw || /^one-off expense$/i.test(raw);
    const lower = blank ? "" : raw.toLowerCase();
    let name = "Other", key = "\u0000other";
    if (!blank) {
      const known = SHOPPING_STORES.find((n) => {
        const nk = n.toLowerCase();
        return lower === nk || lower.startsWith(nk + " ") || lower.startsWith(nk + "(") || lower.startsWith(nk + "-");
      });
      name = known || raw; key = known ? known.toLowerCase() : lower;
    }
    const g = by.get(key) || { store: name, amount: 0, count: 0 };
    g.amount += Number(e.amount) || 0; g.count++; by.set(key, g);
  }
  const total = [...by.values()].reduce((t, g) => t + g.amount, 0);
  return [...by.values()].map((g) => ({ ...g, amount: Math.round(g.amount * 100) / 100, share: total > 0 ? Math.round((g.amount / total) * 1000) / 1000 : 0 }))
    .sort((a, b) => b.amount - a.amount || a.store.localeCompare(b.store));
}
export function shoppingCapOf(v) { const c = Number(v && typeof v === "object" ? v.amount : v); return v !== null && v !== undefined && Number.isFinite(c) && c > 0 ? Math.round(c * 100) / 100 : null; }
// Cap is display-only (settings key shoppingCap). Unlike the grocery cap it does NOT change the forecast:
// Shopping spends still count in balances / Cash flow exactly as before (same as Eating out).
export function shoppingStatus(items, capIn, key, todayIso) {
  const cap = shoppingCapOf(capIn);
  const [y, m] = key.split("-").map(Number);
  const last = toIso(Date.UTC(y, m, 0)), first = `${key}-01`;
  const state = todayIso > last ? "past" : todayIso < first ? "future" : "current";
  const daysLeft = state === "past" ? 0 : state === "future" ? Number(last.slice(8)) : Number(last.slice(8)) - Number(todayIso.slice(8)) + 1;
  const entries = (items || []).filter((l) => l.on !== false && isShoppingSpend(l) && l.schedule?.type === "once" && l.schedule.date?.startsWith(key))
    .map((l) => ({ id: l.id, date: l.schedule.date, label: l.label, amount: Number(l.amount) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const spent = Math.round(entries.reduce((s, e) => s + e.amount, 0) * 100) / 100;
  const remaining = cap === null ? null : Math.round((cap - spent) * 100) / 100;
  const level = cap === null ? "none" : spent > cap + 0.004 ? "over" : spent / cap >= 0.8 ? "near" : "ok";
  return { month: key, trackingOnly: false, cap, spent, remaining, over: remaining !== null && remaining < 0 ? -remaining : 0, level, state, daysLeft, perDayLeft: cap !== null && daysLeft > 0 && remaining > 0 ? Math.round((remaining / daysLeft) * 100) / 100 : 0, entries, stores: shoppingStores(entries) };
}

// ---- Picked-up shifts (Sam) ------------------------------------------------------------------
// After the regular contract ends, Sam is on call with no regular shifts. Each shift picked up
// is stored as a one-time INCOME item (group "income", kind "shift", category "Shift", schedule once on the
// pay date, plus shiftDate / hours / who). It is real future money: the forecast counts it on its pay date,
// moved to the business day before when that's a weekend or Payments Canada holiday (same rule as all pay).
export const SHIFT_CAT = "Shift";
export const SHIFT_WHO = "Sam";
export const isShiftItem = (l) => !!l && l.group === "income" && l.kind === "shift";
// The day a deposit scheduled for iso actually lands (previous business day rule).
export function incomeLandsOn(iso) { const t = toMs(iso); return toIso(payRule.exactDates ? t : prevBusinessDay(t)); }
export function shiftLabel(shiftIso, who = SHIFT_WHO) { return `${who} shift (${dateLabel(toMs(shiftIso), true)})`; }
// Shifts whose pay lands in month key (YYYY-MM), or all shifts when key is falsy. startIso = the forecast's
// balance date: a shift paid before it is already in the bank balance, so the forecast doesn't add it.
export function shiftStatus(items, key, startIso) {
  const all = (items || []).filter(isShiftItem).map((l) => {
    const paid = l.schedule?.date, lands = paid ? incomeLandsOn(paid) : null;
    return { id: l.id, who: l.who || SHIFT_WHO, label: l.label, shiftDate: l.shiftDate || null, hours: l.hours ?? null, amount: Number(l.amount) || 0, paid, lands, moved: !!paid && lands !== paid, note: l.note || "", on: l.on !== false, beforeBalance: !!(startIso && lands && lands < startIso) };
  }).sort((a, b) => (a.lands < b.lands ? -1 : a.lands > b.lands ? 1 : String(a.shiftDate).localeCompare(String(b.shiftDate))));
  const shifts = key ? all.filter((e) => e.lands && e.lands.startsWith(key)) : all;
  const on = shifts.filter((e) => e.on);
  const total = r2(on.reduce((s, e) => s + e.amount, 0));
  const inForecast = r2(on.filter((e) => !e.beforeBalance).reduce((s, e) => s + e.amount, 0));
  const hours = on.some((e) => e.hours !== null) ? r2(on.reduce((s, e) => s + (Number(e.hours) || 0), 0)) : null;
  return { month: key || null, who: SHIFT_WHO, count: on.length, total, inForecast, hours, shifts };
}
// Their regular paydays (the biweekly cycle of the pay item, ignoring its end date) after iso, for the form's hints.
export function cyclePaydaysAfter(payItem, iso, n = 3) {
  const s = payItem?.schedule;
  if (!s || s.type !== "biweekly" || !s.anchor) return [];
  const a = toMs(s.anchor), t0 = toMs(iso), out = [];
  let k = Math.max(0, Math.ceil((t0 + DAY_MS - a) / (14 * DAY_MS)));
  while (out.length < n) { out.push(toIso(a + k * 14 * DAY_MS)); k++; }
  return out;
}

export function perMonth(item) {
  const s = item.schedule || {};
  if (s.type === "biweekly") return item.amount * 2;
  if (s.type === "weekly") return (item.amount * 52) / 12;
  if (s.type === "monthly") return item.amount * (s.days || []).length;
  return 0;
}

export const DEFAULT_PLAN = {
  grocery: 700, groceryFirst: "2026-11-01", groceryEvery: 61,
  takeout: 0, extra: 0,
  rollover: true, planEnd: "2028-04-30", cushion: 1000,
};
export const HORIZONS = ["2027-06-30", "2027-12-31", "2028-04-30", "2028-12-31"];

// A stored planEnd only counts if it was chosen in the app (planEndChosen); the old seeded
// "2027-06-30" was never chosen, so stored plans pick up the current default horizon.
export function cleanPlan(plan, stored = true) {
  const p = { ...(plan || {}) };
  if (stored && !p.planEndChosen) delete p.planEnd;
  return p;
}

// Does an account's balance count toward the forecast's starting cash?
// Explicit counts_as_cash wins; without it only the main chequing account (role "primary") counts.
// Liabilities and switched-off accounts never count.
export function countsAsCash(i) {
  if (!i || i.group !== "account" || i.kind === "liability" || i.on === false) return false;
  if (typeof i.counts_as_cash === "boolean") return i.counts_as_cash;
  return i.role === "primary";
}
// The accounts behind the starting balance, main chequing first.
export function cashAccounts(items) {
  return items.filter(countsAsCash)
    .sort((a, b) => (b.role === "primary") - (a.role === "primary"))
    .map((a) => ({ id: a.id, label: a.label, balance: Number(a.balance) || 0, asOf: a.asOf, primary: a.role === "primary" }));
}

// Build the engine inputs from stored items + plan, with optional what-if overrides.
// Overrides: { grocery, takeout, extra, rollover, rate }
export function buildInputs(items, plan, over = {}) {
  const p = { ...DEFAULT_PLAN, ...cleanPlan(plan), ...cleanPlan(over, false) };
  const primary = items.find((i) => i.group === "account" && i.role === "primary");
  const cash = cashAccounts(items);
  // Fun money entries are tracking-only (already in the bank balance), so the forecast never sees them.
  let lines = items.filter((i) => i.on && ["income", "bill", "debt", "subscription", "oneoff"].includes(i.group) && !isFunEntry(i));
  lines = lines.map((i) => {
    if (i.role === "card" && over.rate !== undefined) return { ...i, apr: Number(over.rate) };
    return i;
  });
  return {
    start: primary?.asOf || "2026-10-22",
    // Starting balance = every switched-on asset account flagged counts_as_cash (1001 + 1003 savings sweep).
    startBalance: Math.round(cash.reduce((t, a) => t + a.balance, 0) * 100) / 100,
    cash, lines, plan: p,
  };
}

// A scheduled deposit that is already inside the bank balance: it was recorded as received
// (item.actuals["<landing date>"], see POST /api/income/<id>/received) on or before the balance date.
// The forecast must not add it again. A deposit recorded with a later received date is still to come.
export function receivedInBalance(item, iso, startIso) {
  const rec = item?.actuals?.[iso];
  if (!rec || !Number.isFinite(Number(rec.amount)) || !startIso) return false;
  return (rec.date || iso) <= startIso;
}

// The dated part of a run (which deposits, bills and one-offs land on which day, the grocery-cap reserve,
// card payment days) doesn't depend on takeout or the extra card payment, so it is worked out once per
// inputs object and reused by every what-if run (safeWeekly/bestExtra run simulate dozens of times; the
// business-day rules made each run cost ~10 ms, enough to push /api/summary past the Worker CPU limit).
// Inputs are treated as read-only once simulated; a new buildInputs() (or a new lines array) starts fresh.
const SCHEDULES = new WeakMap();
function daySchedule(inp, p, START, END) {
  const gCap = groceryCapOf(p);
  const grocery = gCap ? 0 : Number(p.grocery) || 0; // the plan's grocery run is replaced by the cap
  const groceryFirst = toMs(p.groceryFirst);
  const every = Number(p.groceryEvery) || 61;
  const ct = inp.lines.find((l) => l.role === "card");
  const cardDay = ct?.schedule?.days?.[0] ?? 12;
  const key = [payRule.exactDates, START, END, inp.start, gCap, grocery, groceryFirst, every, ct ? ct.id + ":" + cardDay : ""].join("|");
  let per = SCHEDULES.get(inp);
  if (!per || per.lines !== inp.lines || per.n !== inp.lines.length) { per = { lines: inp.lines, n: inp.lines.length, map: new Map() }; SCHEDULES.set(inp, per); }
  const hit = per.map.get(key);
  if (hit) return hit;

  const gSpent = gCap ? grocerySpent(inp.lines) : {};
  // The card payment is a monthly debt payment on cardDay (within the card's from/until), moved like any bill.
  const cardSched = ct ? { ...ct, schedule: { type: "monthly", days: [cardDay] } } : null;
  const income = inp.lines.filter((l) => l.group === "income");
  const out = inp.lines.filter((l) => (l.group === "bill" || l.group === "debt" || l.group === "subscription") && l.role !== "card" && !(gCap && isGroceryCat(l.category)));
  const oneoffs = inp.lines.filter((l) => l.group === "oneoff");
  const days = [], at = new Map(), inBalance = [];
  for (let t = START; t <= END; t += DAY_MS) {
    const dom = new Date(t).getUTCDate(), iso = toIso(t);
    const D = { t, iso, dom, mk: iso.slice(0, 7), pre: [], g: gCap ? groceryReserveOn(gCap, gSpent, START, t) : 0, post: [], cardDue: false };
    days.push(D); at.set(t, D);
  }
  // Each scheduled day s of an item, then where it actually lands: the same counts incomeDueCount/outDueCount
  // give day by day (pay moves to the business day before a weekend/holiday, bills to the business day after),
  // worked out once per item instead of once per item per day. Items are walked in the same order as before,
  // so each day's entries (and the log) keep their order.
  const prevB = new Map(), nextB = new Map();
  const landIn = (s) => (payRule.exactDates ? s : prevB.get(s) ?? (prevB.set(s, prevBusinessDay(s)), prevB.get(s)));
  const landOut = (s) => (payRule.exactDates ? s : nextB.get(s) ?? (nextB.set(s, nextBusinessDay(s)), nextB.get(s)));
  const scheduled = (it, lo, hi, fn) => {
    if (it.schedule?.type === "once") { const s = toMs(it.schedule.date); if (s >= lo && s <= hi && dueOn(it, s, new Date(s).getUTCDate())) fn(s); return; }
    for (let s = lo; s <= hi; s += DAY_MS) if (dueOn(it, s, new Date(s).getUTCDate())) fn(s);
  };
  const SLACK = 10 * DAY_MS; // longer than any run of bank closures (same window the day-by-day counts used)
  for (const l of income) {
    scheduled(l, START, END + SLACK, (s) => {
      const D = at.get(landIn(s));
      if (!D) return;
      if (receivedInBalance(l, D.iso, inp.start)) { inBalance.push({ date: D.iso, label: l.label, id: l.id, expected: l.amount, actual: Number(l.actuals[D.iso].amount), receivedOn: l.actuals[D.iso].date || D.iso }); return; }
      D.pre.push([l.label, l.amount, "Income", "income", l.id]);
    });
  }
  // One-off income counts from the balance date on (including that day). One-off SPENDS dated on or before
  // the balance date are already in that bank balance, so they aren't subtracted again (v9b fix). They still
  // count toward the grocery bar / per-store totals, and grocery spends still lower the cap left to reserve.
  // One-offs never move.
  for (const l of oneoffs) scheduled(l, START, END, (s) => {
    if (s === START && l.direction !== "in") return;
    at.get(s).pre.push([l.label, l.direction === "in" ? l.amount : -l.amount, l.direction === "in" ? "Income" : gCap && isGrocerySpend(l) ? GROCERY_CAT : (l.category || "Other"), "oneoff", l.id]);
  });
  // Bills on a weekend or bank holiday come out the next business day; nothing comes out on the balance date.
  for (const l of out) scheduled(l, START - SLACK, END, (s) => {
    const D = at.get(landOut(s));
    if (D && D.t !== START) D.post.push([l.label, -l.amount, l.category || "Other", l.group, l.id]);
  });
  if (grocery > 0 && groceryFirst !== undefined)
    for (const D of days) if (D.t !== START && D.t >= groceryFirst && Math.round((D.t - groceryFirst) / DAY_MS) % every === 0) D.post.push(["Grocery run", -grocery, "Groceries", "grocery", undefined]);
  if (cardSched) scheduled(cardSched, START - SLACK, END, (s) => { const D = at.get(landOut(s)); if (D && D.t !== START) D.cardDue = true; });
  inBalance.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  const sched = { days, inBalance, gCap, ct, cardDay };
  per.map.set(key, sched);
  return sched;
}

export function simulate(inp, o = {}) {
  const p = { ...inp.plan, ...o };
  const detail = o.detail !== false;
  const START = toMs(inp.start);
  const END = toMs(p.planEnd);
  const JAN1 = Date.UTC(new Date(START).getUTCFullYear() + 1, 0, 1);
  const END_YEAR = JAN1 - DAY_MS;
  const extra = Number(p.extra) || 0;
  const takeout = Number(p.takeout) || 0;
  const sched = daySchedule(inp, p, START, END);
  const { ct, cardDay } = sched;

  const pay = ct ? ct.amount + extra : 0;
  const interestDay = ct?.interestDay ?? 16;
  const rate = ct ? Number(ct.apr) || 0 : 0;
  let card = ct ? Number(ct.balance) : 0;

  let bal = inp.startBalance;
  let interest = 0, rolled = 0, payoff = "";
  let low = Infinity, lowT = START, lowBefore = Infinity, lowBeforeT = START, lowAfter = Infinity, lowAfterT = START;
  let yearEnd = 0, daysNegative = 0;
  const days = [];
  const months = {}; // "YYYY-MM" -> { in, out, cat: {} }
  const log = [];
  const daily = takeout / 7;

  for (const D of sched.days) {
    const t = D.t;
    const m = detail ? (months[D.mk] ||= { in: 0, out: 0, cat: {} }) : null;
    const add = (label, amount, cat, src, id) => {
      bal += amount;
      if (!detail) return;
      if (amount >= 0) m.in += amount;
      else { m.out -= amount; m.cat[cat] = (m.cat[cat] || 0) - amount; }
      log.push({ date: D.iso, label, amount, balance: bal, cat, src, id });
    };
    for (const e of D.pre) add(e[0], e[1], e[2], e[3], e[4]);
    if (D.g > 0) { bal -= D.g; if (detail) { m.out += D.g; m.cat[GROCERY_CAT] = (m.cat[GROCERY_CAT] || 0) + D.g; } }
    if (t !== START) {
      for (const e of D.post) add(e[0], e[1], e[2], e[3], e[4]);
      if (D.cardDue) {
        if (p.rollover) {
          if (card <= 0) rolled += pay; else if (pay > card) rolled += pay - card;
          add(card > 0 ? ct.label : "Line of credit (card payment rolled over)", -pay, "Debts", "card", ct.id);
        } else if (card > 0) add(ct.label, -Math.min(pay, card), "Debts", "card", ct.id);
        if (card > 0) { card -= Math.min(pay, card); if (card <= 0.005) { card = 0; payoff = monthYear(t); } }
      }
      if (ct && D.dom === interestDay && card > 0) { const a = (card * rate) / 100 / 12; card += a; interest += a; }
      bal -= daily;
      if (detail) {
        m.out += daily;
        if (takeout) m.cat["Takeout and extras"] = (m.cat["Takeout and extras"] || 0) + takeout / 7;
      }
    }
    if (bal < low) { low = bal; lowT = t; }
    if (t < JAN1) { if (bal < lowBefore) { lowBefore = bal; lowBeforeT = t; } }
    else if (bal < lowAfter) { lowAfter = bal; lowAfterT = t; }
    if (t === END_YEAR) yearEnd = bal;
    if (bal < 0) daysNegative++;
    if (detail) days.push({ date: D.iso, balance: bal });
  }
  let t = END + DAY_MS;
  while (ct && card > 0 && pay > 0 && t < Date.UTC(2032, 0, 1)) {
    const dom = new Date(t).getUTCDate();
    if (dom === cardDay) { card -= Math.min(pay, card); if (card <= 0.005) { card = 0; payoff = monthYear(t); } }
    if (dom === interestDay && card > 0) { const a = (card * rate) / 100 / 12; card += a; interest += a; }
    t += DAY_MS;
  }
  return {
    start: inp.start, end: p.planEnd, low, lowDate: toIso(lowT), lowBefore, lowBeforeDate: toIso(lowBeforeT),
    lowAfter: lowAfter === Infinity ? null : lowAfter, lowAfterDate: toIso(lowAfterT), yearEnd, endBalance: bal, daysNegative,
    payoff: ct ? payoff || (pay > 0 ? "after 2031" : "not paid off") : null, interest, rolled, days, months, log,
    inBalance: detail ? sched.inBalance.slice() : [],
  };
}

// Largest weekly takeout ($5 steps, up to $500) that keeps the balance above `limit` all the way.
// More takeout only ever lowers the low point, so a binary search over the 101 steps finds the same answer
// as walking them one by one (null when even $0 doesn't stay above the limit), in ~8 runs instead of up to 101.
export function safeWeekly(inp, o, limit) {
  const passes = (w) => simulate(inp, { ...o, takeout: w, detail: false }).low > limit;
  if (!passes(0)) return null;
  let lo = 0, hi = 100; // in $5 steps: lo passes; find the largest passing step
  if (passes(hi * 5)) return hi * 5;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (passes(mid * 5)) lo = mid; else hi = mid; }
  return lo * 5;
}
export function bestExtra(inp, o) {
  let best = null;
  for (const x of EXTRA_OPTIONS) {
    const r = simulate(inp, { ...o, extra: x, detail: false });
    if (r.low >= 1000) best = x;
  }
  return best;
}

// Lowest balance in the 30 days from `fromIso` (defaults to the balance date).
export function nextLow(sim, fromIso) {
  const from = toMs(fromIso || sim.start);
  let low = Infinity, date = null;
  for (const d of sim.days) {
    const t = toMs(d.date);
    if (t < from || t > from + 30 * DAY_MS) continue;
    if (d.balance < low) { low = d.balance; date = d.date; }
  }
  return { low, date };
}
export function balanceOn(sim, iso) {
  let b = null;
  for (const d of sim.days) { if (d.date <= iso) b = d.balance; else break; }
  return b;
}

// Simple fixed-payment payoff for a debt with a known balance (monthly compounding at APR, 0 if unknown).
export function payoffEstimate(balance, payment, apr) {
  if (!(balance > 0) || !(payment > 0)) return null;
  const r = (Number(apr) || 0) / 100 / 12;
  let b = balance, months = 0, interest = 0;
  while (b > 0.005 && months < 600) {
    const i = b * r; interest += i; b += i;
    if (payment <= i) return { months: Infinity, interest: null };
    b -= Math.min(payment, b); months++;
  }
  return { months, interest };
}

// Everything the dashboard needs, in one call.
export function summarize(items, plan, over = {}, todayIso) {
  const inp = buildInputs(items, plan, over);
  const sim = simulate(inp);
  const today = todayIso && todayIso > inp.start ? todayIso : inp.start;
  const nl = nextLow(sim, today);
  const base = { ...inp.plan };
  const noExtra = { ...base, extra: 0 };
  const budgets = {
    zero: safeWeekly(inp, noExtra, 0),
    cushion: safeWeekly(inp, noExtra, 1000),
    floor: simulate(inp, { ...noExtra, takeout: 0, detail: false }).low,
    current: { zero: safeWeekly(inp, base, 0), cushion: safeWeekly(inp, base, 1000) },
  };
  const rec = bestExtra(inp, base);
  const monthKey = today.slice(0, 7);
  return { inp, sim, today, balanceToday: balanceOn(sim, today), nextLow: nl, thisMonth: sim.months[monthKey] || { in: 0, out: 0, cat: {} }, monthKey, budgets, recommendedExtra: rec };
}

// ---------- month-by-month and paycheque-to-paycheque views ----------
// Both are cut from one detailed simulate() run, so they always agree with the daily projection.

// Rent: monthly bills that are switched on and named rent, marked role "rent", or in the Housing category.
export function isRentItem(l) {
  return l.group === "bill" && l.schedule?.type === "monthly" && (l.role === "rent" || /\brent\b/i.test(l.label || "") || l.category === "Housing");
}
// Rent scheduled on calendar day t (its due date on the lease).
export function rentDueOn(lines, t) {
  const dom = new Date(t).getUTCDate();
  return lines.filter(isRentItem).reduce((s, l) => s + (dueOn(l, t, dom) ? Number(l.amount) : 0), 0);
}
// Rent that actually comes out on day t (a due date on a weekend/holiday moves to the next business day).
export function rentOutOn(lines, t) {
  return lines.filter(isRentItem).reduce((s, l) => s + outDueCount(l, t) * Number(l.amount), 0);
}

// The stretch of the projection from `from` to `to` (ISO dates, inclusive).
function stretch(inp, sim, idx, from, to) {
  const i = idx[from], j = idx[to];
  const goingIn = i === 0 ? inp.startBalance : sim.days[i - 1].balance;
  const left = sim.days[j].balance;
  const entries = sim.log.filter((x) => x.date >= from && x.date <= to);
  const moneyIn = entries.filter((x) => x.amount >= 0).reduce((s, x) => s + x.amount, 0);
  const listedOut = entries.filter((x) => x.amount < 0).reduce((s, x) => s - x.amount, 0);
  // Takeout and extras (and the rest of a grocery cap) are spread evenly over each day and never logged as entries.
  let spread = goingIn + moneyIn - listedOut - left;
  if (Math.abs(spread) < 0.005) spread = 0;
  let low = Infinity, lowDate = from;
  for (let k = i; k <= j; k++) if (sim.days[k].balance < low) { low = sim.days[k].balance; lowDate = sim.days[k].date; }
  return { from, to, goingIn, moneyIn, moneyOut: listedOut + spread, spread, left, low, lowDate, entries };
}
function dayIndex(sim) { const idx = {}; sim.days.forEach((x, k) => (idx[x.date] = k)); return idx; }
const rentItems = (inp) => inp.lines.filter(isRentItem).map((l) => ({ id: l.id, label: l.label, amount: Number(l.amount), days: l.schedule?.days || [] }));

// One row per calendar month: start, in, out, end (last day), next month's rent on the 1st, covered or short.
// One rule per calendar month M: money in during M must pay everything going out in M (rent, groceries, all bills)
// and still leave the rent due on the 1st of M+1 set aside. Chequing start/end balances ride along as context.
export function monthlyView(inp, sim) {
  const idx = dayIndex(sim);
  const rent = rentItems(inp), rentIds = new Set(rent.map((r) => r.id));
  const byMonth = {};
  for (const x of sim.days) { const k = x.date.slice(0, 7); (byMonth[k] ||= []).push(x.date); }
  const rows = Object.keys(byMonth).map((k) => {
    const ds = byMonth[k];
    const st = stretch(inp, sim, idx, ds[0], ds[ds.length - 1]);
    const [y, mo] = k.split("-").map(Number);
    const next1 = Date.UTC(y, mo, 1);
    const lastDay = toIso(next1 - DAY_MS);
    const partial = ds[0].slice(8) !== "01" || ds[ds.length - 1] !== lastDay;
    const net = st.moneyIn - st.moneyOut;
    const nextRent = rent.length ? rentDueOn(inp.lines, next1) : null;
    const afterNextRent = nextRent === null ? null : net - nextRent;
    const pass = afterNextRent === null ? null : afterNextRent >= 0;
    const rentThisMonth = st.entries.filter((x) => x.amount < 0 && x.src === "bill" && rentIds.has(x.id)).reduce((a, x) => a - x.amount, 0);
    return {
      month: k, ...st, start: st.goingIn, end: st.left, partial, monthEnd: lastDay, net, rentThisMonth,
      nextRentDate: nextRent ? billLandsOn(toIso(next1)) : toIso(next1), nextMonth: toIso(next1).slice(0, 7), nextRent, afterNextRent, pass,
      status: pass === null ? "unknown" : pass ? "pass" : "fail",
    };
  });
  return { rent, rows };
}

// One row per income deposit date (same-day deposits grouped), running to the day before the next deposit.
export function paychequeView(inp, sim) {
  const idx = dayIndex(sim);
  const lastDay = sim.days[sim.days.length - 1].date;
  const payDates = [...new Set(sim.log.filter((x) => x.src === "income").map((x) => x.date))].sort();
  const starts = payDates[0] === sim.days[0].date ? payDates : [sim.days[0].date, ...payDates];
  const rows = starts.map((from, n) => {
    const to = n + 1 < starts.length ? toIso(toMs(starts[n + 1]) - DAY_MS) : lastDay;
    const st = stretch(inp, sim, idx, from, to);
    const pays = st.entries.filter((x) => x.src === "income" && x.date === from);
    const otherIn = st.entries.filter((x) => x.amount >= 0 && !pays.includes(x));
    const bills = st.entries.filter((x) => x.amount < 0);
    // Rent coming out inside this period (its due date, or the next business day): can the balance that
    // morning (plus that day's deposits) pay it?
    const rentChecks = [];
    for (let t = toMs(from); t <= toMs(to); t += DAY_MS) {
      const rent = rentOutOn(inp.lines, t);
      if (!rent) continue;
      const iso = toIso(t), k = idx[iso];
      const before = k === 0 ? inp.startBalance : sim.days[k - 1].balance;
      const available = before + st.entries.filter((x) => x.date === iso && x.amount >= 0).reduce((s, x) => s + x.amount, 0);
      rentChecks.push({ date: iso, rent, available, covered: available >= rent, gap: available - rent });
    }
    return { ...st, isPay: pays.length > 0, nextPay: n + 1 < starts.length ? starts[n + 1] : null, pays, payTotal: pays.reduce((s, x) => s + x.amount, 0), otherIn, bills, belowZero: st.low < 0, rentChecks, rentShort: rentChecks.some((r) => !r.covered) };
  });
  return { rent: rentItems(inp), rows };
}

// ---------- Left after the next rent ----------
// What's left once the next rent (and everything before it) is paid, straight from the forecast run:
// start = the forecast's starting balance (cash accounts, as of the balance date), + every deposit the engine logs
// from the balance date through the rent day (a recorded actual replaces the expected amount), - every bill/debt/
// subscription/spend it logs in that window (rent included), - the grocery-cap reserve and takeout the engine spreads
// over those days, - what's left of this month's Eating out and Shopping caps (display-only caps the forecast doesn't
// subtract). Fun money stays out, as in the forecast. Rent day = the first rent the engine charges after the balance
// date, on or after today, so it rolls to the next month once the 2nd has passed (or once a balance is updated on the 2nd).
// Without the two cap rooms and actuals, `left` equals the forecast balance on the rent day exactly.
// Pay recorded as received on or before the balance date is already in "cash now", so (like the forecast) it is
// not counted again; it is listed under `inBalance` for the breakdown only.
export function leftAfterRent(inp, sim, items, { today, eatingOutRoom = 0, shoppingRoom = 0 } = {}) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const rentIds = new Set(inp.lines.filter(isRentItem).map((l) => l.id));
  if (!rentIds.size) return null;
  const from = inp.start, floor = today && today > from ? today : from;
  const rentEntry = sim.log.find((x) => rentIds.has(x.id) && x.amount < 0 && x.date > from && x.date >= floor);
  if (!rentEntry) return null;
  const rentDate = rentEntry.date;
  const byId = Object.fromEntries((items || []).map((i) => [i.id, i]));
  const win = sim.log.filter((x) => x.date >= from && x.date <= rentDate);
  const pay = win.filter((x) => x.amount >= 0).map((x) => {
    const rec = x.src === "income" ? byId[x.id]?.actuals?.[x.date] : null;
    const actual = rec && Number.isFinite(Number(rec.amount)) ? r2(Number(rec.amount)) : null;
    return { date: x.date, label: x.label, id: x.id, expected: r2(x.amount), actual, amount: actual ?? r2(x.amount) };
  });
  const bills = win.filter((x) => x.amount < 0).map((x) => ({ date: x.date, label: x.label, id: x.id, amount: r2(-x.amount), rent: rentIds.has(x.id) && x.date === rentDate }));
  const expectedIn = pay.reduce((s, x) => s + x.expected, 0), billsOut = bills.reduce((s, x) => s + x.amount, 0);
  const endBal = balanceOn(sim, rentDate);
  // Spread costs aren't logged: the grocery-cap reserve (same per-day amounts the engine uses) and any takeout.
  const spread = r2(inp.startBalance + expectedIn - billsOut - endBal);
  const gCap = groceryCapOf(inp.plan);
  let grocery = 0;
  if (gCap) { const spent = grocerySpent(inp.lines), s0 = toMs(from); for (let t = s0; t <= toMs(rentDate); t += DAY_MS) grocery += groceryReserveOn(gCap, spent, s0, t); }
  grocery = r2(grocery);
  const takeout = r2(spread - grocery);
  const payIn = r2(pay.reduce((s, x) => s + x.amount, 0));
  const eo = r2(Math.max(0, Number(eatingOutRoom) || 0)), shop = r2(Math.max(0, Number(shoppingRoom) || 0));
  const left = r2(inp.startBalance + payIn - billsOut - grocery - takeout - eo - shop);
  return {
    rentDate, rent: r2(-rentEntry.amount), rentLabel: rentEntry.label, from, cash: r2(inp.startBalance), cashAccounts: inp.cash || [],
    pay, payIn, actualDiff: r2(payIn - expectedIn), bills, billsOut: r2(billsOut), grocery, groceryCap: gCap, takeout,
    eatingOutRoom: eo, shoppingRoom: shop, forecastOnRentDay: r2(endBal), left,
    inBalance: (sim.inBalance || []).filter((x) => x.date >= from && x.date <= rentDate).map((x) => ({ ...x, expected: r2(x.expected), actual: r2(x.actual) })),
  };
}
