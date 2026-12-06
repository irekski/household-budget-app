# `budget` CLI

A small zero-dependency Node CLI for scripts and bots that write to the budget app's bot-token API.

- Token: a file containing `BOT_TOKEN=...` (default `~/.config/household-budget/token`, override with `BUDGET_SECRET_FILE`). Keep it `chmod 600`.
- Base URL: `budget.config.json` next to the script (`{"baseUrl": "http://127.0.0.1:8787"}`), or `BUDGET_URL`.
- Every write needs `--bot "<name>"` (or `BUDGET_BOT=...`). The name is sent as `X-Bot-Name` and shows in the Activity log, where each change can be undone.

```sh
budget summary                    # starting cash, balance today, next low, this month, safe weekly spend
budget list [--group income|bill|subscription|debt|account|oneoff] [--json]
budget get <id>
budget log [--limit 20]
budget add-bill         --name "Fibre internet" --amount 85 --day 5 --bot Helper
budget add-subscription --name "Streamly" --amount 15.81 --day 3 --bot Helper
budget add-income       --name "Bonus" --amount 500 --once 2026-12-18 --bot Helper
budget add-debt         --name "Loan" --amount 120 --day 15 --balance 2400 --apr 9.9 --bot Helper
budget spend            --amount 42.10 --what "Pharmacy" --bot Helper    # one-off money out
budget receive          --amount 300 --what "Refund" --bot Helper        # one-off money in
budget update <id> --amount 47.99 --bot Helper
budget set-balance <id> <amount> --bot Helper
budget undo --bot Helper
budget groceries | eating-out | shopping | fun   # monthly trackers
budget invest summary
budget help                       # everything else
```

Schedules: `--day 5,20` (monthly), `--every-2-weeks-from DATE`, `--weekly-from DATE`, `--once DATE`;
optional `--from DATE --until DATE --note "..." --off`.

All amounts and names in the examples are made up.
