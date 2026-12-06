// Starting cash = all switched-on asset accounts flagged counts_as_cash (1001 + savings 1003).
import { SEED_ITEMS, SEED_PLAN } from "../src/seed.js";
import * as E from "../src/engine.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.005;
const clone = () => SEED_ITEMS.map((i) => ({ ...i }));
const set = (items, id, patch) => items.map((i) => (i.id === id ? { ...i, ...patch } : i));
const run = (items, over = {}) => E.summarize(items, SEED_PLAN, over, "2026-10-22");
const same = (a, b) => a.sim.days.every((x, k) => near(x.balance, b.sim.days[k].balance)) && near(a.sim.low, b.sim.low) && a.sim.payoff === b.sim.payoff;

const base = run(clone());
ok("Seed: start = 1001 + 1003 ($0)", near(base.inp.startBalance, 3100) && base.inp.cash.map((a) => a.id).join() === "acct-1001,acct-1003");
ok("Chequing 1002 (no flag, not primary) is not cash", !E.countsAsCash(SEED_ITEMS.find((i) => i.id === "acct-1002")));
// Old data with no flags at all behaves exactly like before (primary only)
const legacy = clone().map(({ counts_as_cash, ...i }) => i);
ok("No flags anywhere: primary chequing only", near(run(legacy).inp.startBalance, 3100) && run(legacy).inp.cash.length === 1);
ok("No flags anywhere: identical forecast", same(run(legacy), base));
// Split the balance: 1,000 to savings, 1,500.17 left in chequing -> same forecast
const split = set(set(clone(), "acct-1001", { balance: 2100 }), "acct-1003", { balance: 1000 });
const S = run(split);
ok("Split 1001/1003: same starting balance", near(S.inp.startBalance, 3100));
ok("Split 1001/1003: identical daily forecast", same(S, base));
for (const [n, o] of [["takeout $50", { takeout: 50 }], ["extra $500", { extra: 500 }], ["horizon 2028-12-31", { planEnd: "2028-12-31" }]]) {
  const a = run(split, o), b = run(clone(), o);
  ok(`Split, what-if ${n}: identical`, same(a, b));
  const ma = E.monthlyView(a.inp, a.sim).rows, mb = E.monthlyView(b.inp, b.sim).rows;
  ok(`Split, what-if ${n}: Months view identical`, ma.length === mb.length && ma.every((r, k) => near(r.start, mb[k].start) && near(r.end, mb[k].end) && r.status === mb[k].status));
}
ok("Start date stays the primary account's date", S.inp.start === "2026-10-22");
ok("Turning 1003 off drops it", near(run(set(split, "acct-1003", { counts_as_cash: false })).inp.startBalance, 2100));
ok("Switched-off account doesn't count", near(run(set(split, "acct-1003", { on: false })).inp.startBalance, 2100));
ok("A liability never counts, even if flagged", !E.countsAsCash({ group: "account", kind: "liability", counts_as_cash: true, balance: 5 }));
ok("Flagging 4233 adds it", near(run(set(clone(), "acct-1002", { counts_as_cash: true })).inp.startBalance, 3500));
ok("Primary explicitly off is respected", near(run(set(split, "acct-1001", { counts_as_cash: false })).inp.startBalance, 1000));
console.log(`cash: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
