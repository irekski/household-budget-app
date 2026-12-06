// Shopping log: display totals only; spends still count in the forecast (unlike Fun money). Same pattern as Eating out.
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
const shop = (id, label, amount, date, on = true, category = "Shopping") => ({ id, group: "oneoff", label, amount, direction: "out", category, on, schedule: { type: "once", date } });
const shops = [
  shop("s1", "ShopSphere (USB cable)", 31.34, "2026-11-06"),
  shop("s2", "shopsphere", 18.5, "2026-11-07"),
  shop("s3", "Gadget Barn", 7.25, "2026-11-08"),
  shop("s4", "Corner boutique", 12, "2026-11-08"),
  shop("s5", "One-off expense", 5, "2026-11-08"),
  shop("s6", "ShopSphere", 99, "2026-11-08", false),
  shop("s7", "Flatpack", 22, "2026-10-30"),
  shop("s8", "Bargain Rack", 14, "2026-11-09", true, "shopping"),
];
ok("isShoppingCat any case", E.isShoppingCat("Shopping") && E.isShoppingCat("shopping") && !E.isShoppingCat("Groceries"));
ok("buildInputs KEEPS Shopping (still in forecast)", E.buildInputs([...base, ...shops], plan).lines.some((l) => l.id === "s1"));
const a = E.summarize(base, plan, {}, "2026-11-03");
const b = E.summarize([...base, ...shops], plan, {}, "2026-11-03");
const day = (S, d) => S.sim.days.find((x) => x.date === d)?.balance;
ok("Nov 9 balance lower with Shopping spends (they count after as-of)", day(b, "2026-11-09") < day(a, "2026-11-09") - 50, String([day(a,"2026-11-09"), day(b,"2026-11-09")]));
ok("ledger includes Shopping spends", b.sim.log.some((x) => x.id === "s1") && b.sim.log.some((x) => x.id === "s8"));
ok("switched-off Shopping spend not in forecast", !b.sim.log.some((x) => x.id === "s6"));
const s = E.shoppingStatus([...base, ...shops], null, "2026-11", "2026-11-09");
ok("Nov spent = 31.34+18.5+7.25+12+5+14 = 88.09 (off + Oct excluded)", s.spent === 88.09, s.spent);
ok("entries sorted, off excluded", s.entries.map((e) => e.id).join() === "s1,s2,s3,s4,s5,s8", s.entries.map((e) => e.id).join());
const stores = s.stores.map((x) => `${x.store}:${x.amount}/${x.count}`).join(" | ");
ok("stores: ShopSphere grouped (prefix + exact), Gadget Barn, Corner boutique, Other, Bargain Rack", stores === "ShopSphere:49.84/2 | Bargain Rack:14/1 | Corner boutique:12/1 | Gadget Barn:7.25/1 | Other:5/1", stores);
ok("past/future", E.shoppingStatus(shops, null, "2026-10", "2026-11-09").state === "past" && E.shoppingStatus(shops, null, "2026-10", "2026-11-09").spent === 22 && E.shoppingStatus(shops, null, "2026-12", "2026-11-09").state === "future");
const ma = monthBudget(base, plan, {}, "2026-11", "2026-11-09");
const mb = monthBudget([...base, ...shops], plan, {}, "2026-11", "2026-11-09");
ok("month totalOut rises with Shopping (counts in cash flow)", mb.totalOut > ma.totalOut);

ok("no cap: level none", s.cap === null && s.level === "none" && s.remaining === null);
const c = E.shoppingStatus(shops, { amount: 50 }, "2026-11", "2026-11-09");
ok("cap 50 on spent 88.09: over", c.cap === 50 && c.level === "over" && c.over === 38.09, JSON.stringify({over:c.over,rem:c.remaining}));
ok("cap 200: ok/under", E.shoppingStatus(shops, 200, "2026-11", "2026-11-09").level === "ok");
ok("cap 100: near", E.shoppingStatus(shops, 100, "2026-11", "2026-11-09").level === "near");
ok("shoppingCapOf", E.shoppingCapOf(null) === null && E.shoppingCapOf({ amount: 0 }) === null && E.shoppingCapOf({ amount: "75" }) === 75);
ok("cap does not change forecast (summarize identical with/without cap setting — spends still count)", JSON.stringify(E.summarize([...base, ...shops], plan, {}, "2026-11-03").sim.days.map((d) => [d.date, d.balance])) === JSON.stringify(E.summarize([...base, ...shops], { ...plan, shoppingCap: 50 }, {}, "2026-11-03").sim.days.map((d) => [d.date, d.balance])));

console.log(`shopping: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
