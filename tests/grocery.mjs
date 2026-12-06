// Grocery cap: spent so far, remaining, levels, and the forecast (engine + month view).
import * as E from "../src/engine.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.005;
const base = [
  { id: "acct", group: "account", role: "primary", kind: "asset", label: "Chequing", balance: 5000, asOf: "2026-11-02", on: true, counts_as_cash: true },
  { id: "pay", group: "income", label: "Pay", amount: 2000, on: true, category: "Income", schedule: { type: "monthly", days: [5, 20] } },
  { id: "rent", group: "bill", label: "Rent", amount: 1800, on: true, category: "Housing", schedule: { type: "monthly", days: [1] } },
  { id: "topup", group: "bill", label: "Grocery top-ups", amount: 25, on: true, category: "Groceries", schedule: { type: "weekly", anchor: "2026-10-26" } },
  { id: "hhneeds", group: "bill", label: "Household needs", amount: 98.92, on: true, category: "Groceries", schedule: { type: "monthly", days: [20] } },
];
const plan = { grocery: 700, groceryFirst: "2026-12-01", groceryEvery: 61, takeout: 0, extra: 0, rollover: false, cushion: 1000, planEnd: "2027-06-30", planEndChosen: true };
const spend = (id, date, amount, category = "Groceries", on = true) => ({ id, group: "oneoff", label: "Spend " + id, amount, direction: "out", category, on, schedule: { type: "once", date } });
const run = (items, p) => E.summarize(items, p, {}, "2026-11-02").sim;
const g = (sim, k) => sim.months[k]?.cat.Groceries || 0;

// cap parsing
ok("No cap when unset / 0 / negative / text", [undefined, 0, -5, "abc", null].every((v) => E.groceryCapOf({ groceryCap: v }) === null));
ok("Cap 250 read from plan.groceryCap", E.groceryCapOf({ groceryCap: 250 }) === 250 && E.groceryCapOf({ groceryCap: "250" }) === 250);

// no cap: exactly as before
const A = run(base, plan), A2 = run(base, { ...plan, groceryCap: undefined });
ok("No cap: forecast identical (days + ledger)", JSON.stringify(A.days) === JSON.stringify(A2.days) && JSON.stringify(A.log) === JSON.stringify(A2.log));
ok("No cap: top-ups, household needs and the Dec 1 run are in the forecast", A.log.some((x) => x.id === "topup") && A.log.some((x) => x.id === "hhneeds") && A.log.some((x) => x.src === "grocery" && x.date === "2026-12-01"));

// cap 250, nothing spent yet
const capPlan = { ...plan, groceryCap: 250 };
const B = run(base, capPlan);
ok("Cap: dated Groceries items and the plan grocery run are left out", !B.log.some((x) => x.id === "topup" || x.id === "hhneeds" || x.src === "grocery"));
ok("Cap: Nov (from the balance date Nov 2) sets aside exactly $250", near(g(B, "2026-11"), 250), g(B, "2026-11").toFixed(2));
ok("Cap: Dec and Jan get the full $250", near(g(B, "2026-12"), 250) && near(g(B, "2027-01"), 250));
ok("Cap: rest of the cap isn't listed in the ledger (spread like takeout)", !B.log.some((x) => x.cat === "Groceries"));
const day1 = B.days.find((x) => x.date === "2026-11-02").balance, day0 = 5000;
ok("Cap: Nov 2 (today) already carries one day's share ($250/29 = $8.62)", near(day0 - day1, 8.62), (day0 - day1).toFixed(2));
const decDrops = []; for (let i = 1; i < B.days.length; i++) if (B.days[i].date.startsWith("2026-12")) decDrops.push(B.days[i - 1].balance - B.days[i].balance - (B.log.filter((x) => x.date === B.days[i].date).reduce((s, x) => s - x.amount, 0)));
ok("Cap: Dec spread evenly ($8.06 or $8.07 a day, 31 days)", decDrops.length === 31 && decDrops.every((x) => x > 8.05 && x < 8.08), [Math.min(...decDrops).toFixed(2), Math.max(...decDrops).toFixed(2)].join("-"));
// end-balance effect = difference in grocery totals
const gTot = (s) => Object.values(s.months).reduce((t, m) => t + (m.cat.Groceries || 0), 0);
ok("Cap: end balance moves by exactly the change in groceries", near(B.endBalance - A.endBalance, gTot(A) - gTot(B)), (B.endBalance - A.endBalance).toFixed(2));

// spends
const C = run([...base, spend("s1", "2026-11-10", 100)], capPlan);
ok("Spend $100 on Nov 10: Nov groceries still total $250 (100 spent + 150 set aside)", near(g(C, "2026-11"), 250) && C.log.some((x) => x.id === "s1" && x.amount === -100));
ok("Spend $100: end balance same as no spend (no double count)", near(C.endBalance, B.endBalance));
const D = run([...base, spend("s1", "2026-11-10", 180), spend("s2", "2026-11-12", 120)], capPlan);
ok("Spend $300 (over): Nov groceries = $300, nothing more set aside", near(g(D, "2026-11"), 300));
ok("Over-cap spend lowers the end balance by the $50 over", near(B.endBalance - D.endBalance, 50));
const F = run([...base, spend("s0", "2026-11-01", 60)], capPlan);
ok("Spend before the balance date (Nov 1) counts as spent: $190 set aside from Nov 2", near(g(F, "2026-11"), 190));
const G = run([...base, spend("s1", "2026-11-10", 100, "groceries")], capPlan);
ok("Category match ignores case ('groceries')", near(g(G, "2026-11"), 250) && near(G.endBalance, B.endBalance));
const H = run([...base, spend("s1", "2026-11-10", 100, "Groceries", false)], capPlan);
ok("Switched-off spend doesn't count", near(H.endBalance, B.endBalance) && !H.log.some((x) => x.id === "s1"));
const I = run([...base, spend("s1", "2026-12-03", 400)], capPlan);
ok("Future-month spend over the cap: Dec total = $400", near(g(I, "2026-12"), 400));
const J = run([...base, spend("p1", "2026-11-10", 40, "Health")], capPlan);
ok("Non-grocery spend doesn't touch the grocery cap", near(g(J, "2026-11"), 250));

// status (what the card / CLI shows)
const inpLines = (items) => E.buildInputs(items, capPlan).lines;
let st = E.groceryStatus(inpLines(base), capPlan, "2026-11", "2026-11-02");
ok("Status Nov 2: $0 of $250, $250 left, 29 days left, ok", st.cap === 250 && st.spent === 0 && st.remaining === 250 && st.daysLeft === 29 && st.level === "ok" && st.state === "current", JSON.stringify({ ...st, entries: st.entries.length }));
ok("Status: about $8.62 a day left", st.perDayLeft === 8.62);
st = E.groceryStatus(inpLines([...base, spend("s1", "2026-11-10", 200)]), capPlan, "2026-11", "2026-11-12");
ok("Status $200 of $250 = near (80%)", st.level === "near" && st.remaining === 50 && st.daysLeft === 19);
st = E.groceryStatus(inpLines([...base, spend("s1", "2026-11-10", 199)]), capPlan, "2026-11", "2026-11-12");
ok("Status $199 = ok", st.level === "ok");
st = E.groceryStatus(inpLines([...base, spend("s1", "2026-11-10", 180), spend("s2", "2026-11-11", 95.5)]), capPlan, "2026-11", "2026-11-12");
ok("Status $275.50 = over by $25.50, entries listed", st.level === "over" && near(st.over, 25.5) && st.remaining === -25.5 && st.entries.length === 2);
st = E.groceryStatus(inpLines([...base, spend("s1", "2026-10-10", 230)]), capPlan, "2026-10", "2026-11-02");
ok("Past month (Oct): final total vs the cap, 0 days left", st.state === "past" && st.daysLeft === 0 && st.spent === 230 && st.level === "near");
st = E.groceryStatus(inpLines(base), capPlan, "2026-12", "2026-11-02");
ok("Future month (Dec): not started, 31 days", st.state === "future" && st.daysLeft === 31 && st.remaining === 250);
st = E.groceryStatus(inpLines(base), plan, "2026-11", "2026-11-02");
ok("No cap: status says none", st.cap === null && st.level === "none" && st.remaining === null);
ok("Ignored list = the two dated Groceries bills", E.groceryIgnored(inpLines(base)).map((x) => x.id).join() === "topup,hhneeds");

// month view agrees with the engine
for (const k of ["2026-12", "2027-01", "2027-03"]) {
  const m = monthBudget(base, capPlan, {}, k, "2026-11-02");
  ok(`Month view ${k}: Groceries $250, no dated grocery items on the calendar`, near(m.cat.Groceries, 250) && near(m.groceryLeft, 250) && !m.entries.some((e) => e.cat === "Groceries"));
  ok(`Month view ${k}: out matches the engine`, near(m.totalOut, B.months[k].out), m.totalOut.toFixed(2) + " vs " + B.months[k].out.toFixed(2));
}
const m0 = monthBudget(base, plan, {}, "2026-12", "2026-11-02");
ok("Month view without a cap: unchanged (run + top-ups + household needs on the calendar)", m0.entries.some((e) => e.id === "grocery-run") && m0.entries.some((e) => e.id === "topup") && m0.groceryLeft === 0);
const mc = monthBudget([...base, spend("s1", "2026-11-10", 100)], capPlan, {}, "2026-11", "2026-11-02");
ok("Month view Nov with a $100 spend: the spend is on Nov 10, Groceries total $250", mc.entries.some((e) => e.id === "s1" && e.date === "2026-11-10") && near(mc.cat.Groceries, 250));
// per-store breakdown
{
  const L = inpLines([...base, spend("a", "2026-11-03", 120.1, "Groceries"), { ...spend("b", "2026-11-04", 80), label: " fresh market " }, { ...spend("c", "2026-11-05", 30.5), label: "MegaMart" },
    { ...spend("d", "2026-11-06", 12.25), label: "MEGAMART" }, { ...spend("e", "2026-11-07", 6), label: "  " }, { ...spend("e2", "2026-11-07", 3), label: "One-off expense" }, { ...spend("f", "2026-11-08", 15), label: "harvest co" }, { ...spend("g", "2026-11-09", 40), label: "Corner Mart", category: "Health" },
    { ...spend("h", "2026-10-30", 99), label: "Valley Foods" }, { ...spend("i", "2026-11-10", 5.5), label: "Corner store" }]).map((l) => (l.id === "a" ? { ...l, label: "Fresh Market" } : l));
  const s = E.groceryStatus(L, capPlan, "2026-11", "2026-11-12").stores;
  const by = Object.fromEntries(s.map((x) => [x.store, x]));
  ok("Stores: 'Fresh Market' + ' fresh market ' grouped as Fresh Market $200.10 (2)", by["Fresh Market"]?.amount === 200.1 && by["Fresh Market"].count === 2, JSON.stringify(s));
  ok("Stores: 'MegaMart' + 'MEGAMART' = MegaMart $42.75", by.MegaMart?.amount === 42.75 && by.MegaMart.count === 2);
  ok("Stores: 'harvest co' shown as Harvest Co", by["Harvest Co"]?.amount === 15);
  ok("Stores: blank what (and the API's 'One-off expense' placeholder) = Other", by.Other?.amount === 9 && by.Other.count === 2);
  ok("Stores: unknown name kept as typed", by["Corner store"]?.amount === 5.5);
  ok("Stores: non-grocery and other-month spends left out", !by["Corner Mart"] && !by["Valley Foods"]);
  ok("Stores: sorted biggest first", s.map((x) => x.store).join() === "Fresh Market,MegaMart,Harvest Co,Other,Corner store");
  ok("Stores: totals add up to spent", near(s.reduce((t, x) => t + x.amount, 0), E.groceryStatus(L, capPlan, "2026-11", "2026-11-12").spent));
  ok("Stores: shares add to ~1", Math.abs(s.reduce((t, x) => t + x.share, 0) - 1) < 0.01);
  ok("Stores: none logged = empty list", E.groceryStatus(inpLines(base), capPlan, "2026-11", "2026-11-02").stores.length === 0);
  ok("Stores: also there without a cap", E.groceryStatus(L, plan, "2026-11", "2026-11-12").stores.length === 5);
}
console.log(`grocery: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
