// Sample data for a fictional pair of roommates ("Alex & Sam"). Every name, amount and account here is invented.
// An empty database is loaded with these items on first run.
const m = (days) => ({ type: "monthly", days });
export const SEED_ITEMS = [
  // Income (deposits to the joint chequing account)
  { id: "pay-a", group: "income", category: "Income", label: "Alex's pay", amount: 2100.0, schedule: m([5, 20]), on: true },
  { id: "oncall", group: "income", category: "Income", label: "Overtime extra", amount: 250, schedule: m([5, 20]), on: false, note: "About $250 more per paycheque when working overtime" },
  { id: "pay-b", group: "income", category: "Income", label: "Sam's pay", amount: 1950.0, schedule: { type: "biweekly", anchor: "2026-10-30" }, on: true },

  // Bills
  { id: "housing", group: "bill", category: "Housing", label: "Rent", amount: 1650.0, schedule: m([1]), on: true },
  { id: "internet", group: "bill", category: "Utilities and phone", label: "Fibreline (internet)", amount: 55.0, schedule: m([6]), on: true },
  { id: "taxes", group: "bill", category: "Taxes", label: "Tax instalment", amount: 120.0, schedule: m([16]), on: true },
  { id: "phone1", group: "bill", category: "Utilities and phone", label: "Phone plan (Alex)", amount: 45.0, schedule: m([17]), on: true },
  { id: "carins", group: "bill", category: "Insurance", label: "Example Mutual (car insurance)", amount: 140.0, schedule: m([20]), on: true },
  { id: "homeins", group: "bill", category: "Insurance", label: "Example Mutual (tenant insurance)", amount: 22.0, schedule: m([20]), on: true },
  { id: "phone2", group: "bill", category: "Utilities and phone", label: "Phone plan (Sam)", amount: 45.0, schedule: m([28]), on: true },

  // Debt payments
  { id: "oldcard", group: "debt", category: "Debts", label: "Old credit card (closed, minimum)", amount: 90.0, schedule: m([6]), apr: 5, on: true, note: "5% interest. Balance not tracked." },
  { id: "loc", group: "debt", category: "Debts", label: "Line of credit", amount: 100.0, schedule: m([6]), balance: 3200.0, on: true, note: "Rate unknown, so no payoff estimate" },
  { id: "ct", group: "debt", category: "Debts", label: "Maple Store card (minimum)", amount: 150.0, schedule: m([12]), role: "card", balance: 2400.0, apr: 19.99, aprAssumed: true, interestDay: 16, limit: 3000, on: true, note: "Store credit card, $3,000 limit. Statement date the 16th. 19.99% is assumed." },
  { id: "plan-flights", group: "debt", category: "Debts", label: "Flight instalment plan (final payment)", amount: 210.0, schedule: m([17]), until: "2026-11-30", balance: 210.0, apr: 19.9, on: true, note: "Final payment Nov 17, 2026" },
  { id: "plan-laptop", group: "debt", category: "Debts", label: "Laptop instalment plan", amount: 60.0, schedule: m([19]), from: "2026-11-01", until: "2027-03-31", balance: 360.0, apr: 19.9, on: true, note: "Nov 19, 2026 to Mar 19, 2027, then one smaller last payment." },
  { id: "plan-laptop-final", group: "debt", category: "Debts", label: "Laptop instalment plan (final payment)", amount: 55.0, schedule: m([19]), from: "2027-04-01", until: "2027-04-30", on: true, note: "Apr 19, 2027" },
  { id: "carloan", group: "debt", category: "Debts", label: "Car loan", amount: 420.0, schedule: m([20]), balance: 14500, on: true, note: "Sample balance." },
  { id: "consolidation", group: "debt", category: "Debts", label: "Consolidation loan", amount: 380.0, schedule: m([20]), on: true },
  { id: "storeplan", group: "debt", category: "Debts", label: "Furniture financing", amount: 120.0, schedule: m([20]), balance: 240, on: true, note: "Sample balance." },

  // Subscriptions
  { id: "video1", group: "subscription", category: "Subscriptions", label: "StreamFlix", amount: 16.99, schedule: m([7]), on: true },
  { id: "music", group: "subscription", category: "Subscriptions", label: "TuneBox", amount: 11.99, schedule: m([8]), on: true },
  { id: "shipclub", group: "subscription", category: "Subscriptions", label: "ShipClub membership", amount: 9.99, schedule: m([12]), on: true },
  { id: "video2", group: "subscription", category: "Subscriptions", label: "MovieHub ad-free", amount: 3.99, schedule: m([14]), on: true },
  { id: "mealpass", group: "subscription", category: "Subscriptions", label: "MealPass delivery", amount: 9.99, schedule: m([15]), on: false, note: "Off as a likely cut, since takeout is being reduced." },

  // Accounts as of Oct 22, 2026
  { id: "acct-1001", group: "account", kind: "asset", role: "primary", label: "Shared chequing 1001 (available)", balance: 3100.0, asOf: "2026-10-22", on: true, counts_as_cash: true, note: "Projection starts from this balance." },
  { id: "acct-1002", group: "account", kind: "asset", label: "Chequing 1002", balance: 400.0, asOf: "2026-10-22", on: true },
  { id: "acct-1003", group: "account", kind: "asset", subtype: "savings", label: "Savings 1003", balance: 0, asOf: "2026-10-22", on: true, counts_as_cash: true, note: "Spare cash swept from chequing and moved back before bills, so it counts toward the starting balance." },
  { id: "acct-rrsp", group: "account", kind: "asset", label: "RRSP 001 (Example Brokerage)", balance: 3000, asOf: "2026-10-22", on: true, note: "Sample holdings." },
  { id: "acct-goal", group: "account", kind: "asset", label: "Goal fund 002 (Example Brokerage)", balance: 1500, asOf: "2026-10-22", on: true, note: "Sample holdings." },
  { id: "acct-tfsa", group: "account", kind: "asset", label: "TFSA 003 (Example Brokerage)", balance: 0, asOf: "2026-10-22", on: true },
  { id: "acct-car-loan", group: "account", kind: "liability", label: "Car loan", balance: 14500, asOf: "2026-10-19", on: true },
  { id: "acct-2001", group: "account", kind: "liability", label: "Personal loan 2001", balance: 9000.0, asOf: "2026-10-22", on: true },
  { id: "acct-2002", group: "account", kind: "liability", label: "Line of credit 2002", balance: 3200.0, asOf: "2026-10-22", on: true },
  { id: "acct-2003", group: "account", kind: "liability", label: "Maple Store card 2003", balance: 2400.0, asOf: "2026-10-22", on: true, note: "$3,000 limit." },
  { id: "acct-furniture", group: "account", kind: "liability", label: "Furniture financing", balance: 240, asOf: "2026-10-19", on: true },
  { id: "acct-instalments", group: "account", kind: "liability", label: "Instalment plans (2 active)", balance: 570.0, asOf: "2026-10-22", on: true, note: "Both on autopay from chequing." },
];

export const SEED_PLAN = {
  grocery: 380, groceryFirst: "2026-11-01", groceryEvery: 30,
  takeout: 0, extra: 0,
  rollover: true, cushion: 1000,
};

export const SEED_NOTES = {
  openQuestions: [
    "The real date of the next grocery run (Nov 1 is assumed).",
    "The line of credit's interest rate, so its payoff can be estimated.",
    "The store card's real interest rate (19.99% is assumed).",
  ],
  credit: { score: 690, band: "Good, out of 900", utilization: "40% ($2,400 of $6,000)", onTime: "100%", collections: 0, source: "Sample credit report, Oct 19, 2026" },
};

// Sample history lines, shown in the Activity log (not undoable).
export const SEED_HISTORY = [
  "Instalment plan details entered: flight plan ends with a final $210.00 on Nov 17, 2026; laptop plan at $60.00 on the 19th to Mar 19, 2027.",
  "Subscriptions added: StreamFlix, ShipClub, MovieHub ad-free, TuneBox and MealPass (off as a planned cut).",
  "Groceries are bought monthly, about $380 a run. Next run assumed Nov 1, 2026.",
];
