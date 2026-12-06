// Holidays: one shared module for the bank calendar (Payments Canada closures, used by the engine's business-day
// rules) and the Ontario days off shown on the Bills calendar. Dates are computed (Easter, nth-Monday rules,
// weekend substitutes), never hard-coded per year. All times are UTC-midnight ms, like the engine.
export const DAY_MS = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const ms = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const isWeekend = (t) => { const d = new Date(t).getUTCDay(); return d === 0 || d === 6; };

export function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(y, month - 1, day);
}
export const nthMonday = (y, mon, n) => { const first = Date.UTC(y, mon, 1); const dow = new Date(first).getUTCDay(); return first + (((8 - dow) % 7) + 7 * (n - 1)) * DAY_MS; };
const victoriaDay = (y) => { const may25 = Date.UTC(y, 4, 25); return may25 - (((new Date(may25).getUTCDay() + 6) % 7) || 7) * DAY_MS; };

// Every holiday we know about for year y: [key, name, date ms, kind, bank]
//   kind: "stat" = Ontario statutory holiday (Employment Standards Act; most people off)
//         "civic" = Civic Holiday (not a stat in Ontario, but many employers give it)
//         "federal" = federal holiday that isn't an Ontario stat (federal workers and banks off)
//   bank: true = on Payments Canada's closure list (Lynx/ACSS: no deposits or bill payments settle)
function catalogue(y) {
  return [
    ["newyear", "New Year's Day", Date.UTC(y, 0, 1), "stat", true],
    ["family", "Family Day", nthMonday(y, 1, 3), "stat", false],
    ["goodfriday", "Good Friday", easterSunday(y) - 2 * DAY_MS, "stat", true],
    ["victoria", "Victoria Day", victoriaDay(y), "stat", true],
    ["canada", "Canada Day", Date.UTC(y, 6, 1), "stat", true],
    ["civic", "Civic Holiday", nthMonday(y, 7, 1), "civic", false],
    ["labour", "Labour Day", nthMonday(y, 8, 1), "stat", true],
    ...(y >= 2021 ? [["truth", "National Day for Truth and Reconciliation", Date.UTC(y, 8, 30), "federal", true]] : []),
    ["thanksgiving", "Thanksgiving", nthMonday(y, 9, 2), "stat", true],
    ["remembrance", "Remembrance Day", Date.UTC(y, 10, 11), "federal", true],
    ["christmas", "Christmas Day", Date.UTC(y, 11, 25), "stat", true],
    ["boxing", "Boxing Day", Date.UTC(y, 11, 26), "stat", true],
  ];
}
// A holiday on a Saturday or Sunday moves to the next weekday not already taken (Christmas Sat -> Mon,
// Boxing Day Sun -> Tue). Payments Canada and the Ontario substitute day follow the same rule.
function substitutes(list) {
  const taken = new Set(list.filter(([, , t]) => !isWeekend(t)).map(([, , t]) => t));
  return list.map((h) => {
    let c = h[2];
    if (isWeekend(c)) { while (isWeekend(c) || taken.has(c)) c += DAY_MS; taken.add(c); }
    return c;
  });
}

const _pay = new Map();
// Payments Canada closures for year y: [{ name, date (the holiday), closed (the day Lynx/ACSS are closed) }].
// Checked against payments.ca/system-closure-schedule (2026, 2027) in tests/holidays.mjs.
export function paymentHolidays(y) {
  if (_pay.has(y)) return _pay.get(y);
  const list = catalogue(y).filter((h) => h[4]), sub = substitutes(list);
  const out = list.map((h, i) => ({ name: h[1], date: iso(h[2]), closed: iso(sub[i]) }));
  _pay.set(y, out);
  return out;
}
const _closed = new Map();
export function isBusinessDay(t) {
  if (isWeekend(t)) return false;
  const y = new Date(t).getUTCFullYear();
  if (!_closed.has(y)) _closed.set(y, new Set(paymentHolidays(y).map((h) => ms(h.closed))));
  return !_closed.get(y).has(t);
}
export function prevBusinessDay(t) { while (!isBusinessDay(t)) t -= DAY_MS; return t; }
export function nextBusinessDay(t) { while (!isBusinessDay(t)) t += DAY_MS; return t; }

const _on = new Map();
// Ontario days off (and federal/bank holidays) for year y, one row per marked day:
// { date, key, name, kind, observed (a weekday standing in for a weekend holiday), bankClosed, weekend }
export function ontarioHolidays(y) {
  if (_on.has(y)) return _on.get(y);
  const list = catalogue(y), sub = substitutes(list), out = [];
  list.forEach(([key, name, t, kind], i) => {
    out.push({ date: iso(t), key, name, kind, observed: false, weekend: isWeekend(t), bankClosed: !isBusinessDay(t) });
    if (sub[i] !== t) out.push({ date: iso(sub[i]), key, name: name + " (observed)", kind, observed: true, weekend: false, bankClosed: !isBusinessDay(sub[i]) });
  });
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  _on.set(y, out);
  return out;
}
// Marked days between two ISO dates (inclusive), as a map date -> [rows].
export function holidaysBetween(fromIso, toIso) {
  const out = {};
  for (let y = +fromIso.slice(0, 4); y <= +toIso.slice(0, 4); y++)
    for (const h of ontarioHolidays(y)) if (h.date >= fromIso && h.date <= toIso) (out[h.date] ||= []).push(h);
  return out;
}
// Plain-words notes for a marked day.
export function holidayWork(h) {
  return h.kind === "stat" ? "Ontario stat holiday: most people are off" : h.kind === "civic" ? "Not an Ontario stat: many employers give the day off" : "Not an Ontario stat: federal workers are off";
}
export function holidayBank(h) {
  return h.bankClosed ? (h.weekend ? "Banks closed (weekend)" : "Banks closed: no deposits or bill payments settle") : "Banks open: deposits and bills go through";
}
