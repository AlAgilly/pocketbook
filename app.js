// Pocketbook
import * as Store from "./store.js";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
const money = v => (v < 0 ? "−" : "") + fmt.format(Math.abs(v));
const uid = () => "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const dateText = d => d ? new Date(d + "T12:00").toLocaleDateString("en-CA", { month: "short", day: "numeric", ...(d.slice(0, 4) !== today().slice(0, 4) ? { year: "numeric" } : {}) }) : "";
const monthText = (m, long) => new Date(m + "-15T12:00").toLocaleDateString("en-CA", { month: long ? "long" : "short", year: "numeric" });

// ------------------------------------------------------------------ state
let S = { version: 2, accounts: {} };
let settings = { sync: null, lastSync: 0 };
let ui = { open: null };   // which statement chip is expanded: "accountId|period"

const accounts = () => Object.values(S.accounts).filter(a => !a.deleted)
  .sort((x, y) => (TYPES[x.type]?.order ?? 9) - (TYPES[y.type]?.order ?? 9) || x.name.localeCompare(y.name));

function toast(msg, ms = 3200) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}

let syncTimer;
function save() {
  Store.set("state2", S);
  if (settings.sync) { clearTimeout(syncTimer); syncTimer = setTimeout(() => doSync(), 2500); }
}
function touch(a, changes) { S.accounts[a.id] = { ...a, ...changes, updatedAt: Date.now() }; save(); }

async function doSync(manual) {
  if (!settings.sync) return;
  setSyncText("Syncing…");
  try {
    S = await Store.sync(settings.sync, S);
    await Store.set("state2", S);
    settings.lastSync = Date.now(); settings.lastError = "";
    await Store.set("settings", settings);
    setSyncText("Synced " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    if (manual) toast("Synced");
    render();
  } catch (e) {
    settings.lastError = e.message; Store.set("settings", settings);
    setSyncText("Sync failed");
    toast("Sync failed: " + e.message, 6000);
  }
}
function setSyncText(t) { $$(".sync-text").forEach(n => (n.textContent = t)); }

// ------------------------------------------------------------------ account kinds
const TYPES = {
  bank: { label: "Bank account", order: 0, owed: false },
  credit: { label: "Credit card", order: 1, owed: true },
  invest: { label: "Investment", order: 2, owed: false },
  loan: { label: "Loan", order: 3, owed: true },
  school: { label: "School account", order: 4, owed: true },
  tax: { label: "Taxes", order: 5, owed: false },
  other: { label: "Other", order: 6, owed: false },
};
const SAVE_TO = "Save it into <b>Documents › Work › Bank Statements</b>.";
const INST = {
  td: { name: "TD", url: "https://easyweb.td.com/",
    steps: (a, p) => ["Sign in to <b>EasyWeb</b>.", `Under <b>Accounts</b>, open <b>${esc(a.name)}</b>.`,
      `<b>Account Activity</b> → <b>Search by Month</b> → <b>${monthText(p, true)}</b>.`,
      "At the bottom pick <b>Spreadsheet (.csv)</b> next to Download, then <b>Download</b>.", SAVE_TO] },
  pcf: { name: "PC Financial", url: "https://www.pcfinancial.ca/",
    steps: (a, p) => {
      const [y, m] = p.split("-").map(Number);
      const end = new Date(y, m - 1, 14).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric" });
      return ["Click <b>Sign in</b> at the top of pcfinancial.ca.", "<b>Accounts &amp; Cards</b> → <b>Accounts</b> → your Mastercard → <b>E-statements</b>.",
        `Download the statement ending <b>${end}</b> (statements run from the 15th to the 14th).`, SAVE_TO];
    } },
  ws: { name: "Wealthsimple", url: "https://my.wealthsimple.com/",
    steps: (a, p) => ["Sign in to Wealthsimple on the web.", "<b>Profile</b> (top right) → <b>Documents</b> → <b>Statements</b>, pick the account, then the month — or <b>Generate document</b> → <b>Custom activity statement</b>.",
      `Choose <b>${monthText(p, true)}</b> for <b>${esc(a.name)}</b> and download it (CSV or PDF).`, SAVE_TO] },
  cra: { name: "CRA", url: "https://www.canada.ca/en/revenue-agency/services/e-services/cra-login-services.html",
    steps: (a, p) => ["Sign in to <b>CRA My Account</b> (CRA user ID or your bank's Sign-In Partner).",
      `<b>Tax returns</b> → tax year <b>${p}</b> → <b>View notice of assessment</b> (and <b>Proof of income statement</b> for the return itself).`, "Print / save as PDF. " + SAVE_TO] },
  york: { name: "York University", url: "https://students.yorku.ca/sfs/tax-forms-and-filing",
    steps: (a, p) => ["Sign in with <b>Passport York</b>.", `Tax forms: open the <b>Tax Form Module</b> and save the <b>${p} T2202</b>. For fees and payments, open your <b>student account</b> under Student Financial Services and save the statement.`, SAVE_TO] },
  osap: { name: "OSAP / NSLSC", url: "https://osap.gov.on.ca/",
    links: [{ label: "OSAP", url: "https://osap.gov.on.ca/" }, { label: "NSLSC", url: "https://www.csnpe-nslsc.canada.ca/en/home" }],
    steps: (a, p) => ["<b>OSAP</b>: sign in, open the <b>" + yearLabel(a, p) + "</b> application → <b>Funding summary</b>, save as PDF.",
      "<b>NSLSC</b>: sign in through <b>My Service Canada Account</b>, open <b>My Dashboard</b> for your loan balance and statements.", SAVE_TO] },
  other: { name: "Other", url: "", steps: () => ["Sign in to your provider's website and download the statement.", SAVE_TO] },
};
const yearLabel = (a, p) => a.inst === "osap" ? `${p}-${String(+p + 1).slice(2)}` : a.inst === "cra" ? `${p} tax year` : a.inst === "york" ? `${p} T2202` : String(p);

/** statement periods to show for an account, oldest first */
function periods(a) {
  const t = today(), ty = +t.slice(0, 4), tm = +t.slice(5, 7);
  if (a.cadence === "yearly") {
    const last = a.inst === "cra" ? (tm >= 5 ? ty - 1 : ty - 2) : a.inst === "york" ? (tm >= 3 ? ty - 1 : ty - 2) : a.inst === "osap" ? (tm >= 8 ? ty : ty - 1) : ty - 1;
    const first = Math.max(+(a.start || last - 5).toString().slice(0, 4), last - 9);
    const out = []; for (let y = first; y <= last; y++) out.push(String(y)); return out;
  }
  const out = [];
  for (let i = 12; i >= 1; i--) {
    const d = new Date(ty, tm - 1 - i, 1);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (!a.start || k >= a.start.slice(0, 7)) out.push(k);
  }
  return out;
}
const periodText = (a, p) => a.cadence === "yearly" ? yearLabel(a, p) : monthText(p);

// ------------------------------------------------------------------ router
const views = { overview: emptyView("Overview"), transactions: emptyView("Transactions"), accounts: accountsView, projection: emptyView("Projection") };
const titles = { overview: "Overview", transactions: "Transactions", accounts: "Accounts", projection: "Projection" };
function current() { const v = location.hash.slice(1); return views[v] ? v : "overview"; }
function render() {
  const v = current();
  $$(".nav a[data-view]").forEach(a => a.classList.toggle("active", a.dataset.view === v));
  document.title = `${titles[v]} · Pocketbook`;
  views[v]($("#main"));
}
function emptyView(title) { return el => { el.innerHTML = `<h1>${title}</h1><div class="empty">Nothing here yet.</div>`; }; }
window.addEventListener("hashchange", () => { render(); $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); });

// ------------------------------------------------------------------ accounts tab
function accountsView(el) {
  const list = accounts();
  const withBal = list.filter(a => a.balance != null);
  const assets = withBal.filter(a => a.balance > 0).reduce((s, a) => s + a.balance, 0);
  const owed = withBal.filter(a => a.balance < 0).reduce((s, a) => s + a.balance, 0);
  const missingAll = list.reduce((s, a) => s + periods(a).filter(p => !a.have?.[p]).length, 0);

  el.innerHTML = `<div class="page-head"><h1>Accounts</h1><div class="spacer"></div>
      <button class="btn ghost" id="syncBtn" title="Sync between devices">⟳ <span class="sync-text">${settings.sync ? "Sync" : "Set up sync"}</span></button>
      <button class="btn primary" id="addAcct">＋ Add account</button></div>
    ${list.length ? `
    <div class="tiles">
      <div class="tile"><div class="label">Net worth</div><div class="value num">${money(assets + owed)}</div><div class="sub">${withBal.length} of ${list.length} accounts have a balance</div></div>
      <div class="tile"><div class="label">Assets</div><div class="value num">${money(assets)}</div></div>
      <div class="tile"><div class="label">Owed</div><div class="value num">${money(-owed)}</div></div>
      <div class="tile"><div class="label">Missing statements</div><div class="value num">${missingAll}</div><div class="sub">across all accounts</div></div>
    </div>
    <div class="acct-list">${list.map(acctHTML).join("")}</div>`
    : `<div class="empty"><p><b>No accounts yet.</b></p>
        <p>${settings.sync ? "Sync to load your accounts, or add one." : "Set up sync to load your accounts from your finance-data repo, or add one yourself."}</p>
        <div class="row-gap" style="justify-content:center"><button class="btn primary" id="emptySync">${settings.sync ? "Sync now" : "Set up sync"}</button><button class="btn" id="emptyAdd">＋ Add account</button></div></div>`}`;

  $("#addAcct").onclick = () => openAccount(null);
  $("#syncBtn").onclick = () => (settings.sync ? doSync(true) : openSync());
  $("#syncBtn").oncontextmenu = e => { e.preventDefault(); openSync(); };
  if ($("#emptySync")) $("#emptySync").onclick = () => (settings.sync ? doSync(true) : openSync());
  if ($("#emptyAdd")) $("#emptyAdd").onclick = () => openAccount(null);
  $$("[data-edit]", el).forEach(b => b.onclick = () => openAccount(S.accounts[b.dataset.edit]));
  $$("[data-bal]", el).forEach(b => b.onclick = () => setBalance(S.accounts[b.dataset.bal]));
  $$("[data-chip]", el).forEach(b => b.onclick = () => { ui.open = ui.open === b.dataset.chip ? null : b.dataset.chip; accountsView(el); });
  $$("[data-go]", el).forEach(b => b.onclick = () => window.open(b.dataset.go, "_blank", "noopener"));
  $$("[data-mark]", el).forEach(b => b.onclick = () => {
    const [id, p] = b.dataset.mark.split("|"), a = S.accounts[id];
    const have = { ...(a.have || {}) };
    if (b.dataset.v === "1") have[p] = true; else delete have[p];
    touch(a, { have }); ui.open = null; accountsView(el);
    toast(b.dataset.v === "1" ? `${periodText(a, p)} marked as saved` : `${periodText(a, p)} marked as missing`);
  });
  setSyncText(settings.sync ? (settings.lastError ? "Sync failed" : settings.lastSync ? "Synced " + new Date(settings.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Sync") : "Set up sync");
}

function acctHTML(a) {
  const ps = periods(a);
  const missing = ps.filter(p => !a.have?.[p]);
  const inst = INST[a.inst] || INST.other;
  const openP = ui.open && ui.open.startsWith(a.id + "|") ? ui.open.split("|")[1] : null;
  const url = a.url || inst.url;
  return `<section class="card acct">
    <div class="acct-head">
      <div class="acct-id"><div class="acct-name">${esc(a.name)}</div><div class="muted small">${TYPES[a.type]?.label || "Account"} · ${esc(inst.name)}</div></div>
      <button class="acct-bal" data-bal="${a.id}" title="Update balance">
        ${a.balance == null ? `<span class="set-bal">Set balance</span>` : `<span class="num ${a.balance < 0 ? "neg" : ""}">${money(a.balance)}</span>`}
        <span class="muted small">${a.balance == null ? "" : (a.balanceSource === "manual" ? "updated " : "as of ") + dateText(a.asOf)}</span></button>
    </div>
    <div class="stmts">
      <div class="stmts-head small"><b>Statements</b> <span class="muted">${ps.length ? (missing.length ? `${missing.length} of ${ps.length} missing` : "all saved ✓") : "none expected yet"}</span></div>
      <div class="chips">${ps.map(p => `<button class="chip ${a.have?.[p] ? "have" : "miss"} ${openP === p ? "on" : ""}" data-chip="${a.id}|${p}" title="${a.have?.[p] ? "Saved" : "Missing — tap to download"}">${a.have?.[p] ? "✓" : "⬇"} ${esc(periodText(a, p))}</button>`).join("")}</div>
      ${openP ? `<div class="chip-panel">${a.have?.[openP]
        ? `<div class="small"><b>${esc(periodText(a, openP))}</b> is saved.</div><div class="row-gap"><button class="btn small ghost" data-mark="${a.id}|${openP}" data-v="0">Mark as missing</button></div>`
        : `<div class="small"><b>${esc(periodText(a, openP))}</b> — how to get it:</div>
           <ol class="steps small">${inst.steps(a, openP).map(s => `<li>${s}</li>`).join("")}</ol>
           <div class="row-gap">${(inst.links && !a.url ? inst.links : url ? [{ label: inst.name, url }] : []).map(l => `<button class="btn small primary" data-go="${esc(l.url)}">Open ${esc(l.label)} ↗</button>`).join("")}
             <button class="btn small" data-mark="${a.id}|${openP}" data-v="1">✓ I've saved it</button></div>
           ${!a.url && url ? `<p class="muted small">Tip: once you're signed in and on the download page, paste its address into this account's <b>Edit › Statement page</b> to jump straight there next time.</p>` : ""}`}</div>` : ""}
    </div>
    <div class="acct-foot"><button class="btn small ghost" data-edit="${a.id}">Edit</button></div>
  </section>`;
}

// ------------------------------------------------------------------ dialogs
function dialog(html) { const d = $("#dlg"); d.innerHTML = html; d.showModal(); return $("form", d); }

function setBalance(a) {
  const owed = TYPES[a.type]?.owed;
  const v = prompt(`Current balance of ${a.name}${owed ? " — the amount you owe" : ""}:`, a.balance == null ? "" : Math.abs(a.balance).toFixed(2));
  if (v == null || !v.trim()) return;
  const n = parseFloat(v.replace(/[$,\s]/g, ""));
  if (isNaN(n)) return toast("That doesn't look like a number");
  touch(a, { balance: owed ? -Math.abs(n) : n, asOf: today(), balanceSource: "manual" });
  render(); toast("Balance updated");
}

function openAccount(a) {
  const isNew = !a;
  a = a || { id: uid(), name: "", type: "bank", inst: "td", cadence: "monthly", start: "", url: "", balance: null, have: {} };
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>${isNew ? "Add account" : "Edit account"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <label class="field">Name<input type="text" name="name" value="${esc(a.name)}" required placeholder="e.g. TD Chequing"></label>
    <div class="two">
      <label class="field">Type<select name="type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${k === a.type ? "selected" : ""}>${t.label}</option>`).join("")}</select></label>
      <label class="field">Bank / provider<select name="inst">${Object.entries(INST).map(([k, i]) => `<option value="${k}" ${k === a.inst ? "selected" : ""}>${i.name}</option>`).join("")}</select></label>
    </div>
    <div class="two">
      <label class="field">Statements come<select name="cadence"><option value="monthly" ${a.cadence !== "yearly" ? "selected" : ""}>Monthly</option><option value="yearly" ${a.cadence === "yearly" ? "selected" : ""}>Yearly</option></select></label>
      <label class="field">Track from<input type="text" name="start" value="${esc(a.start || "")}" placeholder="YYYY-MM or YYYY"></label>
    </div>
    <label class="field">Balance<input type="number" step="0.01" name="balance" value="${a.balance == null ? "" : Math.abs(a.balance).toFixed(2)}" placeholder="leave empty if unknown" inputmode="decimal"></label>
    <label class="field">Statement page (optional)<input type="url" name="url" value="${esc(a.url || "")}" placeholder="where the download buttons should take you"></label>
    <div class="dlg-foot">${isNew ? "" : `<button type="button" class="btn danger left" id="delAcct">Delete</button>`}
      <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${isNew ? "Add" : "Save"}</button></div></form>`);
  if ($("#delAcct")) $("#delAcct").onclick = () => {
    if (!confirm(`Delete ${a.name}? Its balance and statement checklist go too.`)) return;
    touch(a, { deleted: true }); $("#dlg").close(); render(); toast("Deleted");
  };
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const bal = form.balance.value.trim();
    const owed = TYPES[form.type.value]?.owed;
    const n = bal ? Math.abs(parseFloat(bal)) : null;
    const newBal = n == null || isNaN(n) ? null : owed ? -n : n;
    const changed = newBal !== a.balance;
    touch(a, { name: form.name.value.trim(), type: form.type.value, inst: form.inst.value, cadence: form.cadence.value, start: form.start.value.trim(), url: form.url.value.trim(),
      balance: newBal, ...(changed ? { asOf: today(), balanceSource: "manual" } : {}) });
    render(); toast(isNew ? "Account added" : "Saved");
  };
}

function openSync() {
  const s = settings.sync;
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>Sync between devices</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <p class="small muted" style="margin:0">Your accounts are kept in your own private GitHub repo, so your phone and computer show the same thing.</p>
    <label class="field">Repo (owner/name)<input type="text" name="repo" value="${esc(s?.repo || "")}" placeholder="yourname/finance-data" autocapitalize="off" autocomplete="off"></label>
    <label class="field">Token<input type="password" name="token" value="${s ? "••••••••" : ""}" placeholder="github_pat_…" autocomplete="off"></label>
    <p class="small muted" style="margin:0">Fine-grained token with <b>Contents: Read and write</b> on that repo only. It's stored on this device only.</p>
    ${settings.lastError ? `<p class="small" style="color:var(--bad);margin:0">Last problem: ${esc(settings.lastError)}</p>` : ""}
    <div class="dlg-foot">${s ? `<button type="button" class="btn danger left" id="syncOff">Disconnect</button>` : ""}
      <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${s ? "Save & sync" : "Connect & sync"}</button></div></form>`);
  if ($("#syncOff")) $("#syncOff").onclick = async () => { settings.sync = null; await Store.set("settings", settings); $("#dlg").close(); render(); toast("Sync turned off on this device"); };
  form.onsubmit = async e => {
    if (e.submitter?.value !== "save") return;
    const repo = form.repo.value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "");
    const token = form.token.value.includes("•") && s ? s.token : form.token.value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { e.preventDefault(); toast("Enter the repo as owner/name and a token"); return; }
    settings.sync = { repo, token }; await Store.set("settings", settings);
    await doSync(true);
  };
}

// ------------------------------------------------------------------ boot
(async function boot() {
  try {
    S = (await Store.get("state2")) || S;
    settings = { ...settings, ...((await Store.get("settings")) || {}) };   // reuses sync set up in the previous version
  } catch (e) { toast("Couldn't open storage: " + e.message, 8000); }
  render();
  if (settings.sync) doSync();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
})();
