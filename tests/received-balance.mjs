// Pay recorded as received on or before the balance date is already in the bank balance: the forecast and the
// "Left after <rent day> rent" tile must not count it again (an earlier bug: a helper recorded the pay and a benefit payment,
// then set 1001 as of Nov 20 including both, and the tile still added $2,224.40 of "pay still coming").
// Also guards the /api/summary CPU fix (Worker error 1102 / HTTP 503): same answers, far fewer engine runs.
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
import { SEED_ITEMS, SEED_PLAN } from "../src/seed.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.006;

// Nov 20, 2026 (a Friday): one pay (5th & 20th) and a benefit (20th) landed; the other pay comes Nov 27; rent Dec 1.
const items = (asOf, balance, actuals = {}) => [
  { id: "acct", group: "account", kind: "asset", role: "primary", label: "Chequing 1001", balance, asOf, on: true, counts_as_cash: true },
  { id: "pay-a", group: "income", on: true, label: "Alex's pay", amount: 2100, schedule: { type: "monthly", days: [5, 20] }, ...(actuals["pay-a"] ? { actuals: actuals["pay-a"] } : {}) },
  { id: "benefit", group: "income", on: true, label: "Monthly benefit", amount: 248.92, schedule: { type: "monthly", days: [20] }, ...(actuals.benefit ? { actuals: actuals.benefit } : {}) },
  { id: "pay-b", group: "income", on: true, label: "Partner's pay", amount: 2250, schedule: { type: "biweekly", anchor: "2026-11-13" }, ...(actuals["pay-b"] ? { actuals: actuals["pay-b"] } : {}) },
  { id: "rent", group: "bill", on: true, label: "Housing", category: "Housing", amount: 1850, schedule: { type: "monthly", days: [1] } },
  { id: "x", group: "subscription", on: true, label: "X Premium", category: "Subscriptions", amount: 48.28, schedule: { type: "monthly", days: [23] } },
  { id: "phone-co", group: "bill", on: true, label: "Phone Co", category: "Utilities", amount: 82.6, schedule: { type: "monthly", days: [30] } },
  { id: "life-co", group: "bill", on: true, label: "Life Co", category: "Insurance", amount: 157.66, schedule: { type: "monthly", days: [1] } },
  { id: "paidtoday", group: "bill", on: true, label: "Bill due on the balance date", category: "Other", amount: 40, schedule: { type: "monthly", days: [20] } },
];
const plan = { planEnd: "2027-03-31", planEndChosen: true, groceryCap: 250, takeout: 0 };
const got = { "pay-a": { "2026-11-20": { amount: 2100, date: "2026-11-20" } }, benefit: { "2026-11-20": { amount: 248.92, date: "2026-11-20" } } };
const run = (its, today = "2026-11-20", p = plan) => { const S = E.summarize(its, p, {}, today); return { S, R: E.leftAfterRent(S.inp, S.sim, its, { today }) }; };

// 1. the case: both deposits recorded received on Nov 20 and the Nov 20 balance includes them.
{ const { S, R } = run(items("2026-11-20", 936.07, got));
  ok("Received-on-the-balance-date pay is not added to the forecast again", !S.sim.log.some((x) => x.src === "income" && x.date === "2026-11-20"));
  const noCap = run(items("2026-11-20", 936.07, got), "2026-11-20", { ...plan, groceryCap: 0 }).S;
  ok("Cash today = the balance as entered (no double count)", near(noCap.balanceToday, 936.07) && near(S.balanceToday, 936.07 - 250 / 11), `${noCap.balanceToday} / ${S.balanceToday}`);
  ok("Tile: only the Nov 27 pay is still coming", R.pay.map((x) => x.id + "@" + x.date).join() === "pay-b@2026-11-27" && near(R.payIn, 2250), JSON.stringify(R.pay));
  ok("Tile lists the two received deposits as already in cash", R.inBalance.map((x) => x.id).join() === "pay-a,benefit" && near(R.inBalance[0].actual, 2100));
  ok("A bill due on the balance date is already paid (not subtracted)", !R.bills.some((x) => x.id === "paidtoday"));
  ok("Bills through Dec 1 rent", R.bills.map((x) => x.label).join() === "X Premium,Phone Co,Housing,Life Co" && near(R.billsOut, 2138.54), String(R.billsOut));
  ok("Grocery room: Nov already spent? no -> rest of Nov + Dec 1", near(R.grocery, 250 + 250 / 31) || near(R.grocery, 250 + 8.06), String(R.grocery));
  ok("Left = cash + pending pay - bills - grocery room, equal to the forecast", near(R.left, 936.07 + 2250 - 2138.54 - R.grocery) && near(R.left, R.forecastOnRentDay));
  const unrec = run(items("2026-11-20", 936.07)).R;
  ok("Difference vs not recording = exactly the two deposits", near(unrec.left - R.left, 2100 + 248.92), String(unrec.left - R.left)); }

// 2. With Nov's grocery cap already overspent (a live case: $406.61 of $250), only Dec 1's 1/31 is reserved.
{ const its = [...items("2026-11-20", 936.07, got), { id: "g1", group: "oneoff", on: true, label: "Green Basket", category: "Groceries", amount: 406.61, schedule: { type: "once", date: "2026-11-10" } }];
  const { R } = run(its);
  ok("Over-cap month reserves nothing more; Dec 1 reserves $8.06", near(R.grocery, 8.06), String(R.grocery));
  ok("the tile on the fixture: $1039.47", near(R.left, 1039.47), String(R.left)); }

// 3. What still counts.
{ const { S, R } = run(items("2026-11-20", 936.07 - 2224.4));
  ok("Unrecorded pay on the balance date still counts (balance taken before it landed)", S.sim.log.filter((x) => x.src === "income" && x.date === "2026-11-20").length === 2 && R.inBalance.length === 0); }
{ const late = { "pay-a": { "2026-11-20": { amount: 2100, date: "2026-11-21" } } };
  const { S } = run(items("2026-11-20", 500, late));
  ok("Recorded with a received date after the balance date: still to come, still counted", S.sim.log.some((x) => x.id === "pay-a" && x.date === "2026-11-20")); }
{ const early = { "pay-b": { "2026-11-27": { amount: 2250, date: "2026-11-20" } } };
  const { S, R } = run(items("2026-11-20", 3000, early));
  ok("Deposit that came early (expected Nov 27, received Nov 20, in the Nov 20 balance) is not added on Nov 27", !S.sim.log.some((x) => x.id === "pay-b" && x.date === "2026-11-27") && R.inBalance.some((x) => x.id === "pay-b"));
  ok("The next pay (Dec 11) still counts", S.sim.log.some((x) => x.id === "pay-b" && x.date === "2026-12-11")); }
{ const its = items("2026-11-19", 300, got);
  const { S, R } = run(its, "2026-11-19");
  ok("Balance dated the day before: the recorded Nov 20 deposits are still to come", S.sim.log.filter((x) => x.src === "income" && x.date === "2026-11-20").length === 2 && R.inBalance.length === 0); }

// 4. Month view: received-by-the-balance-date includes the deposits recorded on that date.
{ const m = monthBudget(items("2026-11-20", 936.07, got), plan, {}, "2026-11", "2026-11-20");
  ok("Month 'already received' includes the Nov 20 deposits", near(m.receivedIn, 2100 + 2250 + 2100 + 248.92), String(m.receivedIn));
  ok("Month Coming in still counts every November deposit", near(m.totalIn, 2100 * 2 + 248.92 + 2250 * 2), String(m.totalIn)); }

// 5. /api/summary CPU: safeWeekly's binary search = the old $5-step walk; summarize stays fast with a high balance.
function linearSafeWeekly(inp, o, limit) { let best = null; for (let w = 0; w <= 500; w += 5) { if (E.simulate(inp, { ...o, takeout: w, detail: false }).low > limit) best = w; else break; } return best; }
{ let same = 0, total = 0;
  for (const bal of [-500, 0, 400, 2500, 9000, 60000]) {
    const its = SEED_ITEMS.map((i) => (i.id === "acct-1001" ? { ...i, balance: bal } : i));
    const inp = E.buildInputs(its, SEED_PLAN);
    for (const lim of [-2000, 0, 1000]) { total++; if (linearSafeWeekly(inp, inp.plan, lim) === E.safeWeekly(inp, inp.plan, lim)) same++; }
  }
  ok("safeWeekly binary search matches the step-by-step walk", same === total, `${same}/${total}`); }
{ const its = SEED_ITEMS.map((i) => (i.id === "acct-1001" ? { ...i, balance: 9000, asOf: "2026-11-20" } : i));
  const t0 = performance.now(); const S = E.summarize(its, { ...SEED_PLAN, planEnd: "2027-05-10", planEndChosen: true, groceryCap: 250 }, {}, "2026-11-20"); const ms = performance.now() - t0;
  ok("summarize with a high balance runs quickly (was ~3 s on Nov 20 live data)", ms < 1000 && S.budgets.zero !== undefined, ms.toFixed(0) + " ms"); }
{ const inp = E.buildInputs(SEED_ITEMS, SEED_PLAN);
  const a = E.simulate(inp, { takeout: 35, extra: 250 }), b = E.simulate(E.buildInputs(SEED_ITEMS, SEED_PLAN), { takeout: 35, extra: 250 });
  ok("Reused day schedule gives the same run as a fresh one", JSON.stringify(a) === JSON.stringify(b)); }

console.log(`received-balance: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
