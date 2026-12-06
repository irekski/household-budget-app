// Investments v1: RRSP, TFSA and a goal fund. Display-only — never changes the cash-flow forecast.
// Store only nickname + last 3 digits of each account. No dividend log in v1.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const INVEST_ACCOUNTS = [
  { id: "RRSP", nickname: "RRSP", last3: "111", type: "RRSP", label: "RRSP \u2026111" },
  { id: "GOAL", nickname: "Goal fund", last3: "222", type: "GOAL", label: "Goal fund \u2026222" },
  { id: "TFSA", nickname: "TFSA", last3: "333", type: "TFSA", label: "TFSA \u2026333" },
];
export const INVEST_ACCOUNT_IDS = INVEST_ACCOUNTS.map((a) => a.id);
export const investAccountOf = (id) => INVEST_ACCOUNTS.find((a) => a.id === id) || null;
export function normalizeInvestAccount(v) {
  const s = String(v || "").trim().toUpperCase();
  return INVEST_ACCOUNT_IDS.includes(s) ? s : null;
}

export function parseHolding(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const ticker = String(raw.ticker || raw.symbol || "").trim().toUpperCase();
    const units = Number(raw.units);
    const bookCost = Number(raw.bookCost ?? raw.book ?? raw.cost);
    const price = Number(raw.price);
    if (!ticker || !Number.isFinite(units) || units <= 0 || !Number.isFinite(bookCost) || bookCost < 0 || !Number.isFinite(price) || price < 0) return null;
    return { ticker, units: r2(units), bookCost: r2(bookCost), price: r2(price) };
  }
  const s = String(raw ?? "").trim();
  const parts = s.split(":");
  if (parts.length !== 4) return null;
  return parseHolding({ ticker: parts[0], units: parts[1], bookCost: parts[2], price: parts[3] });
}

export function parseHoldings(list) {
  const out = [];
  for (const raw of list || []) {
    const h = parseHolding(raw);
    if (!h) return { error: "Each holding must be TICKER:units:bookCost:price (units > 0, book and price 0 or more)." };
    out.push(h);
  }
  return { holdings: out };
}

export function snapshotTotals(snap) {
  const cash = r2(snap?.cash);
  const holdings = Array.isArray(snap?.holdings) ? snap.holdings : [];
  let holdingsBook = 0, holdingsMarket = 0;
  const rows = holdings.map((h) => {
    const units = Number(h.units) || 0, bookCost = Number(h.bookCost) || 0, price = Number(h.price) || 0;
    const book = r2(units * bookCost), market = r2(units * price);
    holdingsBook += book; holdingsMarket += market;
    return { ticker: h.ticker, units, bookCost, price, book, market, gain: r2(market - book) };
  });
  holdingsBook = r2(holdingsBook);
  holdingsMarket = r2(holdingsMarket);
  const book = r2(cash + holdingsBook);
  const market = r2(cash + holdingsMarket);
  const gain = r2(market - book);
  const gainPct = holdingsBook > 0.004 ? Math.round((gain / holdingsBook) * 10000) / 100 : null;
  return { cash, holdings: rows, holdingsBook, holdingsMarket, book, market, gain, gainPct };
}

export function latestSnapshot(snapshots, account) {
  const rows = (snapshots || []).filter((s) => s.account === account && s.on !== false);
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.created_at || a.createdAt || "").localeCompare(String(b.created_at || b.createdAt || "")) || String(a.id).localeCompare(String(b.id))));
  return rows[rows.length - 1] || null;
}

export function emptyInvestStatus(todayIso) {
  return investStatus({ snapshots: [], contributions: [], rooms: [], today: todayIso });
}

export function investStatus({ snapshots = [], contributions = [], rooms = [], today }) {
  const accounts = INVEST_ACCOUNTS.map((meta) => {
    const current = latestSnapshot(snapshots, meta.id);
    const totals = current ? snapshotTotals(current) : null;
    const roomRow = (rooms || []).find((r) => r.account === meta.id);
    const room = roomRow && Number.isFinite(Number(roomRow.room)) && Number(roomRow.room) >= 0
      ? { amount: r2(roomRow.room), asOf: roomRow.asOf || roomRow.as_of || null, note: roomRow.note || "" }
      : null;
    return {
      id: meta.id,
      label: meta.label,
      type: meta.type,
      last3: meta.last3,
      asOf: current ? current.date : null,
      hasSnapshot: !!current,
      current: current ? { id: current.id, date: current.date, by: current.by || current.by_who, ...totals } : null,
      room,
    };
  });
  const withSnap = accounts.filter((a) => a.hasSnapshot);
  const book = r2(withSnap.reduce((s, a) => s + a.current.book, 0));
  const market = r2(withSnap.reduce((s, a) => s + a.current.market, 0));
  const gain = r2(market - book);
  const holdingsBook = r2(withSnap.reduce((s, a) => s + a.current.holdingsBook, 0));
  const gainPct = holdingsBook > 0.004 ? Math.round((gain / holdingsBook) * 10000) / 100 : null;
  const asOf = withSnap.map((a) => a.asOf).sort().at(-1) || null;

  return {
    today,
    trackingOnly: true,
    hasSnapshots: withSnap.length > 0,
    asOf,
    book,
    market,
    gain,
    gainPct,
    accounts,
    rooms: accounts.filter((a) => a.room).map((a) => ({ account: a.id, label: a.label, ...a.room })),
  };
}

// Forecast must ignore investments: this module does not touch items or the plan.
export const investAffectsForecast = false;
