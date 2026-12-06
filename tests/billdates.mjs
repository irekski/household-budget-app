// Bill dates: scheduled bills/subscriptions/debts due on a weekend or Payments Canada holiday come out on the NEXT
// business day (mirroring income, which lands on the business day before). One-off spends never move.
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const ms = E.toMs, iso = E.toIso, DAY = E.DAY_MS;
const outDays = (item, from, to) => { const out = []; for (let t = ms(from); t <= ms(to); t += DAY) for (let n = E.outDueCount(item, t); n > 0; n--) out.push(iso(t)); return out; };
const bill = (days, extra = {}) => ({ id: "b", group: "bill", on: true, label: "Bill", amount: 10, schedule: { type: "monthly", days }, ...extra });

ok("Weekend: due Sat Dec 12, 2026 -> Mon Dec 14", outDays(bill([12]), "2026-12-01", "2026-12-31").join() === "2026-12-14");
ok("Weekend: due Sun Nov 1, 2026 -> Mon Nov 2", outDays(bill([1]), "2026-11-01", "2026-11-30").join() === "2026-11-02");
ok("Holiday: due Fri Dec 25, 2026 -> Tue Dec 29 (Boxing Day closure Mon Dec 28)", outDays(bill([25]), "2026-12-01", "2026-12-31").join() === "2026-12-29");
ok("Holiday: due Wed Nov 11, 2026 (Remembrance Day) -> Thu Nov 12", outDays(bill([11]), "2026-11-01", "2026-11-30").join() === "2026-11-12");
// Sep 30, 2026 is the day-31 bill's due date (last day of Sep) and a bank holiday -> Thu Oct 1; Sat Oct 31 -> Mon Nov 2.
ok("Month rollover: due Sat Oct 31, 2026 -> Mon Nov 2 (and Sep 30 holiday -> Oct 1)", outDays(bill([31]), "2026-10-01", "2026-11-30").join() === "2026-10-01,2026-11-02,2026-11-30");
ok("Month rollover: due Sun Jan 31, 2027 -> Mon Feb 1", outDays(bill([31]), "2027-01-01", "2027-02-28").join() === "2027-02-01");
ok("Short month: day 30 bill falls on Sun Feb 28, 2027 -> Mon Mar 1", outDays(bill([30]), "2027-02-02", "2027-03-31").join() === "2027-03-01,2027-03-30");
ok("Year rollover: due Fri Dec 31, 2027 stays (a business day)", outDays(bill([31]), "2027-12-01", "2028-01-05").join() === "2027-12-31");
ok("Two due dates on one weekend both come out Monday", outDays(bill([5, 6]), "2026-12-01", "2026-12-10").join() === "2026-12-07,2026-12-07");
ok("Weekly bill on Saturdays always comes out Monday", outDays({ id: "w", group: "subscription", on: true, label: "W", amount: 5, schedule: { type: "weekly", anchor: "2026-11-07" } }, "2026-11-01", "2026-11-30").join() === "2026-11-09,2026-11-16,2026-11-23,2026-11-30");
ok("until before the due date: a weekend bill isn't charged", outDays(bill([12], { until: "2026-12-11" }), "2026-12-01", "2026-12-31").length === 0);
ok("billLandsOn mirrors incomeLandsOn the other way", E.billLandsOn("2026-12-26") === "2026-12-29" && E.incomeLandsOn("2026-12-26") === "2026-12-24");
E.payRule.exactDates = true;
ok("exactDates test hook keeps bills on their due day", outDays(bill([12]), "2026-12-01", "2026-12-31").join() === "2026-12-12");
E.payRule.exactDates = false;

// Engine and month view agree, and nothing scheduled goes out on a closed day; one-off spends stay put.
const items = [
  { id: "acct", group: "account", kind: "asset", role: "primary", label: "Chequing", balance: 1000, asOf: "2026-11-10", on: true, counts_as_cash: true },
  { id: "rent", group: "bill", on: true, label: "Rent", category: "Housing", amount: 2000, schedule: { type: "monthly", days: [2] } },
  { id: "sub", group: "subscription", on: true, label: "Streaming", amount: 20, schedule: { type: "monthly", days: [12] } },
  { id: "loan", group: "debt", on: true, label: "Loan", amount: 300, schedule: { type: "monthly", days: [25] } },
  { id: "pay", group: "income", on: true, label: "Pay", amount: 3000, schedule: { type: "biweekly", anchor: "2026-11-13" } },
  { id: "spend", group: "oneoff", on: true, label: "Sat spend", amount: 50, category: "Other", schedule: { type: "once", date: "2026-11-14" } },
];
const plan = { planEnd: "2027-03-31", planEndChosen: true, takeout: 0 };
const S = E.summarize(items, plan, {}, "2026-11-10");
// (The plan's every-61-days grocery run is an estimate, not a bank payment, so it isn't moved.)
const sched = S.sim.log.filter((x) => x.amount < 0 && x.src !== "oneoff" && x.src !== "grocery");
ok("Engine: no scheduled bill on a weekend or holiday", sched.every((x) => E.isBusinessDay(ms(x.date))), sched.filter((x) => !E.isBusinessDay(ms(x.date))).map((x) => x.date).join());
ok("Engine: rent due Sat Jan 2, 2027 comes out Mon Jan 4", sched.some((x) => x.id === "rent" && x.date === "2027-01-04") && !sched.some((x) => x.id === "rent" && x.date === "2027-01-02"));
ok("Engine: Dec 25 loan comes out Tue Dec 29", sched.some((x) => x.id === "loan" && x.date === "2026-12-29"));
ok("Engine: one-off spend on Sat Nov 14 stays on Nov 14", S.sim.log.some((x) => x.id === "spend" && x.date === "2026-11-14"));
ok("Engine: every bill is still charged once per month", ["2026-12", "2027-01", "2027-02"].every((k) => sched.filter((x) => x.id === "rent" && x.date.slice(0, 7) === k).length === 1));
const m = monthBudget(items, plan, {}, "2026-12", "2026-11-10");
const mOut = m.entries.filter((e) => e.kind === "out" && !e.oneoff).map((e) => e.id + "@" + e.date).sort().join();
const eOut = sched.filter((x) => x.date.startsWith("2026-12")).map((x) => x.id + "@" + x.date).sort().join();
ok("Month view (calendar, totals) uses the same shifted dates as the engine", mOut === eOut, mOut + " | " + eOut);
ok("Month view marks shifted bills as moved", m.entries.some((e) => e.id === "sub" && e.date === "2026-12-14" && e.moved) && !m.entries.some((e) => e.id === "rent" && e.moved));
console.log(`billdates: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
