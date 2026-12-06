-- Investments v1 (RRSP, goal fund, TFSA).
-- History of snapshots and contributions; optional manual contribution room per account.
-- No seed data — accounts are a fixed catalog in code (nickname + last 3 digits only).
-- Preview Workers share live D1; the Worker treats missing tables as an empty portfolio.

CREATE TABLE IF NOT EXISTS invest_snapshots (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  date TEXT NOT NULL,
  cash REAL NOT NULL,
  holdings TEXT NOT NULL,
  by_who TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invest_snapshots_account_date ON invest_snapshots (account, date, created_at);

CREATE TABLE IF NOT EXISTS invest_contributions (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  source TEXT NOT NULL,
  by_who TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invest_contributions_account_date ON invest_contributions (account, date, created_at);

CREATE TABLE IF NOT EXISTS invest_room (
  account TEXT PRIMARY KEY,
  room REAL NOT NULL,
  as_of TEXT NOT NULL,
  note TEXT,
  by_who TEXT,
  updated_at TEXT NOT NULL
);
