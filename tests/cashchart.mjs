// Cash flow chart + summary-strip figures: every number must come from the engine's one daily projection.
import { SEED_ITEMS, SEED_PLAN } from "../src/seed.js";
import * as E from "../src/engine.js";
import { chartSeries, rangeStats, rangeEnd, niceTicks, axisMoney, dateTicks, RANGES } from "../src/ui/cashchart.js";
import { stripFigures, stripVariant } from "../src/ui/stripfig.js";
import { monthBudget } from "../src/ui/month.js";
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { (c ? pass++ : fail++); if (!c || process.env.VERBOSE) console.log((c ? "PASS " : "FAIL ") + n + (x ? "  (" + x + ")" : "")); };
const near = (a, b) => Math.abs(a - b) < 0.005;
const items = SEED_ITEMS.map((i) => ({ ...i }));
for (const [today, plan] of [["2026-10-22", SEED_PLAN], ["2026-11-10", SEED_PLAN], ["2026-11-10", { ...SEED_PLAN, groceryCap: 250 }]]) {
  const S = E.summarize(items, plan, {}, today), tag = `${today}${plan.groceryCap ? " cap" : ""}`;
  const from = S.today;
  for (const r of Object.keys(RANGES)) {
    const s = chartSeries(S.sim, from, r);
    const same = s.days.every((d) => near(d.balance, S.sim.days.find((x) => x.date === d.date).balance));
    ok(`${tag} ${r}: every day's balance is the engine's daily balance`, same && s.days.length > 1);
    ok(`${tag} ${r}: first day = summary balance today`, near(s.days[0].balance, S.balanceToday), `${s.days[0].balance} vs ${S.balanceToday}`);
    // items + spread reconcile each day's change exactly
    const rec = s.days.every((d, i) => i === 0 || near(s.days[i - 1].balance + d.in - d.out, d.balance));
    ok(`${tag} ${r}: listed items + spread add up to each day's change`, rec);
    const logIn = S.sim.log.filter((x) => x.date >= s.from && x.date <= s.to && x.amount > 0).reduce((a, x) => a + x.amount, 0);
    ok(`${tag} ${r}: money-in bars sum to the projection's deposits`, near(s.buckets.reduce((a, b) => a + b.in, 0), logIn));
    ok(`${tag} ${r}: bucket totals = day totals`, near(s.buckets.reduce((a, b) => a + b.out, 0), s.days.reduce((a, d) => a + d.out, 0)));
    ok(`${tag} ${r}: weekly bars only for 6 months`, s.weekly === (r === "6m"));
  }
  const s30 = chartSeries(S.sim, from, "30d"), st = rangeStats(s30);
  const nl = E.nextLow(S.sim, from);
  ok(`${tag}: 30-day low on the chart = summary next low point (CLI)`, near(st.low.balance, nl.low) && st.low.date === nl.date, `${st.low.balance} ${st.low.date} vs ${nl.low} ${nl.date}`);
  ok(`${tag}: 30-day range is 30 days`, s30.days.length === 30);
  // strip figures
  const m = monthBudget(items, plan, {}, from.slice(0, 7), from), F = stripFigures(m, S, from);
  ok(`${tag}: in received + to come = coming in`, near(F.received + F.inToCome, m.totalIn) || from === S.inp.start && near(F.inToCome, S.thisMonth.in));
  ok(`${tag}: to come matches the CLI "This month" when today is the balance date`, from !== S.inp.start || (near(F.inToCome, S.thisMonth.in) && near(F.outToCome, S.thisMonth.out)), `${F.inToCome}/${F.outToCome} vs ${S.thisMonth.in}/${S.thisMonth.out}`);
  ok(`${tag}: cash now = sum of cash accounts = starting balance`, near(F.cash, S.inp.cash.reduce((a, x) => a + x.balance, 0)) && near(F.cash, S.inp.startBalance));
  ok(`${tag}: low = next low point`, near(F.low.amount, S.nextLow.low) && F.low.date === S.nextLow.date);
  ok(`${tag}: payday is a real future deposit`, !F.payday || S.sim.log.some((x) => x.src === "income" && x.date === F.payday.date && x.date > from));
  ok(`${tag}: paid <= bills total`, F.paid <= F.billsTotal + 0.005);
}
ok("6 months from Nov 10 ends May 9", rangeEnd("2026-11-10", "6m") === "2027-05-09");
ok("3 months from Nov 30 clamps month ends", rangeEnd("2026-11-30", "3m") === "2027-02-27");
ok("30 days from Nov 10 ends Dec 9", rangeEnd("2026-11-10", "30d") === "2026-12-09");
const S = E.summarize(items, { ...SEED_PLAN, planEnd: "2027-03-31", planEndChosen: true }, {}, "2026-11-10");
const t = chartSeries(S.sim, "2026-11-10", "6m");
ok("6 months past the projection end is cut at the end and flagged", t.truncated && t.to === S.sim.end && t.days.at(-1).date === S.sim.end);
ok("Axis ticks include $0 and cover the range", (() => { const k = niceTicks(-1234, 5678); return k.includes(0) && k[0] <= -1234 && k.at(-1) >= 5678; })());
ok("Axis money is compact", axisMoney(2500) === "$2.5k" && axisMoney(-12000) === "\u2212$12k" && axisMoney(400) === "$400");
ok("6-month ticks are month starts", dateTicks(t.days, "6m").every((x) => t.days[x.i].date.endsWith("-01")));
ok("Strip variant from URL: C by default, a/b by param, ?strip=default = original", stripVariant("") === "c" && stripVariant("?strip=b") === "b" && stripVariant("?strip=a") === "a" && stripVariant("?strip=z") === "c" && stripVariant("?strip=default") === "");
console.log(`cashchart: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
