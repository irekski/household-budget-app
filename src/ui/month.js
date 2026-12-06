// Month-to-month budget view (UI only). Built from the same items and plan as the forecast,
// using the engine's own schedule rules (dueOn / buildInputs), so nothing in the API changes.
import { buildInputs, dueOn, activeOn, incomeDueCount, outDueCount, isBusinessDay, toMs, toIso, DAY_MS, groceryCapOf, grocerySpent, groceryReserveOn, isGroceryCat, isShiftItem, receivedInBalance } from "../engine.js";

export const NEEDS = new Set(["Housing", "Insurance", "Utilities and phone", "Taxes", "Groceries", "Car", "Health"]);
export const SAVE = new Set(["Debts", "Savings"]);
export const bucketOf = (cat) => (NEEDS.has(cat) ? "needs" : SAVE.has(cat) ? "save" : "wants");

export const monthKeyOf = (iso) => iso.slice(0, 7);
export function shiftMonth(key, n) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export function monthBounds(key) {
  const [y, m] = key.split("-").map(Number);
  return { first: Date.UTC(y, m - 1, 1), last: Date.UTC(y, m, 0) };
}

// The due date of a bill that comes out on t, when that's an earlier weekend/holiday (null if it's due on t).
const billDueFrom = (l, t) => { if (dueOn(l, t, new Date(t).getUTCDate())) return null; for (let k = 1; k <= 10; k++) { const s = t - k * DAY_MS; if (dueOn(l, s, new Date(s).getUTCDate())) return toIso(s); } return null; };
// Every planned deposit and bill between two days (inclusive), from the items' schedules.
export function entriesBetween(inp, fromMs, toMs_) {
  const p = inp.plan;
  const out = [];
  const ct = inp.lines.find((l) => l.role === "card");
  const cardDay = ct?.schedule?.days?.[0] ?? 12;
  // With a grocery cap, dated Groceries items and the plan's grocery run are left out (the cap replaces them).
  const gCap = groceryCapOf(p);
  const groceryFirst = toMs(p.groceryFirst), every = Number(p.groceryEvery) || 61, grocery = gCap ? 0 : Number(p.grocery) || 0;
  for (let t = fromMs; t <= toMs_; t += DAY_MS) {
    const dom = new Date(t).getUTCDate(), date = toIso(t);
    for (const l of inp.lines) {
      if (l.group === "income") {
        const it = l;
        // Same rule as the engine: a pay due on a weekend or bank holiday lands on the business day before.
        for (let n = incomeDueCount(it, t); n > 0; n--) out.push({ date, id: l.id, label: l.label, amount: l.amount, cat: "Income", kind: "in", ...(isShiftItem(l) ? { shift: true } : {}) });
      } else if (l.group === "oneoff") {
        if (dueOn(l, t, dom)) out.push({ date, id: l.id, label: l.label, amount: l.direction === "in" ? l.amount : -l.amount, cat: l.direction === "in" ? "Income" : gCap && isGroceryCat(l.category) ? "Groceries" : l.category || "Other", kind: l.direction === "in" ? "in" : "out", oneoff: true });
      } else if (gCap && isGroceryCat(l.category)) {
        continue;
      } else if (l.role === "card") {
        // The card payment goes out on its day each month (next business day if that's a weekend/holiday),
        // only within the item's from/until dates. Same rule as the engine.
        if (outDueCount({ ...l, schedule: { type: "monthly", days: [cardDay] } }, t) > 0)
          out.push({ date, id: l.id, label: l.label, amount: -(Number(l.amount) + (Number(p.extra) || 0)), cat: "Debts", kind: "out", group: "debt" });
      } else for (let n = outDueCount(l, t); n > 0; n--) out.push({ date, id: l.id, label: l.label, amount: -l.amount, cat: l.category || "Other", kind: "out", group: l.group, ...((dueFrom) => (dueFrom ? { moved: true, due: dueFrom } : {}))(billDueFrom(l, t)) });
    }
    if (grocery > 0 && groceryFirst !== undefined && t >= groceryFirst && Math.round((t - groceryFirst) / DAY_MS) % every === 0)
      out.push({ date, id: "grocery-run", label: "Grocery run (plan)", amount: -grocery, cat: "Groceries", kind: "out", plan: true });
  }
  return out;
}

export function monthBudget(items, plan, over, key, today) {
  const inp = buildInputs(items, plan, over);
  const { first, last } = monthBounds(key);
  const days = Math.round((last - first) / DAY_MS) + 1;
  const entries = entriesBetween(inp, first, last);
  // Income already received this month: a recurring income item whose "from" was moved past a deposit
  // that's already in the bank balance (e.g. Your pay from Nov 6 after the Nov 5 pay landed) drops that
  // deposit from the schedule. The forecast is right to skip it, but the month totals would then count
  // the month's paid bills and not the pay that covered them. So for days from the 1st through the
  // balance date, add those skipped deposits back here (month view only; the forecast is untouched).
  const st = toMs(inp.start), stEnd = Math.min(last, st ?? -Infinity);
  if (st !== undefined && stEnd >= first) {
    const skipped = inp.lines.filter((l) => l.group === "income" && l.schedule?.type !== "once" && toMs(l.from) !== undefined && toMs(l.from) > first && toMs(l.from) <= st + DAY_MS)
      .map((l) => ({ ...l, from: undefined }));
    if (skipped.length) {
      const back = entriesBetween({ ...inp, lines: skipped, plan: { ...inp.plan, grocery: 0, groceryCap: 0 } }, first, stEnd)
        .filter((e) => e.kind === "in" && toMs(e.date) < toMs(inp.lines.find((l) => l.id === e.id).from))
        .map((e) => ({ ...e, received: true }));
      entries.push(...back);
      entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    }
  }
  const takeout = (Number(inp.plan.takeout) || 0) * days / 7;
  const income = entries.filter((e) => e.kind === "in");
  const bills = entries.filter((e) => e.kind === "out");
  const totalIn = income.reduce((s, e) => s + e.amount, 0);
  // Already in the balance: dated before the balance date, or recorded as received on/before it (same rule as the forecast).
  const lineById = Object.fromEntries(inp.lines.map((l) => [l.id, l]));
  const receivedIn = income.filter((e) => e.received || e.date < inp.start || receivedInBalance(lineById[e.id], e.date, inp.start)).reduce((s, e) => s + e.amount, 0);
  // The rest of the grocery cap (cap - spent, from the balance date on), spread over the days like takeout.
  const gCap = groceryCapOf(inp.plan);
  let groceryLeft = 0;
  if (gCap) { const spent = grocerySpent(inp.lines), st = toMs(inp.start); for (let t = first; t <= last; t += DAY_MS) groceryLeft += groceryReserveOn(gCap, spent, st, t); groceryLeft = Math.round(groceryLeft * 100) / 100; }
  const totalOut = bills.reduce((s, e) => s - e.amount, 0) + takeout + groceryLeft;
  const cat = {};
  for (const e of bills) cat[e.cat] = (cat[e.cat] || 0) - e.amount;
  if (groceryLeft > 0.005) cat.Groceries = (cat.Groceries || 0) + groceryLeft;
  if (takeout > 0.005) cat["Takeout and extras"] = (cat["Takeout and extras"] || 0) + takeout;
  const buckets = { needs: 0, wants: 0, save: 0 };
  for (const [c, v] of Object.entries(cat)) buckets[bucketOf(c)] += v;

  // Paycheques: each deposit date in the month, covering bills until the day before the next deposit.
  const lookAhead = entriesBetween(inp, last + DAY_MS, last + 45 * DAY_MS);
  const lookBack = entriesBetween(inp, first - 45 * DAY_MS, first - DAY_MS);
  const payDates = [...new Set(income.map((e) => e.date))].sort();
  const nextPayAfter = (iso) => [...payDates, ...[...new Set(lookAhead.filter((e) => e.kind === "in").map((e) => e.date))].sort()].find((d) => d > iso) || null;
  const all = [...lookBack, ...entries, ...lookAhead];
  const period = (from, toIncl) => all.filter((e) => e.date >= from && e.date <= toIncl);
  const cheques = payDates.map((from) => {
    const next = nextPayAfter(from);
    const to = next ? toIso(toMs(next) - DAY_MS) : toIso(last);
    const inPeriod = period(from, to);
    const pays = inPeriod.filter((e) => e.kind === "in" && e.date === from);
    const otherIn = inPeriod.filter((e) => e.kind === "in" && e.date !== from);
    const due = inPeriod.filter((e) => e.kind === "out");
    const spread = (Number(inp.plan.takeout) || 0) * (Math.round((toMs(to) - toMs(from)) / DAY_MS) + 1) / 7;
    const pay = pays.reduce((s, e) => s + e.amount, 0);
    const cover = due.reduce((s, e) => s - e.amount, 0) + spread;
    return { from, to, next, pays, otherIn, due, spread, pay, cover, left: pay + otherIn.reduce((s, e) => s + e.amount, 0) - cover };
  });
  // Bills at the start of the month that the previous month's last cheque has to cover.
  const firstPay = payDates[0];
  const prevPays = [...new Set(lookBack.filter((e) => e.kind === "in").map((e) => e.date))].sort();
  const lead = firstPay && firstPay > toIso(first) ? { from: toIso(first), to: toIso(toMs(firstPay) - DAY_MS), prevPay: prevPays[prevPays.length - 1] || null, due: entries.filter((e) => e.kind === "out" && e.date < firstPay) } : null;
  if (lead) lead.cover = lead.due.reduce((s, e) => s - e.amount, 0);

  return { key, first: toIso(first), last: toIso(last), days, today, inp, entries, income, bills, totalIn, receivedIn, start: inp.start, totalOut, left: totalIn - totalOut, cat, buckets, takeout, groceryLeft, cheques, lead };
}

// Expected vs actual income for a month. Expected rows are the month's deposits from the schedule (same entries
// as the forecast). An actual is recorded on the income item as actuals["<expected date>"] = { amount, date }
// (via POST /api/income/<id>/received). One-off income is itself a logged receipt, so it counts as received on
// its date. Actuals are a record only: the forecast keeps using the schedule and the account balances.
export function incomeActuals(m, items, today) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const byId = Object.fromEntries((items || []).map((i) => [i.id, i]));
  const rows = [], seen = new Set();
  for (const e of m.entries.filter((x) => x.kind === "in")) {
    const it = byId[e.id];
    const rec = it?.actuals?.[e.date];
    const act = rec && Number.isFinite(Number(rec.amount)) ? { amount: Number(rec.amount), date: rec.date || e.date } : e.oneoff && e.date <= today ? { amount: e.amount, date: e.date, auto: true } : null;
    seen.add(e.id + "@" + e.date);
    rows.push({ id: e.id, label: e.label, expectedDate: e.date, expected: r2(e.amount), actual: act, diff: act ? r2(act.amount - e.amount) : null, status: act ? "received" : "pending", late: !act && e.date < today, inBalance: !act && e.date < m.start, oneoff: !!e.oneoff, shift: !!e.shift });
  }
  // Actuals whose expected date is in this month but no longer matches the schedule (e.g. the schedule changed).
  for (const it of items || []) {
    if (it.group !== "income" || !it.actuals) continue;
    for (const [k, rec] of Object.entries(it.actuals)) {
      if (k < m.first || k > m.last || seen.has(it.id + "@" + k)) continue;
      rows.push({ id: it.id, label: it.label, expectedDate: k, expected: null, actual: { amount: Number(rec.amount), date: rec.date || k }, diff: null, status: "received", late: false, orphan: true });
    }
  }
  rows.sort((a, b) => (a.expectedDate < b.expectedDate ? -1 : a.expectedDate > b.expectedDate ? 1 : (b.expected ?? 0) - (a.expected ?? 0)));
  const got = rows.filter((r) => r.actual), exp = rows.filter((r) => r.expected !== null);
  const totals = {
    expected: r2(exp.reduce((s, r) => s + r.expected, 0)),
    actual: r2(got.reduce((s, r) => s + r.actual.amount, 0)),
    expectedReceived: r2(got.filter((r) => r.expected !== null).reduce((s, r) => s + r.expected, 0)),
    pending: r2(exp.filter((r) => !r.actual).reduce((s, r) => s + r.expected, 0)),
    pendingCount: exp.filter((r) => !r.actual).length, receivedCount: got.length,
  };
  totals.diff = r2(got.filter((r) => r.expected !== null).reduce((s, r) => s + r.diff, 0));
  return { rows, totals };
}

// The scheduled deposit dates of one income item between two ISO dates (landing days, business-day rule).
// `from` on the item is ignored so a pay that landed just before a moved start date can still be matched.
export function incomeOccurrences(item, fromIso, toIso_) {
  const out = [], it = { ...item, from: undefined };
  for (let t = toMs(fromIso); t <= toMs(toIso_); t += DAY_MS) for (let n = incomeDueCount(it, t); n > 0; n--) out.push(toIso(t));
  return out;
}
