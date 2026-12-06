// End-to-end checks against the local `wrangler dev` server. Reads the throwaway credentials from .dev.vars; never prints them.
import { readFileSync } from "node:fs";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const devvars = Object.fromEntries(readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const PW = devvars.BUDGET_PASSWORD;
const TOKEN = process.env.BUDGET_SECRET_FILE ? readFileSync(process.env.BUDGET_SECRET_FILE, "utf8").match(/^BOT_TOKEN=(.+)$/m)[1] : (devvars.BOT_TOKEN);
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  (" + extra + ")" : "")); };
const req = (p, o = {}) => fetch(BASE + p, { redirect: "manual", ...o });

// 1. Nothing readable without auth
let r = await req("/api/data"); ok("GET /api/data without auth -> 401", r.status === 401);
r = await req("/api/items"); ok("GET /api/items without auth -> 401", r.status === 401);
r = await req("/api/log"); ok("GET /api/log without auth -> 401", r.status === 401);
r = await req("/app.js"); ok("GET /app.js without auth -> 401", r.status === 401);
r = await req("/"); let html = await r.text(); ok("GET / without auth shows only the login page", r.status === 200 && html.includes("login-form") && !html.includes("/app.js") && !html.includes("2500"));
ok("noindex header + meta", r.headers.get("x-robots-tag")?.includes("noindex") && html.includes('name="robots" content="noindex'));
r = await req("/robots.txt"); ok("robots.txt disallows all", (await r.text()).includes("Disallow: /"));
r = await req("/api/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group: "bill", label: "x", amount: 1, schedule: { type: "monthly", days: [1] } }) });
ok("POST /api/items without auth -> 401", r.status === 401);

// 2. Login
const ip = { "CF-Connecting-IP": "10.0.0.1" };
r = await req("/api/login", { method: "POST", headers: { "Content-Type": "application/json", ...ip }, body: JSON.stringify({ password: "wrong-password" }) });
ok("Wrong password -> 401", r.status === 401);
r = await req("/api/login", { method: "POST", headers: { "Content-Type": "application/json", ...ip }, body: JSON.stringify({ password: PW }) });
const sc = r.headers.get("set-cookie") || "";
ok("Right password -> 200 + session cookie", r.status === 200 && sc.includes("budget_session="));
ok("Cookie is HttpOnly, SameSite=Strict, ~30 days", /HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc) && /Max-Age=2592000/.test(sc));
const cookie = sc.split(";")[0];
const E = (o = {}) => ({ ...o, headers: { Cookie: cookie, "Content-Type": "application/json", "X-Requested-With": "budget-app", ...(o.headers || {}) } });
r = await req("/", { headers: { Cookie: cookie } }); html = await r.text(); ok("GET / with session serves the app", html.includes("/app.js"));
r = await req("/api/data", E()); let data = await r.json();
ok("GET /api/data with session", r.status === 200 && data.items.length > 30 && data.me === "Owner (app)", data.items.length + " items");
r = await req("/api/items", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: "{}" });
ok("Cookie POST without X-Requested-With is refused (CSRF guard)", r.status === 403);
r = await req("/api/items", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", "X-Requested-With": "budget-app", Origin: "https://evil.example" }, body: "{}" });
ok("Cookie POST from another origin is refused", r.status === 403);

// 3. Add, edit, delete as the owner; reload to confirm persistence
r = await req("/api/items", E({ method: "POST", body: JSON.stringify({ group: "bill", label: "Fibre internet (test)", amount: 85, category: "Utilities and phone", schedule: { type: "monthly", days: [5] } }) }));
let j = await r.json(); const id = j.item?.id;
ok("the owner adds a bill", r.status === 201 && id);
data = await (await req("/api/data", E())).json();
ok("Reload: new bill persisted", data.items.some((i) => i.id === id && i.amount === 85));
r = await req("/api/items/" + id, E({ method: "PATCH", body: JSON.stringify({ amount: 90.5, on: false }) }));
ok("the owner edits it (amount + off)", r.status === 200);
data = await (await req("/api/data", E())).json();
let it = data.items.find((i) => i.id === id);
ok("Reload: edit persisted", it && it.amount === 90.5 && it.on === false);
ok("Log records who/what", data.log[0].actor === "Owner (app)" && data.log[0].summary.includes("$85.00 → $90.50"), data.log[0].summary);
r = await req("/api/undo", E({ method: "POST", body: "{}" }));
data = await (await req("/api/data", E())).json();
it = data.items.find((i) => i.id === id);
ok("Undo restores the previous version", r.status === 200 && it.amount === 85 && it.on === true);
r = await req("/api/items/" + id, E({ method: "DELETE" }));
data = await (await req("/api/data", E())).json();
ok("the owner deletes it; gone after reload", r.status === 200 && !data.items.some((i) => i.id === id));
r = await req("/api/undo", E({ method: "POST", body: "{}" }));
data = await (await req("/api/data", E())).json();
ok("Undo brings a deleted item back", data.items.some((i) => i.id === id));
await req("/api/items/" + id, E({ method: "DELETE" }));
r = await req("/api/items", E({ method: "POST", body: JSON.stringify({ group: "bill", label: "Bad", amount: "abc", schedule: { type: "monthly", days: [5] } }) }));
ok("Validation rejects a non-number amount", r.status === 400);
r = await req("/api/items", E({ method: "POST", body: JSON.stringify({ group: "bill", label: "Bad", amount: 5, schedule: { type: "monthly", days: [40] } }) }));
ok("Validation rejects day 40", r.status === 400);

// 4. Plan save + undo
r = await req("/api/plan", E({ method: "PUT", body: JSON.stringify({ takeout: 30 }) }));
data = await (await req("/api/data", E())).json();
ok("Save as my plan stores takeout", data.plan.takeout === 30);
await req("/api/undo", E({ method: "POST", body: "{}" }));
data = await (await req("/api/data", E())).json();
ok("Undo restores the plan", data.plan.takeout === 0);
// 4b. Fun money envelope: budget + spend, tracking only
r = await req("/api/fun-cap", E({ method: "PUT", body: JSON.stringify({ amount: 120 }) }));
j = await r.json();
ok("Set the Fun money budget", r.status === 200 && j.funCap?.amount === 120);
const today0 = (await (await req("/api/data", E())).json()).today;
r = await req("/api/transactions", E({ method: "POST", body: JSON.stringify({ kind: "expense", amount: 30, label: "Movie night", category: "fun money", date: today0 }) }));
ok("Log a Fun money spend", r.status === 201);
r = await req("/api/fun", E());
j = await r.json();
ok("Fun money status: spent 30 of 120, ok", r.status === 200 && j.spent === 30 && j.cap === 120 && j.remaining === 90 && j.level === "ok" && j.entries.length === 1, JSON.stringify(j));
await req("/api/undo", E({ method: "POST", body: "{}" }));
await req("/api/undo", E({ method: "POST", body: "{}" }));
data = await (await req("/api/data", E())).json();
ok("Undo removes the spend and the budget", data.funCap === null && !data.items.some((i) => i.label === "Movie night"));
const B = (o = {}, name = "Helper") => ({ ...o, headers: { Authorization: "Bearer " + TOKEN, "X-Bot-Name": name, "Content-Type": "application/json", ...(o.headers || {}) } });
// 4c. Projection horizon: the old seeded Jun 30, 2027 end is dropped (default Apr 30, 2028); a chosen one is kept
data = await (await req("/api/data", E())).json();
ok("Old seeded planEnd is not returned (default horizon applies)", !("planEnd" in data.plan), JSON.stringify(data.plan.planEnd));
r = await req("/api/plan", E({ method: "PUT", body: JSON.stringify({ planEnd: "2040-01-01" }) }));
ok("planEnd outside 2026-12-31..2031-12-31 is rejected", r.status === 400);
r = await req("/api/plan", E({ method: "PUT", body: JSON.stringify({ planEnd: "2027-12-31" }) }));
j = await r.json();
data = await (await req("/api/data", E())).json();
ok("Saving a horizon keeps it", r.status === 200 && data.plan.planEnd === "2027-12-31" && data.plan.planEndChosen === true);
ok("Horizon activity entry", data.log[0].action === "plan" && /2027-12-31|Dec/.test(data.log[0].summary) && !/planEndChosen/.test(data.log[0].summary), data.log[0].summary);
await req("/api/undo", E({ method: "POST", body: "{}" }));
data = await (await req("/api/data", E())).json();
ok("Undo puts the default horizon back", !("planEnd" in data.plan));
r = await req("/api/summary", B());
j = await r.json();
ok("Bot summary runs to Apr 30, 2028", r.status === 200 && j.planEnd === "2028-04-30", j.planEnd);
r = await req("/", { headers: { Cookie: cookie } });
r = await req("/app.js", { headers: { Cookie: cookie } }); const appjs = await r.text();

// 5. Bot API
r = await req("/api/data", { headers: { Authorization: "Bearer not-the-token", "X-Bot-Name": "Mallory", "CF-Connecting-IP": "10.0.0.2" } }); ok("Bot with wrong token -> 401", r.status === 401);
r = await req("/api/data", { headers: { Authorization: "Bearer " + TOKEN } }); ok("Bot without X-Bot-Name -> 400", r.status === 400);
r = await req("/api/data", B()); ok("Bot GET /api/data", r.status === 200);
// Date-independent: compare against the projection just before the test spend (was hard-coded to the helper's Oct snapshot, $1,057.56).
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(new Date());
const baseLow = (await (await req("/api/summary", B())).json()).nextLow.amount;
r = await req("/api/transactions", B({ method: "POST", body: JSON.stringify({ kind: "expense", amount: 42.1, label: "Pharmacy (test)", date: TODAY, category: "Health" }) }));
j = await r.json(); ok("Bot POST /api/transactions", r.status === 201 && j.item.group === "oneoff");
r = await req("/api/log?limit=5", B()); j = await r.json();
ok("Log shows the bot's name", j.log[0].actor === "Helper (bot)", j.log[0].actor);
r = await req("/api/summary", B()); j = await r.json();
ok("Summary reflects the one-off (today's expense lowers next low by $42.10)", Math.abs(j.nextLow.amount - (baseLow - 42.1)) < 0.01, String(j.nextLow.amount));
await req("/api/undo", B({ method: "POST", body: "{}" }));
r = await req("/api/summary", B()); j = await r.json();
ok("After undo the projection is back to where it was", Math.abs(j.nextLow.amount - baseLow) < 0.01);

// 6. Lockout after repeated failures (separate test IP)
const lip = { "Content-Type": "application/json", "CF-Connecting-IP": "10.9.9.9" };
const codes = [];
for (let i = 0; i < 6; i++) codes.push((await req("/api/login", { method: "POST", headers: lip, body: JSON.stringify({ password: "nope" + i }) })).status);
ok("5 wrong passwords lock that IP (429)", codes.slice(0, 4).every((c) => c === 401) && codes[4] === 401 && codes[5] === 429, codes.join(","));
r = await req("/api/login", { method: "POST", headers: lip, body: JSON.stringify({ password: PW }) });
ok("Even the right password is refused while locked", r.status === 429 && r.headers.get("retry-after"));

// 7. Logout
r = await req("/api/logout", { method: "POST", headers: { Cookie: cookie } });
r = await req("/api/data", { headers: { Cookie: cookie } });
ok("After logout the old cookie no longer works", r.status === 401);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
