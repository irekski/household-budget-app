// The card payment respects the card item's from/until dates (engine + month view).
import { SEED_ITEMS, SEED_PLAN } from "../src/seed.js";
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.005;
const TODAY = "2026-10-22";
const withCard = (patch) => SEED_ITEMS.map((i) => (i.id === "ct" ? { ...i, ...patch } : { ...i }));
const bal = (S, d) => S.sim.days.find((x) => x.date === d).balance;
const paidOn = (S, d) => (S.sim.log || []).some((e) => e.date === d && /Maple Store|rolled over/.test(e.label || ""));
const PAY = 150;

for (const [mode, plan] of [["normal", SEED_PLAN], ["rollover", { ...SEED_PLAN, rollover: true }]]) {
  const run = (items) => E.summarize(items, plan, {}, TODAY);
  const base = run(withCard({}));
  const late = run(withCard({ from: "2026-11-13" }));
  const ended = run(withCard({ until: "2026-11-30" }));
  ok(`${mode}: no from/until -> Nov 12 payment counted`, bal(base, "2026-11-12") < bal(base, "2026-11-11") - PAY + 0.005);
  ok(`${mode}: from 2026-11-13 -> no Nov 12 payment`, near(bal(late, "2026-11-12") - bal(base, "2026-11-12"), PAY), (bal(late, "2026-11-12") - bal(base, "2026-11-12")).toFixed(2));
  ok(`${mode}: from 2026-11-13 -> Dec 12 payment still made`, near(bal(late, "2026-12-12") - bal(base, "2026-12-12"), PAY));
  ok(`${mode}: identical before the from-date`, base.sim.days.filter((x) => x.date < "2026-11-12").every((x) => near(x.balance, bal(late, x.date))));
  // Dec 12, 2026 is a Saturday, so the Dec payment comes out Mon Dec 14 (bills move to the next business day).
  ok(`${mode}: until 2026-11-30 -> no Dec payment (due Sat Dec 12, would come out Mon Dec 14)`, near(bal(ended, "2026-12-14") - bal(base, "2026-12-14"), PAY) && near(bal(ended, "2026-11-12"), bal(base, "2026-11-12")));
  ok(`${mode}: from on the pay day itself counts it`, near(bal(run(withCard({ from: "2026-11-12" })), "2026-11-12"), bal(base, "2026-11-12")));
}
// Month view agrees with the engine for Nov 2026
const mb = (items) => monthBudget(items, SEED_PLAN, {}, "2026-11", TODAY);
ok("Month view: from 2026-11-13 drops exactly the Nov card payment", near(mb(withCard({})).totalOut - mb(withCard({ from: "2026-11-13" })).totalOut, PAY));
ok("Month view: December unchanged by from 2026-11-13", near(monthBudget(withCard({}), SEED_PLAN, {}, "2026-12", TODAY).totalOut, monthBudget(withCard({ from: "2026-11-13" }), SEED_PLAN, {}, "2026-12", TODAY).totalOut));
console.log(`card-dates: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
