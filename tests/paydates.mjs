// Pay dates: income due on a weekend or Payments Canada holiday lands on the business day before.
import { SEED_ITEMS, SEED_PLAN } from "../src/seed.js";
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const ms = E.toMs, iso = E.toIso, DAY = E.DAY_MS;

// 1. Holiday closures vs the sources
// payments.ca/system-closure-schedule (fetched Nov 2, 2026): 2026 and 2027 "Date of system closure"
const PC = {
  2026: ["2026-01-01", "2026-04-03", "2026-05-18", "2026-07-01", "2026-09-07", "2026-09-30", "2026-10-12", "2026-11-11", "2026-12-25", "2026-12-28"],
  2027: ["2027-01-01", "2027-03-26", "2027-05-24", "2027-07-01", "2027-09-06", "2027-09-30", "2027-10-11", "2027-11-11", "2027-12-27", "2027-12-28"],
  // canada-holidays.ca/api/v1/holidays?year=2028&federal=true observedDate, minus Easter Monday and Civic Holiday
  // (federal-employee days that Payments Canada Rule 2 doesn't list). Payments Canada hasn't published 2028 yet.
  2028: ["2028-01-03", "2028-04-14", "2028-05-22", "2028-07-03", "2028-09-04", "2028-10-02", "2028-10-09", "2028-11-13", "2028-12-25", "2028-12-26"],
};
for (const [y, want] of Object.entries(PC)) {
  const got = E.paymentHolidays(Number(y)).map((h) => h.closed);
  ok(`Closures ${y} match the source`, JSON.stringify(got) === JSON.stringify(want), got.join(" "));
}
for (const [y, e] of [[2026, "2026-04-05"], [2027, "2027-03-28"], [2028, "2028-04-16"], [2030, "2030-04-21"], [2038, "2038-04-25"], [2019, "2019-04-21"]])
  ok(`Easter ${y}`, iso(E.easterSunday(y)) === e, iso(E.easterSunday(y)));
for (const d of ["2027-02-15", "2027-08-02", "2027-03-29", "2027-06-24", "2026-12-24", "2026-12-31"]) ok(`${d} is a business day (provincial-only / ordinary)`, E.isBusinessDay(ms(d)));
for (const d of ["2026-12-05", "2026-12-20", "2026-12-25", "2026-12-28", "2027-01-01", "2027-11-11"]) ok(`${d} is not a business day`, !E.isBusinessDay(ms(d)));

// 2. Shifts (scheduled -> deposited)
const landing = (item, from, to) => { const out = []; for (let t = ms(from); t <= ms(to); t += DAY) for (let n = E.incomeDueCount(item, t); n > 0; n--) out.push(iso(t)); return out; };
const semi = { id: "x", group: "income", amount: 1, on: true, schedule: { type: "monthly", days: [5, 20] } };
ok("Semi-monthly 5th/20th, Dec 2026 -> Dec 4 (Sat 5th) and Dec 18 (Sun 20th)", landing(semi, "2026-12-01", "2026-12-31").join() === "2026-12-04,2026-12-18");
ok("Semi-monthly, Feb/Mar 2027 -> Feb 5, Feb 19, Mar 5, Mar 19", landing(semi, "2027-02-01", "2027-03-31").join() === "2027-02-05,2027-02-19,2027-03-05,2027-03-19");
const bi = { id: "y", group: "income", amount: 1, on: true, schedule: { type: "biweekly", anchor: "2026-10-30" }, from: "2026-11-13" };
ok("Biweekly Fri from Nov 13: Christmas Dec 25 -> Dec 24", landing(bi, "2026-11-01", "2027-01-31").join() === "2026-11-13,2026-11-27,2026-12-11,2026-12-24,2027-01-08,2027-01-22");
const once = (d) => ({ id: "z", group: "income", amount: 1, on: true, schedule: { type: "once", date: d } });
ok("Jan 1, 2027 (holiday) -> Dec 31, 2026 (previous month and year)", landing(once("2027-01-01"), "2026-12-01", "2027-01-31").join() === "2026-12-31");
ok("Repeats: Dec 28, 2027 (Boxing obs.) -> 27 (Christmas obs.) -> weekend -> Fri Dec 24", landing(once("2027-12-28"), "2027-12-01", "2027-12-31").join() === "2027-12-24");
ok("Sunday before Good Friday weekend: Mar 28, 2027 -> Thu Mar 25", landing(once("2027-03-28"), "2027-03-01", "2027-03-31").join() === "2027-03-25");
ok("Monday holiday: Victoria Day May 24, 2027 -> Fri May 21", landing(once("2027-05-24"), "2027-05-01", "2027-05-31").join() === "2027-05-21");
ok("Business day stays put: Nov 5, 2026", landing(once("2026-11-05"), "2026-11-01", "2026-11-30").join() === "2026-11-05");
ok("Family Day is not a closure: Feb 15, 2027 stays", landing(once("2027-02-15"), "2027-02-01", "2027-02-28").join() === "2027-02-15");
let lost = 0; for (let y = 2026; y <= 2030; y++) lost += 24 - landing(semi, `${y}-01-01`, `${y}-12-31`).length;
ok("No pays lost or doubled over 2026-2030 (24 a year)", lost === 0, String(lost));

// 3. Engine: income moves, bills don't; month view agrees with the engine
const items = SEED_ITEMS.map((i) => ({ ...i }));
const S = E.summarize(items, { ...SEED_PLAN, planEnd: "2027-12-31" }, {}, "2026-10-22");
const incDates = (from, to) => S.sim.log.filter((x) => x.src === "income" && x.date >= from && x.date <= to).map((x) => x.date + " " + x.id);
ok("Engine: no income logged on a weekend or holiday", S.sim.log.filter((x) => x.src === "income").every((x) => E.isBusinessDay(ms(x.date))));
ok("Engine: scheduled bills never come out on a weekend or holiday (next business day; see billdates.mjs)", S.sim.log.filter((x) => x.amount < 0 && !["oneoff", "grocery"].includes(x.src)).every((x) => E.isBusinessDay(ms(x.date))));
for (const k of ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-12"]) {
  const m = monthBudget(items, SEED_PLAN, {}, k, "2026-10-22");
  const mv = m.entries.filter((e) => e.kind === "in" && !e.oneoff).map((e) => e.date + " " + e.id).sort().join();
  const en = incDates(m.first, m.last).filter((x) => !items.find((i) => i.id === x.split(" ")[1])?.group?.startsWith("oneoff")).sort().join();
  ok(`Month view income dates = engine, ${k}`, mv === en, mv === en ? "" : mv + " | " + en);
}
console.log(`paydates: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
