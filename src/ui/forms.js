// In-app add/edit/delete sheets so the budget can be used without the CLI or a bot.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SPEND_CHIPS = ["Groceries", "Eating out", "Shopping", "Fun money", "Other"];
const INVEST_ACCOUNTS = [
  { id: "RRSP", label: "RRSP \u2026111" },
  { id: "GOAL", label: "Goal fund \u2026222" },
  { id: "TFSA", label: "TFSA \u2026333" },
];

function sheet() { return { f: $("#sheet-form"), dlg: $("#sheet") }; }
function assetAccounts(items) {
  return (items || []).filter((i) => i.group === "account" && i.kind !== "liability");
}
function cashAccounts(items) {
  return assetAccounts(items).filter((i) => i.counts_as_cash !== false);
}

// In-sheet confirm so deletes work on mobile and stay in the existing styling (no window.confirm).
export function askDelete(message, onYes, title = "Delete?") {
  const { f, dlg } = sheet();
  let overlay = f.querySelector("#sheet-confirm");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "sheet-confirm";
    overlay.className = "sheet-confirm";
    f.appendChild(overlay);
  }
  overlay.innerHTML = `<h2>${esc(title)}</h2>
    <p>${esc(message)}</p>
    <p class="muted small" style="margin:0">This can be undone from Activity.</p>
    <div class="sheet-actions"><span class="spacer"></span>
      <button type="button" class="btn" id="d-cancel">Cancel</button>
      <button type="button" class="btn danger" id="d-ok">Delete</button></div>`;
  overlay.hidden = false;
  f.classList.add("confirming");
  if (!dlg.open) dlg.showModal();
  overlay.querySelector("#d-cancel").onclick = () => {
    f.classList.remove("confirming");
    overlay.hidden = true;
    if (![...f.children].some((n) => n.id !== "sheet-confirm" && n.tagName !== undefined)) dlg.close();
  };
  overlay.querySelector("#d-ok").onclick = async () => {
    overlay.querySelector("#d-ok").disabled = true;
    try { await onYes(); }
    finally { f.classList.remove("confirming"); overlay.hidden = true; }
  };
  setTimeout(() => overlay.querySelector("#d-ok").focus(), 50);
}

export function attachForms({ api, load, toast, state, items, openEditor, CATS }) {
  state._api = api;
  state._load = load;
  state._toast = toast;
  state.askDelete = askDelete;
  state.openEditor = openEditor;
  state.openSpendForm = (opts) => openSpendForm({ api, load, toast, state, opts, CATS });
  state.openBalanceForm = (opts) => openBalanceForm({ api, load, toast, state, items, opts });
  state.openInvestSnapshot = (opts) => openInvestSnapshot({ api, load, toast, state, opts });
  state.openInvestContribution = (opts) => openInvestContribution({ api, load, toast, state, opts });
  state.openInvestRoom = (opts) => openInvestRoom({ api, load, toast, state, opts });
}

function openSpendForm({ api, load, toast, state, opts = {}, CATS }) {
  const { f, dlg } = sheet();
  let dir = opts.direction || "out";
  const cat0 = opts.category || "Other";
  const title = dir === "in" ? "Log income" : opts.category ? "Log " + opts.category.toLowerCase() : "Log a spend";
  f.innerHTML = `<h2>${esc(title)}</h2>
    <div class="kind-toggle">
      <button type="button" data-mode="out" class="${dir === "out" ? "active" : ""}">Expense</button>
      <button type="button" data-mode="in" class="${dir === "in" ? "active" : ""}">Income</button>
    </div>
    <div><label for="q-amount">Amount</label><input type="number" id="q-amount" step="0.01" min="0" inputmode="decimal" required placeholder="0.00" value="${esc(opts.amount ?? "")}"></div>
    <div><label for="q-label">What was it?</label><input type="text" id="q-label" maxlength="120" required placeholder="e.g. Market, or Movie night" value="${esc(opts.label || "")}"></div>
    <div class="field-row"><div><label for="q-date">Date</label><input type="date" id="q-date" value="${esc(opts.date || state.data.today)}"></div>
      <div><label for="q-cat">Category</label><input type="text" id="q-cat" list="q-cats" value="${esc(cat0)}"><datalist id="q-cats">${(CATS || []).map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div></div>
    <div class="chip-row" id="q-chips">${SPEND_CHIPS.map((c) => `<button type="button" data-cat="${esc(c)}" class="${c === cat0 ? "active" : ""}">${esc(c)}</button>`).join("")}</div>
    <p class="muted small" style="margin:0">One-offs count in the forecast on their date, except Fun money (tracking only). Expenses dated on or before the chequing balance date are already in that balance and are not subtracted again.</p>
    <p class="error" id="q-error" hidden></p>
    <div class="sheet-actions"><span class="spacer"></span><button type="button" class="btn" id="q-cancel">Cancel</button><button type="submit" class="btn primary" id="q-save">Add</button></div>`;
  const setMode = (mode) => {
    dir = mode;
    f.querySelectorAll(".kind-toggle button").forEach((x) => x.classList.toggle("active", x.dataset.mode === mode));
    const cat = $("#q-cat", f);
    if (dir === "in" && cat.value === "Fun money") cat.value = "Income";
    else if (dir === "out" && cat.value === "Income") cat.value = opts.category || "Other";
    syncChips();
  };
  const syncChips = () => {
    const cur = $("#q-cat", f).value;
    f.querySelectorAll("#q-chips button").forEach((b) => b.classList.toggle("active", b.dataset.cat === cur));
  };
  f.querySelectorAll(".kind-toggle button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  f.querySelectorAll("#q-chips button").forEach((b) => (b.onclick = () => { $("#q-cat", f).value = b.dataset.cat; syncChips(); }));
  $("#q-cat", f).addEventListener("input", syncChips);
  $("#q-cancel", f).onclick = () => dlg.close();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      $("#q-save", f).disabled = true;
      const category = $("#q-cat", f).value;
      const label = $("#q-label", f).value;
      await api("/api/transactions", { method: "POST", body: JSON.stringify({
        kind: dir === "in" ? "income" : "expense",
        amount: $("#q-amount", f).value,
        label,
        date: $("#q-date", f).value,
        category,
      }) });
      dlg.close(); await load(); toast("Added " + label, true);
    } catch (e) { $("#q-error", f).textContent = e.message; $("#q-error", f).hidden = false; $("#q-save", f).disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => $("#q-amount", f).focus(), 50);
}

function openBalanceForm({ api, load, toast, state, items, opts = {} }) {
  const { f, dlg } = sheet();
  const list = cashAccounts(items()).length ? cashAccounts(items()) : assetAccounts(items());
  const primary = list.find((i) => i.role === "primary") || list[0];
  const current = list.find((i) => i.id === (opts.id || opts.account)) || primary;
  const options = list.map((a) => `<option value="${esc(a.id)}" ${a.id === current?.id ? "selected" : ""}>${esc(a.label)} \u2014 $${Number(a.balance || 0).toFixed(2)}</option>`).join("");
  f.innerHTML = `<h2>Update a balance</h2>
    <p class="muted small" style="margin:0">After you check the bank, set the balance and the as-of date. The forecast starts from every account marked \u201ccounts as cash.\u201d</p>
    <div><label for="b-acct">Account</label><select id="b-acct">${options || "<option value=\"\">No cash accounts</option>"}</select></div>
    <div class="field-row"><div><label for="b-balance">Balance</label><input type="number" id="b-balance" step="0.01" inputmode="decimal" required value="${esc(current?.balance ?? "")}"></div>
      <div><label for="b-asof">As of</label><input type="date" id="b-asof" required value="${esc(current?.asOf || state.data.today)}"></div></div>
    <p class="error" id="b-error" hidden></p>
    <div class="sheet-actions"><span class="spacer"></span><button type="button" class="btn" id="b-cancel">Cancel</button><button type="submit" class="btn primary" id="b-save">Save</button></div>`;
  const fill = () => {
    const a = list.find((i) => i.id === $("#b-acct", f).value);
    if (a) { $("#b-balance", f).value = a.balance ?? ""; $("#b-asof", f).value = a.asOf || state.data.today; }
  };
  $("#b-acct", f).onchange = fill;
  $("#b-cancel", f).onclick = () => dlg.close();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $("#b-error", f); err.hidden = true;
    const id = $("#b-acct", f).value;
    const a = list.find((i) => i.id === id);
    if (!id || !a) { err.textContent = "Pick an account."; err.hidden = false; return; }
    try {
      $("#b-save", f).disabled = true;
      await api("/api/items/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ balance: $("#b-balance", f).value, asOf: $("#b-asof", f).value }) });
      dlg.close(); await load(); toast("Updated " + a.label, true);
    } catch (e) { err.textContent = e.message; err.hidden = false; $("#b-save", f).disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => $("#b-balance", f).focus(), 50);
}

function accountSelect(selected) {
  return INVEST_ACCOUNTS.map((a) => `<option value="${a.id}" ${a.id === selected ? "selected" : ""}>${esc(a.label)}</option>`).join("");
}

function holdingRow(h = {}, idx) {
  return `<div class="holding-row" data-i="${idx}">
    <div><label>Ticker</label><input type="text" class="h-ticker" maxlength="12" placeholder="VFV" value="${esc(h.ticker || "")}"></div>
    <div><label>Units</label><input type="number" class="h-units" step="0.001" min="0" inputmode="decimal" value="${esc(h.units ?? "")}"></div>
    <div><label>Book / unit</label><input type="number" class="h-book" step="0.01" min="0" inputmode="decimal" value="${esc(h.bookCost ?? "")}"></div>
    <div><label>Price</label><input type="number" class="h-price" step="0.01" min="0" inputmode="decimal" value="${esc(h.price ?? "")}"></div>
    <button type="button" class="btn ghost small h-del" aria-label="Remove holding">\u00d7</button>
  </div>`;
}

function readHoldings(f) {
  const rows = [...f.querySelectorAll(".holding-row")];
  const holdings = [];
  for (const r of rows) {
    const ticker = r.querySelector(".h-ticker").value.trim();
    const units = r.querySelector(".h-units").value;
    const bookCost = r.querySelector(".h-book").value;
    const price = r.querySelector(".h-price").value;
    if (!ticker && !units && !bookCost && !price) continue;
    holdings.push({ ticker, units, bookCost, price });
  }
  return holdings;
}

function openInvestSnapshot({ api, load, toast, state, opts = {} }) {
  const { f, dlg } = sheet();
  const inv = state.data.invest || {};
  const existing = opts.snapshot || (opts.id && (inv.snapshots || []).find((s) => s.id === opts.id)) || null;
  const isNew = !existing;
  let holdings = existing?.holdings?.length ? existing.holdings.slice() : [{}, {}];
  const drawHoldings = () => {
    const box = $("#h-list", f);
    box.innerHTML = holdings.map((h, i) => holdingRow(h, i)).join("") || holdingRow({}, 0);
    box.querySelectorAll(".h-del").forEach((b, i) => (b.onclick = () => {
      holdings = readHoldings(f);
      holdings.splice(i, 1);
      if (!holdings.length) holdings = [{}];
      drawHoldings();
    }));
  };
  f.innerHTML = `<h2>${isNew ? "Log a snapshot" : "Edit snapshot"}</h2>
    <p class="muted small" style="margin:0">Cash plus holdings at a point in time. Market value is cash + units \u00d7 price. This is display only \u2014 it does not change the chequing forecast.</p>
    <div class="field-row"><div><label for="is-acct">Account</label><select id="is-acct">${accountSelect(existing?.account || opts.account || "RRSP")}</select></div>
      <div><label for="is-date">Date</label><input type="date" id="is-date" required value="${esc(existing?.date || state.data.today)}"></div></div>
    <div><label for="is-cash">Cash in the account</label><input type="number" id="is-cash" step="0.01" min="0" inputmode="decimal" value="${esc(existing?.cash ?? 0)}"></div>
    <div><div class="card-head tight"><label style="margin:0">Holdings</label><button type="button" class="btn small" id="is-add-h">+ Add holding</button></div>
      <div id="h-list"></div></div>
    <p class="error" id="is-error" hidden></p>
    <div class="sheet-actions">${isNew ? "" : `<button type="button" class="btn danger" id="is-delete">Delete</button>`}<span class="spacer"></span>
      <button type="button" class="btn" id="is-cancel">Cancel</button><button type="submit" class="btn primary" id="is-save">${isNew ? "Save snapshot" : "Save"}</button></div>`;
  drawHoldings();
  $("#is-add-h", f).onclick = () => { holdings = readHoldings(f); holdings.push({}); drawHoldings(); };
  $("#is-cancel", f).onclick = () => dlg.close();
  if ($("#is-delete", f)) $("#is-delete", f).onclick = () => askDelete(`Delete the ${existing.account} snapshot from ${existing.date}?`, async () => {
    dlg.close();
    await api("/api/invest/snapshots/" + encodeURIComponent(existing.id), { method: "DELETE" });
    await load(); toast("Deleted snapshot", true);
  }, "Delete snapshot?");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $("#is-error", f); err.hidden = true;
    const body = { account: $("#is-acct", f).value, date: $("#is-date", f).value, cash: $("#is-cash", f).value, holdings: readHoldings(f) };
    try {
      $("#is-save", f).disabled = true;
      if (isNew) await api("/api/invest/snapshots", { method: "POST", body: JSON.stringify(body) });
      else await api("/api/invest/snapshots/" + encodeURIComponent(existing.id), { method: "PATCH", body: JSON.stringify(body) });
      dlg.close(); await load(); toast((isNew ? "Logged " : "Saved ") + body.account + " snapshot", true);
    } catch (e) { err.textContent = e.message; err.hidden = false; $("#is-save", f).disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => $("#is-cash", f).focus(), 50);
}

function openInvestContribution({ api, load, toast, state, opts = {} }) {
  const { f, dlg } = sheet();
  const inv = state.data.invest || {};
  const existing = opts.contribution || (opts.id && (inv.contributions || []).find((c) => c.id === opts.id)) || null;
  const isNew = !existing;
  f.innerHTML = `<h2>${isNew ? "Log a contribution" : "Edit contribution"}</h2>
    <p class="muted small" style="margin:0">Money added to an account.</p>
    <div class="field-row"><div><label for="ic-acct">Account</label><select id="ic-acct">${accountSelect(existing?.account || opts.account || "GOAL")}</select></div>
      <div><label for="ic-date">Date</label><input type="date" id="ic-date" required value="${esc(existing?.date || state.data.today)}"></div></div>
    <div class="field-row"><div><label for="ic-amount">Amount</label><input type="number" id="ic-amount" step="0.01" min="0.01" inputmode="decimal" required value="${esc(existing?.amount ?? "")}"></div>
      <div><label for="ic-source">Source</label><input type="text" id="ic-source" maxlength="40" required list="ic-sources" placeholder="e.g. pay, transfer" value="${esc(existing?.source || "")}"><datalist id="ic-sources"><option value="pay"><option value="transfer"></datalist></div></div>
    <p class="error" id="ic-error" hidden></p>
    <div class="sheet-actions">${isNew ? "" : `<button type="button" class="btn danger" id="ic-delete">Delete</button>`}<span class="spacer"></span>
      <button type="button" class="btn" id="ic-cancel">Cancel</button><button type="submit" class="btn primary" id="ic-save">${isNew ? "Save contribution" : "Save"}</button></div>`;
  $("#ic-cancel", f).onclick = () => dlg.close();
  if ($("#ic-delete", f)) $("#ic-delete", f).onclick = () => askDelete(`Delete the ${existing.account} contribution of $${Number(existing.amount).toFixed(2)} from ${existing.source}?`, async () => {
    dlg.close();
    await api("/api/invest/contributions/" + encodeURIComponent(existing.id), { method: "DELETE" });
    await load(); toast("Deleted contribution", true);
  }, "Delete contribution?");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $("#ic-error", f); err.hidden = true;
    const body = { account: $("#ic-acct", f).value, date: $("#ic-date", f).value, amount: $("#ic-amount", f).value, source: $("#ic-source", f).value };
    try {
      $("#ic-save", f).disabled = true;
      if (isNew) await api("/api/invest/contributions", { method: "POST", body: JSON.stringify(body) });
      else await api("/api/invest/contributions/" + encodeURIComponent(existing.id), { method: "PATCH", body: JSON.stringify(body) });
      dlg.close(); await load(); toast((isNew ? "Logged " : "Saved ") + body.account + " contribution", true);
    } catch (e) { err.textContent = e.message; err.hidden = false; $("#ic-save", f).disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => $("#ic-amount", f).focus(), 50);
}

function openInvestRoom({ api, load, toast, state, opts = {} }) {
  const { f, dlg } = sheet();
  const inv = state.data.invest || {};
  const acc0 = opts.account || inv.rooms?.[0]?.account || "TFSA";
  const currentOf = (id) => (inv.accounts || []).find((a) => a.id === id)?.room || (inv.rooms || []).find((r) => r.account === id) || null;
  const fill = () => {
    const r = currentOf($("#ir-acct", f).value);
    $("#ir-amount", f).value = r ? (r.amount ?? r.room ?? "") : "";
    $("#ir-asof", f).value = r?.asOf || state.data.today;
    $("#ir-note", f).value = r?.note || "";
  };
  f.innerHTML = `<h2>Set contribution room</h2>
    <p class="muted small" style="margin:0">Remaining room is entered by hand. It is not calculated from contributions. Leave it blank on an account until you set it.</p>
    <div><label for="ir-acct">Account</label><select id="ir-acct">${accountSelect(acc0)}</select></div>
    <div class="field-row"><div><label for="ir-amount">Room left</label><input type="number" id="ir-amount" step="0.01" min="0" inputmode="decimal" placeholder="0.00"></div>
      <div><label for="ir-asof">As of</label><input type="date" id="ir-asof" required></div></div>
    <div><label for="ir-note">Note (optional)</label><input type="text" id="ir-note" maxlength="200" placeholder="e.g. after 2026 contribution"></div>
    <p class="error" id="ir-error" hidden></p>
    <div class="sheet-actions"><button type="button" class="btn danger" id="ir-clear">Remove</button><span class="spacer"></span>
      <button type="button" class="btn" id="ir-cancel">Cancel</button><button type="submit" class="btn primary" id="ir-save">Save</button></div>`;
  fill();
  $("#ir-acct", f).onchange = fill;
  $("#ir-cancel", f).onclick = () => dlg.close();
  $("#ir-clear", f).onclick = () => {
    const acc = $("#ir-acct", f).value;
    const cur = currentOf(acc);
    if (!cur) { $("#ir-error", f).textContent = "This account has no room set."; $("#ir-error", f).hidden = false; return; }
    askDelete(`Remove the ${acc} contribution room of $${Number(cur.amount ?? cur.room).toFixed(2)}?`, async () => {
      dlg.close();
      await api("/api/invest/room?account=" + encodeURIComponent(acc), { method: "DELETE" });
      await load(); toast("Removed " + acc + " room", true);
    }, "Remove room?");
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $("#ir-error", f); err.hidden = true;
    const body = { account: $("#ir-acct", f).value, amount: $("#ir-amount", f).value, asOf: $("#ir-asof", f).value, note: $("#ir-note", f).value };
    if (body.amount === "") { err.textContent = "Enter the room left, or tap Remove."; err.hidden = false; return; }
    try {
      $("#ir-save", f).disabled = true;
      await api("/api/invest/room", { method: "PUT", body: JSON.stringify(body) });
      dlg.close(); await load(); toast("Saved " + body.account + " room", true);
    } catch (e) { err.textContent = e.message; err.hidden = false; $("#ir-save", f).disabled = false; }
  };
  dlg.showModal();
  setTimeout(() => $("#ir-amount", f).focus(), 50);
}
