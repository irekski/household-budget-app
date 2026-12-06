// Fun money envelope: tracking only (never in the forecast), spent vs an optional monthly budget.
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const base = [
  { id: "acct", group: "account", role: "primary", kind: "asset", label: "Chequing", balance: 432.13, asOf: "2026-11-03", on: true, counts_as_cash: true },
  { id: "pay", group: "income", label: "Pay", amount: 2000, on: true, category: "Income", schedule: { type: "monthly", days: [5, 20] } },
  { id: "rent", group: "bill", label: "Rent", amount: 1800, on: true, category: "Housing", schedule: { type: "monthly", days: [1] } },
  { id: "gro", group: "oneoff", label: "Fresh Market", amount: 80, direction: "out", on: true, category: "Groceries", schedule: { type: "once", date: "2026-11-03" } },
];
const plan = { grocery: 700, groceryFirst: "2026-12-01", groceryEvery: 61, takeout: 0, extra: 0, rollover: false, cushion: 1000, planEnd: "2028-04-30", planEndChosen: true };
const g = (id, label, amount, date, dir = "out", category = "Fun money", on = true) => ({ id, group: "oneoff", label, amount, direction: dir, category, on, schedule: { type: "once", date } });
const fun = [g("g1", "Movie night", 100, "2026-11-02"), g("g2", "Board game cafe", 50, "2026-11-03"), g("g3", "Concert", 40, "2026-11-04"),
  g("g4", "Bowling", 25, "2026-11-04", "out", "fun money"), g("g5", "One-off expense", 5, "2026-11-04"), g("g6", "Arcade", 999, "2026-11-04", "out", "Fun money", false), g("g7", "Movie night", 10, "2026-10-30")];
for (const p of [plan, { ...plan, groceryCap: 250 }]) {
  const a = E.summarize(base, p, {}, "2026-11-03"), b = E.summarize([...base, ...fun], p, {}, "2026-11-03");
  const strip = (S) => JSON.stringify({ sim: S.sim, nl: S.nextLow, tm: S.thisMonth, bt: S.balanceToday, bu: S.budgets, rec: S.recommendedExtra, start: S.inp.startBalance });
  ok(`summarize identical with Fun money spends (cap ${p.groceryCap || "none"})`, strip(a) === strip(b));
  ok("no Fun money entry in the ledger", !b.sim.log.some((x) => /^g\d/.test(x.id)));
  const ma = monthBudget(base, p, {}, "2026-11", "2026-11-03"), mb = monthBudget([...base, ...fun], p, {}, "2026-11", "2026-11-03");
  ok("month view totals/categories/entries identical", JSON.stringify([ma.totalIn, ma.totalOut, ma.cat, ma.entries]) === JSON.stringify([mb.totalIn, mb.totalOut, mb.cat, mb.entries]));
}
ok("buildInputs drops Fun money (any case), keeps others", E.buildInputs([...base, ...fun], plan).lines.every((l) => !E.isFunCat(l.category)) && E.buildInputs([...base, ...fun], plan).lines.some((l) => l.id === "gro"));
ok("a Hobby-category spend still counts (only Fun money is tracking-only)", E.buildInputs([...base, g("x", "Paint set", 20, "2026-11-05", "out", "Hobby")], plan).lines.some((l) => l.id === "x"));
const s = E.funStatus([...base, ...fun], null, "2026-11", "2026-11-03");
ok("spent = 100+50+40+25+5 = 220 (off item + October excluded)", s.spent === 220, s.spent);
ok("no budget: level none, remaining null", s.cap === null && s.level === "none" && s.remaining === null);
ok("entries sorted by date", s.entries.map((e) => e.id).join() === "g1,g2,g3,g4,g5", s.entries.map((e) => e.id).join());
const c = E.funStatus(fun, { amount: 400 }, "2026-11", "2026-11-03");
ok("budget 400, spent 220: ok", c.cap === 400 && c.level === "ok" && c.spent === 220 && c.remaining === 180 && c.over === 0, JSON.stringify({ rem: c.remaining, level: c.level }));
ok("budget 260: near (220/260)", E.funStatus(fun, 260, "2026-11", "2026-11-03").level === "near");
ok("budget 150: over by 70", (() => { const x = E.funStatus(fun, 150, "2026-11", "2026-11-03"); return x.level === "over" && x.over === 70 && x.remaining === -70; })());
ok("income-direction entries are not counted as spend", E.funStatus([g("i1", "Refund", 30, "2026-11-02", "in")], null, "2026-11", "2026-11-03").spent === 0);
ok("budget parsing", E.funCapOf(null) === null && E.funCapOf({ amount: 0 }) === null && E.funCapOf({ amount: "75" }) === 75);
ok("past/future month", E.funStatus(fun, null, "2026-10", "2026-11-03").state === "past" && E.funStatus(fun, null, "2026-10", "2026-11-03").spent === 10 && E.funStatus(fun, null, "2026-12", "2026-11-03").state === "future");
console.log(`fun: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
