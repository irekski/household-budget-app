import { SEED_ITEMS, SEED_PLAN, SEED_NOTES, SEED_HISTORY } from "./seed.js";
import { summarize, payoffEstimate, cleanPlan, groceryStatus, groceryIgnored, funStatus, eatingOutStatus, shoppingStatus, isShiftItem, shiftStatus, shiftLabel, incomeLandsOn, cyclePaydaysAfter, buildInputs, SHIFT_CAT, SHIFT_WHO } from "./engine.js";
import { monthBudget, incomeActuals, incomeOccurrences } from "./ui/month.js";
import { normalizeInvestAccount, parseHoldings, investStatus, emptyInvestStatus, investAccountOf } from "./invest.js";
import { APP_HTML, APP_JS, APP_CSS, LOGIN_HTML, LOGIN_JS } from "./generated/ui.js";

const COOKIE = "budget_session";
const SESSION_DAYS = 30;
const IP_MAX_FAILS = 5, IP_WINDOW = 15 * 60e3, IP_LOCK = 15 * 60e3;
const GLOBAL_MAX_FAILS = 30, GLOBAL_WINDOW = 60 * 60e3, GLOBAL_LOCK = 15 * 60e3;
const GROUPS = ["income", "bill", "subscription", "debt", "account", "oneoff"];
const DEFAULT_CAT = { income: "Income", bill: "Other", subscription: "Subscriptions", debt: "Debts", account: "Account", oneoff: "Other" };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ISO_OK = (v) => typeof v === "string" && ISO.test(v) && !isNaN(Date.parse(v));

const SEC_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function respond(body, status = 200, type = "application/json; charset=utf-8", extra = {}) {
  const h = new Headers({ ...SEC_HEADERS, "Content-Type": type, ...extra });
  if (type.startsWith("text/html") || type.startsWith("application/json")) h.set("Strict-Transport-Security", "max-age=31536000");
  return new Response(typeof body === "string" ? body : JSON.stringify(body, null, 1), { status, headers: h });
}
const json = (b, s = 200, extra) => respond(b, s, "application/json; charset=utf-8", extra);

const enc = new TextEncoder();
async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !b) return false;
  const [x, y] = await Promise.all([sha256Hex("cmp:" + a), sha256Hex("cmp:" + b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
function randomToken(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function localToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function clientIp(req) { return req.headers.get("CF-Connecting-IP") || "local"; }
function getCookie(req, name) {
  const c = req.headers.get("Cookie") || "";
  for (const part of c.split(";")) { const [k, ...v] = part.trim().split("="); if (k === name) return v.join("="); }
  return null;
}

// ---------- rate limiting ----------
async function getAttempt(db, key) {
  return (await db.prepare("SELECT fails, window_start, locked_until FROM login_attempts WHERE key=?").bind(key).first()) || { fails: 0, window_start: 0, locked_until: 0 };
}
async function lockedFor(db, keys) {
  const now = Date.now();
  let until = 0;
  for (const k of keys) { const a = await getAttempt(db, k); if (a.locked_until > now) until = Math.max(until, a.locked_until); }
  return until;
}
async function recordFail(db, key, max, windowMs, lockMs) {
  const now = Date.now();
  const a = await getAttempt(db, key);
  let fails = a.window_start + windowMs < now ? 1 : a.fails + 1;
  let ws = a.window_start + windowMs < now ? now : a.window_start;
  let locked = a.locked_until;
  if (fails >= max) { locked = now + lockMs; fails = 0; ws = now; }
  await db.prepare("INSERT INTO login_attempts (key, fails, window_start, locked_until) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET fails=excluded.fails, window_start=excluded.window_start, locked_until=excluded.locked_until")
    .bind(key, fails, ws, locked).run();
}
function tooMany(until) {
  const secs = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return json({ error: "Too many failed attempts. Try again in " + Math.ceil(secs / 60) + " minutes." }, 429, { "Retry-After": String(secs) });
}

// ---------- auth ----------
async function sessionValid(req, env) {
  const tok = getCookie(req, COOKIE);
  if (!tok) return false;
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE token_hash=?").bind(await sha256Hex(tok)).first();
  return !!row && row.expires_at > Date.now();
}
// Returns { actor, via } or a Response to send back.
async function authenticate(req, env) {
  const authz = req.headers.get("Authorization") || "";
  if (authz.startsWith("Bearer ")) {
    const ipKey = "bot:" + clientIp(req);
    const until = await lockedFor(env.DB, [ipKey]);
    if (until) return tooMany(until);
    if (!env.BOT_TOKEN || !(await safeEqual(authz.slice(7).trim(), env.BOT_TOKEN))) {
      await recordFail(env.DB, ipKey, IP_MAX_FAILS, IP_WINDOW, IP_LOCK);
      return json({ error: "Invalid bot token" }, 401);
    }
    const name = (req.headers.get("X-Bot-Name") || "").replace(/[^\w .()&'-]/g, "").trim().slice(0, 40);
    if (!name) return json({ error: "Send your bot name in the X-Bot-Name header" }, 400);
    return { actor: name + " (bot)", via: "bot" };
  }
  if (await sessionValid(req, env)) {
    if (!["GET", "HEAD"].includes(req.method)) {
      const origin = req.headers.get("Origin");
      if (origin && origin !== new URL(req.url).origin) return json({ error: "Bad origin" }, 403);
      if (req.headers.get("X-Requested-With") !== "budget-app") return json({ error: "Missing X-Requested-With" }, 403);
    }
    return { actor: "Owner (app)", via: "session" };
  }
  return json({ error: "Not signed in" }, 401);
}

async function login(req, env) {
  const ip = clientIp(req);
  const keys = ["ip:" + ip, "global"];
  const until = await lockedFor(env.DB, keys);
  if (until) return tooMany(until);
  let pw = "";
  const ct = req.headers.get("Content-Type") || "";
  if (ct.includes("application/json")) pw = (await req.json().catch(() => ({}))).password || "";
  else pw = (await req.formData().catch(() => new FormData())).get("password") || "";
  if (!env.BUDGET_PASSWORD || !(await safeEqual(String(pw), env.BUDGET_PASSWORD))) {
    await recordFail(env.DB, "ip:" + ip, IP_MAX_FAILS, IP_WINDOW, IP_LOCK);
    await recordFail(env.DB, "global", GLOBAL_MAX_FAILS, GLOBAL_WINDOW, GLOBAL_LOCK);
    await new Promise((r) => setTimeout(r, 400));
    return json({ error: "Wrong password" }, 401);
  }
  await env.DB.prepare("DELETE FROM login_attempts WHERE key=?").bind("ip:" + ip).run();
  const tok = randomToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?,?,?)").bind(await sha256Hex(tok), now, now + SESSION_DAYS * 86400e3),
  ]);
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}` });
}
async function logout(req, env) {
  const tok = getCookie(req, COOKIE);
  if (tok) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256Hex(tok)).run();
  return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
}

// ---------- store ----------
async function ensureSeeded(env) {
  const s = await env.DB.prepare("SELECT value FROM settings WHERE key='seeded'").first();
  if (s) return;
  const now = new Date().toISOString();
  const stmts = [env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('seeded', ?)").bind(now)];
  SEED_ITEMS.forEach((it, i) => stmts.push(env.DB.prepare("INSERT OR IGNORE INTO items (id, grp, data, sort, updated_at) VALUES (?,?,?,?,?)").bind(it.id, it.group, JSON.stringify(it), i * 10, now)));
  stmts.push(env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('plan', ?)").bind(JSON.stringify(SEED_PLAN)));
  stmts.push(env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('notes', ?)").bind(JSON.stringify(SEED_NOTES)));
  for (const h of SEED_HISTORY) stmts.push(env.DB.prepare("INSERT INTO log (ts, actor, action, target, summary, undoable) VALUES (?,?,?,?,?,0)").bind("2026-10-22T12:00:00-04:00", "Helper bot", "import", "page", h));
  stmts.push(env.DB.prepare("INSERT INTO log (ts, actor, action, target, summary, undoable) VALUES (?,?,?,?,?,0)").bind(now, "Setup", "import", "page", `Started the app with ${SEED_ITEMS.length} sample items.`));
  await env.DB.batch(stmts);
}
async function loadItems(env) {
  const r = await env.DB.prepare("SELECT data FROM items ORDER BY sort, id").all();
  return r.results.map((x) => JSON.parse(x.data));
}
async function getSetting(env, key) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return r ? JSON.parse(r.value) : null;
}
// The forecast's plan with the grocery cap (stored separately) folded in as plan.groceryCap.
async function planWithCap(env) {
  const [plan, cap] = await Promise.all([getSetting(env, "plan"), getSetting(env, "groceryCap")]);
  return cap && cap.amount > 0 ? { ...(plan || SEED_PLAN), groceryCap: cap.amount } : plan;
}
async function getItem(env, id) {
  const r = await env.DB.prepare("SELECT data FROM items WHERE id=?").bind(id).first();
  return r ? JSON.parse(r.data) : null;
}
async function readLog(env, limit = 50) {
  const r = await env.DB.prepare("SELECT id, ts, actor, action, target, summary, undoable, undone FROM log ORDER BY id DESC LIMIT ?").bind(Math.min(500, Math.max(1, limit))).all();
  return r.results;
}

// Applies a change set {items: {id: data|null}, plan?: obj} and logs it with its "before" snapshot.
async function commit(env, actor, action, target, summary, after) {
  const before = { items: {} };
  for (const id of Object.keys(after.items || {})) before.items[id] = await getItem(env, id);
  if (after.plan) before.plan = await getSetting(env, "plan");
  if ("groceryCap" in after) before.groceryCap = await getSetting(env, "groceryCap");
  if ("funCap" in after) before.funCap = await getSetting(env, "funCap");
  if ("eatingOutCap" in after) before.eatingOutCap = await getSetting(env, "eatingOutCap");
  if ("shoppingCap" in after) before.shoppingCap = await getSetting(env, "shoppingCap");
  if (after.invest) {
    before.invest = { snapshots: {}, contributions: {}, rooms: {} };
    for (const id of Object.keys(after.invest.snapshots || {})) before.invest.snapshots[id] = await getInvestSnapshot(env, id);
    for (const id of Object.keys(after.invest.contributions || {})) before.invest.contributions[id] = await getInvestContribution(env, id);
    for (const id of Object.keys(after.invest.rooms || {})) before.invest.rooms[id] = await getInvestRoom(env, id);
  }
  const now = new Date().toISOString();
  const stmts = applyStmts(env, after, now);
  stmts.push(env.DB.prepare("INSERT INTO log (ts, actor, action, target, summary, before, after) VALUES (?,?,?,?,?,?,?)").bind(now, actor, action, target, summary, JSON.stringify(before), JSON.stringify(after)));
  await env.DB.batch(stmts);
}
function applyStmts(env, change, now) {
  const stmts = [];
  for (const [id, data] of Object.entries(change.items || {})) {
    if (data === null) stmts.push(env.DB.prepare("DELETE FROM items WHERE id=?").bind(id));
    else stmts.push(env.DB.prepare("INSERT INTO items (id, grp, data, sort, updated_at) VALUES (?1,?2,?3,COALESCE((SELECT sort FROM items WHERE id=?1),(SELECT COALESCE(MAX(sort),0)+10 FROM items)),?4) ON CONFLICT(id) DO UPDATE SET grp=excluded.grp, data=excluded.data, updated_at=excluded.updated_at").bind(id, data.group, JSON.stringify(data), now));
  }
  if (change.plan) stmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES ('plan', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(change.plan)));
  // Grocery cap: its own settings row ("groceryCap" = {"amount": 250}); null removes it (no cap).
  if ("groceryCap" in change) {
    if (change.groceryCap === null) stmts.push(env.DB.prepare("DELETE FROM settings WHERE key='groceryCap'"));
    else stmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES ('groceryCap', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(change.groceryCap)));
  }
  // Fun money cap: same shape, its own settings row ("funCap" = {"amount": 100}); tracking only, never used by the forecast.
  if ("funCap" in change) {
    if (change.funCap === null) stmts.push(env.DB.prepare("DELETE FROM settings WHERE key='funCap'"));
    else stmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES ('funCap', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(change.funCap)));
  }
  // Eating out cap: same shape ("eatingOutCap" = {"amount": 150}); display-only, forecast unchanged.
  if ("eatingOutCap" in change) {
    if (change.eatingOutCap === null) stmts.push(env.DB.prepare("DELETE FROM settings WHERE key='eatingOutCap'"));
    else stmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES ('eatingOutCap', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(change.eatingOutCap)));
  }
  // Shopping cap: same shape ("shoppingCap" = {"amount": 200}); display-only, forecast unchanged (like Eating out).
  if ("shoppingCap" in change) {
    if (change.shoppingCap === null) stmts.push(env.DB.prepare("DELETE FROM settings WHERE key='shoppingCap'"));
    else stmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES ('shoppingCap', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(change.shoppingCap)));
  }
  if (change.invest) {
    for (const [id, data] of Object.entries(change.invest.snapshots || {})) {
      if (data === null) stmts.push(env.DB.prepare("DELETE FROM invest_snapshots WHERE id=?").bind(id));
      else stmts.push(env.DB.prepare("INSERT INTO invest_snapshots (id, account, date, cash, holdings, by_who, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account=excluded.account, date=excluded.date, cash=excluded.cash, holdings=excluded.holdings, by_who=excluded.by_who").bind(data.id, data.account, data.date, data.cash, JSON.stringify(data.holdings || []), data.by, data.created_at || now));
    }
    for (const [id, data] of Object.entries(change.invest.contributions || {})) {
      if (data === null) stmts.push(env.DB.prepare("DELETE FROM invest_contributions WHERE id=?").bind(id));
      else stmts.push(env.DB.prepare("INSERT INTO invest_contributions (id, account, date, amount, source, by_who, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account=excluded.account, date=excluded.date, amount=excluded.amount, source=excluded.source, by_who=excluded.by_who").bind(data.id, data.account, data.date, data.amount, data.source, data.by, data.created_at || now));
    }
    for (const [id, data] of Object.entries(change.invest.rooms || {})) {
      if (data === null) stmts.push(env.DB.prepare("DELETE FROM invest_room WHERE account=?").bind(id));
      else stmts.push(env.DB.prepare("INSERT INTO invest_room (account, room, as_of, note, by_who, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET room=excluded.room, as_of=excluded.as_of, note=excluded.note, by_who=excluded.by_who, updated_at=excluded.updated_at").bind(data.account, data.room, data.asOf, data.note || "", data.by || "", now));
    }
  }
  return stmts;
}

// ---------- investments (v1; tables from migration 0003; safe if not yet applied) ----------
async function investTablesReady(env) {
  try {
    const r = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='invest_snapshots'").first();
    return !!r;
  } catch (_) { return false; }
}
function requireInvestTables(ready) {
  if (!ready) throw new HttpError(409, "Investments storage isn't set up yet (apply D1 migration 0003_invest, then retry).");
}
function rowSnapshot(r) {
  if (!r) return null;
  let holdings = [];
  try { holdings = JSON.parse(r.holdings || "[]"); } catch (_) { holdings = []; }
  return { id: r.id, account: r.account, date: r.date, cash: r.cash, holdings, by: r.by_who, created_at: r.created_at };
}
function rowContribution(r) {
  if (!r) return null;
  return { id: r.id, account: r.account, date: r.date, amount: r.amount, source: r.source, by: r.by_who, created_at: r.created_at };
}
function rowRoom(r) {
  if (!r) return null;
  return { account: r.account, room: r.room, asOf: r.as_of, note: r.note || "", by: r.by_who || "" };
}
async function getInvestSnapshot(env, id) {
  if (!(await investTablesReady(env))) return null;
  return rowSnapshot(await env.DB.prepare("SELECT * FROM invest_snapshots WHERE id=?").bind(id).first());
}
async function getInvestContribution(env, id) {
  if (!(await investTablesReady(env))) return null;
  return rowContribution(await env.DB.prepare("SELECT * FROM invest_contributions WHERE id=?").bind(id).first());
}
async function getInvestRoom(env, account) {
  if (!(await investTablesReady(env))) return null;
  return rowRoom(await env.DB.prepare("SELECT * FROM invest_room WHERE account=?").bind(account).first());
}
async function loadInvest(env, today) {
  const day = today || localToday();
  if (!(await investTablesReady(env))) return { ...emptyInvestStatus(day), storageReady: false, snapshots: [], contributions: [] };
  const [snaps, contribs, rooms] = await Promise.all([
    env.DB.prepare("SELECT * FROM invest_snapshots ORDER BY date, created_at, id").all(),
    env.DB.prepare("SELECT * FROM invest_contributions ORDER BY date, created_at, id").all(),
    env.DB.prepare("SELECT * FROM invest_room").all(),
  ]);
  const snapshots = (snaps.results || []).map(rowSnapshot);
  const contributions = (contribs.results || []).map(rowContribution);
  const status = investStatus({
    snapshots,
    contributions,
    rooms: (rooms.results || []).map(rowRoom),
    today: day,
  });
  return { ...status, storageReady: true, snapshots, contributions };
}

// ---------- validation ----------
function num(v, name, { min = -1e8, max = 1e8 } = {}) {
  const n = typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${name} must be a number`);
  return Math.round(n * 100) / 100;
}
function isoDate(v, name) {
  if (v === null || v === "") return undefined;
  if (typeof v !== "string" || !ISO.test(v) || isNaN(Date.parse(v))) throw new HttpError(400, `${name} must be a date like 2026-11-05`);
  return v;
}
function text(v, name, max) {
  if (typeof v !== "string") throw new HttpError(400, `${name} must be text`);
  const s = v.replace(/[\u0000-\u001f]/g, " ").trim();
  if (!s && name === "label") throw new HttpError(400, "name is required");
  return s.slice(0, max);
}
function schedule(v) {
  if (!v || typeof v !== "object") throw new HttpError(400, "schedule is required");
  if (v.type === "monthly") {
    const days = (Array.isArray(v.days) ? v.days : [v.days]).map(Number);
    if (!days.length || days.length > 4 || days.some((d) => !Number.isInteger(d) || d < 1 || d > 31)) throw new HttpError(400, "monthly days must be 1 to 31");
    return { type: "monthly", days: [...new Set(days)].sort((a, b) => a - b) };
  }
  if (v.type === "biweekly" || v.type === "weekly") return { type: v.type, anchor: isoDate(v.anchor, "anchor") || (() => { throw new HttpError(400, "anchor date is required"); })() };
  if (v.type === "once") return { type: "once", date: isoDate(v.date, "date") || (() => { throw new HttpError(400, "date is required"); })() };
  throw new HttpError(400, "schedule.type must be monthly, biweekly, weekly or once");
}
// Builds a clean item from input, layered on an existing item for edits.
function cleanItem(input, existing) {
  if (!input || typeof input !== "object") throw new HttpError(400, "Send a JSON object");
  const it = existing ? { ...existing } : {};
  const group = input.group ?? it.group;
  if (!GROUPS.includes(group)) throw new HttpError(400, "group must be one of " + GROUPS.join(", "));
  if (existing && input.group && input.group !== existing.group && (existing.role || input.group === "account" || existing.group === "account")) throw new HttpError(400, "This item can't change group");
  it.group = group;
  if ("label" in input || "name" in input) it.label = text(input.label ?? input.name, "label", 120);
  if (!it.label) throw new HttpError(400, "name is required");
  if ("category" in input) it.category = text(input.category || "", "category", 40) || DEFAULT_CAT[group];
  it.category ||= DEFAULT_CAT[group];
  if ("note" in input) { const n = text(input.note || "", "note", 500); if (n) it.note = n; else delete it.note; }
  if ("on" in input) it.on = input.on === true || input.on === "true" || input.on === 1;
  if (it.on === undefined) it.on = true;
  for (const f of ["from", "until", "asOf"]) if (f in input) { const d = isoDate(input[f], f); if (d) it[f] = d; else delete it[f]; }
  if (group === "account") {
    if ("balance" in input) it.balance = num(input.balance, "balance");
    if (it.balance === undefined) throw new HttpError(400, "balance is required");
    if ("kind" in input) { if (!["asset", "liability"].includes(input.kind)) throw new HttpError(400, "kind must be asset or liability"); it.kind = input.kind; }
    it.kind ||= "asset";
    it.asOf ||= localToday();
    // counts_as_cash: the balance is part of the forecast's starting cash. New chequing accounts get it by default.
    if ("counts_as_cash" in input) {
      const v = input.counts_as_cash;
      const on = v === true || v === "true" || v === 1 || v === "1" || v === "on" || v === "yes";
      if (!on && !(v === false || v === "false" || v === 0 || v === "0" || v === "off" || v === "no")) throw new HttpError(400, "counts_as_cash must be true or false");
      if (on && it.kind === "liability") throw new HttpError(400, "Only asset accounts can count as cash");
      it.counts_as_cash = on;
    } else if (!existing) it.counts_as_cash = it.kind === "asset" && /chequing|checking/i.test(it.label);
    if (it.kind === "liability" && it.counts_as_cash) it.counts_as_cash = false;
    delete it.amount; delete it.schedule;
  } else {
    if ("counts_as_cash" in input) throw new HttpError(400, "counts_as_cash is only for accounts");
    if ("amount" in input) it.amount = num(input.amount, "amount", { min: 0 });
    if (it.amount === undefined) throw new HttpError(400, "amount is required");
    if ("schedule" in input) it.schedule = schedule(input.schedule);
    if (!it.schedule) throw new HttpError(400, "schedule is required");
    if ("paidFrom" in input || "paid_from" in input) {
      const raw = input.paidFrom ?? input.paid_from ?? "";
      if (raw === null || raw === "" || raw === "none") delete it.paidFrom;
      else it.paidFrom = text(String(raw), "paidFrom", 80);
    }
    if (group === "oneoff") {
      if ("direction" in input) { if (!["in", "out"].includes(input.direction)) throw new HttpError(400, "direction must be in or out"); it.direction = input.direction; }
      it.direction ||= "out";
    }
    if (group === "debt") {
      for (const f of ["balance", "apr", "limit"]) if (f in input) { if (input[f] === null || input[f] === "") delete it[f]; else it[f] = num(input[f], f, { min: 0 }); }
      if ("apr" in input) delete it.aprAssumed;
    }
  }
  if (it.from && it.until && it.from > it.until) throw new HttpError(400, "start date is after end date");
  return it;
}
function slug(s) { return (s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item") + "-" + randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, "x"); }
const money = (n) => (n < 0 ? "-$" : "$") + Math.abs(Number(n)).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function describe(it) {
  const s = it.schedule || {};
  const when = s.type === "monthly" ? "monthly on day " + s.days.join(", ") : s.type === "biweekly" ? "every 2 weeks from " + s.anchor : s.type === "weekly" ? "weekly from " + s.anchor : s.type === "once" ? "on " + s.date : "";
  return it.group === "account" ? `${it.label} ${money(it.balance)}` : `${it.label} ${money(it.amount)} ${when}`.trim();
}
function diff(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== "id" && k !== "planEndChosen");
  const out = [];
  for (const k of keys) {
    const x = JSON.stringify(a[k]), y = JSON.stringify(b[k]);
    if (x === y) continue;
    const show = (v) => (v === undefined ? "none" : typeof v === "object" ? describeSched(v) : k === "on" ? (v ? "on" : "off") : k === "counts_as_cash" ? (v ? "counts as cash" : "not cash") : ["amount", "balance"].includes(k) ? money(v) : String(v).slice(0, 60));
    out.push(`${k} ${show(a[k])} → ${show(b[k])}`);
  }
  return out.join("; ");
}
function describeSched(s) { return s.type === "monthly" ? "day " + s.days.join(",") : s.type === "once" ? s.date : s.type + " from " + s.anchor; }

async function readBody(req) {
  const len = Number(req.headers.get("Content-Length") || 0);
  if (len > 32768) throw new HttpError(413, "Body too large");
  const t = await req.text();
  if (t.length > 32768) throw new HttpError(413, "Body too large");
  try { return t ? JSON.parse(t) : {}; } catch { throw new HttpError(400, "Body must be JSON"); }
}

// ---------- picked-up shifts ----------
// A shift = one-time income item (real money in the forecast on its pay date). Additive: plain rows in items.
function cleanShift(b, cur) {
  if (!b || typeof b !== "object") throw new HttpError(400, "Send a JSON object");
  const it = cur ? { ...cur } : { group: "income", kind: "shift", who: SHIFT_WHO, category: SHIFT_CAT, on: true };
  const shiftDate = "date" in b || "shiftDate" in b ? isoDate(b.shiftDate ?? b.date, "shift date") : it.shiftDate;
  if (!shiftDate) throw new HttpError(400, "shift date is required (YYYY-MM-DD)");
  const paid = "paid" in b || "payDate" in b ? isoDate(b.payDate ?? b.paid, "pay date") : it.schedule?.date;
  if (!paid) throw new HttpError(400, "pay date is required (YYYY-MM-DD)");
  if (paid < shiftDate) throw new HttpError(400, "pay date is before the shift date");
  if (toDays(paid) - toDays(shiftDate) > 120) throw new HttpError(400, "pay date is more than 120 days after the shift");
  if ("amount" in b) it.amount = num(b.amount, "amount", { min: 0.01, max: 20000 });
  if (!(it.amount > 0)) throw new HttpError(400, "expected pay amount is required");
  if ("hours" in b) { if (b.hours === null || b.hours === "") delete it.hours; else it.hours = num(b.hours, "hours", { min: 0.25, max: 48 }); }
  if ("note" in b) { const n = text(b.note || "", "note", 500); if (n) it.note = n; else delete it.note; }
  if ("on" in b) it.on = b.on === true || b.on === "true" || b.on === 1;
  it.shiftDate = shiftDate;
  it.schedule = { type: "once", date: paid };
  it.label = shiftLabel(shiftDate, it.who || SHIFT_WHO);
  it.group = "income"; it.kind = "shift"; it.category = SHIFT_CAT;
  return it;
}
const toDays = (iso) => Math.round(Date.parse(iso + "T00:00:00Z") / 86400e3);
function describeShift(it) { return `${it.label}${it.hours ? ", " + it.hours + " h" : ""}, ${money(it.amount)} paid ${it.schedule.date}${incomeLandsOn(it.schedule.date) !== it.schedule.date ? " (lands " + incomeLandsOn(it.schedule.date) + ")" : ""}`; }

// ---------- API ----------
async function api(req, env, url, who) {
  await ensureSeeded(env);
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  if (path === "/api/me" && m === "GET") return json({ actor: who.actor, via: who.via });
  if (path === "/api/data" && m === "GET") {
    const today = localToday();
    const [items, plan, notes, log, cap, gcap, eocap, scap, invest] = await Promise.all([loadItems(env), getSetting(env, "plan"), getSetting(env, "notes"), readLog(env, 60), getSetting(env, "groceryCap"), getSetting(env, "funCap"), getSetting(env, "eatingOutCap"), getSetting(env, "shoppingCap"), loadInvest(env, today)]);
    return json({ items, plan: plan && cleanPlan(plan), notes, log, me: who.actor, today, groceryCap: cap || null, funCap: gcap || null, eatingOutCap: eocap || null, shoppingCap: scap || null, invest });
  }
  if (path === "/api/log" && m === "GET") return json({ log: await readLog(env, Number(url.searchParams.get("limit")) || 50) });
  if (path === "/api/summary" && m === "GET") {
    const items = await loadItems(env), plan = await planWithCap(env);
    const S = summarize(items, plan, {}, localToday());
    const r2 = (n) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);
    return json({
      today: S.today, start: S.inp.start, startBalance: r2(S.inp.startBalance), cashAccounts: S.inp.cash.map((a) => ({ id: a.id, label: a.label, balance: r2(a.balance), asOf: a.asOf })),
      balanceToday: r2(S.balanceToday), nextLow: { amount: r2(S.nextLow.low), date: S.nextLow.date },
      lowest: { amount: r2(S.sim.low), date: S.sim.lowDate }, lowBeforeJan: { amount: r2(S.sim.lowBefore), date: S.sim.lowBeforeDate }, lowJanToEnd: { amount: r2(S.sim.lowAfter), date: S.sim.lowAfterDate },
      thisMonth: { in: r2(S.thisMonth.in), out: r2(S.thisMonth.out) }, safeWeeklyTakeout: S.budgets.current, takeoutBudgets: { aboveZero: S.budgets.zero, above1000: S.budgets.cushion },
      cardPaidOff: S.sim.payoff, endBalance: r2(S.sim.endBalance), planEnd: S.sim.end,
    });
  }
  if (path === "/api/items" || path.startsWith("/api/items/")) {
    const idFromPath = path.startsWith("/api/items/") ? decodeURIComponent(path.slice(11)) : null;
    if (m === "GET") return json({ items: await loadItems(env) });
    if (m === "POST") {
      const body = await readBody(req);
      const it = cleanItem(body, null);
      delete it.role;
      it.id = slug(it.label);
      await commit(env, who.actor, "add", "item:" + it.id, `Added ${it.group}: ${describe(it)}`, { items: { [it.id]: it } });
      return json({ ok: true, item: it }, 201);
    }
    if (m === "PATCH" || m === "PUT") {
      const body = await readBody(req);
      const id = idFromPath || body.id || url.searchParams.get("id");
      const cur = id && (await getItem(env, id));
      if (!cur) throw new HttpError(404, "No item with id " + id);
      const { id: _i, role: _r, ...rest } = body;
      const it = cleanItem(rest, cur);
      const d = diff(cur, it);
      if (!d) return json({ ok: true, item: it, unchanged: true });
      await commit(env, who.actor, "edit", "item:" + id, `Changed ${cur.label}: ${d}`, { items: { [id]: it } });
      return json({ ok: true, item: it });
    }
    if (m === "DELETE") {
      const id = idFromPath || url.searchParams.get("id") || (await readBody(req)).id;
      const cur = id && (await getItem(env, id));
      if (!cur) throw new HttpError(404, "No item with id " + id);
      if (cur.role === "primary") throw new HttpError(400, "The main chequing account can't be deleted; edit its balance instead");
      await commit(env, who.actor, "delete", "item:" + id, `Deleted ${cur.group}: ${describe(cur)}`, { items: { [id]: null } });
      return json({ ok: true });
    }
  }
  // Expected vs actual income. Actuals live on the income item (actuals["<expected date>"] = { amount, date }),
  // so no schema change; writes go through commit() like every other edit (logged with the actor, undoable).
  if (path === "/api/income" && m === "GET") {
    const month = url.searchParams.get("month") || localToday().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpError(400, "month must be YYYY-MM");
    const items = await loadItems(env), plan = await planWithCap(env), today = localToday();
    const mb = monthBudget(items, plan, {}, month, today);
    const ia = incomeActuals(mb, items, today);
    const ids = items.filter((i) => i.group === "income").map((i) => ({ id: i.id, label: i.label, amount: i.amount, schedule: describeSched(i.schedule), on: i.on !== false }));
    return json({ month, today, ...ia, incomes: ids });
  }
  const recM = path.match(/^\/api\/income\/([^/]+)\/received$/);
  if (recM && (m === "POST" || m === "DELETE")) {
    const id = decodeURIComponent(recM[1]);
    const cur = await getItem(env, id);
    if (!cur) throw new HttpError(404, "No item with id " + id);
    if (cur.group !== "income") throw new HttpError(400, `${cur.label} is not an income item`);
    const body = m === "POST" ? await readBody(req) : {};
    const forParam = body.for ?? body.expected ?? url.searchParams.get("for");
    const it = { ...cur, actuals: { ...(cur.actuals || {}) } };
    if (m === "DELETE") {
      const keys = Object.keys(it.actuals).sort();
      const k = forParam ? isoDate(forParam, "for") : keys[keys.length - 1];
      if (!k || !it.actuals[k]) throw new HttpError(404, `No received amount recorded for ${cur.label}${forParam ? " expected " + k : ""}`);
      const was = it.actuals[k];
      delete it.actuals[k];
      if (!Object.keys(it.actuals).length) delete it.actuals;
      await commit(env, who.actor, "edit", "item:" + id, `Cleared received ${cur.label} ${money(was.amount)} (expected ${k})`, { items: { [id]: it } });
      return json({ ok: true, cleared: { for: k, ...was } });
    }
    const amount = num(body.amount, "amount", { min: 0, max: 1e6 });
    const date = body.date ? isoDate(body.date, "date") : localToday();
    const around = (iso, days) => new Date(Date.parse(iso + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
    let k;
    if (forParam) {
      k = isoDate(forParam, "for");
      const occ = incomeOccurrences(cur, around(k, -1), around(k, 1));
      if (!occ.includes(k)) {
        const near = incomeOccurrences(cur, around(k, -40), around(k, 40));
        throw new HttpError(400, `${cur.label} isn't expected on ${k}. Nearby expected dates: ${near.join(", ") || "none"}`);
      }
    } else {
      const occ = incomeOccurrences(cur, around(date, -25), around(date, 25));
      if (!occ.length) throw new HttpError(400, `${cur.label} has no expected deposit within 25 days of ${date}; pass --for YYYY-MM-DD`);
      const dist = (x) => Math.abs(Date.parse(x) - Date.parse(date));
      const open = occ.filter((x) => !it.actuals[x]);
      k = (open.length ? open : occ).sort((a, b) => dist(a) - dist(b) || (a < b ? -1 : 1))[0];
    }
    const prev = it.actuals[k];
    it.actuals[k] = { amount, date };
    const exp = Number(cur.amount), d = Math.round((amount - exp) * 100) / 100;
    const summary = `${prev ? "Updated" : "Recorded"} received ${cur.label}: ${money(amount)} on ${date} (expected ${money(exp)} on ${k}${d ? ", " + (d > 0 ? "+" : "") + money(d) : ""})`;
    await commit(env, who.actor, "edit", "item:" + id, summary, { items: { [id]: it } });
    return json({ ok: true, item: it, received: { for: k, amount, date, expected: exp, diff: d } }, prev ? 200 : 201);
  }
  if (path === "/api/transactions" && m === "POST") {
    const b = await readBody(req);
    const kind = b.kind || b.type || "expense";
    if (!["expense", "income"].includes(kind)) throw new HttpError(400, "kind must be expense or income");
    const it = cleanItem({ group: "oneoff", label: b.label || b.name || b.description || (kind === "income" ? "One-off income" : "One-off expense"), amount: Math.abs(num(b.amount, "amount")), direction: kind === "income" ? "in" : "out", category: (typeof b.category === "string" && b.category.trim().toLowerCase() === "fun money" ? "Fun money" : b.category) || (kind === "income" ? "Income" : "Other"), schedule: { type: "once", date: b.date || localToday() }, note: b.note || "" }, null);
    it.id = slug(it.label);
    await commit(env, who.actor, "add", "item:" + it.id, `Added one-off ${kind}: ${describe(it)}`, { items: { [it.id]: it } });
    return json({ ok: true, item: it }, 201);
  }
  if (path === "/api/plan" && (m === "PUT" || m === "POST")) {
    const b = await readBody(req);
    const cur = cleanPlan((await getSetting(env, "plan")) || SEED_PLAN);
    const p = { ...cur };
    const nums = { grocery: [0, 5000], takeout: [0, 2000], extra: [0, 10000], groceryEvery: [1, 120], cushion: [0, 1e6] };
    for (const [k, [lo, hi]] of Object.entries(nums)) if (k in b) p[k] = num(b[k], k, { min: lo, max: hi });
    for (const k of ["rollover"]) if (k in b) p[k] = !!b[k];
    if ("planEnd" in b) {
      const pe = isoDate(b.planEnd, "planEnd");
      if (!pe || pe < "2026-12-31" || pe > "2031-12-31") throw new HttpError(400, "planEnd must be a date from 2026-12-31 to 2031-12-31");
      p.planEnd = pe; p.planEndChosen = true;
    }
    if ("groceryFirst" in b) p.groceryFirst = isoDate(b.groceryFirst, "groceryFirst") || p.groceryFirst;
    const change = { plan: p, items: {} };
    const items = await loadItems(env);
    const card = items.find((i) => i.role === "card");
    if (card && "rate" in b) { change.items[card.id] = { ...card, apr: num(b.rate, "rate", { min: 0, max: 60 }) }; delete change.items[card.id].aprAssumed; }
    const parts = [];
    const pd = diff(cur, p); if (pd) parts.push(pd);
    for (const [id, it] of Object.entries(change.items)) { const before = items.find((x) => x.id === id); const d = diff(before, it); if (d) parts.push(before.label + ": " + d); else delete change.items[id]; }
    if (!parts.length) return json({ ok: true, unchanged: true, plan: p });
    await commit(env, who.actor, "plan", "plan", "Saved plan: " + parts.join("; "), change);
    return json({ ok: true, plan: p });
  }
  // Groceries: monthly cap vs what's been spent (spend entries with category Groceries).
  if (path === "/api/groceries" && m === "GET") {
    const month = url.searchParams.get("month") || localToday().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "month must look like 2026-11");
    const items = await loadItems(env), plan = await planWithCap(env);
    const st = groceryStatus(items.filter((i) => i.on !== false), plan, month, localToday());
    const ignored = st.cap === null ? [] : groceryIgnored(items.filter((i) => i.on !== false)).map((i) => ({ id: i.id, label: i.label, amount: i.amount, schedule: i.schedule }));
    return json({ ...st, ignoredWhileCapped: ignored, planGroceryRunIgnored: st.cap !== null && Number(plan?.grocery) > 0 ? { amount: Number(plan.grocery), every: Number(plan.groceryEvery) || 61, first: plan.groceryFirst } : null });
  }
  if (path === "/api/grocery-cap" && (m === "PUT" || m === "POST" || m === "DELETE")) {
    const b = m === "DELETE" ? { amount: null } : await readBody(req);
    const off = b.amount === null || b.amount === "" || b.amount === "off" || b.amount === "none" || b.amount === 0 || b.amount === "0";
    const cur = await getSetting(env, "groceryCap");
    const next = off ? null : { amount: num(b.amount, "amount", { min: 1, max: 10000 }) };
    if (JSON.stringify(cur) === JSON.stringify(next)) return json({ ok: true, unchanged: true, groceryCap: next });
    const summary = next ? `Set the grocery cap to ${money(next.amount)} a month${cur ? " (was " + money(cur.amount) + ")" : ""}` : `Removed the grocery cap${cur ? " (was " + money(cur.amount) + ")" : ""}`;
    await commit(env, who.actor, "plan", "grocery-cap", summary, { items: {}, groceryCap: next });
    return json({ ok: true, groceryCap: next });
  }
  // Eating out log: monthly spent + entries + per-place (still counts in the forecast). Optional display-only cap.
  if (path === "/api/eating-out" && m === "GET") {
    const month = url.searchParams.get("month") || localToday().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "month must look like 2026-11");
    const [items, cap] = await Promise.all([loadItems(env), getSetting(env, "eatingOutCap")]);
    return json(eatingOutStatus(items, cap, month, localToday()));
  }
  if (path === "/api/eating-out-cap" && (m === "PUT" || m === "POST" || m === "DELETE")) {
    const b = m === "DELETE" ? { amount: null } : await readBody(req);
    const off = b.amount === null || b.amount === "" || b.amount === "off" || b.amount === "none" || b.amount === 0 || b.amount === "0";
    const cur = await getSetting(env, "eatingOutCap");
    const next = off ? null : { amount: num(b.amount, "amount", { min: 1, max: 10000 }) };
    if (JSON.stringify(cur) === JSON.stringify(next)) return json({ ok: true, unchanged: true, eatingOutCap: next });
    const summary = next ? `Set the Eating out cap to ${money(next.amount)} a month${cur ? " (was " + money(cur.amount) + ")" : ""}` : `Removed the Eating out cap${cur ? " (was " + money(cur.amount) + ")" : ""}`;
    await commit(env, who.actor, "plan", "eating-out-cap", summary, { items: {}, eatingOutCap: next });
    return json({ ok: true, eatingOutCap: next });
  }
  // Shopping log: monthly spent + entries + per-store (still counts in the forecast). Optional display-only cap.
  if (path === "/api/shopping" && m === "GET") {
    const month = url.searchParams.get("month") || localToday().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "month must look like 2026-11");
    const [items, cap] = await Promise.all([loadItems(env), getSetting(env, "shoppingCap")]);
    return json(shoppingStatus(items, cap, month, localToday()));
  }
  if (path === "/api/shopping-cap" && (m === "PUT" || m === "POST" || m === "DELETE")) {
    const b = m === "DELETE" ? { amount: null } : await readBody(req);
    const off = b.amount === null || b.amount === "" || b.amount === "off" || b.amount === "none" || b.amount === 0 || b.amount === "0";
    const cur = await getSetting(env, "shoppingCap");
    const next = off ? null : { amount: num(b.amount, "amount", { min: 1, max: 10000 }) };
    if (JSON.stringify(cur) === JSON.stringify(next)) return json({ ok: true, unchanged: true, shoppingCap: next });
    const summary = next ? `Set the Shopping cap to ${money(next.amount)} a month${cur ? " (was " + money(cur.amount) + ")" : ""}` : `Removed the Shopping cap${cur ? " (was " + money(cur.amount) + ")" : ""}`;
    await commit(env, who.actor, "plan", "shopping-cap", summary, { items: {}, shoppingCap: next });
    return json({ ok: true, shoppingCap: next });
  }
  // Fun money envelope: tracking only (spends with category "Fun money"; never in the forecast).
  if (path === "/api/fun" && m === "GET") {
    const month = url.searchParams.get("month") || localToday().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "month must look like 2026-11");
    const [items, cap] = await Promise.all([loadItems(env), getSetting(env, "funCap")]);
    return json(funStatus(items, cap, month, localToday()));
  }
  if (path === "/api/fun-cap" && (m === "PUT" || m === "POST" || m === "DELETE")) {
    const b = m === "DELETE" ? { amount: null } : await readBody(req);
    const off = b.amount === null || b.amount === "" || b.amount === "off" || b.amount === "none" || b.amount === 0 || b.amount === "0";
    const cur = await getSetting(env, "funCap");
    const next = off ? null : { amount: num(b.amount, "amount", { min: 1, max: 10000 }) };
    if (JSON.stringify(cur) === JSON.stringify(next)) return json({ ok: true, unchanged: true, funCap: next });
    const summary = next ? `Set the Fun money cap to ${money(next.amount)} a month${cur ? " (was " + money(cur.amount) + ")" : ""}` : `Removed the Fun money cap${cur ? " (was " + money(cur.amount) + ")" : ""}`;
    await commit(env, who.actor, "plan", "fun-cap", summary, { items: {}, funCap: next });
    return json({ ok: true, funCap: next });
  }
  // Picked-up shifts (Sam): real income on the pay date. GET ?month=YYYY-MM (by the month the pay lands in) or all.
  if (path === "/api/shifts" || path.startsWith("/api/shifts/")) {
    const idFromPath = path.startsWith("/api/shifts/") ? decodeURIComponent(path.slice(12)) : null;
    if (m === "GET" && !idFromPath) {
      const month = url.searchParams.get("month") || "";
      if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "month must look like 2026-11");
      const items = await loadItems(env);
      const start = buildInputs(items, null).start;
      const pay = items.find((i) => i.id === "pay-b");
      const from = url.searchParams.get("paydaysAfter");
      return json({ ...shiftStatus(items, month, start), balanceDate: start, ...(from && ISO_OK(from) ? { paydays: cyclePaydaysAfter(pay, from, 4) } : {}) });
    }
    const getShift = async (id) => { const cur = id && (await getItem(env, id)); if (!cur || !isShiftItem(cur)) throw new HttpError(404, "No shift with id " + id); return cur; };
    if (m === "POST" && !idFromPath) {
      const it = cleanShift(await readBody(req), null);
      it.id = slug("shift " + it.shiftDate);
      await commit(env, who.actor, "add", "item:" + it.id, "Logged a shift: " + describeShift(it), { items: { [it.id]: it } });
      return json({ ok: true, shift: it, lands: incomeLandsOn(it.schedule.date) }, 201);
    }
    if ((m === "PATCH" || m === "PUT") && idFromPath) {
      const cur = await getShift(idFromPath);
      const it = cleanShift(await readBody(req), cur);
      const d = diff(cur, it);
      if (!d) return json({ ok: true, shift: it, unchanged: true });
      await commit(env, who.actor, "edit", "item:" + it.id, `Changed ${cur.label}: ${d}`, { items: { [it.id]: it } });
      return json({ ok: true, shift: it, lands: incomeLandsOn(it.schedule.date) });
    }
    if (m === "DELETE" && idFromPath) {
      const cur = await getShift(idFromPath);
      await commit(env, who.actor, "delete", "item:" + cur.id, "Deleted shift: " + describeShift(cur), { items: { [cur.id]: null } });
      return json({ ok: true });
    }
    if (m === "GET" && idFromPath) return json({ shift: await getShift(idFromPath) });
    throw new HttpError(405, "Use GET /api/shifts, POST /api/shifts, PATCH or DELETE /api/shifts/<id>");
  }
  // Investments v1 (display only; not in the forecast). Safe to GET before migration 0003 (empty state).
  if (path === "/api/invest" && m === "GET") {
    const invest = await loadInvest(env);
    const account = url.searchParams.get("account");
    if (account) {
      const acc = normalizeInvestAccount(account);
      if (!acc) throw new HttpError(400, "account must be RRSP, GOAL or TFSA");
      const ready = await investTablesReady(env);
      const snapshots = ready ? (await env.DB.prepare("SELECT * FROM invest_snapshots WHERE account=? ORDER BY date, created_at, id").bind(acc).all()).results.map(rowSnapshot) : [];
      const contributions = ready ? (await env.DB.prepare("SELECT * FROM invest_contributions WHERE account=? ORDER BY date, created_at, id").bind(acc).all()).results.map(rowContribution) : [];
      return json({ ...invest, account: acc, snapshots, contributions, room: (invest.accounts.find((a) => a.id === acc) || {}).room });
    }
    return json(invest);
  }
  if (path === "/api/invest/snapshots" || path.startsWith("/api/invest/snapshots/")) {
    requireInvestTables(await investTablesReady(env));
    const idFromPath = path.startsWith("/api/invest/snapshots/") ? decodeURIComponent(path.slice("/api/invest/snapshots/".length)) : "";
    const snapSummary = (row) => {
      const meta = investAccountOf(row.account);
      const holds = (row.holdings || []).length ? ", " + row.holdings.map((h) => h.units + " " + h.ticker).join(", ") : "";
      return `${meta.label} snapshot on ${row.date}: cash ${money(row.cash)}${holds}`;
    };
    if (m === "POST" && !idFromPath) {
      const b = await readBody(req);
      const account = normalizeInvestAccount(b.account);
      if (!account) throw new HttpError(400, "account must be RRSP, GOAL or TFSA");
      const date = isoDate(b.date || localToday(), "date");
      const cash = num(b.cash ?? 0, "cash", { min: 0, max: 1e8 });
      const parsed = parseHoldings(b.holdings || []);
      if (parsed.error) throw new HttpError(400, parsed.error);
      const id = "inv-s-" + slug(account + "-" + date);
      const row = { id, account, date, cash, holdings: parsed.holdings, by: who.actor, created_at: new Date().toISOString() };
      await commit(env, who.actor, "add", "invest:snapshot:" + id, "Logged " + snapSummary(row), { items: {}, invest: { snapshots: { [id]: row } } });
      return json({ ok: true, snapshot: row, invest: await loadInvest(env) });
    }
    if ((m === "PATCH" || m === "PUT") && idFromPath) {
      const cur = await getInvestSnapshot(env, idFromPath);
      if (!cur) throw new HttpError(404, "Snapshot not found");
      const b = await readBody(req);
      const account = normalizeInvestAccount(b.account || cur.account);
      if (!account) throw new HttpError(400, "account must be RRSP, GOAL or TFSA");
      const date = isoDate(b.date || cur.date, "date");
      const cash = num(b.cash ?? cur.cash ?? 0, "cash", { min: 0, max: 1e8 });
      const parsed = parseHoldings(b.holdings !== undefined ? b.holdings : cur.holdings || []);
      if (parsed.error) throw new HttpError(400, parsed.error);
      const row = { ...cur, account, date, cash, holdings: parsed.holdings, by: who.actor };
      await commit(env, who.actor, "edit", "invest:snapshot:" + cur.id, `Updated ${snapSummary(row)} (was ${snapSummary(cur)})`, { items: {}, invest: { snapshots: { [cur.id]: row } } });
      return json({ ok: true, snapshot: row, invest: await loadInvest(env) });
    }
    if (m === "DELETE" && idFromPath) {
      const cur = await getInvestSnapshot(env, idFromPath);
      if (!cur) throw new HttpError(404, "Snapshot not found");
      await commit(env, who.actor, "delete", "invest:snapshot:" + cur.id, "Deleted " + snapSummary(cur), { items: {}, invest: { snapshots: { [cur.id]: null } } });
      return json({ ok: true, invest: await loadInvest(env) });
    }
    throw new HttpError(405, "Use POST /api/invest/snapshots, or PATCH or DELETE /api/invest/snapshots/<id>");
  }
  if (path === "/api/invest/contributions" || path.startsWith("/api/invest/contributions/")) {
    requireInvestTables(await investTablesReady(env));
    const idFromPath = path.startsWith("/api/invest/contributions/") ? decodeURIComponent(path.slice("/api/invest/contributions/".length)) : "";
    const contribSummary = (row) => {
      const meta = investAccountOf(row.account);
      return `${meta.label} contribution ${money(row.amount)} from ${row.source} on ${row.date}`;
    };
    if (m === "POST" && !idFromPath) {
      const b = await readBody(req);
      const account = normalizeInvestAccount(b.account);
      if (!account) throw new HttpError(400, "account must be RRSP, GOAL or TFSA");
      const date = isoDate(b.date || localToday(), "date");
      const amount = num(b.amount, "amount", { min: 0.01, max: 1e8 });
      const source = String(b.source || "").trim().slice(0, 40);
      if (!source) throw new HttpError(400, "source is required (e.g. pay, transfer)");
      const id = "inv-c-" + slug(account + "-" + source + "-" + date);
      const row = { id, account, date, amount, source, by: who.actor, created_at: new Date().toISOString() };
      await commit(env, who.actor, "add", "invest:contribution:" + id, "Logged " + contribSummary(row), { items: {}, invest: { contributions: { [id]: row } } });
      return json({ ok: true, contribution: row, invest: await loadInvest(env) });
    }
    if ((m === "PATCH" || m === "PUT") && idFromPath) {
      const cur = await getInvestContribution(env, idFromPath);
      if (!cur) throw new HttpError(404, "Contribution not found");
      const b = await readBody(req);
      const account = normalizeInvestAccount(b.account || cur.account);
      if (!account) throw new HttpError(400, "account must be RRSP, GOAL or TFSA");
      const date = isoDate(b.date || cur.date, "date");
      const amount = num(b.amount ?? cur.amount, "amount", { min: 0.01, max: 1e8 });
      const source = String(b.source ?? cur.source ?? "").trim().slice(0, 40);
      if (!source) throw new HttpError(400, "source is required (e.g. pay, transfer)");
      const row = { ...cur, account, date, amount, source, by: who.actor };
      await commit(env, who.actor, "edit", "invest:contribution:" + cur.id, `Updated ${contribSummary(row)} (was ${contribSummary(cur)})`, { items: {}, invest: { contributions: { [cur.id]: row } } });
      return json({ ok: true, contribution: row, invest: await loadInvest(env) });
    }
    if (m === "DELETE" && idFromPath) {
      const cur = await getInvestContribution(env, idFromPath);
      if (!cur) throw new HttpError(404, "Contribution not found");
      await commit(env, who.actor, "delete", "invest:contribution:" + cur.id, "Deleted " + contribSummary(cur), { items: {}, invest: { contributions: { [cur.id]: null } } });
      return json({ ok: true, invest: await loadInvest(env) });
    }
    throw new HttpError(405, "Use POST /api/invest/contributions, or PATCH or DELETE /api/invest/contributions/<id>");
  }
  if (path === "/api/invest/room" && (m === "PUT" || m === "POST" || m === "DELETE")) {
    requireInvestTables(await investTablesReady(env));
    const b = m === "DELETE" ? { ...(await readBody(req).catch(() => ({}))), amount: null } : await readBody(req);
    const account = normalizeInvestAccount(b.account || url.searchParams.get("account"));
    if (!account) throw new HttpError(400, "account must be RRSP, GOAL or TFSA");
    const off = b.amount === null || b.amount === "" || b.amount === "off" || b.amount === "none";
    const cur = await getInvestRoom(env, account);
    const next = off ? null : { account, room: num(b.amount ?? b.room, "amount", { min: 0, max: 1e8 }), asOf: isoDate(b.asOf || b["as-of"] || localToday(), "asOf"), note: String(b.note || "").trim().slice(0, 200), by: who.actor };
    if (JSON.stringify(cur) === JSON.stringify(next) || (cur && next && cur.room === next.room && cur.asOf === next.asOf && (cur.note || "") === (next.note || ""))) {
      return json({ ok: true, unchanged: true, room: next, invest: await loadInvest(env) });
    }
    const meta = investAccountOf(account);
    const summary = next ? `Set ${meta.label} contribution room to ${money(next.room)} as of ${next.asOf}${next.note ? " (" + next.note + ")" : ""}${cur ? " (was " + money(cur.room) + ")" : ""}` : `Removed ${meta.label} contribution room${cur ? " (was " + money(cur.room) + ")" : ""}`;
    await commit(env, who.actor, "plan", "invest:room:" + account, summary, { items: {}, invest: { rooms: { [account]: next } } });
    return json({ ok: true, room: next, invest: await loadInvest(env) });
  }
  if (path === "/api/undo" && m === "POST") {
    const last = await env.DB.prepare("SELECT * FROM log WHERE undoable=1 AND undone=0 ORDER BY id DESC LIMIT 1").first();
    if (!last) throw new HttpError(400, "Nothing to undo");
    const before = JSON.parse(last.before || "{}");
    const now = new Date().toISOString();
    const stmts = applyStmts(env, before, now);
    stmts.push(env.DB.prepare("UPDATE log SET undone=1 WHERE id=?").bind(last.id));
    stmts.push(env.DB.prepare("INSERT INTO log (ts, actor, action, target, summary, undoable) VALUES (?,?,?,?,?,0)").bind(now, who.actor, "undo", last.target, `Undid: ${last.summary} (by ${last.actor})`));
    await env.DB.batch(stmts);
    return json({ ok: true, undid: { id: last.id, summary: last.summary, actor: last.actor } });
  }
  if (path === "/api/payoff" && m === "GET") {
    const items = await loadItems(env);
    return json({ debts: items.filter((i) => i.group === "debt").map((d) => ({ id: d.id, label: d.label, balance: d.balance ?? null, apr: d.apr ?? null, payment: d.amount, estimate: payoffEstimate(d.balance, d.amount, d.apr) })) });
  }
  throw new HttpError(404, "Unknown endpoint");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/robots.txt") return respond("User-agent: *\nDisallow: /\n", 200, "text/plain; charset=utf-8");
      if (url.pathname === "/api/login" && req.method === "POST") return await login(req, env);
      if (url.pathname === "/api/logout" && req.method === "POST") return await logout(req, env);
      if (url.pathname.startsWith("/api/")) {
        const who = await authenticate(req, env);
        if (who instanceof Response) return who;
        return await api(req, env, url, who);
      }
      const signedIn = await sessionValid(req, env);
      if (url.pathname === "/" || url.pathname === "/index.html") return respond(signedIn ? APP_HTML : LOGIN_HTML, 200, "text/html; charset=utf-8");
      if (url.pathname === "/login.js") return respond(LOGIN_JS, 200, "text/javascript; charset=utf-8");
      if (url.pathname === "/app.js" || url.pathname === "/app.css") {
        if (!signedIn) return json({ error: "Not signed in" }, 401);
        return url.pathname === "/app.js" ? respond(APP_JS, 200, "text/javascript; charset=utf-8") : respond(APP_CSS, 200, "text/css; charset=utf-8");
      }
      if (url.pathname === "/login.css") return respond(APP_CSS, 200, "text/css; charset=utf-8");
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Server error" }, 500);
    }
  },
};
