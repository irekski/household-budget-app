// Numbers for the summary strip (variant C by default; ?strip=a|b|default). Pure: everything comes from the month budget
// (m = monthBudget(...)), the engine summary (S = summarize(...)) and today's date. No new projection.
import { toMs, DAY_MS } from "../engine.js";

// C is the default strip. ?strip=a|b shows the other variants, ?strip=default the plain original strip.
export const STRIP_VARIANTS = ["a", "b", "c"];
export const STRIP_DEFAULT = "c";
export function stripVariant(search = typeof location !== "undefined" ? location.search : "") {
  const v = new URLSearchParams(search).get("strip");
  if (v === "default") return "";
  return STRIP_VARIANTS.includes(v) ? v : STRIP_DEFAULT;
}

export function stripFigures(m, S, today) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const isPast = m.last < today, isFuture = m.first > today;
  const done = (e) => isPast || (!isFuture && (e.date < today || e.received));
  const inc = m.entries.filter((e) => e.kind === "in"), bills = m.entries.filter((e) => e.kind === "out");
  const received = r2(inc.filter(done).reduce((s, e) => s + e.amount, 0));
  const billsTotal = r2(bills.reduce((s, e) => s - e.amount, 0));
  const paid = r2(bills.filter(done).reduce((s, e) => s - e.amount, 0));
  // Still to come = the projection from today to month end (same daily run as the CLI's "This month"):
  // money in on those days, and what leaves the balance (bills + takeout/grocery spread) on those days.
  const from = isFuture ? m.first : today;
  let inToCome = 0, outToCome = 0;
  if (!isPast) {
    const ds = S.sim.days, k0 = ds.findIndex((x) => x.date >= from), k1 = ds.map((x) => x.date <= m.last).lastIndexOf(true);
    if (k0 >= 0 && k1 >= k0) {
      inToCome = S.sim.log.filter((x) => x.date >= from && x.date <= m.last && x.amount > 0).reduce((s, x) => s + x.amount, 0);
      const before = k0 === 0 ? S.inp.startBalance : ds[k0 - 1].balance;
      outToCome = before + inToCome - ds[k1].balance;
    }
    inToCome = r2(inToCome); outToCome = r2(outToCome);
  }
  const dayOf = isPast ? m.days : isFuture ? 0 : Math.round((toMs(today) - toMs(m.first)) / DAY_MS) + 1;

  // Cash now: the switched-on cash accounts the forecast starts from (same sum as the CLI's starting balance).
  const accounts = (S.inp.cash || []).map((a) => ({ id: a.id, label: a.label, balance: Number(a.balance) }));
  const cash = r2(S.inp.startBalance), asOf = S.inp.start;
  const low = S.nextLow && Number.isFinite(S.nextLow.low) ? { amount: S.nextLow.low, date: S.nextLow.date } : null;
  const incomes = S.sim.log.filter((x) => x.src === "income" && x.date > today);
  const pay = incomes.find((x) => /\bpay\b|paycheque|salary|wage/i.test(x.label)) || incomes[0] || null;
  const payday = pay ? { date: pay.date, label: pay.label, amount: pay.amount, inDays: Math.round((toMs(pay.date) - toMs(today)) / DAY_MS) } : null;
  // Spare until payday: the lowest projected balance from today to the day before that payday.
  let spare = null;
  if (payday) { const span = S.sim.days.filter((x) => x.date >= today && x.date < payday.date); if (span.length) spare = span.reduce((a, b) => (b.balance < a.balance ? b : a)); }
  const spark = S.sim.days.filter((x) => x.date >= today).slice(0, 30).map((x) => x.balance);
  return {
    totalIn: r2(m.totalIn), received, inToCome, totalOut: r2(m.totalOut), billsTotal, paid, outToCome, left: r2(m.left),
    dayOf, days: m.days, accounts, cash, asOf, balanceToday: S.balanceToday, low, payday, spare: spare && { amount: spare.balance, date: spare.date }, spark,
  };
}
