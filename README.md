# Household Budget App

A password-protected household budget and cash-flow forecast that runs as one Cloudflare Worker with a D1 database.
It forecasts the chequing balance day by day up to each payday, tracks bills, subscriptions, income, debts and
accounts, and has spending trackers (groceries, eating out, shopping, fun money) and an investments card.
Every change goes into an Activity log and can be undone.

![Screenshot of the month view with sample data](docs/screenshot.png)

All data in this repo is **fictional sample data** for an invented household. The names, merchants, amounts and account numbers are made up.

## Features

- Month view with cash-flow chart, bills calendar and "left after rent" tiles
- Business-day and holiday aware pay dates and bill dates
- Debt payoff and "what if" planner (extra payments, income changes)
- Spending trackers with optional monthly caps
- Investments card (RRSP, TFSA and goal-fund style accounts) with snapshots and contributions
- Activity log with one-click undo
- Bot-token API and a small `budget` CLI (`cli/`) for scripts
- Login lockout, noindex pages, session cookies (HttpOnly, SameSite=Strict)

## Stack

Cloudflare Workers, D1 (SQLite), vanilla JavaScript UI bundled with esbuild. No framework. Node 24 for tooling.

## Layout

| Path | What |
|---|---|
| `src/worker.js` | Worker: auth, API routes, serves the UI |
| `src/engine.js` | Forecast and summary maths (pure, unit tested) |
| `src/invest.js` | Investments maths |
| `src/seed.js` | Sample data loaded into an empty D1 on first run |
| `src/ui/` | Browser app. `build.mjs` bundles it into `src/generated/ui.js` (git-ignored) |
| `migrations/` | D1 schema migrations |
| `cli/` | `budget` CLI for scripts and bots |
| `tests/` | Unit tests and a local API test |
| `scripts/screenshot.mjs` | Takes `docs/screenshot.png` from a local run |
| `docs/ci-example.yml` | Example GitHub Actions workflow (copy to `.github/workflows/ci.yml` to enable CI) |

## Run locally

```sh
npm ci
npm run build
# .dev.vars is git-ignored. Use your own test values.
printf 'BUDGET_PASSWORD=local-test\nBOT_TOKEN=local-test-token\n' > .dev.vars
npm run migrate:local
npm run dev                       # http://127.0.0.1:8787, sign in with BUDGET_PASSWORD
```

An empty D1 gets the sample data on first request. To reset, delete `.wrangler/` and migrate again.

## Tests

```sh
for t in billdates card-dates cash cashchart eating-out holidays income-actuals invest layout-css leftrent paydates received-balance shopping views grocery fun; do node tests/$t.mjs; done
# With `npm run dev` running against a fresh local D1:
node tests/api-test.mjs
```

## Deploy to your own Cloudflare account

1. `npx wrangler login`
2. `npx wrangler d1 create budget`, then paste the printed `database_id` into `wrangler.toml` (it ships with a placeholder).
3. `npx wrangler d1 migrations apply budget --remote`
4. `npx wrangler secret put BUDGET_PASSWORD` and `npx wrangler secret put BOT_TOKEN`
5. `npm run deploy`

Never put passwords or tokens in `wrangler.toml`. Replace the sample data in `src/seed.js` with your own before first use if you want a different starting point (or edit items in the app).

## Licence

MIT. See [LICENSE](LICENSE).
