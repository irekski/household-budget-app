// Month-by-month and by-paycheque views: they must reconcile with the daily projection,
// for the default plan and several what-ifs, on both the old and the new horizon.
import { SEED_ITEMS, SEED_PLAN } from "../src/seed.js";
import * as E from "../src/engine.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); if (!cond || process.env.VERBOSE) console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.005;
const items = SEED_ITEMS.map((i) => ({ ...i }));

// Horizon
const S0 = E.summarize(items, SEED_PLAN, {}, "2026-10-22");
ok("Default horizon is Apr 30, 2028", S0.sim.end === "2028-04-30" && S0.sim.days.at(-1).date === "2028-04-30");
const legacy = E.summarize(items, { ...SEED_PLAN, planEnd: "2027-06-30" }, {}, "2026-10-22");
ok("Old stored plan with the seeded Jun 30, 2027 end picks up the new default", legacy.sim.end === "2028-04-30");
const chosen = E.summarize(items, { ...SEED_PLAN, planEnd: "2027-12-31", planEndChosen: true }, {}, "2026-10-22");
ok("A horizon chosen in the app is kept", chosen.sim.end === "2027-12-31");
const what = E.summarize(items, SEED_PLAN, { planEnd: "2028-12-31" }, "2026-10-22");
ok("What-if horizon override works", what.sim.end === "2028-12-31");
// Longer horizon must not change the overlapping days or the card payoff math
const short = E.summarize(items, { ...SEED_PLAN, planEnd: "2027-06-30", planEndChosen: true }, {}, "2026-10-22");
ok("Overlapping days identical on both horizons", short.sim.days.every((x, i) => x.date === S0.sim.days[i].date && near(x.balance, S0.sim.days[i].balance)));
ok("Card payoff month identical on both horizons", short.sim.payoff === S0.sim.payoff, S0.sim.payoff);
ok("Card interest identical on both horizons", near(short.sim.interest, S0.sim.interest), S0.sim.interest.toFixed(2));
for (const ex of [0, 250, 500, 1000]) {
  const a = E.simulate(short.inp, { extra: ex, detail: false }), b = E.simulate(S0.inp, { extra: ex, detail: false });
  ok(`Extra $${ex}: payoff/interest same on both horizons`, a.payoff === b.payoff && near(a.interest, b.interest), b.payoff);
}

const scenarios = [
  ["default (Apr 30, 2028)", {}],
  ["Jun 30, 2027 horizon", { planEnd: "2027-06-30" }],
  ["Dec 31, 2028 horizon", { planEnd: "2028-12-31" }],
  ["takeout $100 + extra $500", { takeout: 100, extra: 500 }],
  ["no rollover", { rollover: false }],
  ["grocery $900", { grocery: 900 }],
];
for (const [name, over] of scenarios) {
  for (const extraItems of [[], [{ id: "t-oneoff", group: "oneoff", label: "Car repair", amount: 900, direction: "out", category: "Car", schedule: { type: "once", date: "2027-03-03" }, on: true },
    { id: "t-gift", group: "oneoff", label: "Gift", amount: 250, direction: "in", category: "Income", schedule: { type: "once", date: "2026-12-24" }, on: true }]]) {
    const tag = `[${name}${extraItems.length ? " + one-offs" : ""}]`;
    const S = E.summarize([...items, ...extraItems], SEED_PLAN, over, "2026-10-22");
    const sim = S.sim, bal = Object.fromEntries(sim.days.map((x) => [x.date, x.balance]));
    const mv = E.monthlyView(S.inp, sim), pv = E.paychequeView(S.inp, sim);
    const R = mv.rows;
    ok(`${tag} month 1 starts at the chequing balance`, near(R[0].start, S.inp.startBalance));
    ok(`${tag} months: end N = start N+1`, R.every((r, i) => i === 0 || near(R[i - 1].end, r.start)));
    ok(`${tag} months: end = start + in - out`, R.every((r) => near(r.end, r.start + r.moneyIn - r.moneyOut)));
    ok(`${tag} months: end = daily balance on the last day`, R.every((r) => near(r.end, bal[r.to])));
    ok(`${tag} months: in/out match the projection's month totals`, R.every((r) => near(r.moneyIn, sim.months[r.month].in) && near(r.moneyOut, sim.months[r.month].out)));
    ok(`${tag} months: line items + spread reconcile`, R.every((r) => near(r.start + r.entries.reduce((s, x) => s + x.amount, 0) - r.spread, r.end)));
    ok(`${tag} months: last end = projection end balance`, near(R.at(-1).end, sim.endBalance));
    ok(`${tag} months: Left = In - Out`, R.every((r) => near(r.net, r.moneyIn - r.moneyOut)));
    ok(`${tag} months: Left = change in chequing over the month`, R.every((r) => near(r.net, r.end - r.start)));
    ok(`${tag} months: next rent is the Housing item ($1,650) on the 1st of M+1`, R.every((r) => r.nextRent === 1650 && r.nextRentDate === E.billLandsOn(r.nextMonth + "-01") && r.nextRentDate.slice(0, 7) > r.month));
    ok(`${tag} months: after-rent = Left - next rent`, R.every((r) => near(r.afterNextRent, r.net - r.nextRent)));
    ok(`${tag} months: pass/fail flag = after-rent >= 0`, R.every((r) => r.pass === (r.afterNextRent >= 0) && r.status === (r.pass ? "pass" : "fail")));
    ok(`${tag} months: Out includes this month's rent`, R.every((r) => r.from.endsWith("-01") ? near(r.rentThisMonth, 1650) : true));
    ok(`${tag} months: only the first month (from today) is partial`, R[0].partial === (R[0].from.slice(8) !== "01") && R.slice(1).every((r) => !r.partial));
    const P = pv.rows;
    ok(`${tag} pay: first period starts at the chequing balance`, near(P[0].goingIn, S.inp.startBalance) && P[0].from === sim.start);
    ok(`${tag} pay: left N = going in N+1`, P.every((r, i) => i === 0 || near(P[i - 1].left, r.goingIn)));
    ok(`${tag} pay: left = going in + in - out`, P.every((r) => near(r.left, r.goingIn + r.moneyIn - r.moneyOut)));
    ok(`${tag} pay: left = daily balance the day before the next pay`, P.every((r) => near(r.left, bal[r.to])));
    ok(`${tag} pay: periods are contiguous and cover every day`, P.every((r, i) => i === 0 || E.toMs(r.from) === E.toMs(P[i - 1].to) + E.DAY_MS) && P.at(-1).to === sim.end);
    ok(`${tag} pay: every income deposit starts a period`, sim.log.filter((x) => x.src === "income").every((x) => P.some((r) => r.from === x.date && r.pays.includes(x))));
    ok(`${tag} pay: last left = projection end balance`, near(P.at(-1).left, sim.endBalance));
    ok(`${tag} pay: below-zero flag matches the daily low`, P.every((r) => r.belowZero === (Math.min(...sim.days.filter((x) => x.date >= r.from && x.date <= r.to).map((x) => x.balance)) < 0)));
    ok(`${tag} pay: every rent day (the 1st, or the next business day) has a rent check`, sim.days.filter((x) => x.date.endsWith("-01") && E.billLandsOn(x.date) <= sim.end).every((x) => P.some((r) => r.rentChecks.some((c) => c.date === E.billLandsOn(x.date) && c.rent === 1650))));
  }
}
// Hand-checked month: Nov 2026 on seed data
{ const r = E.monthlyView(S0.inp, S0.sim).rows.find((x) => x.month === "2026-11");
  const inn = r.entries.filter((x) => x.amount > 0).reduce((a, x) => a + x.amount, 0), out = -r.entries.filter((x) => x.amount < 0).reduce((a, x) => a + x.amount, 0) + r.spread;
  ok("Nov 2026: In/Out are the sums of its line items", near(inn, r.moneyIn) && near(out, r.moneyOut), `in ${r.moneyIn.toFixed(2)} out ${r.moneyOut.toFixed(2)}`);
  // Rent due Sun Nov 1 comes out Mon Nov 2 (next business day); the plan's grocery run isn't a bill and stays on Nov 1.
  ok("Nov 2026: Out includes rent (due Sun Nov 1, out Mon Nov 2) and the Nov 1 grocery run", r.entries.some((x) => x.id === "housing" && x.date === "2026-11-02") && r.entries.some((x) => x.src === "grocery" && x.date === "2026-11-01")); }
// A what-if that adds income moves Left and after-rent by exactly that much
{ const base = E.monthlyView(S0.inp, S0.sim).rows, Sx = E.summarize([...items, { id: "x", group: "oneoff", label: "Bonus", amount: 3000, direction: "in", category: "Income", schedule: { type: "once", date: "2027-06-10" }, on: true }], SEED_PLAN, {}, "2026-10-22");
  const r = E.monthlyView(Sx.inp, Sx.sim).rows.find((x) => x.month === "2027-06"), b = base.find((x) => x.month === "2027-06");
  ok("A $3,000 deposit in Jun 2027 raises Jun's Left and after-rent by $3,000", near(r.net - b.net, 3000) && near(r.afterNextRent - b.afterNextRent, 3000)); }
// Rent missing
const noRent = E.summarize(items.map((i) => (i.id === "housing" ? { ...i, on: false } : i)), SEED_PLAN, {}, "2026-10-22");
const nm = E.monthlyView(noRent.inp, noRent.sim);
ok("Rent switched off: views say rent not found", nm.rent.length === 0 && nm.rows.every((r) => r.nextRent === null && r.afterNextRent === null && r.pass === null && r.status === "unknown"));
const renamed = E.summarize(items.map((i) => (i.id === "housing" ? { ...i, label: "Rent", category: "Other" } : i)), SEED_PLAN, {}, "2026-10-22");
ok("Rent found by name too", E.monthlyView(renamed.inp, renamed.sim).rent[0]?.amount === 1650);
// Expected pay dates from the seed: first pay 5th & 20th, second pay biweekly from Oct 30
const pd = E.paychequeView(S0.inp, S0.sim).rows.filter((r) => r.isPay).map((r) => r.from);
ok("Pay dates include Oct 30, Nov 5, Nov 13, Nov 20, Nov 27", ["2026-10-30", "2026-11-05", "2026-11-13", "2026-11-20", "2026-11-27"].every((x) => pd.includes(x)));
ok("Second pay keeps going past Jan 22, 2027", S0.sim.log.some((x) => x.id === "pay-b" && x.date > "2027-01-22"));
console.log(`views: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
