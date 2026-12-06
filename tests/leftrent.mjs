// "Left after <rent day> rent" (strip C): engine.leftAfterRent, cut from the forecast run itself.
import * as E from "../src/engine.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.006;
const base = (asOf, extra = []) => [
  { id: "acct", group: "account", kind: "asset", role: "primary", label: "Chequing 1001", balance: 700, asOf, on: true, counts_as_cash: true },
  { id: "sav", group: "account", kind: "asset", label: "Savings 1003", balance: 300, asOf, on: true, counts_as_cash: true },
  { id: "rent", group: "bill", on: true, label: "Rent", category: "Housing", amount: 2533, schedule: { type: "monthly", days: [2] } },
  { id: "phone", group: "bill", on: true, label: "Phone", category: "Utilities", amount: 80, schedule: { type: "monthly", days: [17] } },
  { id: "pay", group: "income", on: true, label: "Alex's pay", amount: 2000, schedule: { type: "biweekly", anchor: "2026-11-13" } },
  { id: "fun", group: "oneoff", on: true, label: "Movie night", category: "Fun money", amount: 100, schedule: { type: "once", date: "2026-11-15" } },
  ...extra,
];
const plan = { planEnd: "2027-06-30", planEndChosen: true, groceryCap: 250, takeout: 0 };
const run = (items, today, opts = {}, p = plan) => { const S = E.summarize(items, p, {}, today); return { S, R: E.leftAfterRent(S.inp, S.sim, items, { today, ...opts }) }; };

{ const { S, R } = run(base("2026-11-10"), "2026-11-10");
  ok("Target is the next rent day (Wed Dec 2, 2026)", R.rentDate === "2026-12-02" && R.rent === 2533, R.rentDate);
  ok("Start = forecast starting balance (both cash accounts)", near(R.cash, 1000) && near(R.cash, S.inp.startBalance));
  ok("Without cap rooms, Left = the forecast balance on the rent day", near(R.left, E.balanceOn(S.sim, "2026-12-02")) && near(R.left, R.forecastOnRentDay), `${R.left} vs ${E.balanceOn(S.sim, "2026-12-02")}`);
  ok("Pay through the rent day: Nov 13 and Nov 27", R.pay.map((x) => x.date).join() === "2026-11-13,2026-11-27" && near(R.payIn, 4000));
  ok("Bills through the rent day, rent included", R.bills.map((x) => x.label + "@" + x.date).join() === "Phone@2026-11-17,Rent@2026-12-02" && R.bills.at(-1).rent);
  ok("Fun money stays out", !R.bills.some((x) => /Movie night/.test(x.label)));
  ok("Grocery room = the engine's grocery-cap reserve (Nov 10-30 + Dec 1-2)", near(R.grocery, 250 + (250 / 31) * 2) || near(R.grocery, 250 + Math.round(25000 * 2 / 31) / 100), String(R.grocery));
  ok("Pieces add up: cash + pay - bills - groceries - takeout = left", near(R.cash + R.payIn - R.billsOut - R.grocery - R.takeout, R.left)); }

{ const { R } = run(base("2026-11-10"), "2026-11-10", { eatingOutRoom: 213.28, shoppingRoom: 191.6 });
  const { R: R0 } = run(base("2026-11-10"), "2026-11-10");
  ok("Eating out and Shopping room are subtracted on their own lines", near(R.left, R0.left - 213.28 - 191.6) && R.eatingOutRoom === 213.28 && R.shoppingRoom === 191.6);
  ok("Negative room (over cap) counts as 0", near(run(base("2026-11-10"), "2026-11-10", { eatingOutRoom: -20 }).R.left, R0.left)); }

{ const items = base("2026-11-10"); items.find((i) => i.id === "pay").actuals = { "2026-11-13": { amount: 1950.5, date: "2026-11-13" } };
  const { R } = run(items, "2026-11-10"), { R: R0 } = run(base("2026-11-10"), "2026-11-10");
  ok("A recorded actual replaces the expected pay", R.pay[0].actual === 1950.5 && near(R.payIn, 3950.5) && near(R.left, R0.left - 49.5) && near(R.actualDiff, -49.5)); }

// Rollover: on the rent day the tile still shows that rent; the day after, the next month's.
ok("On the rent day itself it still targets that rent", run(base("2026-11-10"), "2026-12-02").R.rentDate === "2026-12-02");
ok("After the 2nd passes it rolls to January (Sat Jan 2 -> comes out Mon Jan 4)", run(base("2026-11-10"), "2026-12-03").R.rentDate === "2027-01-04");
ok("A balance updated on the rent day (rent already out) rolls to the next one", run(base("2026-12-02"), "2026-12-02").R.rentDate === "2027-01-04");
ok("Weekend rent: due Sat Jan 2, the target is the day it comes out (Mon Jan 4)", run(base("2026-12-10"), "2026-12-10").R.rentDate === "2027-01-04");
ok("No rent item -> null (strip falls back to Left this month)", run(base("2026-11-10").filter((i) => i.id !== "rent"), "2026-11-10").R === null);
{ const { S, R } = run(base("2026-11-10"), "2026-11-10", {}, { ...plan, takeout: 70 });
  ok("Takeout spread is its own line and still reconciles to the forecast", near(R.takeout, 70 / 7 * 22) && near(R.left, E.balanceOn(S.sim, R.rentDate)), String(R.takeout)); }
console.log(`leftrent: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
