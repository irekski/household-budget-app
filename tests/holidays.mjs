// Holidays: the shared module behind the engine's business days and the Bills calendar markers.
import * as H from "../src/holidays.js";
import * as E from "../src/engine.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const ms = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

// payments.ca/system-closure-schedule (fetched Nov 10, 2026): "Date of Lynx and ACSS closure"
const PC = {
  2026: ["2026-01-01", "2026-04-03", "2026-05-18", "2026-07-01", "2026-09-07", "2026-09-30", "2026-10-12", "2026-11-11", "2026-12-25", "2026-12-28"],
  2027: ["2027-01-01", "2027-03-26", "2027-05-24", "2027-07-01", "2027-09-06", "2027-09-30", "2027-10-11", "2027-11-11", "2027-12-27", "2027-12-28"],
};
for (const y of [2026, 2027]) {
  ok(`${y}: Payments Canada closures match the official list`, JSON.stringify(H.paymentHolidays(y).map((h) => h.closed)) === JSON.stringify(PC[y]), H.paymentHolidays(y).map((h) => h.closed).join());
  ok(`${y}: every closure is a non-business day`, PC[y].every((d) => !H.isBusinessDay(ms(d))));
}
ok("Engine re-exports the same isBusinessDay / paymentHolidays", E.isBusinessDay === H.isBusinessDay && E.paymentHolidays === H.paymentHolidays);

// Ontario (ontario.ca "Public holidays" under the ESA) plus Civic Holiday, Truth and Reconciliation and Remembrance Day.
// Weekend holidays get a weekday "(observed)" row: Boxing Day 2026 (Sat) -> Mon Dec 28; Christmas 2027 (Sat) -> Mon Dec 27,
// Boxing Day 2027 (Sun) -> Tue Dec 28.
const ON = {
  2026: [["2026-01-01", "New Year's Day"], ["2026-02-16", "Family Day"], ["2026-04-03", "Good Friday"], ["2026-05-18", "Victoria Day"], ["2026-07-01", "Canada Day"], ["2026-08-03", "Civic Holiday"], ["2026-09-07", "Labour Day"], ["2026-09-30", "National Day for Truth and Reconciliation"], ["2026-10-12", "Thanksgiving"], ["2026-11-11", "Remembrance Day"], ["2026-12-25", "Christmas Day"], ["2026-12-26", "Boxing Day"], ["2026-12-28", "Boxing Day (observed)"]],
  2027: [["2027-01-01", "New Year's Day"], ["2027-02-15", "Family Day"], ["2027-03-26", "Good Friday"], ["2027-05-24", "Victoria Day"], ["2027-07-01", "Canada Day"], ["2027-08-02", "Civic Holiday"], ["2027-09-06", "Labour Day"], ["2027-09-30", "National Day for Truth and Reconciliation"], ["2027-10-11", "Thanksgiving"], ["2027-11-11", "Remembrance Day"], ["2027-12-25", "Christmas Day"], ["2027-12-26", "Boxing Day"], ["2027-12-27", "Christmas Day (observed)"], ["2027-12-28", "Boxing Day (observed)"]],
};
for (const y of [2026, 2027]) {
  const got = H.ontarioHolidays(y).map((h) => [h.date, h.name]);
  ok(`${y}: Ontario days off match the official dates (with observed days)`, JSON.stringify(got) === JSON.stringify(ON[y]), got.map((x) => x.join(" ")).join("; "));
}
const by = (y, name) => H.ontarioHolidays(y).find((h) => h.name === name);
ok("Family Day and Civic Holiday: off work, banks open", !by(2027, "Family Day").bankClosed && !by(2027, "Civic Holiday").bankClosed && by(2027, "Family Day").kind === "stat" && by(2027, "Civic Holiday").kind === "civic");
ok("Remembrance Day and Truth and Reconciliation: not Ontario stats, banks closed", ["Remembrance Day", "National Day for Truth and Reconciliation"].every((n) => by(2026, n).kind === "federal" && by(2026, n).bankClosed));
ok("Christmas 2027 (Sat): marked on the day (weekend) and observed Mon Dec 27, banks closed both", by(2027, "Christmas Day").weekend && by(2027, "Christmas Day (observed)").bankClosed && by(2027, "Christmas Day (observed)").date === "2027-12-27");
ok("Bank flag = Payments Canada list (or a weekend) for every marked day 2026-2028", [2026, 2027, 2028].every((y) => H.ontarioHolidays(y).every((h) => h.bankClosed === !H.isBusinessDay(ms(h.date)))));
ok("2028: New Year's (Sat) observed Mon Jan 3; Canada Day (Sat) observed Mon Jul 3", by(2028, "New Year's Day (observed)")?.date === "2028-01-03" && by(2028, "Canada Day (observed)")?.date === "2028-07-03");
ok("Good Friday from the Easter algorithm (2026 Apr 3, 2027 Mar 26, 2028 Apr 14)", ["2026-04-03", "2027-03-26", "2028-04-14"].every((d, i) => by(2026 + i, "Good Friday").date === d));
const win = H.holidaysBetween("2026-11-01", "2027-05-31");
ok("holidaysBetween covers a window across years", Object.keys(win).join() === "2026-11-11,2026-12-25,2026-12-26,2026-12-28,2027-01-01,2027-02-15,2027-03-26,2027-05-24", Object.keys(win).join());
console.log(`holidays: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
