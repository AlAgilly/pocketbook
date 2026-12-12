// Pocketbook
import * as Store from "./store.js";
import * as P from "./parse.js";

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
let dataRev = 0;
const memo = {};
/** cache a calculation until the data changes */
const cached = (key, fn) => (memo[key]?.rev === dataRev ? memo[key].v : (memo[key] = { rev: dataRev, v: fn() }).v);
function save() {
  dataRev++;
  Store.set("state2", S);
  if (settings.sync) { clearTimeout(syncTimer); syncTimer = setTimeout(() => doSync(), 2500); }
}
function touch(a, changes) { S.accounts[a.id] = { ...a, ...changes, updatedAt: Date.now() }; save(); }

async function doSync(manual) {
  if (!settings.sync) return;
  setSyncText("Syncing…");
  try {
    S = await Store.sync(settings.sync, S);
    dataRev++;
    await Store.set("state2", S);
    settings.lastSync = Date.now(); settings.lastError = "";
    await Store.set("settings", settings);
    setSyncText("Synced " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    if (manual) toast("Synced");
    refresh();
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
const views = { overview: el => overviewView(el), transactions: el => transactionsView(el), accounts: accountsView, projection: el => projectionView(el), acct: accountPage };
const titles = { overview: "Overview", transactions: "Transactions", accounts: "Accounts", projection: "Projection", acct: "Account" };
function current() {
  const h = location.hash.slice(1);
  if (h.startsWith("acct/")) { ui.detail = decodeURIComponent(h.slice(5)); return S.accounts[ui.detail] ? "acct" : "accounts"; }
  ui.detail = null;
  return views[h] ? h : "overview";
}
function render() {
  const v = current();
  $$(".nav a[data-view]").forEach(a => a.classList.toggle("active", a.dataset.view === (v === "acct" ? "accounts" : v)));
  document.title = `${v === "acct" ? S.accounts[ui.detail].name : titles[v]} · Pocketbook`;
  views[v]($("#main"));
}
function emptyView(title) { return el => { el.innerHTML = `<h1>${title}</h1><div class="empty">Nothing here yet.</div>`; }; }
window.addEventListener("hashchange", () => { ui.open = null; ui.q = ""; ui.limit = 50; render(); $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); });

// ------------------------------------------------------------------ accounts tab
const ICONS = {
  bank: '<path d="M3 10l9-6 9 6M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18"/>',
  credit: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>',
  invest: '<path d="M4 18l5-5 4 3 7-8M15 8h5v5"/>',
  loan: '<path d="M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5"/>',
  school: '<path d="M4 5h11a3 3 0 013 3v11H7a3 3 0 01-3-3zM4 16a3 3 0 013-3h11"/>',
  tax: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  other: '<path d="M4 7h14a2 2 0 012 2v8a2 2 0 01-2 2H4zM4 7V6a2 2 0 012-2h10M16 13h.01"/>',
};
const icon = (t, cls = "") => `<svg class="ico ${cls}" viewBox="0 0 24 24">${ICONS[t] || ICONS.other}</svg>`;
const GROUPS = [
  { key: "bank", title: "Bank Accounts", types: ["bank"] },
  { key: "credit", title: "Credit Cards", types: ["credit"] },
  { key: "other", title: "Other Accounts", types: ["invest", "loan", "school", "tax", "other"] },
];
const hidden = () => localStorage.getItem("pb-hide") === "1";
const amt = v => hidden() ? "••••" : money(v);

/** the balance an account had on a given day, from its history (null if unknown) */
function balanceOn(a, d) {
  const h = (a.history || []).filter(x => x.d <= d).sort((x, y) => x.d.localeCompare(y.d));
  if (h.length) return h[h.length - 1].v;
  return a.balance != null && a.asOf && a.asOf <= d ? a.balance : null;
}
function setBal(a, v, note) {
  const history = [...(a.history || []).filter(x => x.d !== today()), { d: today(), v, ...(note ? { note } : {}) }];
  touch(a, { balance: v, asOf: today(), balanceSource: "manual", history });
}

function accountsView(el) {
  const list = accounts().filter(a => !a.hidden);
  const known = list.filter(a => a.balance != null);
  const total = known.reduce((s, a) => s + a.balance, 0);
  const owed = known.filter(a => a.balance < 0).reduce((s, a) => s - a.balance, 0);
  // change since a month ago, for accounts whose balance we knew back then
  const cut = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  let then = 0, now = 0, n = 0;
  for (const a of known) { const b = balanceOn(a, cut); if (b != null && a.asOf > cut) { then += b; now += a.balance; n++; } }
  const change = n ? now - then : null;
  const latest = known.reduce((m, a) => (a.asOf > m ? a.asOf : m), "");

  el.innerHTML = `
    <div class="acc-head">
      <div><h1>Accounts</h1><p class="sub">Manage your money in one place.</p></div>
      <button class="plus" id="addAcct" aria-label="Add account">${'<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'}</button>
    </div>
    <section class="hero">
      <div class="hero-l">
        <div class="hero-label">Total Balance <button class="eye" id="eye" aria-label="${hidden() ? "Show" : "Hide"} amounts">${hidden()
          ? '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0112 6c5 0 9 6 9 6a16 16 0 01-3.3 3.8M6.2 7.6C4 9.2 3 12 3 12s4 6 9 6a8.6 8.6 0 004.1-1M9.9 9.9a3 3 0 004.2 4.2"/></svg>'
          : '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'}</button></div>
        <div class="hero-amt num">${known.length ? amt(total) : "—"}</div>
        <div class="hero-foot">${owed ? `after ${amt(owed)} owed on cards, loans &amp; taxes` : "&nbsp;"}</div>
      </div>
      ${change != null && Math.abs(change) >= 0.01 ? `<div class="hero-pill"><svg viewBox="0 0 24 24"><path d="${change >= 0 ? "M3 17l6-6 4 4 8-8M15 7h6v6" : "M3 7l6 6 4-4 8 8M15 17h6v-6"}"/></svg>
          <div><b class="num">${change >= 0 ? "+" : "−"}${hidden() ? "••••" : fmt.format(Math.abs(change))}</b><span>from last month</span></div></div>`
        : latest ? `<div class="hero-pill quiet"><div><b>As of</b><span>${dateText(latest)}</span></div></div>` : ""}
    </section>
    <div class="actions">
      <button class="action" id="aAdd"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>Add Account</span></button>
      <button class="action" id="aFiles"><svg viewBox="0 0 24 24"><path d="M12 15V3m-5 5l5-5 5 5M4 15v4a2 2 0 002 2h12a2 2 0 002-2v-4"/></svg><span>Add Statements</span></button>
      <button class="action" id="aTransfer"><svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg><span>Transfer</span></button>
      <button class="action" id="aUpdate"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg><span>Update Balance</span></button>
      <button class="action" id="aManage"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2.1 2.1m10 10l2.1 2.1M4.9 19.1L7 17m10-10l2.1-2.1"/></svg><span>Manage</span></button>
    </div>
    ${list.length ? GROUPS.map(g => {
      const items = list.filter(a => g.types.includes(a.type));
      if (!items.length) return "";
      const sum = items.filter(a => a.balance != null).reduce((s, a) => s + a.balance, 0);
      const closed = (ui.closed || []).includes(g.key);
      return `<section class="group ${closed ? "closed" : ""}">
        <button class="group-head" data-group="${g.key}" aria-expanded="${!closed}"><span>${g.title}</span>
          <span class="num">${g.key === "credit" ? amt(Math.abs(sum)) : amt(sum)}<svg class="chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></span></button>
        ${closed ? "" : `<div class="rows">${items.map(rowHTML).join("")}</div>`}
      </section>`;
    }).join("") : `<div class="empty"><p><b>No accounts yet.</b></p><p>${settings.sync ? "Sync to load your accounts, or add one." : "Set up sync (Manage) to load your accounts from finance-data, or add one yourself."}</p>
        <div class="row-gap" style="justify-content:center"><button class="btn primary" id="emptySync">${settings.sync ? "Sync now" : "Set up sync"}</button></div></div>`}
    <p class="sync-line muted small"><span class="sync-text"></span></p>`;

  $("#addAcct").onclick = $("#aAdd").onclick = () => openAccount(null);
  $("#aTransfer").onclick = openTransfer;
  $("#aUpdate").onclick = openUpdate;
  $("#aManage").onclick = openManage;
  if ($("#aFiles")) $("#aFiles").onclick = pickStatements;
  $("#eye").onclick = () => { localStorage.setItem("pb-hide", hidden() ? "0" : "1"); render(); };
  if ($("#emptySync")) $("#emptySync").onclick = () => (settings.sync ? doSync(true) : openSync());
  $$("[data-group]", el).forEach(b => b.onclick = () => {
    const c = new Set(ui.closed || []); c.has(b.dataset.group) ? c.delete(b.dataset.group) : c.add(b.dataset.group);
    ui.closed = [...c]; render();
  });
  $$("[data-acct]", el).forEach(r => r.onclick = () => { location.hash = "acct/" + encodeURIComponent(r.dataset.acct); });
  setSyncText(syncStatus());
}
const syncStatus = () => settings.sync ? (settings.lastError ? "Sync problem — open Manage" : settings.lastSync ? "Synced " + new Date(settings.lastSync).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Sync on") : "Sync is off on this device";

function rowHTML(a) {
  const missing = periods(a).filter(p => !a.have?.[p]).length;
  const inst = INST[a.inst] || INST.other;
  const owed = a.balance != null && a.balance < 0 ? -a.balance : 0;
  const limit = a.type === "credit" && a.limit ? a.limit : 0;
  const left = limit ? Math.max(0, limit - owed) : 0;
  const pct = limit ? Math.round((left / limit) * 100) : 0;            // share of the limit still free to spend
  const sub = [digits(a), a.note || [inst.name, a.balance == null ? "balance not set" : `as of ${dateText(a.asOf)}`].join(" · ")].filter(Boolean).join(" · ");
  return `<button class="row" data-acct="${a.id}">
    <span class="row-ico">${icon(a.type)}</span>
    <span class="row-main">
      <span class="row-name">${esc(displayName(a))}${missing ? `<span class="dot" title="${missing} statement${missing > 1 ? "s" : ""} missing"></span>` : ""}</span>
      <span class="row-sub">${limit ? `${a.last4 ? `•••• ${a.last4} · ` : ""}<b class="left-amt">${amt(left)}</b> left to spend of ${amt(limit)}` : esc(sub)}</span>
      ${limit ? `<span class="bar ${pct < 10 ? "low" : pct < 25 ? "mid" : ""}"><span style="width:${pct}%"></span></span>` : ""}
    </span>
    <span class="row-r"><span class="row-amt num ${a.balance < 0 ? "neg" : ""}">${freshDot(a)} ${a.balance == null ? `<span class="muted">—</span>` : a.type === "credit" ? amt(owed) : amt(a.balance)}</span>
      ${limit ? `<span class="muted small">owed · ${pct}% left</span>` : ""}</span>
    <svg class="chev-r" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>
  </button>`;
}

// ------------------------------------------------------------------ account page
/** payee name with "…0973" turned into the matching account's name */
const KEEP_UPPER = /^(TD|PC|CRA|ATM|USD|CAD|HST|GST|ON|BC|QC|NYT|KFC|A&W|YRT|TTC|GO|UP|EFT|ETR|NSF|IKEA|OSAP|BMO|RBC|CIBC|ID|TV|PAD)$/;
/** "SECURITY NATIONAL INSU" → "Security National Insu"; short codes like TD stay as they are */
const nice = s => /[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s*\/(-])([a-z0-9&'.]+)/g, (m, sep, w) => sep + (KEEP_UPPER.test(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
/** payee name with "…0973" turned into the matching account's name */
function payeeLabel(desc, ready, amount) {
  const p = ready ? desc : P.payee(desc, amount);
  return nice(p).replace(/(PC Money Account )?…(\d{4})/, (m, pre, d) => { const a = accounts().find(a => a.last4 === d || a.name.includes(d)); return a ? displayName(a) : m; });
}
/** how fresh a balance is: "fresh" (≤ 7 days), "aging" (≤ 30), "stale" */
const freshness = a => { if (!a.asOf) return "none"; const d = (Date.now() - Date.parse(a.asOf + "T12:00")) / 864e5; return d <= 7 ? "fresh" : d <= 30 ? "aging" : "stale"; };
const freshDot = a => a.balance == null ? "" : `<span class="fresh ${freshness(a)}" title="${{ fresh: "Up to date", aging: "A few weeks old", stale: "Over a month old — update it" }[freshness(a)] || ""}"></span>`;
/** account name without a "(0973)" that just repeats its last 4 digits */
const displayName = a => a.last4 ? a.name.replace(new RegExp("\\s*\\(" + a.last4 + "\\)"), "") : a.name;
const digits = a => a.last4 ? `•••• ${a.last4}` : "";
/** for a generic payment line, the other account the money came from or went to (same amount, opposite way, within 4 days) */
const GENERIC = /^(PRE-AUTHORIZED PAYMENT|PAYMENT - THANK YOU|PAYMENT|PAYMENT RECEIVED|PC FINANCIAL PAYMENT|PAYMENT TO TD CREDIT CARD|TRANSFER (TO|FROM) WEALTHSIMPLE|WS INVESTMENTS|DEPOSIT|EFT)/i;
function counterpart(a, t) {
  if (!GENERIC.test(P.payee(t.desc, t.amount)) && !GENERIC.test(t.desc)) return null;
  for (const o of accounts()) {
    if (o.id === a.id) continue;
    const hit = (o.txns || []).find(x => Math.abs(x.amount + t.amount) < 0.005 && Math.abs((Date.parse(x.date) - Date.parse(t.date)) / 864e5) <= 4);
    if (hit) return o;
  }
  return null;
}
const signedAmt = v => (v > 0 ? "+" : v < 0 ? "−" : "") + (hidden() ? "••••" : fmt.format(Math.abs(v)));

function accountPage(el) {
  const a = S.accounts[ui.detail];
  const inst = INST[a.inst] || INST.other;
  const ps = periods(a), missing = ps.filter(p => !a.have?.[p]);
  const openP = ui.open;
  const url = a.url || inst.url;
  const txns = a.txns || [];
  const lastTx = txns.reduce((m, t) => (t.date > m ? t.date : m), "");
  const hiddenRec = new Set(a.hiddenRec || []);
  const found = cached("rec:" + a.id, () => (txns.length ? P.recurring(txns, { asOf: lastTx }) : [])).map(r => ({ ...r, key: recKey(r) }));
  const rec = [
    ...found.filter(r => !hiddenRec.has(r.key)).map(r => ({ ...r, kind: "found" })),
    ...myRules(a.id).map(r => ({ ...r, kind: "mine" })),
  ].sort((x, y) => x.next.localeCompare(y.next));
  const hiddenCount = found.filter(r => hiddenRec.has(r.key)).length;
  const q = (ui.q || "").trim().toLowerCase();
  const shown = q ? txns.filter(t => (t.desc + " " + payeeLabel(t.desc, false, t.amount) + " " + Math.abs(t.amount).toFixed(2)).toLowerCase().includes(q)) : txns;
  const lim = ui.limit || 50;
  const byMonth = {};
  for (const t of shown.slice(0, lim)) (byMonth[t.date.slice(0, 7)] ||= []).push(t);
  const monthTotals = m => { let i = 0, o = 0; for (const t of shown) if (t.date.startsWith(m)) t.amount > 0 ? (i += t.amount) : (o -= t.amount); return [i, o]; };

  el.innerHTML = `<div class="ap">
    <div class="ap-head">
      <a class="icon-btn back" href="#accounts" aria-label="Back to accounts"><svg class="ico" viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></a>
      <div class="det-title"><span class="row-ico">${icon(a.type)}</span><div><h1>${esc(displayName(a))}</h1><div class="muted small">${TYPES[a.type]?.label || "Account"} · ${esc(inst.name)}${a.last4 ? ` · •••• ${a.last4}` : ""}</div></div></div>
      <button class="btn small ghost" id="dEdit">Edit</button>
    </div>
    <button class="det-bal" id="dBal">
      <span class="muted small">${a.type === "credit" ? "Owed" : "Balance"}</span>
      <span class="num big ${a.balance < 0 && a.type !== "credit" ? "neg" : ""}">${a.balance == null ? "Set balance" : a.type === "credit" ? amt(-a.balance) : amt(a.balance)}</span>
      <span class="muted small">${a.balance == null ? "tap to enter it" : `${freshDot(a)} ${a.balanceSource === "manual" ? "updated " : "from statement, "}${dateText(a.asOf)} · tap to update`}</span>
      ${a.type === "credit" && a.limit && a.balance != null ? (() => { const used = Math.max(0, -a.balance), left = Math.max(0, a.limit - used), pct = Math.min(100, Math.round(used / a.limit * 100));
        return `<span class="bar big used ${pct > 90 ? "low" : pct > 75 ? "mid" : ""}"><span style="width:${Math.max(pct, used ? 1 : 0)}%"></span></span>
          <span class="small"><b>${amt(used)}</b> used of your ${amt(a.limit)} limit (${pct}%) · <b class="left-amt">${amt(left)}</b> left</span>`; })() : ""}
    </button>
    ${(() => { const nx = pairEvents(forecast(30).events.filter(e => e.date >= today() && (e.id === a.id))).slice(0, 3);
      return nx.length ? `<div class="next-strip">${nx.map(e => `<div class="nx"><span class="muted small">${dateText(e.date)}</span><span class="nx-name">${esc(e.pair ? `${displayName(S.accounts[e.from])} → ${displayName(S.accounts[e.to])}` : e.name)}</span><b class="num ${e.amt > 0 && !e.pair ? "pos" : ""}">${e.pair ? "⇄ " + amt(e.amt) : signedAmt(e.amt)}</b></div>`).join("")}</div>` : ""; })()}
    <div class="seg ap-tabs">${[["activity", "Activity"], ["recurring", "Recurring"], ["statements", "Statements"]].map(([k, l]) => `<button data-tab="${k}" class="${(ui.apTab || "activity") === k ? "on" : ""}">${l}</button>`).join("")}</div>

    <section class="group" data-pane="recurring">
      <div class="group-head static"><span>Recurring</span><button class="btn small ghost" id="addRule">＋ Add</button></div>
      <div class="rows">${rec.length ? rec.map(r => {
        if (r.kind === "mine") {
          const v = ruleAmount(r, a.id);
          return `<button class="row rec mine" data-rule="${r.owner}|${r.id}">
            <span class="row-ico ${v > 0 ? "in" : ""}"><svg class="ico" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 01-3 3H3"/></svg></span>
            <span class="row-main"><span class="row-name">${esc(r.name)}</span>
              <span class="row-sub">${FREQ_LABEL[r.freq]} · ${esc(ruleText(r, a.id))} · next ${dateText(r.next)}</span></span>
            <span class="row-r"><span class="row-amt num ${v > 0 ? "pos" : ""}">${v == null ? "—" : (r.amountType !== "fixed" ? "≈ " : "") + signedAmt(v)}</span><span class="muted small">added by you</span></span><svg class="chev-r" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>
          </button>`;
        }
        const late = r.next < today();
        return `<button class="row rec" data-found="${esc(r.key)}">
          <span class="row-ico ${r.amount > 0 ? "in" : ""}"><svg class="ico" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 01-3 3H3"/></svg></span>
          <span class="row-main"><span class="row-name">${esc(payeeLabel(r.name, true))}</span>
            <span class="row-sub">${r.label}${r.variable ? " · amount varies (showing the last one)" : ""} · ${late ? `expected ${dateText(r.next)} — not in your statements yet` : `next ${dateText(r.next)}`}</span></span>
          <span class="row-r"><span class="row-amt num ${r.amount > 0 ? "pos" : ""}">${signedAmt(r.amount)}</span><span class="muted small">found</span></span><svg class="chev-r" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>
        </button>`; }).join("")
        : `<p class="muted small" style="padding:4px 10px 10px;margin:0">${txns.length ? "No repeating payments found yet. Tap ＋ Add to set one up." : "Upload this account's statements to find repeating payments, or tap ＋ Add."}</p>`}
        ${hiddenCount ? `<button class="btn small ghost" id="showHidden" style="margin:4px 6px">Show ${hiddenCount} hidden</button>` : ""}</div>
    </section>

    <section class="group" data-pane="activity">
      <div class="group-head static"><span>Transactions</span><span class="muted small">${txns.length ? `${txns.length} since ${dateText(txns[txns.length - 1].date)}` : ""}</span></div>
      ${txns.length ? `<div class="tx-search"><input type="search" id="txq" placeholder="Search payee or amount" value="${esc(ui.q || "")}" aria-label="Search transactions"></div>` : ""}
      <div class="tx-list">${Object.entries(byMonth).map(([m, list]) => { const [i, o] = monthTotals(m); return `
        <div class="tx-month"><span>${monthText(m, true)}</span><span class="muted small num">${i ? `in ${amt(i)}` : ""}${i && o ? " · " : ""}${o ? `out ${amt(o)}` : ""}</span></div>
        ${list.map(t => { const other = counterpart(a, t); const name = other ? `Transfer ${t.amount > 0 ? "from" : "to"} ${displayName(other)}` : payeeLabel(t.desc, false, t.amount); return `<div class="tx">
          <span class="tx-date num">${new Date(t.date + "T12:00").toLocaleDateString("en-CA", { month: "short", day: "numeric" })}</span>
          <span class="tx-main"><span class="tx-name">${esc(name)}</span>${name.toUpperCase() !== t.desc.toUpperCase() ? `<span class="tx-raw">${esc(t.desc)}</span>` : ""}</span>
          <span class="tx-amt num ${t.amount > 0 ? "pos" : ""}">${signedAmt(t.amount)}</span></div>`; }).join("")}`; }).join("")
        || (txns.length ? `<p class="muted small" style="padding:0 14px">Nothing matches.</p>` : "")}
        ${shown.length > lim ? `<div style="text-align:center;padding:10px"><button class="btn small" id="more">Show ${Math.min(50, shown.length - lim)} more (${shown.length - lim} left)</button></div>` : ""}</div>
    </section>

    <details class="group stmt-box" data-pane="statements" open>
      <summary class="group-head"><span>Statements</span><span class="muted small">${ps.length ? (missing.length ? `${missing.length} of ${ps.length} missing` : "all saved") : "none expected yet"}</span></summary>
      <div class="det-sec" style="padding:0 14px 14px">
      <div class="chips">${ps.slice().reverse().map(p => `<button class="chip ${a.have?.[p] ? "have" : "miss"} ${openP === p ? "on" : ""}" data-chip="${p}">${a.have?.[p] ? (filesFor(a, p).length ? "📄" : "✓") : "⬇"} ${esc(periodText(a, p))}</button>`).join("")}</div>
      ${openP ? `<div class="chip-panel">${a.have?.[openP]
        ? (() => { const fs = filesFor(a, openP); return `<div class="small"><b>${esc(periodText(a, openP))}</b> is saved.</div>
            ${fs.length ? `<div class="file-list">${fs.map(f => `<button class="file" data-view="${f.id}"><span class="file-ico">${f.kind === "pdf" ? "PDF" : f.kind === "csv" ? "CSV" : "FILE"}</span><span><b>View statement</b><br><span class="muted small">${esc(f.name)}</span></span></button>`).join("")}</div>`
              : `<p class="muted small" style="margin:0">No file stored for it yet — add one to open it here.</p>`}
            <div class="row-gap"><label class="btn small">⬆ ${fs.length ? "Add another file" : "Add the file"}<input type="file" hidden accept=".pdf,.csv,.png,.jpg,.jpeg,application/pdf,text/csv,image/*" data-upload></label>
              <button class="btn small ghost" data-mark="0">Mark as missing</button></div>`; })()
        : `<div class="small"><b>${esc(periodText(a, openP))}</b> — how to get it:</div>
           <ol class="steps small">${inst.steps(a, openP).map(x => `<li>${x}</li>`).join("")}</ol>
           <div class="row-gap">${(inst.links && !a.url ? inst.links : url ? [{ label: inst.name, url }] : []).map(l => `<button class="btn small primary" data-go="${esc(l.url)}">Open ${esc(l.label)} ↗</button>`).join("")}
             <label class="btn small">⬆ Upload it<input type="file" hidden accept=".pdf,.csv,.png,.jpg,.jpeg,application/pdf,text/csv,image/*" data-upload></label>
             <button class="btn small ghost" data-mark="1">✓ Saved elsewhere</button></div>
           ${!a.url && url ? `<p class="muted small" style="margin:0">Tip: once you're signed in and on the download page, paste its address into <b>Edit › Statement page</b> to jump straight there next time.</p>` : ""}`}</div>` : ""}
      </div>
    </details>
  </div>`;
  $("#dEdit").onclick = () => openAccount(a);
  $("#addRule").onclick = () => openRule(a.id, null);
  $$("[data-rule]", el).forEach(b => b.onclick = () => { ui.histAll = false; const [owner, id] = b.dataset.rule.split("|"); openRule(owner, S.accounts[owner].rules[id]); });
  $$("[data-found]", el).forEach(b => b.onclick = () => { ui.histAll = false; openFound(a, found.find(r => r.key === b.dataset.found)); });
  if ($("#showHidden")) $("#showHidden").onclick = () => { touch(a, { hiddenRec: [] }); refresh(); toast("Hidden payments are back"); };
  $("#dBal").onclick = () => setBalance(a);
  const tab = openP ? "statements" : (ui.apTab || "activity");
  $$("[data-pane]", el).forEach(x => (x.hidden = x.dataset.pane !== tab));
  $$("[data-tab]", el).forEach(b => b.onclick = () => { ui.apTab = b.dataset.tab; ui.open = null; accountPage(el); });
  if ($("#txq")) $("#txq").oninput = e => { ui.q = e.target.value; ui.limit = 50; const pos = e.target.selectionStart; accountPage(el); const n = $("#txq"); n.focus(); n.setSelectionRange(pos, pos); };
  if ($("#more")) $("#more").onclick = () => { ui.limit = lim + 50; accountPage(el); };
  $$("[data-chip]", el).forEach(b => b.onclick = () => { ui.open = ui.open === b.dataset.chip ? null : b.dataset.chip; accountPage(el); });
  $$("[data-go]", el).forEach(b => b.onclick = () => window.open(b.dataset.go, "_blank", "noopener"));
  $$("[data-view]", el).forEach(b => b.onclick = () => viewFile(a, b.dataset.view, openP));
  $$("[data-upload]", el).forEach(inp => inp.onchange = () => { if (inp.files[0]) uploadStatement(a, openP, inp.files[0]); });
  $$("[data-mark]", el).forEach(b => b.onclick = () => {
    const have = { ...(a.have || {}) };
    if (b.dataset.mark === "1") have[openP] = true; else delete have[openP];
    touch(a, { have }); toast(b.dataset.mark === "1" ? `${periodText(a, openP)} marked as saved` : `${periodText(a, openP)} marked as missing`);
    ui.open = null; refresh();
  });
}
function refresh() { render(); }

// ------------------------------------------------------------------ recurring items you set up
const FREQ_LABEL = { weekly: "Weekly", biweekly: "Every 2 weeks", monthly: "Monthly", quarterly: "Every 3 months", yearly: "Yearly", once: "One time" };
const PER_YEAR = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1, once: 1 };
const recKey = r => [(r.amount < 0 ? "-" : "+"), r.name, r.freq].join("|");
const stepDate = (d, freq) => {
  const x = new Date(d + "T12:00");
  if (freq === "weekly") x.setDate(x.getDate() + 7);
  else if (freq === "biweekly") x.setDate(x.getDate() + 14);
  else { const day = x.getDate(), m = { monthly: 1, quarterly: 3, yearly: 12 }[freq] || 1; x.setDate(1); x.setMonth(x.getMonth() + m); x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); }
  return x.toISOString().slice(0, 10);
};
/** the next date on or after today */
const nextDue = r => { let d = r.start; if (r.freq === "once") return d; for (let i = 0; i < 600 && d < today(); i++) d = stepDate(d, r.freq); return d; };

/** rules that touch this account: its own, plus transfers other accounts send to it */
function myRules(id) {
  const out = [];
  for (const acc of accounts()) for (const r of Object.values(acc.rules || {})) {
    if (r.deleted) continue;
    if (acc.id === id || r.toAccount === id) { if (r.freq === "once" && r.start < today()) continue; out.push({ ...r, owner: acc.id, next: nextDue(r) }); }
  }
  return out;
}
/** what the rule comes to today, signed for the account we're looking at (null if its base balance isn't known) */
function ruleAmount(r, viewId) {
  let v;
  if (r.amountType === "minpay") return minPayment(r, viewId);
  if (r.amountType === "fixed") v = r.amount;
  else {
    const base = S.accounts[r.of || r.owner];
    if (!base || base.balance == null) return null;
    const bal = Math.abs(base.balance);
    v = r.amountType === "percent" ? bal * r.pct / 100 : bal * r.pct / 100 / PER_YEAR[r.freq];
  }
  if (r.min) v = Math.max(v, r.min);
  if (r.max) v = Math.min(v, r.max);
  if (r.amountType !== "fixed" && r.capBalance) { const base = S.accounts[r.of || r.owner]; if (base?.balance != null) v = Math.min(v, Math.abs(base.balance)); }
  v = Math.round(v * 100) / 100;
  if (r.dir === "in") return v;
  if (r.dir === "transfer") return viewId === r.toAccount ? v : -v;
  return -v;
}
/** this month's interest on an account, from its own interest rule (0 if it has none) */
function interestOf(id) {
  const acc = S.accounts[id];
  const ir = Object.values(acc?.rules || {}).find(x => !x.deleted && x.amountType === "rate" && x.dir === "out");
  if (!ir || acc.balance == null) return 0;
  return Math.abs(acc.balance) * ir.pct / 100 / PER_YEAR[ir.freq];
}
/** card minimum payment: the bigger of a % of the balance, or interest + a fixed amount, never below a floor, never above the balance */
function minPayment(r, viewId) {
  const base = S.accounts[r.of];
  if (!base || base.balance == null) return null;
  const bal = Math.max(0, -base.balance);
  let v = Math.max(bal * (r.pct || 0) / 100, (r.plusInterest ? interestOf(r.of) : 0) + (r.plusFixed || 0), r.min || 0);
  v = Math.round(Math.min(v, bal) * 100) / 100;
  if (r.dir === "in") return v;
  if (r.dir === "transfer") return viewId === r.toAccount ? v : -v;
  return -v;
}
function ruleText(r, viewId) {
  if (r.amountType === "minpay") {
    const parts = [r.pct ? `${r.pct}% of the balance` : "", r.plusInterest || r.plusFixed ? `${r.plusInterest ? "interest" : ""}${r.plusInterest && r.plusFixed ? " + " : ""}${r.plusFixed ? money(r.plusFixed) : ""}` : ""].filter(Boolean);
    const tr = r.dir === "transfer" ? (viewId === r.toAccount ? ` · from ${S.accounts[r.owner]?.name}` : ` · to ${S.accounts[r.toAccount]?.name}`) : "";
    return `minimum payment: ${parts.join(" or ")}${r.min ? `, at least ${money(r.min)}` : ""}${tr}`;
  }
  const ofName = id => id === viewId ? "this account" : (S.accounts[id]?.name || "another account");
  const base = r.amountType === "fixed" ? "fixed amount"
    : r.amountType === "percent" ? `${r.pct}% of ${ofName(r.of || r.owner)}'s balance`
    : `${r.pct}% a year on ${ofName(r.of || r.owner)}'s balance`;
  const lim = [r.min ? `at least ${money(r.min)}` : "", r.max ? `at most ${money(r.max)}` : ""].filter(Boolean).join(", ");
  const tr = r.dir === "transfer" ? (viewId === r.toAccount ? ` · from ${S.accounts[r.owner]?.name}` : ` · to ${S.accounts[r.toAccount]?.name}`) : "";
  return base + (lim ? ` (${lim})` : "") + tr;
}

function openRule(ownerId, r, preset) {
  const isNew = !r;
  r = r ? { ...r } : { id: "r" + Date.now().toString(36), name: "", dir: "out", amountType: "fixed", amount: null, pct: null, of: ownerId, min: null, max: null, freq: "monthly", start: today(), toAccount: "", ...(preset || {}) };
  const list = accounts().filter(x => !x.hidden);
  const opts = (sel, skip) => list.filter(x => x.id !== skip).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.name)}</option>`).join("");
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>${isNew ? "Add recurring payment" : "Recurring payment"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <label class="field">Name<input type="text" name="name" value="${esc(r.name)}" required placeholder="e.g. Rent, Credit card payment, Interest"></label>
    <div class="seg" id="rDir">${[["out", "Money out"], ["in", "Money in"], ["transfer", "Transfer"]].map(([k, l]) => `<button type="button" data-v="${k}" class="${r.dir === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <label class="field" id="rToWrap">To account<select name="toAccount">${opts(r.toAccount || list.find(x => x.id !== ownerId)?.id, ownerId)}</select></label>
    <div class="seg" id="rType">${[["fixed", "Fixed amount"], ["percent", "% of a balance"], ["rate", "Interest rate"], ["minpay", "Card minimum"]].map(([k, l]) => `<button type="button" data-v="${k}" class="${r.amountType === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <label class="field" id="rAmtWrap">Amount<input type="number" step="0.01" min="0" name="amount" value="${r.amount ?? ""}" inputmode="decimal"></label>
    <div class="two" id="rPctWrap">
      <label class="field"><span id="rPctLab">Percent</span><input type="number" step="0.001" min="0" name="pct" value="${r.pct ?? ""}" inputmode="decimal"></label>
      <label class="field">Of the balance of<select name="of">${opts(r.of || ownerId)}</select></label>
    </div>
    <div class="two" id="rLimWrap">
      <label class="field">At least (optional)<input type="number" step="0.01" min="0" name="min" value="${r.min ?? ""}" inputmode="decimal"></label>
      <label class="field">At most (optional)<input type="number" step="0.01" min="0" name="max" value="${r.max ?? ""}" inputmode="decimal"></label>
    </div>
    <div id="rMinWrap" class="stack-fields">
      <label class="field">Card<select name="mpOf">${opts(r.of && S.accounts[r.of]?.type === "credit" ? r.of : (r.toAccount || list.find(x => x.type === "credit")?.id))}</select></label>
      <div class="two">
        <label class="field">% of the balance<input type="number" step="0.01" min="0" name="mpPct" value="${r.amountType === "minpay" ? r.pct ?? "" : ""}" inputmode="decimal" placeholder="e.g. 2.2"></label>
        <label class="field">Or interest plus ($)<input type="number" step="0.01" min="0" name="mpPlus" value="${r.plusFixed ?? ""}" inputmode="decimal" placeholder="e.g. 10"></label>
      </div>
      <div class="two">
        <label class="field">Never less than ($)<input type="number" step="0.01" min="0" name="mpMin" value="${r.amountType === "minpay" ? r.min ?? "" : ""}" inputmode="decimal" placeholder="e.g. 10"></label>
        <label class="check small" style="align-self:end;padding-bottom:8px"><input type="checkbox" name="mpInt" ${r.plusInterest !== false ? "checked" : ""}> Include this month's interest</label>
      </div>
      <p class="muted small" style="margin:0">Whichever is bigger, but never more than the card's balance. Interest comes from the card's own interest-rate item.</p>
    </div>
    <label class="check small" id="rCapWrap"><input type="checkbox" name="cap" ${r.capBalance ? "checked" : ""}> Never more than the balance itself (e.g. a card payment)</label>
    <div class="two">
      <label class="field">How often<select name="freq">${Object.entries(FREQ_LABEL).map(([k, l]) => `<option value="${k}" ${k === r.freq ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="field"><span id="rDateLab">Next date</span><input type="date" name="start" value="${esc(r.start ? nextDue(r) : today())}" required></label>
    </div>
    <div class="preview small" id="rPrev"></div>
    ${isNew && !preset?.match ? "" : `<details class="det-sec" ${ui.histAll ? "open" : ""}><summary class="small"><b>Past payments</b></summary>${historyHTML(ruleHistory({ ...r, owner: ownerId }))}</details>`}
    <div class="dlg-foot">${isNew ? "" : `<button type="button" class="btn danger left" id="rDel">Remove</button>`}
      <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${isNew ? "Add" : "Save"}</button></div></form>`);
  let dir = r.dir, type = r.amountType;
  const read = () => type === "minpay"
    ? ({ ...r, owner: ownerId, name: form.name.value.trim(), dir, amountType: type, of: form.mpOf.value, pct: parseFloat(form.mpPct.value) || 0, plusFixed: parseFloat(form.mpPlus.value) || 0,
         min: parseFloat(form.mpMin.value) || null, plusInterest: form.mpInt.checked, max: null, capBalance: true, freq: form.freq.value, start: form.start.value,
         toAccount: dir === "transfer" ? form.toAccount.value : "" })
    : ({ ...r, owner: ownerId, name: form.name.value.trim(), dir, amountType: type, amount: parseFloat(form.amount.value) || 0, pct: parseFloat(form.pct.value) || 0,
    of: form.of.value, min: parseFloat(form.min.value) || null, max: parseFloat(form.max.value) || null, capBalance: form.cap.checked, freq: form.freq.value, start: form.start.value,
    toAccount: dir === "transfer" ? form.toAccount.value : "" });
  const update = () => {
    $$("#rDir button").forEach(b => b.classList.toggle("on", b.dataset.v === dir));
    $$("#rType button").forEach(b => b.classList.toggle("on", b.dataset.v === type));
    $("#rToWrap").hidden = dir !== "transfer";
    $("#rAmtWrap").hidden = type !== "fixed";
    $("#rPctWrap").hidden = $("#rLimWrap").hidden = $("#rCapWrap").hidden = type === "fixed" || type === "minpay";
    $("#rMinWrap").hidden = type !== "minpay";
    $("#rPctLab").textContent = type === "rate" ? "Rate per year (%)" : "Percent (%)";
    $("#rDateLab").textContent = form.freq.value === "once" ? "Date" : "Next date";
    const x = read(), v = ruleAmount(x, ownerId);
    $("#rPrev").innerHTML = v == null ? `<span class="muted">Set a balance on ${esc(S.accounts[x.of]?.name || "that account")} to see the amount.</span>`
      : `Comes to <b class="num">${signedAmt(v)}</b>${type !== "fixed" ? ` with today's balance — it's recalculated whenever the balance changes` : ""}.`;
  };
  bindHistAll(() => openRule(ownerId, isNew ? null : S.accounts[ownerId].rules[r.id], preset));
  $$("#rDir button").forEach(b => b.onclick = () => { dir = b.dataset.v; update(); });
  $$("#rType button").forEach(b => b.onclick = () => { type = b.dataset.v; update(); });
  form.oninput = update; form.onchange = update; update();
  if ($("#rDel")) $("#rDel").onclick = () => {
    const owner = S.accounts[ownerId];
    touch(owner, { rules: { ...(owner.rules || {}), [r.id]: { ...r, deleted: true } } });
    $("#dlg").close(); refresh(); toast("Removed");
  };
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const x = read();
    if (!x.name || (type === "fixed" ? !x.amount : type === "minpay" ? !(x.pct || x.plusFixed || x.min || x.plusInterest) : !x.pct)) { e.preventDefault(); toast(type === "fixed" ? "Add a name and an amount" : type === "minpay" ? "Add a name and how the minimum is worked out" : "Add a name and a percent"); return; }
    const { owner, next, kind, ...clean } = x;
    const acc = S.accounts[ownerId];
    touch(acc, { rules: { ...(acc.rules || {}), [r.id]: clean } });
    if (preset?._hideKey) { const a2 = S.accounts[ownerId]; touch(a2, { hiddenRec: [...new Set([...(a2.hiddenRec || []), preset._hideKey])] }); }
    refresh(); toast(isNew ? "Added" : "Saved");
  };
}

/** past payments as a summary + list (newest first) */
function historyHTML(list) {
  if (!list.length) return `<p class="muted small" style="margin:0">No past payments matched in this account's statements yet.</p>`;
  const total = list.reduce((x, t) => x + t.amount, 0);
  const amts = list.map(t => Math.abs(t.amount));
  const lo = Math.min(...amts), hi = Math.max(...amts);
  const shown = ui.histAll ? list : list.slice(0, 12);
  return `<div class="hist-sum small">
      <div><span class="muted">Payments</span><b>${list.length}</b></div>
      <div><span class="muted">Total</span><b class="num">${signedAmt(total)}</b></div>
      <div><span class="muted">Average</span><b class="num">${signedAmt(total / list.length)}</b></div>
      <div><span class="muted">Range</span><b class="num">${lo === hi ? amt(lo) : `${amt(lo)} – ${amt(hi)}`}</b></div>
    </div>
    <div class="hist-list">${shown.map(t => `<div class="tx"><span class="tx-date num">${dateText(t.date)}</span>
      <span class="tx-main"><span class="tx-raw" style="font-size:13px">${esc(t.desc)}</span></span><span class="tx-amt num ${t.amount > 0 ? "pos" : ""}">${signedAmt(t.amount)}</span></div>`).join("")}</div>
    ${list.length > shown.length ? `<button type="button" class="btn small ghost" id="histAll">Show all ${list.length}</button>` : ""}`;
}
function bindHistAll(redraw) { const b = $("#histAll"); if (b) b.onclick = () => { ui.histAll = true; redraw(); }; }
/** past lines in an account that belong to a recurring item you set up */
function ruleHistory(r) {
  const acc = S.accounts[r.owner];
  const key = r.match || P.matchRoot((r.name || "").toUpperCase());
  if (!acc || !key) return [];
  const sign = r.dir === "in" ? 1 : -1;
  return (acc.txns || []).filter(t => Math.sign(t.amount) === sign && P.matchRoot(t.desc) === key);
}

/** a payment the app found by itself: turn it into your own (editable) one, or hide it */
function openFound(a, f) {
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>${esc(payeeLabel(f.name, true))}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <p class="small muted" style="margin:0">${f.label} · next ${dateText(f.next)}${f.variable ? " · amount varies" : ""}</p>
    <div class="det-sec"><b class="small">Past payments</b>${historyHTML(f.history || [])}</div>
    <div class="stack-btns">
      <button type="button" class="btn" id="fEdit">Edit it — change the amount, make it a percentage, set the date</button>
      <button type="button" class="btn danger" id="fHide">Not recurring — hide it</button>
    </div>
    <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Close</button></div></form>`);
  bindHistAll(() => openFound(a, f));
  $("#fHide").onclick = () => { touch(a, { hiddenRec: [...new Set([...(a.hiddenRec || []), f.key])] }); $("#dlg").close(); refresh(); toast("Hidden — tap “Show hidden” to bring it back"); };
  $("#fEdit").onclick = () => openRule(a.id, null, {
    name: payeeLabel(f.name, true), dir: f.amount > 0 ? "in" : "out", amountType: "fixed", amount: Math.abs(f.amount),
    freq: f.freq, start: f.next < today() ? nextDue({ start: f.next, freq: f.freq }) : f.next, match: f.match, _hideKey: f.key });
}

// ------------------------------------------------------------------ quick actions
function openTransfer() {
  const list = accounts().filter(a => !a.hidden);
  if (list.length < 2) return toast("Add at least two accounts first");
  const opts = sel => list.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>Transfer</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <p class="muted small" style="margin:0">Record money you moved between your accounts — both balances update.</p>
    <label class="field">From<select name="from">${opts(list[0].id)}</select></label>
    <label class="field">To<select name="to">${opts(list[1].id)}</select></label>
    <label class="field">Amount<input type="number" name="amount" step="0.01" min="0.01" required inputmode="decimal"></label>
    <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Transfer</button></div></form>`);
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const from = S.accounts[form.from.value], to = S.accounts[form.to.value], n = Math.abs(parseFloat(form.amount.value));
    if (from.id === to.id || !n) { e.preventDefault(); toast("Pick two different accounts and an amount"); return; }
    if (from.balance == null || to.balance == null) { e.preventDefault(); toast("Both accounts need a balance first"); return; }
    setBal(from, Math.round((from.balance - n) * 100) / 100, `transfer to ${to.name}`);
    setBal(S.accounts[to.id], Math.round((to.balance + n) * 100) / 100, `transfer from ${from.name}`);
    refresh(); toast(`Moved ${money(n)}`);
  };
}
function openUpdate() {
  const list = accounts().filter(a => !a.hidden);
  if (!list.length) return toast("Add an account first");
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>Update balance</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <label class="field">Account<select name="acct">${list.map(a => `<option value="${a.id}">${esc(a.name)}${a.balance == null ? " (not set)" : ""}</option>`).join("")}</select></label>
    <label class="field"><span id="uLab">Balance</span><input type="number" name="amount" step="0.01" required inputmode="decimal"></label>
    <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div></form>`);
  const fill = () => { const a = S.accounts[form.acct.value]; const owed = TYPES[a.type]?.owed; $("#uLab").textContent = owed ? "Amount owed" : "Balance"; form.amount.value = a.balance == null ? "" : Math.abs(a.balance).toFixed(2); };
  form.acct.onchange = fill; fill();
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const a = S.accounts[form.acct.value], n = parseFloat(form.amount.value);
    if (isNaN(n)) { e.preventDefault(); return; }
    setBal(a, TYPES[a.type]?.owed ? -Math.abs(n) : n); refresh(); toast("Balance updated");
  };
}
function openManage() {
  const list = accounts();
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>Manage</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <div class="manage">${list.map(a => `<div class="m-row"><span class="row-ico">${icon(a.type)}</span><span class="m-name">${esc(a.name)}<br><span class="muted small">${TYPES[a.type]?.label}${a.hidden ? " · hidden" : ""}</span></span>
      <button type="button" class="btn small ghost" data-hide="${a.id}">${a.hidden ? "Show" : "Hide"}</button><button type="button" class="btn small" data-medit="${a.id}">Edit</button></div>`).join("")}</div>
    ${canWatch ? `<div class="m-sync"><div><b>Statements folder</b><div class="muted small">${settings.folderName ? `Watching “${esc(settings.folderName)}” — new statements are added when you open the app${settings.folderScan ? ` · checked ${new Date(settings.folderScan).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}` : "Pick the folder you save statements to; new ones are added automatically when you open Pocketbook on this computer."}</div></div>
      <div class="row-gap">${settings.folderName ? `<button type="button" class="btn small" id="mScan">Check now</button>` : ""}<button type="button" class="btn small ghost" id="mFolder">${settings.folderName ? "Change" : "Choose folder"}</button></div></div>` : ""}
    <div class="m-sync"><div><b>PIN lock</b><div class="muted small">${settings.pin ? "On for this device" : "Off"}</div></div><div class="row-gap"><button type="button" class="btn small ghost" id="mPin">${settings.pin ? "Change" : "Turn on"}</button></div></div>
    <div class="m-sync"><div><b>Sync between devices</b><div class="muted small">${esc(syncStatus())}${settings.sync ? ` · ${esc(settings.sync.repo)}` : ""}</div></div>
      <div class="row-gap">${settings.sync ? `<button type="button" class="btn small" id="mSyncNow">Sync now</button>` : ""}<button type="button" class="btn small ghost" id="mSync">${settings.sync ? "Settings" : "Set up"}</button></div></div>
    <div class="dlg-foot"><button class="btn primary" value="cancel" formnovalidate>Done</button></div></form>`);
  $$("[data-hide]", form).forEach(b => b.onclick = () => { const a = S.accounts[b.dataset.hide]; touch(a, { hidden: !a.hidden }); refresh(); openManage(); });
  $$("[data-medit]", form).forEach(b => b.onclick = () => openAccount(S.accounts[b.dataset.medit]));
  if ($("#mSyncNow")) $("#mSyncNow").onclick = () => { $("#dlg").close(); doSync(true); };
  $("#mSync").onclick = openSync;
  $("#mPin").onclick = openPin;
  if ($("#mFolder")) $("#mFolder").onclick = () => { $("#dlg").close(); chooseFolder(); };
  if ($("#mScan")) $("#mScan").onclick = () => { $("#dlg").close(); scanFolder(true); };
}

// ------------------------------------------------------------------ statement files
/** first and last day a period covers */
function periodRange(a, p) {
  if (/^\d{4}$/.test(p)) return a.inst === "osap" ? [`${p}-08-01`, `${+p + 1}-07-31`] : [`${p}-01-01`, `${p}-12-31`];
  const [y, m] = p.split("-").map(Number);
  return [`${p}-01`, `${p}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`];
}
/** files that cover a period, best match first (a statement ending in that month beats one that only overlaps it) */
function filesFor(a, p) {
  const [from, to] = periodRange(a, p);
  return Object.entries(a.files || {}).map(([id, f]) => ({ id, ...f }))
    .filter(f => !f.deleted && f.from <= to && f.to >= from)
    .sort((x, y) => ((y.to >= from && y.to <= to) - (x.to >= from && x.to <= to)) || (x.to.localeCompare(y.to)));
}

function readCSV(text) {
  text = text.replace(/^﻿/, "");
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
function isoDate(v) {
  v = String(v || "").trim(); let m;
  if ((m = v.match(/^(\d{4})-(\d{2})-(\d{2})/))) return m.slice(1).join("-");
  if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}
/** header (if any), rows, and which column holds the date */
function csvInfo(text) {
  const rows = readCSV(text);
  const dateCol = r => r.findIndex(c => isoDate(c));
  const first = rows.findIndex(r => dateCol(r) >= 0);
  const header = first > 0 ? rows[first - 1] : null;
  const body = rows.slice(Math.max(first, 0)).filter(r => dateCol(r) >= 0);
  const dc = body.length ? dateCol(body[0]) : -1;
  const dates = body.map(r => isoDate(r[dc])).filter(Boolean).sort();
  return { header, body, dc, from: dates[0], to: dates[dates.length - 1] };
}
const slug = s => String(s).toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "statement";

async function uploadStatement(a, p, file, pre = {}) {
  const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || "";
  const kind = pre.kind || (ext === "pdf" ? "pdf" : ext === "csv" ? "csv" : /^(png|jpe?g)$/.test(ext) ? "image" : "other");
  let [from, to] = p ? periodRange(a, p) : [today(), today()];
  const buf = pre.buf || await file.arrayBuffer();
  if (kind === "csv") { const info = csvInfo(new TextDecoder().decode(buf)); if (info.from) { from = info.from; to = info.to; } }
  const fid = "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  if (!pre.quiet) toast("Uploading…", 60000);
  try {
    // read the statement itself: its real dates, balance and transactions
    let parsed = pre.parsed || null;
    if (!parsed) try { parsed = await readStatement(kind, buf, file.name); } catch (e) { console.warn(e); }
    if (parsed?.from) { from = parsed.from; to = parsed.to; }
    const path = `statements/${a.id}/${from}_${to}_${slug(file.name)}${ext ? "." + ext : ""}`;
    await Store.putFile(settings.sync, path, buf);
    const have = { ...(a.have || {}) };
    if (p) have[p] = true;
    for (const q of periods(a)) { const [qf, qt] = periodRange(a, q); if (from <= qf && to >= qt) have[q] = true; }   // a download covering whole months ticks them all
    if (parsed?.kind === "pcf" || parsed?.kind === "td-visa") have[to.slice(0, 7)] = true;                            // card statements count for the month they end in
    const ch = { have, files: { ...(a.files || {}), [fid]: { name: file.name, path, from, to, kind, size: buf.byteLength, at: Date.now() } } };
    if (parsed) {
      if (parsed.kind === "ws") {
        // one Wealthsimple file has every account in it: give each account its own lines
        const mine = (acc, r) => (acc.wsId && r.wsAccount === acc.wsId) || (acc.wsNumber && r.wsAccount === acc.wsNumber) || (r.wsName && acc.name.replace(/^Wealthsimple\s+/, "").includes(r.wsName.replace(/^Wealthsimple\s+/, "")));
        for (const other of accounts()) if (other.id !== a.id && other.inst === "ws") { const rows = parsed.rows.filter(r => mine(other, r)); if (rows.length) touch(other, { txns: mergeTxns(other, rows, false, fid, parsed) }); }
        if (a.wsId || a.wsNumber) parsed.rows = parsed.rows.filter(r => mine(a, r));
      }
      ch.txns = mergeTxns({ ...a, files: ch.files }, parsed.rows, kind === "pdf", fid, parsed);
      if (parsed.balance != null && (!a.asOf || parsed.to >= a.asOf)) {
        Object.assign(ch, { balance: parsed.balance, asOf: parsed.to, balanceSource: "statement", history: [...(a.history || []).filter(h => h.d !== parsed.to), { d: parsed.to, v: parsed.balance, note: "statement" }] });
      }
      if (parsed.limit && a.type === "credit") ch.limit = parsed.limit;
    }
    touch(S.accounts[a.id] || a, ch);
    if (pre.quiet) return;
    toast(settings.sync ? "Uploaded — it's on all your devices" : "Saved on this device (turn on sync to see it everywhere)", 5000);
    refresh();
  } catch (e) { if (pre.quiet) throw e; toast(e.message, 7000); }
}

/** text items of a PDF, or the text of a CSV, run through the statement readers */
async function readStatement(kind, buf, name) {
  if (kind === "csv") return P.parseStatement({ name, text: new TextDecoder().decode(buf) });
  if (kind !== "pdf") return null;
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
  const items = [];
  for (let n = 1; n <= doc.numPages; n++) for (const it of (await (await doc.getPage(n)).getTextContent()).items) if (it.str.trim()) items.push({ page: n, x: it.transform[4], y: it.transform[5], s: it.str });
  return P.parseStatement({ name, items });
}
/** add a statement's lines to an account without doubling up on what other statements already gave */
function mergeTxns(a, rows, isPdf, fid, parsed) {
  const start = (a.start && a.start.length === 7 ? a.start + "-01" : "2026-01-01");
  const clean = rows.filter(r => r.date >= start).map(r => ({ date: r.date, desc: r.desc, amount: r.amount, src: fid }));
  let cur = (a.txns || []).slice();
  const isPdfSrc = id => a.files?.[id]?.kind === "pdf";
  if (isPdf && parsed?.from) {
    // a PDF statement is the final word for its dates: drop CSV lines for those days, and any earlier copy of this same period
    cur = cur.filter(t => !(t.date >= parsed.from && t.date <= parsed.to && (!isPdfSrc(t.src) || a.files?.[t.src]?.from === parsed.from)));
    cur.push(...clean);
  } else {
    // a download is complete for the dates it covers, so it replaces older downloaded lines for those days
    const pdfRanges = Object.values(a.files || {}).filter(f => f.kind === "pdf");
    if (parsed?.from) cur = cur.filter(t => isPdfSrc(t.src) || t.date < parsed.from || t.date > parsed.to);
    for (const r of clean) if (!pdfRanges.some(f => r.date >= f.from && r.date <= f.to)) cur.push(r);
  }
  return cur.sort((x, y) => y.date.localeCompare(x.date));
}

let pdfjsLoad;
const loadPdfjs = () => (pdfjsLoad ||= import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs").then(m => {
  m.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs"; return m; }));

async function viewFile(a, fid, p) {
  const f = a.files[fid];
  const d = $("#dlg");
  d.classList.add("viewer");
  d.innerHTML = `<div class="viewer-head"><div><b>${esc(a.name)}</b> · ${esc(periodText(a, p))}<div class="muted small">${esc(f.name)}</div></div>
      <div class="row-gap"><a class="btn small" id="vDl" hidden>Download</a><button class="icon-btn" id="vClose" aria-label="Close">✕</button></div></div>
    <div class="viewer-body" id="vBody"><p class="muted">Loading…</p></div>`;
  d.onclose = () => { d.classList.remove("viewer"); if (d.dataset.url) URL.revokeObjectURL(d.dataset.url); };
  $("#vClose").onclick = () => d.close();
  d.showModal();
  try {
    const buf = await Store.getFile(settings.sync, f.path);
    const type = f.kind === "pdf" ? "application/pdf" : f.kind === "csv" ? "text/csv" : f.kind === "image" ? "image/" + (f.name.match(/\.(\w+)$/)?.[1] || "png") : "application/octet-stream";
    const url = URL.createObjectURL(new Blob([buf], { type }));
    d.dataset.url = url;
    Object.assign($("#vDl"), { href: url, download: f.name, hidden: false });
    const body = $("#vBody");
    if (f.kind === "csv") {
      const info = csvInfo(new TextDecoder().decode(buf));
      const [from, to] = periodRange(a, p);
      const rows = info.body.filter(r => { const x = isoDate(r[info.dc]); return x >= from && x <= to; }).sort((x, y) => isoDate(x[info.dc]).localeCompare(isoDate(y[info.dc])));
      const cols = info.header || (info.body[0]?.length === 5 ? ["Date", "Description", "Money out", "Money in", "Balance"] : null);
      body.innerHTML = `<p class="muted small">${rows.length} line${rows.length === 1 ? "" : "s"} in ${esc(periodText(a, p))}${info.from ? ` · this file covers ${dateText(info.from)} – ${dateText(info.to)}` : ""}</p>
        <div class="table-wrap"><table>${cols ? `<thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead>` : ""}
        <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${/^-?[\d,]+\.\d\d$/.test(c.trim()) ? "r num" : ""}">${esc(i === info.dc ? dateText(isoDate(c)) : c)}</td>`).join("")}</tr>`).join("") || `<tr><td class="muted">Nothing in this period.</td></tr>`}</tbody></table></div>`;
    } else if (f.kind === "pdf") {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
      body.innerHTML = "";
      const width = Math.min(body.clientWidth - 8, 900);
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = width / base.width, dpr = Math.min(2, window.devicePixelRatio || 1);
        const vp = page.getViewport({ scale: scale * dpr });
        const c = document.createElement("canvas");
        c.width = vp.width; c.height = vp.height; c.style.width = width + "px"; c.className = "pdf-page";
        body.appendChild(c);
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      }
    } else if (f.kind === "image") body.innerHTML = `<img src="${url}" alt="${esc(f.name)}" class="pdf-page">`;
    else body.innerHTML = `<p>This file type can't be shown here — use <b>Download</b>.</p>`;
  } catch (e) { $("#vBody").innerHTML = `<p style="color:var(--bad)">${esc(e.message)}</p>`; }
}

// ------------------------------------------------------------------ dialogs
function dialog(html) { const d = $("#dlg"); d.innerHTML = html; d.showModal(); return $("form", d); }

function setBalance(a) {
  const owed = TYPES[a.type]?.owed;
  const v = prompt(`Current balance of ${a.name}${owed ? " — the amount you owe" : ""}:`, a.balance == null ? "" : Math.abs(a.balance).toFixed(2));
  if (v == null || !v.trim()) return;
  const n = parseFloat(v.replace(/[$,\s]/g, ""));
  if (isNaN(n)) return toast("That doesn't look like a number");
  setBal(a, owed ? -Math.abs(n) : n);
  refresh(); toast("Balance updated");
}

function openAccount(a) {
  const isNew = !a;
  a = a || { id: uid(), name: "", type: "bank", inst: "td", cadence: "monthly", start: "2026-01", url: "", balance: null, have: {} };
  const form = dialog(`<form class="dlg" method="dialog">
    <div class="dlg-head"><h2>${isNew ? "Add account" : "Edit account"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <label class="field">Name<input type="text" name="name" value="${esc(a.name)}" required placeholder="e.g. TD Chequing"></label>
    <div class="two">
      <label class="field">Description (optional)<input type="text" name="note" value="${esc(a.note || "")}" placeholder="e.g. Daily spending"></label>
      <label class="field">Last 4 digits of the account number<input type="text" name="last4" value="${esc(a.last4 || "")}" maxlength="4" inputmode="numeric" pattern="\\d{4}" placeholder="e.g. 0973"></label>
    </div>
    <div class="two">
      <label class="field">Type<select name="type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${k === a.type ? "selected" : ""}>${t.label}</option>`).join("")}</select></label>
      <label class="field">Bank / provider<select name="inst">${Object.entries(INST).map(([k, i]) => `<option value="${k}" ${k === a.inst ? "selected" : ""}>${i.name}</option>`).join("")}</select></label>
    </div>
    <div class="two">
      <label class="field">Statements come<select name="cadence"><option value="monthly" ${a.cadence !== "yearly" ? "selected" : ""}>Monthly</option><option value="yearly" ${a.cadence === "yearly" ? "selected" : ""}>Yearly</option></select></label>
      <label class="field">Track from<input type="text" name="start" value="${esc(a.start || "")}" placeholder="YYYY-MM or YYYY"></label>
    </div>
    <label class="field">Balance<input type="number" step="0.01" name="balance" value="${a.balance == null ? "" : Math.abs(a.balance).toFixed(2)}" placeholder="leave empty if unknown" inputmode="decimal"></label>
    <label class="field">Credit limit (credit cards)<input type="number" step="0.01" name="limit" value="${a.limit || ""}" placeholder="optional" inputmode="decimal"></label>
    <label class="field">Statement page (optional)<input type="url" name="url" value="${esc(a.url || "")}" placeholder="where the download buttons should take you"></label>
    <div class="dlg-foot">${isNew ? "" : `<button type="button" class="btn danger left" id="delAcct">Delete</button>`}
      <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${isNew ? "Add" : "Save"}</button></div></form>`);
  if ($("#delAcct")) $("#delAcct").onclick = () => {
    if (!confirm(`Delete ${a.name}? Its balance and statement checklist go too.`)) return;
    touch(a, { deleted: true }); $("#dlg").close(); location.hash = "accounts"; render(); toast("Deleted");
  };
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const bal = form.balance.value.trim();
    const owed = TYPES[form.type.value]?.owed;
    const n = bal ? Math.abs(parseFloat(bal)) : null;
    const newBal = n == null || isNaN(n) ? null : owed ? -n : n;
    const changed = newBal !== a.balance;
    touch(a, { name: form.name.value.trim(), note: form.note.value.trim(), last4: form.last4.value.trim(), type: form.type.value, inst: form.inst.value, cadence: form.cadence.value, start: form.start.value.trim(), url: form.url.value.trim(),
      limit: form.limit && form.limit.value ? Math.abs(parseFloat(form.limit.value)) || null : (a.limit || null) });
    if (changed && newBal != null) setBal(S.accounts[a.id], newBal);
    else if (changed) touch(S.accounts[a.id], { balance: null, asOf: null });
    refresh(); toast(isNew ? "Account added" : "Saved");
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

// ------------------------------------------------------------------ forecast (shared by Overview and Projection)
const addDaysISO = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const shortDay = d => new Date(d + "T12:00").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });

/** a rule's amount using simulated balances (so % and interest items follow the balance as it changes) */
function ruleAmountWith(r, viewId, bal) {
  const b = id => bal[id] ?? S.accounts[id]?.balance ?? null;
  let v;
  if (r.amountType === "minpay") {
    const base = b(r.of); if (base == null) return null;
    const owed = Math.max(0, -base);
    const ir = Object.values(S.accounts[r.of]?.rules || {}).find(x => !x.deleted && x.amountType === "rate" && x.dir === "out");
    const interest = r.plusInterest && ir ? owed * ir.pct / 100 / PER_YEAR[ir.freq] : 0;
    v = Math.min(Math.max(owed * (r.pct || 0) / 100, interest + (r.plusFixed || 0), r.min || 0), owed);
  } else if (r.amountType === "fixed") v = r.amount;
  else {
    const base = b(r.of || r.owner); if (base == null) return null;
    v = r.amountType === "percent" ? Math.abs(base) * r.pct / 100 : Math.abs(base) * r.pct / 100 / PER_YEAR[r.freq];
    if (r.min) v = Math.max(v, r.min);
    if (r.max) v = Math.min(v, r.max);
    if (r.capBalance) v = Math.min(v, Math.abs(base));
  }
  v = Math.round(v * 100) / 100;
  if (r.dir === "in") return v;
  if (r.dir === "transfer") return viewId === r.toAccount ? v : -v;
  return -v;
}

/**
 * Replays every recurring item (found + yours) from each account's balance date to `end`.
 * Returns { series: {id: [{d, v}]}, events: [{date, id, name, amt, after, kind}], start }
 * Series start today; accounts whose balance is older get their missed items applied first (marked estimated).
 */
function forecast(days = 60) { return cached("fc:" + days + ":" + today(), () => forecastRun(days)); }
function forecastRun(days) {
  const t0 = today(), end = addDaysISO(t0, days);
  const list = accounts().filter(a => !a.hidden && a.balance != null);
  const bal = {}, asOf = {};
  for (const a of list) { bal[a.id] = a.balance; asOf[a.id] = a.asOf || t0; }
  const evs = [];
  for (const a of list) {
    const txns = a.txns || [];
    const lastTx = txns.reduce((m, t) => (t.date > m ? t.date : m), "");
    const hiddenRec = new Set(a.hiddenRec || []);
    if (txns.length) for (const r of cached("rec:" + a.id, () => P.recurring(txns, { asOf: lastTx }))) {
      if (hiddenRec.has(recKey(r))) continue;
      let d = r.next;
      for (let i = 0; i < 400 && d <= end; i++, d = stepDate(d, r.freq)) if (d > asOf[a.id]) evs.push({ date: d, id: a.id, name: payeeLabel(r.name, true), fixed: r.amount, kind: "found" });
    }
    for (const r0 of Object.values(a.rules || {})) {
      if (r0.deleted) continue;
      const r = { ...r0, owner: a.id };
      let d = r.start;
      for (let i = 0; i < 600 && d <= end; i++, d = r.freq === "once" ? "9999" : stepDate(d, r.freq)) {
        if (r.dir === "transfer") { if (d > asOf[a.id] || (r.toAccount in asOf && d > asOf[r.toAccount])) evs.push({ date: d, id: a.id, name: r.name, rule: r, kind: "mine" }); }
        else if (d > asOf[a.id]) evs.push({ date: d, id: a.id, name: r.name, rule: r, kind: "mine" });
      }
    }
  }
  evs.sort((x, y) => x.date.localeCompare(y.date) || (x.kind === "mine") - (y.kind === "mine"));
  const out = [];
  const series = {}; for (const a of list) series[a.id] = [];
  const minDate = list.reduce((m, a) => (asOf[a.id] < m ? asOf[a.id] : m), t0);
  let i = 0;
  for (let d = minDate; d <= end; d = addDaysISO(d, 1)) {
    for (; i < evs.length && evs[i].date === d; i++) {
      const e = evs[i];
      if (e.kind === "found") { bal[e.id] += e.fixed; out.push({ date: d, id: e.id, name: e.name, amt: e.fixed, after: bal[e.id], kind: e.kind }); continue; }
      const r = e.rule;
      if (r.dir === "transfer") {
        const v = ruleAmountWith(r, r.toAccount, bal); if (v == null || !v) continue;
        if (d > asOf[r.owner]) { bal[r.owner] -= v; out.push({ date: d, id: r.owner, name: r.name, amt: -v, after: bal[r.owner], kind: "mine", other: r.toAccount }); }
        if (bal[r.toAccount] != null && d > asOf[r.toAccount]) { bal[r.toAccount] += v; out.push({ date: d, id: r.toAccount, name: r.name, amt: v, after: bal[r.toAccount], kind: "mine", other: r.owner }); }
      } else {
        const v = ruleAmountWith(r, r.owner, bal); if (v == null || !v) continue;
        bal[r.owner] += v; out.push({ date: d, id: r.owner, name: r.name, amt: v, after: bal[r.owner], kind: "mine" });
      }
    }
    if (d >= t0) for (const a of list) series[a.id].push({ d, v: Math.round(bal[a.id] * 100) / 100 });
  }
  for (const e of out) e.after = Math.round(e.after * 100) / 100;
  const stale = new Set(list.filter(a => asOf[a.id] < addDaysISO(t0, -3)).map(a => a.id));
  return { series, events: out, start: t0, end, stale, list };
}
/** merge the two sides of a move between your accounts (same day, same amount, opposite ways) into one item */
function pairEvents(evs) {
  const used = new Set(), out = [];
  for (let i = 0; i < evs.length; i++) {
    if (used.has(i)) continue;
    const e = evs[i];
    let j = -1;
    for (let k = i + 1; k < evs.length && evs[k].date === e.date; k++)
      if (!used.has(k) && evs[k].id !== e.id && Math.abs(evs[k].amt + e.amt) < 0.005 && (!e.other || e.other === evs[k].id)) { j = k; break; }
    if (j < 0) { out.push(e); continue; }
    used.add(j);
    const from = e.amt < 0 ? e : evs[j], to = e.amt < 0 ? evs[j] : e;
    out.push({ date: e.date, pair: true, from: from.id, to: to.id, amt: Math.abs(e.amt), afterFrom: from.after, afterTo: to.after, kind: from.kind, name: from.kind === "mine" ? from.name : "Transfer" });
  }
  return out;
}
const pairRow = (e, withDate) => `<div class="tx ${withDate ? "" : "no-date"}">${withDate ? `<span class="tx-date num">${dateText(e.date)}</span>` : ""}
  <span class="tx-main"><span class="tx-name">${e.name === "Transfer" ? "" : esc(e.name) + " · "}${esc(displayName(S.accounts[e.from]))} → ${esc(displayName(S.accounts[e.to]))}</span>
  <span class="tx-raw">then ${esc(displayName(S.accounts[e.from]))} ${amt(e.afterFrom)} · ${esc(displayName(S.accounts[e.to]))} ${amt(e.afterTo)}${e.kind === "mine" ? " · added by you" : ""}</span></span>
  <span class="tx-amt num tr">⇄ ${hidden() ? "••••" : fmt.format(e.amt)}</span></div>`;
const cashIds = () => accounts().filter(a => !a.hidden && a.type === "bank" && a.balance != null).map(a => a.id);
function totalSeries(fc, ids) {
  const len = Math.max(0, ...ids.map(id => fc.series[id]?.length || 0));
  const out = [];
  for (let k = 0; k < len; k++) out.push({ d: fc.series[ids[0]][k].d, v: Math.round(ids.reduce((s, id) => s + (fc.series[id]?.[k]?.v || 0), 0) * 100) / 100 });
  return out;
}

// ------------------------------------------------------------------ line chart (one series, hover crosshair)
function lineChart(el, pts, { events = [], label = "Balance", limit = null } = {}) {
  if (!pts.length) { el.innerHTML = `<p class="muted small">No balance to project.</p>`; return; }
  const W = 720, H = 240, pl = 58, pr = 12, pt = 14, pb = 28;
  const vals = pts.map(p => p.v);
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  if (hi === lo) hi = lo + 1;
  const step = niceStep((hi - lo) / 4); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const x = k => pl + (W - pl - pr) * (k / Math.max(1, pts.length - 1));
  const y = v => pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo));
  let grid = "";
  for (let v = lo; v <= hi + step / 2; v += step) grid += `<line class="gl" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text class="al" x="${pl - 8}" y="${y(v) + 4}" text-anchor="end">${Math.abs(v) >= 1000 ? (v / 1000).toFixed(Math.abs(v) % 1000 ? 1 : 0) + "k" : Math.round(v)}</text>`;
  const zero = lo < 0 && hi > 0 ? `<line class="zl" x1="${pl}" x2="${W - pr}" y1="${y(0)}" y2="${y(0)}"/>` : "";
  const ticks = [];
  for (let k = 0; k < pts.length; k++) { const dd = pts[k].d; if (k === 0 || dd.slice(8) === "01") ticks.push(`<text class="al" x="${x(k)}" y="${H - 8}" text-anchor="${k === 0 ? "start" : "middle"}">${k === 0 ? "Today" : new Date(dd + "T12:00").toLocaleDateString("en-CA", { month: "short" })}</text>`); }
  const path = pts.map((p, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const area = `${path}L${x(pts.length - 1)},${y(Math.max(lo, 0))}L${x(0)},${y(Math.max(lo, 0))}Z`;
  const evDays = new Set(events.map(e => e.date));
  const dots = pts.map((p, k) => evDays.has(p.d) ? `<circle class="ev" cx="${x(k)}" cy="${y(p.v)}" r="3.5"/>` : "").join("");
  el.innerHTML = `<svg class="lc" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)} over the next ${pts.length - 1} days">
    ${grid}${zero}${ticks.join("")}<path class="area" d="${area}"/><path class="ln" d="${path}"/>${dots}
    <line class="xh" x1="0" x2="0" y1="${pt}" y2="${H - pb}" visibility="hidden"/><circle class="xp" r="5" visibility="hidden"/>
    <rect class="hit" x="${pl}" y="0" width="${W - pl - pr}" height="${H}"/></svg><div class="tip" hidden></div>`;
  const svg = $("svg", el), tip = $(".tip", el), xh = $(".xh", el), xp = $(".xp", el);
  const move = ev => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
    const k = Math.max(0, Math.min(pts.length - 1, Math.round((px - pl) / (W - pl - pr) * (pts.length - 1))));
    const p = pts[k];
    xh.setAttribute("x1", x(k)); xh.setAttribute("x2", x(k)); xh.setAttribute("visibility", "visible");
    xp.setAttribute("cx", x(k)); xp.setAttribute("cy", y(p.v)); xp.setAttribute("visibility", "visible");
    const evs = events.filter(e => e.date === p.d);
    tip.innerHTML = `<b>${shortDay(p.d)}</b><div class="tr"><span>${esc(label)}</span><span class="num">${amt(p.v)}</span></div>${evs.map(e => `<div class="tr small"><span>${esc(e.name)}</span><span class="num">${signedAmt(e.amt)}</span></div>`).join("")}`;
    tip.hidden = false;
    const left = (x(k) / W) * r.width;
    tip.style.left = Math.min(Math.max(0, left - 90), r.width - 190) + "px";
  };
  svg.addEventListener("pointermove", move); svg.addEventListener("touchmove", move, { passive: true });
  svg.addEventListener("pointerleave", () => { tip.hidden = true; xh.setAttribute("visibility", "hidden"); xp.setAttribute("visibility", "hidden"); });
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(Math.abs(x) || 1))); const n = x / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

// ------------------------------------------------------------------ projection tab
function projectionView(el) {
  const days = ui.days || 60;
  const fc = forecast(days);
  const cash = cashIds();
  const opts = [{ id: "__cash", name: "All bank accounts" }, ...fc.list.map(a => ({ id: a.id, name: displayName(a) }))];
  const sel = opts.some(o => o.id === ui.projSel) ? ui.projSel : "__cash";
  const pts = sel === "__cash" ? totalSeries(fc, cash) : fc.series[sel] || [];
  const evs = fc.events.filter(e => e.date >= fc.start && (sel === "__cash" ? cash.includes(e.id) && !(e.other && cash.includes(e.other)) : e.id === sel));
  const shown = sel === "__cash" ? pairEvents(fc.events.filter(e => e.date >= fc.start && cash.includes(e.id))) : evs;
  const low = pts.reduce((m, p) => (p.v < m.v ? p : m), pts[0] || { v: 0, d: fc.start });
  const warns = [];
  for (const a of fc.list) {
    const s = fc.series[a.id];
    if (a.type === "bank") { const neg = s.find(p => p.v < 0); if (neg) warns.push(`<b>${esc(displayName(a))}</b> goes below $0 on ${shortDay(neg.d)} (${amt(neg.v)})`); }
    if (a.type === "credit" && a.limit) { const over = s.find(p => -p.v > a.limit); if (over) warns.push(`<b>${esc(displayName(a))}</b> goes over its limit on ${shortDay(over.d)}`); }
  }
  el.innerHTML = `<div class="page-head"><h1>Projection</h1><div class="spacer"></div>
      <div class="seg">${[30, 60, 90].map(n => `<button data-days="${n}" class="${n === days ? "on" : ""}">${n} days</button>`).join("")}</div></div>
    ${warns.length ? `<div class="alert bad">${warns.map(w => `<div>⚠ ${w}</div>`).join("")}</div>` : `<div class="alert ok">✓ No account goes below $0 or over its limit in the next ${days} days.</div>`}
    <section class="group pad">
      <div class="proj-head"><select id="projSel" aria-label="Account">${opts.map(o => `<option value="${o.id}" ${o.id === sel ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select>
        <div class="proj-stats small"><span><span class="muted">Today</span> <b class="num">${amt(pts[0]?.v ?? 0)}</b></span><span><span class="muted">Lowest</span> <b class="num ${low.v < 0 ? "neg" : ""}">${amt(low.v)}</b> <span class="muted">${shortDay(low.d)}</span></span><span><span class="muted">In ${days} days</span> <b class="num">${amt(pts[pts.length - 1]?.v ?? 0)}</b></span></div></div>
      <div id="chart" class="chart-box"></div>
      ${sel !== "__cash" && fc.stale.has(sel) ? `<p class="muted small" style="margin:6px 0 0">This account's last balance is from ${dateText(S.accounts[sel].asOf)}, so today's figure is an estimate.</p>` : ""}
      ${sel === "__cash" && cash.some(id => fc.stale.has(id)) ? `<p class="muted small" style="margin:6px 0 0">Includes estimates for ${cash.filter(id => fc.stale.has(id)).map(id => esc(displayName(S.accounts[id]))).join(", ")} (older balances).</p>` : ""}
    </section>
    <section class="group">
      <div class="group-head static"><span>What's coming</span><span class="muted small">${shown.length} item${shown.length === 1 ? "" : "s"}</span></div>
      <div class="tx-list">${shown.length ? Object.entries(shown.reduce((g, e) => ((g[e.date] ||= []).push(e), g), {})).map(([d, list]) => `
        <div class="tx-month"><span>${shortDay(d)}</span></div>
        ${list.map(e => e.pair ? pairRow(e) : `<div class="tx no-date">
          <span class="tx-main"><span class="tx-name">${esc(e.name)}</span><span class="tx-raw">${esc(displayName(S.accounts[e.id]))} · then ${amt(e.after)}${e.kind === "mine" ? " · added by you" : ""}</span></span>
          <span class="tx-amt num ${e.amt > 0 ? "pos" : ""}">${signedAmt(e.amt)}</span></div>`).join("")}`).join("")
        : `<p class="muted small" style="padding:0 14px 12px">Nothing scheduled — add recurring payments on an account's page.</p>`}</div>
    </section>
    <p class="muted small">Built from your balances and recurring payments (found ones and ones you added). Amounts that are a % of a balance or interest are recalculated as the balance changes.</p>`;
  lineChart($("#chart"), pts, { events: evs, label: opts.find(o => o.id === sel).name });
  $$("[data-days]", el).forEach(b => b.onclick = () => { ui.days = +b.dataset.days; projectionView(el); });
  $("#projSel").onchange = e => { ui.projSel = e.target.value; projectionView(el); };
}

// ------------------------------------------------------------------ needs / wants / savings
const BUCKETS = {
  need: { label: "Needs", color: "#338ced", target: 50, hint: "groceries, bills, rent, transit, insurance, health, school, fees" },
  want: { label: "Wants", color: "#e76624", target: 30, hint: "eating out, shopping, subscriptions, fun" },
  save: { label: "Savings", color: "#00a888", target: 20, hint: "money moved to savings and investment accounts" },
};
const NEED_RE = /GROCER|RCSS|SUPERSTORE|LOBLAW|NO ?FRILLS|FRESHCO|FOOD BASICS|\bMETRO\b|SOBEYS|FARM BOY|WALMART|COSTCO|T&T|SHOPPERS|PHARM|REXALL|DRUG|DENT|TOOTH|CLINIC|MEDICAL|PHYSIO|OPTOM|INSUR|SECURITY NATIONAL|ROGERS|\bBELL\b|TELUS|FIDO|KOODO|FREEDOM MOB|PUBLIC MOBILE|HYDRO|ENBRIDGE|ALECTRA|\bRENT\b|PRESTO|\bTTC\b|GO TRANSIT|METROLINX|MIWAY|UP EXPRESS|PETRO|\bESSO\b|\bSHELL\b|PIONEER|ULTRAMAR|HUSKY|\bGAS\b|407|PARKING|HONK|IMPARK|GREEN P|TUITION|YORK|UNIVERSITY|COLLEGE|BOOKSTORE|SOLGEN|NSLSC|OSAP|STUDENT LOAN|\bLOAN\b|SERVICEONTARIO|SERVICE ONTARIO|\bCRA\b|RECEIVER GENERAL|INTEREST|ACCOUNT FEE|\bFEE\b|OVERDRAFT|OIL CHANGE|TIRE|MECHANIC/;
const isSavingsAcct = a => a && (a.type === "invest" || /saving|tfsa|fhsa|rrsp|resp/i.test(a.name));

/** which bucket a transaction belongs to (null = not spending: money in, card payments, moves between your own accounts) */
function bucketOf(a, t) {
  if (t.amount >= 0) return null;
  if (a.type === "invest" || a.type === "tax" || a.type === "loan" || a.type === "school") return null;
  const p = P.payee(t.desc, t.amount);
  const key = P.matchRoot(t.desc);
  const forced = S.prefs?.buckets?.[key];
  if (forced) return forced === "skip" ? null : forced;
  const other = counterpart(a, t) || (Math.abs(t.amount) >= 20 ? accounts().find(o => o.id !== a.id && (o.txns || []).some(x => Math.abs(x.amount + t.amount) < 0.005 && Math.abs((Date.parse(x.date) - Date.parse(t.date)) / 864e5) <= 4)) : null);
  const toAcct = other || accounts().find(x => x.last4 && new RegExp("…" + x.last4).test(p));
  if (toAcct || /^(Transfer|Payment to|PC Financial payment)/i.test(p)) return isSavingsAcct(toAcct) && !isSavingsAcct(a) ? "save" : null;
  if (/^(SEND E-TFR|E-TRANSFER)/i.test(t.desc)) return "want";
  return NEED_RE.test(t.desc.toUpperCase()) ? "need" : "want";
}
function monthSplit(month) {
  const res = { need: 0, want: 0, save: 0, items: { need: [], want: [], save: [] } };
  for (const a of accounts()) {
    if (a.hidden || (a.type !== "bank" && a.type !== "credit")) continue;
    for (const t of a.txns || []) {
      if (!t.date.startsWith(month)) continue;
      const b = bucketOf(a, t);
      if (!b) continue;
      res[b] += -t.amount;
      res.items[b].push({ ...t, acct: a.id });
    }
  }
  return res;
}
const dataMonths = () => [...new Set(accounts().flatMap(a => (a.txns || []).map(t => t.date.slice(0, 7))))].sort().reverse();
function setBucket(key, b) {
  S.prefs = { ...(S.prefs || {}), buckets: { ...(S.prefs?.buckets || {}), [key]: b }, updatedAt: Date.now() };
  save();
}

// ------------------------------------------------------------------ overview tab
function overviewView(el) {
  const list = accounts().filter(a => !a.hidden);
  if (!list.length) { el.innerHTML = `<h1>Overview</h1><div class="empty"><p>Add your accounts on the <a href="#accounts">Accounts</a> tab to get started.</p></div>`; return; }
  const fc = forecast(45);
  const cash = cashIds();
  const cashNow = cash.reduce((s, id) => s + (fc.series[id]?.[0]?.v ?? S.accounts[id].balance), 0);
  // next pay: the first money-in that isn't a move between your own accounts
  const pay = fc.events.find(e => e.amt > 0 && cash.includes(e.id) && !e.other && !/^Transfer|interest/i.test(e.name) && e.date > fc.start);
  const until = pay ? pay.date : addDaysISO(fc.start, 14);
  const tot = totalSeries(fc, cash).filter(p => p.d < until);
  const safe = tot.length ? Math.min(...tot.map(p => p.v)) : cashNow;
  const owed = list.filter(a => a.type === "credit" && a.balance < 0).reduce((s, a) => s - a.balance, 0);
  const net = list.filter(a => a.balance != null).reduce((s, a) => s + a.balance, 0);
  const win = fc.events.filter(e => e.date >= fc.start && e.date <= addDaysISO(fc.start, 14));
  const soon = pairEvents(win).slice(0, 12);

  const months = dataMonths();
  if (!ui.ovMonth || !months.includes(ui.ovMonth)) ui.ovMonth = months[0] === today().slice(0, 7) && months[1] ? months[1] : months[0];
  const m = ui.ovMonth, mi = months.indexOf(m);
  const sp = monthSplit(m);
  const total = sp.need + sp.want + sp.save;

  // things worth a look
  const alerts = [];
  for (const a of list) {
    const s = fc.series[a.id] || [];
    if (a.type === "bank") { const neg = s.find(p => p.v < 0); if (neg) alerts.push({ sev: "bad", html: `<b>${esc(displayName(a))}</b> is projected to go below $0 on ${shortDay(neg.d)}`, go: "projection" }); }
    if (a.type === "credit" && a.limit && a.balance != null && -a.balance / a.limit > 0.75) alerts.push({ sev: "warn", html: `<b>${esc(displayName(a))}</b> is ${Math.round(-a.balance / a.limit * 100)}% used`, go: "acct/" + a.id });
    const age = a.asOf ? Math.round((Date.now() - Date.parse(a.asOf)) / 864e5) : null;
    if (a.balance != null && age > 30 && a.type !== "tax") alerts.push({ sev: "warn", html: `<b>${esc(displayName(a))}</b> balance is ${age} days old`, go: "acct/" + a.id });
    const miss = periods(a).filter(p => !a.have?.[p]);
    if (miss.length && a.cadence !== "yearly") alerts.push({ sev: "info", html: `<b>${esc(displayName(a))}</b>: ${miss.length} statement${miss.length > 1 ? "s" : ""} missing (${miss.slice(-2).map(p => periodText(a, p)).join(", ")})`, go: "acct/" + a.id });
  }
  const cra = list.find(a => a.type === "tax" && a.balance < 0);
  if (cra) alerts.push({ sev: "warn", html: `You owe <b>${amt(-cra.balance)}</b> to the CRA (as of ${dateText(cra.asOf)})`, go: "acct/" + cra.id });

  el.innerHTML = `<div class="acc-head"><div><h1>Overview</h1><p class="sub">${new Date().toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric" })}</p></div></div>
    <section class="hero">
      <div class="hero-l">
        <div class="hero-label">Safe to spend</div>
        <div class="hero-amt num">${amt(Math.max(0, safe))}</div>
        <div class="hero-foot">${pay ? `until money next comes in on ${shortDay(pay.date)} (${esc(pay.name)}, ${signedAmt(pay.amt)})` : "over the next 2 weeks"}, after the bills and payments due before then</div>
      </div>
      <div class="hero-pill quiet"><div><b>In your bank accounts</b><span class="num">${amt(cashNow)}</span></div></div>
    </section>
    <div class="tiles">
      <div class="tile"><div class="label">Net worth</div><div class="value num">${amt(net)}</div></div>
      <div class="tile"><div class="label">Owed on cards</div><div class="value num">${amt(owed)}</div></div>
      <div class="tile"><div class="label">Leaving your bank, 14 days</div><div class="value num">${amt(pairEvents(win).reduce((t, e) => t + (e.pair ? (cash.includes(e.from) && !cash.includes(e.to) ? e.amt : 0) : (cash.includes(e.id) && e.amt < 0 ? -e.amt : 0)), 0))}</div></div>
      <div class="tile"><div class="label">Needs attention</div><div class="value num">${alerts.filter(x => x.sev !== "info").length}</div></div>
    </div>

    <section class="group pad">
      <div class="split-head"><h2>Where your money went</h2>
        <div class="month-nav"><button class="icon-btn" id="mPrev" ${mi >= months.length - 1 ? "disabled" : ""} aria-label="Previous month">‹</button><span>${m ? monthText(m, true) : ""}</span><button class="icon-btn" id="mNext" ${mi <= 0 ? "disabled" : ""} aria-label="Next month">›</button></div></div>
      ${total ? `<div class="stack" role="img" aria-label="Needs ${amt(sp.need)}, wants ${amt(sp.want)}, savings ${amt(sp.save)}">
          ${Object.entries(BUCKETS).map(([k, b]) => sp[k] ? `<span style="width:${(sp[k] / total) * 100}%;background:${b.color}" title="${b.label}: ${amt(sp[k])}"></span>` : "").join("")}</div>
        <div class="buckets">${Object.entries(BUCKETS).map(([k, b]) => `<button class="bucket ${ui.bucket === k ? "on" : ""}" data-bucket="${k}">
            <span class="sw" style="background:${b.color}"></span><span class="b-name">${b.label}</span>
            <span class="b-amt num">${amt(sp[k])}</span><span class="b-pct muted small">${Math.round((sp[k] / total) * 100)}% · aim ${b.target}%</span></button>`).join("")}</div>
        ${ui.bucket ? `<div class="bucket-list"><p class="muted small" style="margin:0 0 4px">${BUCKETS[ui.bucket].label}: ${BUCKETS[ui.bucket].hint}. Tap a line to move it (and everything from that payee) to another group.</p>
          ${sp.items[ui.bucket].sort((x, y) => y.date.localeCompare(x.date)).map(t => `<button class="tx b-tx" data-move="${esc(P.matchRoot(t.desc))}"><span class="tx-date num">${dateText(t.date)}</span>
            <span class="tx-main"><span class="tx-name">${esc(payeeLabel(t.desc, false, t.amount))}</span><span class="tx-raw">${esc(displayName(S.accounts[t.acct]))}</span></span><span class="tx-amt num">${signedAmt(t.amount)}</span></button>`).join("") || `<p class="muted small">Nothing in ${BUCKETS[ui.bucket].label.toLowerCase()} this month.</p>`}</div>` : ""}
        <p class="muted small" style="margin:8px 0 0">Spending from your bank accounts and cards. Card payments and moves between your accounts aren't counted twice. ${m === months[0] ? "This month is still in progress — it fills in as statements come in." : ""}</p>`
      : `<p class="muted small">No spending found for this month yet.</p>`}
    </section>

    <section class="group">
      <div class="group-head static"><span>Coming up</span><a class="btn small ghost" href="#projection">See projection →</a></div>
      <div class="tx-list">${soon.length ? soon.map(e => e.pair ? pairRow(e, true) : `<div class="tx"><span class="tx-date num">${dateText(e.date)}</span>
          <span class="tx-main"><span class="tx-name">${esc(e.name)}</span><span class="tx-raw">${esc(displayName(S.accounts[e.id]))}${e.other ? ` → ${esc(displayName(S.accounts[e.other]))}` : ""}</span></span>
          <span class="tx-amt num ${e.amt > 0 ? "pos" : ""}">${signedAmt(e.amt)}</span></div>`).join("") : `<p class="muted small" style="padding:0 14px 12px">Nothing due in the next 2 weeks.</p>`}</div>
    </section>

    ${alerts.length ? `<section class="group">
      <div class="group-head static"><span>Needs attention</span></div>
      <div class="rows">${alerts.map(x => `<a class="row alert-row ${x.sev}" href="#${x.go}"><span class="dot-sev"></span><span class="row-main"><span class="row-sub" style="color:var(--text);white-space:normal">${x.html}</span></span><span></span><svg class="chev-r" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></a>`).join("")}</div>
    </section>` : ""}`;

  if ($("#mPrev")) $("#mPrev").onclick = () => { ui.ovMonth = months[mi + 1]; overviewView(el); };
  if ($("#mNext")) $("#mNext").onclick = () => { ui.ovMonth = months[mi - 1]; overviewView(el); };
  $$("[data-bucket]", el).forEach(b => b.onclick = () => { ui.bucket = ui.bucket === b.dataset.bucket ? null : b.dataset.bucket; overviewView(el); });
  $$("[data-move]", el).forEach(b => b.onclick = () => {
    const key = b.dataset.move;
    const form = dialog(`<form class="dlg" method="dialog"><div class="dlg-head"><h2>Move “${esc(nice(key))}”</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
      <p class="muted small" style="margin:0">Applies to every payment to ${esc(nice(key))}, past and future.</p>
      <div class="stack-btns">${Object.entries(BUCKETS).map(([k, x]) => `<button type="button" class="btn" data-to="${k}"><span class="sw" style="background:${x.color}"></span> ${x.label}</button>`).join("")}
        <button type="button" class="btn" data-to="skip">Don't count it (it's a transfer or a refund)</button></div>
      <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Cancel</button></div></form>`);
    $$("[data-to]", form).forEach(x => x.onclick = () => { setBucket(key, x.dataset.to); $("#dlg").close(); overviewView(el); toast("Moved"); });
  });
}

// ------------------------------------------------------------------ transactions tab (every account)
function transactionsView(el) {
  const f = ui.txf ||= { q: "", acct: "", month: "", kind: "", hideMoves: true };
  const accs = accounts().filter(a => !a.hidden && (a.txns || []).length);
  let all = [];
  for (const a of accs) for (const t of a.txns) all.push({ ...t, acct: a.id });
  all.sort((x, y) => y.date.localeCompare(x.date) || x.acct.localeCompare(y.acct));
  const months = [...new Set(all.map(t => t.date.slice(0, 7)))].sort().reverse();
  const q = f.q.trim().toLowerCase();
  const rows = all.filter(t => {
    if (f.acct && t.acct !== f.acct) return false;
    if (f.month && !t.date.startsWith(f.month)) return false;
    const a = S.accounts[t.acct];
    const b = bucketOf(a, t);
    if (f.kind === "in" && t.amount <= 0) return false;
    if (f.kind === "out" && t.amount >= 0) return false;
    if (["need", "want", "save"].includes(f.kind) && b !== f.kind) return false;
    if (f.hideMoves && !f.acct && t.amount > 0 && (counterpart(a, t) || /^Transfer from|^Payment received/i.test(P.payee(t.desc, t.amount)))) return false;   // show a move once (from the sending side)
    if (q && !(t.desc + " " + payeeLabel(t.desc, false, t.amount) + " " + Math.abs(t.amount).toFixed(2) + " " + a.name).toLowerCase().includes(q)) return false;
    return true;
  });
  const lim = ui.txLimit || 50;
  const isMove = t => { const a = S.accounts[t.acct]; return !!counterpart(a, t) || /^(Transfer|Payment to|Payment received|PC Financial payment)/i.test(P.payee(t.desc, t.amount)); };
  const sumIn = rows.filter(t => t.amount > 0 && !isMove(t)).reduce((s, t) => s + t.amount, 0);
  const sumOut = rows.filter(t => t.amount < 0 && bucketOf(S.accounts[t.acct], t)).reduce((s, t) => s - t.amount, 0);
  const byMonth = {};
  for (const t of rows.slice(0, lim)) (byMonth[t.date.slice(0, 7)] ||= []).push(t);
  el.innerHTML = `<div class="page-head"><h1>Transactions</h1><div class="spacer"></div><button class="btn primary" id="addFiles">＋ Add statements</button></div>
    <div class="filters">
      <input type="search" id="tq" placeholder="Search payee, amount or account" value="${esc(f.q)}" aria-label="Search">
      <select id="tAcct" aria-label="Account"><option value="">All accounts</option>${accs.map(a => `<option value="${a.id}" ${a.id === f.acct ? "selected" : ""}>${esc(displayName(a))}</option>`).join("")}</select>
      <select id="tMonth" aria-label="Month"><option value="">All months</option>${months.map(m => `<option value="${m}" ${m === f.month ? "selected" : ""}>${monthText(m, true)}</option>`).join("")}</select>
      <select id="tKind" aria-label="Type"><option value="">Everything</option>${[["out", "Money out"], ["in", "Money in"], ["need", "Needs"], ["want", "Wants"], ["save", "Savings"]].map(([k, l]) => `<option value="${k}" ${k === f.kind ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div>
    <label class="check small" style="margin:-4px 2px 10px"><input type="checkbox" id="tMoves" ${f.hideMoves ? "checked" : ""}> Show moves between my accounts once</label>
    <p class="muted small" style="margin:0 2px 8px">${rows.length} transactions · money in ${amt(sumIn)} · spent ${amt(sumOut)} <span class="muted">(moves between your accounts not counted)</span></p>
    <section class="group"><div class="tx-list">${Object.entries(byMonth).map(([m, list]) => `
      <div class="tx-month"><span>${monthText(m, true)}</span></div>
      ${list.map(t => { const a = S.accounts[t.acct]; const other = counterpart(a, t); const name = other ? `Transfer ${t.amount > 0 ? "from" : "to"} ${displayName(other)}` : payeeLabel(t.desc, false, t.amount); const b = bucketOf(a, t);
        return `<a class="tx" href="#acct/${t.acct}"><span class="tx-date num">${new Date(t.date + "T12:00").toLocaleDateString("en-CA", { month: "short", day: "numeric" })}</span>
          <span class="tx-main"><span class="tx-name">${b ? `<span class="sw" style="background:${BUCKETS[b].color}" title="${BUCKETS[b].label}"></span> ` : ""}${esc(name)}</span><span class="tx-raw">${esc(displayName(a))} · ${esc(t.desc)}</span></span>
          <span class="tx-amt num ${t.amount > 0 ? "pos" : ""}">${signedAmt(t.amount)}</span></a>`; }).join("")}`).join("") || `<p class="muted small" style="padding:12px 14px">${all.length ? "Nothing matches." : "No transactions yet — add statements to see them here."}</p>`}
      ${rows.length > lim ? `<div style="text-align:center;padding:10px"><button class="btn small" id="tMore">Show ${Math.min(50, rows.length - lim)} more (${rows.length - lim} left)</button></div>` : ""}</div></section>`;
  const redo = () => { ui.txLimit = 50; transactionsView(el); };
  $("#tq").oninput = e => { f.q = e.target.value; const pos = e.target.selectionStart; redo(); const n = $("#tq"); n.focus(); n.setSelectionRange(pos, pos); };
  $("#tAcct").onchange = e => { f.acct = e.target.value; redo(); };
  $("#tMonth").onchange = e => { f.month = e.target.value; redo(); };
  $("#tKind").onchange = e => { f.kind = e.target.value; redo(); };
  $("#tMoves").onchange = e => { f.hideMoves = e.target.checked; redo(); };
  if ($("#tMore")) $("#tMore").onclick = () => { ui.txLimit = lim + 50; transactionsView(el); };
  $("#addFiles").onclick = pickStatements;
}

// ------------------------------------------------------------------ one-step importing
/** read a file once: its bytes, what kind it is, the parsed statement and (for PDFs) its text */
async function readAny(file) {
  const name = file.name, ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || "";
  const kind = ext === "pdf" ? "pdf" : ext === "csv" ? "csv" : /^(png|jpe?g)$/.test(ext) ? "image" : "other";
  const buf = await file.arrayBuffer();
  let parsed = null, text = "";
  if (kind === "csv") { text = new TextDecoder().decode(buf); parsed = P.parseStatement({ name, text }); }
  else if (kind === "pdf") {
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    const items = [];
    for (let n = 1; n <= doc.numPages; n++) for (const it of (await (await doc.getPage(n)).getTextContent()).items) if (it.str.trim()) items.push({ page: n, x: it.transform[4], y: it.transform[5], s: it.str });
    parsed = P.parseStatement({ name, items });
    text = P.pdfLines(items);
  }
  return { file, name, kind, buf, parsed, text };
}

/** which of your accounts a statement belongs to (null if it can't tell) */
function detectAccount(r) {
  const list = accounts().filter(a => !a.hidden);
  const p = r.parsed;
  if (!p) return null;
  if (p.kind === "ws") return list.find(a => a.inst === "ws" && (a.wsNumber || a.wsId)) || list.find(a => a.inst === "ws");
  if (p.kind === "td-card") return list.find(a => a.inst === "td" && a.type === "credit");
  if (p.kind === "td-visa" || p.kind === "pcf") {
    const byDigits = list.filter(a => a.last4 && new RegExp("X+\\s*X*\\s*" + a.last4.slice(0, 2) + "?\\s*" + a.last4 + "|X{2,}\\d{0,2}\\s?" + a.last4).test(r.text));
    if (byDigits.length) return byDigits[0];
    return list.find(a => a.type === "credit" && a.inst === (p.kind === "pcf" ? "pcf" : "td"));
  }
  if (p.kind === "td-bank") {
    const cands = list.filter(a => a.inst === "td" && a.type !== "credit");
    // 1) the account that already has some of these exact lines
    const keys = new Set(p.rows.map(t => [t.date, t.desc, t.amount].join("|")));
    const scored = cands.map(a => ({ a, n: (a.txns || []).filter(t => keys.has([t.date, t.desc, t.amount].join("|"))).length })).sort((x, y) => y.n - x.n);
    if (scored[0]?.n > 0) return scored[0].a;
    // 2) TD lines name the *other* account in transfers, so rule those out
    const mentioned = new Set(p.rows.flatMap(t => (t.desc.match(/\d{7,}/g) || []).map(d => d.slice(-4))));
    const left = cands.filter(a => !a.last4 || !mentioned.has(a.last4));
    if (left.length === 1) return left[0];
  }
  return null;
}

function askAccount(r) {
  return new Promise(res => {
    const form = dialog(`<form class="dlg" method="dialog">
      <div class="dlg-head"><h2>Which account?</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
      <p class="small" style="margin:0"><b>${esc(r.name)}</b>${r.parsed?.from ? ` · ${dateText(r.parsed.from)} – ${dateText(r.parsed.to)}` : ""}</p>
      <label class="field">Account<select name="acct">${accounts().filter(a => !a.hidden).map(a => `<option value="${a.id}">${esc(displayName(a))}${a.last4 ? ` •••• ${a.last4}` : ""}</option>`).join("")}</select></label>
      <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Skip this file</button><button class="btn primary" value="save">Add to this account</button></div></form>`);
    form.onsubmit = e => res(e.submitter?.value === "save" ? S.accounts[form.acct.value] : null);
    $("#dlg").addEventListener("close", () => res(null), { once: true });
  });
}

/** add any number of statement files; each goes to the account it belongs to */
async function importFiles(files, { quiet = false } = {}) {
  const done = [], skipped = [], unknown = [];
  for (const file of files) {
    try {
      toast(`Reading ${file.name}…`, 60000);
      const r = await readAny(file);
      if (!r.parsed && !quiet && r.kind === "other") { skipped.push(`${file.name} (not a statement)`); continue; }
      let a = detectAccount(r);
      if (a && Object.values(a.files || {}).some(f => f.name === file.name && f.size === r.buf.byteLength)) { skipped.push(`${file.name} (already added)`); continue; }
      if (!a) { if (quiet || !r.parsed) { unknown.push(file.name); continue; } a = await askAccount(r); if (!a) { skipped.push(file.name); continue; } }
      await uploadStatement(a, null, file, { buf: r.buf, parsed: r.parsed, kind: r.kind, quiet: true });
      done.push(`${displayName(S.accounts[a.id])}${r.parsed?.from ? ` (${dateText(r.parsed.from)} – ${dateText(r.parsed.to)})` : ""}`);
    } catch (e) { console.warn(e); skipped.push(`${file.name} (${e.message})`); }
  }
  $("#toast").hidden = true;
  if (done.length || (!quiet && (skipped.length || unknown.length))) {
    const form = dialog(`<form class="dlg" method="dialog"><div class="dlg-head"><h2>${done.length ? `Added ${done.length} statement${done.length > 1 ? "s" : ""}` : "Nothing added"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
      ${done.length ? `<ul class="small" style="margin:0;padding-left:18px">${done.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${skipped.length ? `<p class="muted small" style="margin:0">Skipped: ${skipped.map(esc).join(", ")}</p>` : ""}
      ${unknown.length ? `<p class="muted small" style="margin:0">Couldn't tell which account: ${unknown.map(esc).join(", ")} — add ${unknown.length > 1 ? "them" : "it"} with ＋ Add statements.</p>` : ""}
      <div class="dlg-foot"><button class="btn primary" value="cancel" formnovalidate>Done</button></div></form>`);
  }
  refresh();
  return done.length;
}
function pickStatements() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.multiple = true; inp.accept = ".pdf,.csv,application/pdf,text/csv";
  inp.onchange = () => { if (inp.files.length) importFiles([...inp.files]); };
  inp.click();
}

// ---- watched folder (Chrome / Edge on a computer)
const canWatch = "showDirectoryPicker" in window;
async function chooseFolder() {
  try {
    const h = await window.showDirectoryPicker({ id: "pocketbook-statements", mode: "read", startIn: "documents" });
    await Store.set("folder", h); settings.folderName = h.name; await Store.set("settings", settings);
    await scanFolder(true);
  } catch (e) { if (e.name !== "AbortError") toast("Couldn't open that folder: " + e.message, 6000); }
}
async function scanFolder(interactive) {
  const h = await Store.get("folder").catch(() => null);
  if (!h) return;
  let perm = await h.queryPermission({ mode: "read" });
  if (perm !== "granted" && interactive) perm = await h.requestPermission({ mode: "read" });
  ui.folderNeedsOk = perm !== "granted";
  if (perm !== "granted") { if (current() === "overview") render(); return; }
  const seen = (await Store.get("seenFiles")) || {};
  const fresh = [];
  async function walk(dir, depth) {
    for await (const entry of dir.values()) {
      if (entry.kind === "directory") { if (depth < 3) await walk(entry, depth + 1); continue; }
      if (!/\.(csv|pdf)$/i.test(entry.name)) continue;
      const f = await entry.getFile();
      const key = f.name + "|" + f.size + "|" + f.lastModified;
      if (!seen[key]) { fresh.push(f); seen[key] = 1; }
    }
  }
  try { await walk(h, 0); } catch (e) { toast("Couldn't read the folder: " + e.message, 6000); return; }
  await Store.set("seenFiles", seen);
  settings.folderScan = Date.now(); Store.set("settings", settings);
  if (fresh.length) await importFiles(fresh, { quiet: true });
  else if (interactive) toast(`No new statements in ${h.name}`);
}

// ------------------------------------------------------------------ PIN lock
async function pinHash(pin, salt) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + ":" + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function showLock() {
  if (!settings.pin || $("#lock")) return;
  const el = document.createElement("div");
  el.id = "lock"; el.className = "lock";
  el.innerHTML = `<div class="lock-box"><img src="icons/icon.svg" width="48" height="48" alt=""><h2>Pocketbook is locked</h2>
    <input type="password" id="pinIn" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN" aria-label="PIN"><p class="muted small" id="pinMsg">&nbsp;</p></div>`;
  document.body.appendChild(el);
  let tries = 0;
  const inp = $("#pinIn"); inp.focus();
  inp.oninput = async () => {
    if (inp.value.length < 4) return;
    if (await pinHash(inp.value, settings.pin.salt) === settings.pin.hash) { el.remove(); return; }
    if (inp.value.length >= settings.pin.len) {
      tries++; inp.value = ""; $("#pinMsg").textContent = tries >= 5 ? "Too many tries — wait 30 seconds" : "Wrong PIN";
      if (tries >= 5) { inp.disabled = true; setTimeout(() => { inp.disabled = false; tries = 0; $("#pinMsg").innerHTML = "&nbsp;"; inp.focus(); }, 30000); }
    }
  };
}
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (settings.pin && Date.now() - hiddenAt > 5 * 60 * 1000) showLock();
});
function openPin() {
  const has = !!settings.pin;
  const form = dialog(`<form class="dlg" method="dialog"><div class="dlg-head"><h2>${has ? "PIN lock" : "Lock with a PIN"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <p class="muted small" style="margin:0">Asks for a PIN when you open Pocketbook on this device, and after 5 minutes away. It's a privacy screen for this device — it doesn't encrypt your data or change your GitHub copy.</p>
    <label class="field">${has ? "New PIN (4–8 digits)" : "PIN (4–8 digits)"}<input type="password" name="pin" inputmode="numeric" pattern="\\d{4,8}" maxlength="8" autocomplete="new-password"></label>
    <label class="field">Type it again<input type="password" name="pin2" inputmode="numeric" maxlength="8" autocomplete="new-password"></label>
    <div class="dlg-foot">${has ? `<button type="button" class="btn danger left" id="pinOff">Turn off</button>` : ""}<button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save PIN</button></div></form>`);
  if ($("#pinOff")) $("#pinOff").onclick = async () => { settings.pin = null; await Store.set("settings", settings); $("#dlg").close(); toast("PIN lock turned off"); };
  form.onsubmit = async e => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const pin = form.pin.value.trim();
    if (!/^\d{4,8}$/.test(pin)) return toast("Use 4 to 8 digits");
    if (pin !== form.pin2.value.trim()) return toast("The two PINs don't match");
    const salt = crypto.getRandomValues(new Uint32Array(2)).join("-");
    settings.pin = { salt, hash: await pinHash(pin, salt), len: pin.length };
    await Store.set("settings", settings);
    $("#dlg").close(); toast("PIN saved on this device");
  };
}

// ------------------------------------------------------------------ boot
(async function boot() {
  try {
    S = (await Store.get("state2")) || S;
    settings = { ...settings, ...((await Store.get("settings")) || {}) };   // reuses sync set up in the previous version
  } catch (e) { toast("Couldn't open storage: " + e.message, 8000); }
  showLock();
  render();
  document.addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
  document.addEventListener("drop", e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); importFiles([...e.dataTransfer.files]); } });
  if (settings.sync) await doSync();
  if (canWatch && settings.folderName) scanFolder(false);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
})();
