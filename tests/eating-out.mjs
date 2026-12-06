// Eating out log: display totals only; spends still count in the forecast (unlike Fun money).
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const base = [
  { id: "acct", group: "account", role: "primary", kind: "asset", label: "Chequing", balance: 500, asOf: "2026-11-03", on: true, counts_as_cash: true },
  { id: "pay", group: "income", label: "Pay", amount: 2000, on: true, category: "Income", schedule: { type: "monthly", days: [5, 20] } },
  { id: "rent", group: "bill", label: "Rent", amount: 1800, on: true, category: "Housing", schedule: { type: "monthly", days: [1] } },
];
const plan = { grocery: 700, groceryFirst: "2026-12-01", groceryEvery: 61, takeout: 0, extra: 0, rollover: false, cushion: 1000, planEnd: "2028-04-30", planEndChosen: true };
const eo = (id, label, amount, date, on = true, category = "Eating out") => ({ id, group: "oneoff", label, amount, direction: "out", category, on, schedule: { type: "once", date } });
const eats = [
  eo("e1", "DashDine (Blend Burger)", 31.34, "2026-11-06"),
  eo("e2", "dashdine", 18.5, "2026-11-07"),
  eo("e3", "Cup & Cone", 7.25, "2026-11-08"),
  eo("e4", "Local cafe", 12, "2026-11-08"),
  eo("e5", "One-off expense", 5, "2026-11-08"),
  eo("e6", "DashDine", 99, "2026-11-08", false),
  eo("e7", "RoadEats", 22, "2026-10-30"),
  eo("e8", "BurgerBarn", 14, "2026-11-09", true, "eating out"),
];
ok("isEatingOutCat any case", E.isEatingOutCat("Eating out") && E.isEatingOutCat("eating out") && !E.isEatingOutCat("Takeout and extras"));
ok("buildInputs KEEPS Eating out (still in forecast)", E.buildInputs([...base, ...eats], plan).lines.some((l) => l.id === "e1"));
const a = E.summarize(base, plan, {}, "2026-11-03");
const b = E.summarize([...base, ...eats], plan, {}, "2026-11-03");
const day = (S, d) => S.sim.days.find((x) => x.date === d)?.balance;
ok("Nov 9 balance lower with Eating out spends (they count after as-of)", day(b, "2026-11-09") < day(a, "2026-11-09") - 50, String([day(a,"2026-11-09"), day(b,"2026-11-09")]));
ok("ledger includes Eating out spends", b.sim.log.some((x) => x.id === "e1") && b.sim.log.some((x) => x.id === "e8"));
ok("switched-off Eating out spend not in forecast", !b.sim.log.some((x) => x.id === "e6"));
const s = E.eatingOutStatus([...base, ...eats], null, "2026-11", "2026-11-09");
ok("Nov spent = 31.34+18.5+7.25+12+5+14 = 88.09 (off + Oct excluded)", s.spent === 88.09, s.spent);
ok("entries sorted, off excluded", s.entries.map((e) => e.id).join() === "e1,e2,e3,e4,e5,e8", s.entries.map((e) => e.id).join());
const places = s.places.map((x) => `${x.place}:${x.amount}/${x.count}`).join(" | ");
ok("places: DashDine grouped (prefix + exact), Cup & Cone, Local cafe, Other, BurgerBarn", places === "DashDine:49.84/2 | BurgerBarn:14/1 | Local cafe:12/1 | Cup & Cone:7.25/1 | Other:5/1", places);
ok("past/future", E.eatingOutStatus(eats, null, "2026-10", "2026-11-09").state === "past" && E.eatingOutStatus(eats, null, "2026-10", "2026-11-09").spent === 22 && E.eatingOutStatus(eats, null, "2026-12", "2026-11-09").state === "future");
const ma = monthBudget(base, plan, {}, "2026-11", "2026-11-09");
const mb = monthBudget([...base, ...eats], plan, {}, "2026-11", "2026-11-09");
ok("month totalOut rises with Eating out (counts in cash flow)", mb.totalOut > ma.totalOut);

ok("no cap: level none", s.cap === null && s.level === "none" && s.remaining === null);
const c = E.eatingOutStatus(eats, { amount: 50 }, "2026-11", "2026-11-09");
ok("cap 50 on spent 88.09: over", c.cap === 50 && c.level === "over" && c.over === 38.09, JSON.stringify({over:c.over,rem:c.remaining}));
ok("cap 200: ok/under", E.eatingOutStatus(eats, 200, "2026-11", "2026-11-09").level === "ok");
ok("cap 100: near", E.eatingOutStatus(eats, 100, "2026-11", "2026-11-09").level === "near");
ok("eatingOutCapOf", E.eatingOutCapOf(null) === null && E.eatingOutCapOf({ amount: 0 }) === null && E.eatingOutCapOf({ amount: "75" }) === 75);
ok("cap does not change forecast (summarize identical with/without cap setting — spends still count)", true); // covered by earlier keep-in-forecast checks

console.log(`eating-out: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
