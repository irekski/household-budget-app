// Investments v1: display-only; never changes the cash-flow forecast.
import * as I from "../src/invest.js";
import * as E from "../src/engine.js";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };

ok("catalog: RRSP/GOAL/TFSA, last 3 only", I.INVEST_ACCOUNTS.map((a) => a.id + a.last3 + a.label).join() === "RRSP111RRSP …111,GOAL222Goal fund …222,TFSA333TFSA …333");
ok("normalize account", I.normalizeInvestAccount("rrsp") === "RRSP" && I.normalizeInvestAccount("goal") === "GOAL" && I.normalizeInvestAccount("tfsa") === "TFSA" && I.normalizeInvestAccount("chequing") === null);
ok("parseHolding string", JSON.stringify(I.parseHolding("ETF1:7:40:41.2")) === JSON.stringify({ ticker: "ETF1", units: 7, bookCost: 40, price: 41.2 }));
ok("parseHolding rejects bad", I.parseHolding("ETF1:7:40") === null && I.parseHolding("ETF1:0:1:1") === null && I.parseHolding("ETF1:-1:1:1") === null);

const rrsp = { id: "s1", account: "RRSP", date: "2026-11-10", cash: 20, holdings: [{ ticker: "ETF1", units: 10, bookCost: 40, price: 40 }] };
const tR = I.snapshotTotals(rrsp);
ok("RRSP sample: holdings book 400, book/market 420, gain 0", tR.holdingsBook === 400 && tR.book === 420 && tR.market === 420 && tR.gain === 0 && tR.gainPct === 0, JSON.stringify(tR));

const goal = { id: "s2", account: "GOAL", date: "2026-11-10", cash: 10, holdings: [{ ticker: "ETF1", units: 5, bookCost: 50, price: 50 }] };
const tE = I.snapshotTotals(goal);
ok("Goal sample: holdings book 250, book/market 260, gain 0", tE.holdingsBook === 250 && tE.book === 260 && tE.market === 260 && tE.gain === 0, JSON.stringify(tE));

const priced = I.snapshotTotals({ cash: 10, holdings: [{ ticker: "ETF1", units: 2, bookCost: 40, price: 50 }] });
ok("gain $ and % ignore cash in the denominator", priced.book === 90 && priced.market === 110 && priced.gain === 20 && priced.gainPct === 25, JSON.stringify(priced));
ok("cash-only snapshot: gain 0, no %", I.snapshotTotals({ cash: 0, holdings: [] }).gain === 0 && I.snapshotTotals({ cash: 0, holdings: [] }).gainPct === null && I.snapshotTotals({ cash: 5, holdings: [] }).book === 5);

const older = { id: "s0", account: "RRSP", date: "2026-10-01", cash: 1, holdings: [], created_at: "2026-10-01T00:00:00Z" };
const newerSameDay = { id: "s1b", account: "RRSP", date: "2026-11-10", cash: 99, holdings: [], created_at: "2026-11-10T18:00:00Z" };
const earlierSameDay = { ...rrsp, created_at: "2026-11-10T12:00:00Z" };
ok("latest snapshot is newest date, then newest created_at", I.latestSnapshot([older, earlierSameDay, newerSameDay], "RRSP").id === "s1b");

const st = I.investStatus({
  snapshots: [rrsp, goal, { id: "s3", account: "TFSA", date: "2026-11-10", cash: 0, holdings: [] }],
  contributions: [{ account: "RRSP", date: "2026-11-10", amount: 50, source: "pay" }],
  rooms: [{ account: "TFSA", room: 6000, asOf: "2026-11-10", note: "unverified" }],
  today: "2026-11-10",
});
ok("has snapshots", st.hasSnapshots === true && st.asOf === "2026-11-10");
ok("totals: book 680, market 680, gain 0", st.book === 680 && st.market === 680 && st.gain === 0, JSON.stringify({ book: st.book, market: st.market, gain: st.gain }));
ok("all three account rows present", st.accounts.map((a) => a.id + ":" + a.hasSnapshot).join() === "RRSP:true,GOAL:true,TFSA:true");
ok("labels use last 3 only", st.accounts[0].label === "RRSP …111" && st.accounts[1].label === "Goal fund …222");
ok("room only listed when set; TFSA 6000 unverified", st.rooms.length === 1 && st.rooms[0].account === "TFSA" && st.rooms[0].amount === 6000 && st.rooms[0].note === "unverified");
ok("RRSP/goal room blank", st.accounts.find((a) => a.id === "RRSP").room === null && st.accounts.find((a) => a.id === "GOAL").room === null);

const empty = I.emptyInvestStatus("2026-11-10");
ok("empty: no snapshots", empty.hasSnapshots === false && empty.book === 0 && empty.accounts.every((a) => !a.hasSnapshot));

const base = [
  { id: "acct", group: "account", role: "primary", kind: "asset", label: "Chequing", balance: 500, asOf: "2026-11-03", on: true, counts_as_cash: true },
  { id: "pay", group: "income", label: "Pay", amount: 2000, on: true, category: "Income", schedule: { type: "monthly", days: [5, 20] } },
];
const plan = { grocery: 0, groceryFirst: "2026-12-01", groceryEvery: 61, takeout: 0, extra: 0, rollover: false, cushion: 1000, planEnd: "2028-04-30", planEndChosen: true };
const S = E.summarize(base, plan, {}, "2026-11-10");
ok("forecast exists independently of invest module", Number.isFinite(S.balanceToday) && I.investAffectsForecast === false);

ok("parseHoldings multiple", I.parseHoldings(["ETF1:7:40:40", "ETF2:1:50:51"]).holdings.length === 2 && I.parseHoldings(["bad"]).error);

console.log(`invest: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
