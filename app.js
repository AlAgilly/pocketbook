import * as E from "./engine.js";
import * as Store from "./store.js";

// ======================================================================= state
const DEFAULT_CATEGORIES = {
  expense: [
    ["🍜 Food", ["Groceries", "Eating out", "Coffee", "Delivery"]],
    ["🚖 Transport", ["Gas", "Public transit", "Taxi", "Parking", "Maintenance", "Insurance"]],
    ["🏠 Housing", ["Rent", "Furniture", "Supplies"]],
    ["Utilities", ["Phone", "Internet", "Hydro"]],
    ["🔂 Subscription", []],
    ["💄 Shopping", ["Clothes", "Electronics", "Personal care"]],
    ["🧘🏼 Health", ["Pharmacy", "Dentist", "Gym"]],
    ["🖼️ Culture", ["Movies", "Events", "Games"]],
    ["✈️ Travel", []],
    ["📙 Education", ["Tuition", "Books"]],
    ["🎁 Gift", []],
    ["🫶 Family", []],
    ["⚖️ Government", ["Tax"]],
    ["Bank", ["Fees", "Interest"]],
    ["Other", []],
  ],
  income: [
    ["💰 Salary", []], ["⚖️ Government", []], ["Bank", ["Interest", "Dividends"]], ["🎁 Gift", []], ["🫶 Family", []], ["Other", []],
  ],
};
const DEFAULT_RULES = {
  accounts: {}, account_aliases: {}, category_aliases: {}, people_accounts: {}, transfer_rules: [],
  merchant_rules: [], bank_rules: [], card_payments: [{ match: "PAYMENT - THANK YOU|^PAYMENT", from: "", note: "Card payment" }],
  wealthsimple: { salary_min: 100 }, pcf_account: "PC Financial",
};
const blankState = () => ({
  txs: {}, rules: structuredClone(DEFAULT_RULES), rulesAt: 0,
  categories: Object.fromEntries(Object.entries(DEFAULT_CATEGORIES).map(([k, v]) => [k, v.map(([name, subs]) => ({ name, subs }))])), categoriesAt: 0,
});

let S = blankState();
let settings = { sync: null, lastSync: 0 };
let ui = { month: null, filters: { q: "", month: "", account: "", category: "", sub: "", type: "" }, limit: 150, pending: null, importTab: "new" };

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
const fmt0 = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const money = v => fmt.format(v);
const live = () => Object.values(S.txs).filter(t => !t.deleted);
const monthName = (m, short) => new Date(m + "-15T12:00").toLocaleDateString("en-CA", { month: short ? "short" : "long", year: "numeric" });
const dayName = d => new Date(d + "T12:00").toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const emojiOf = name => (String(name).match(/^\p{Extended_Pictographic}(‍\p{Extended_Pictographic}|️|\p{Emoji_Modifier})*/u) || [""])[0];
const bare = name => String(name).replace(/^\p{Extended_Pictographic}(‍\p{Extended_Pictographic}|️|\p{Emoji_Modifier})*\s*/u, "");
const uid = () => "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function toast(msg, ms = 3200) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}

let saveTimer, syncTimer;
function save({ rules, categories } = {}) {
  if (rules) S.rulesAt = Date.now();
  if (categories) S.categoriesAt = Date.now();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => Store.set("state", S), 150);
  if (settings.sync) { clearTimeout(syncTimer); syncTimer = setTimeout(doSync, 4000); }
  updateBadge();
}
function touch(t, changes) { Object.assign(t, changes, { updatedAt: Date.now() }); S.txs[t.id] = t; }

async function doSync(manual) {
  if (!settings.sync) return;
  const st = $("#syncStatus");
  st.textContent = "Syncing…";
  try {
    let inbox = [], added = 0;
    try { inbox = await Store.listInbox(settings.sync); added = addWalletItems(inbox); } catch (e) { console.warn("inbox", e); }
    S = await Store.sync(settings.sync, S);
    for (const f of inbox) await Store.deleteFile(settings.sync, f.path, f.sha).catch(e => console.warn(e));
    await Store.set("state", S);
    settings.lastSync = Date.now(); settings.lastError = ""; settings.lastCount = Object.values(S.txs).filter(t => !t.deleted).length;
    await Store.set("settings", settings);
    st.textContent = "Synced " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (added) toast(`${added} Apple Pay purchase${added > 1 ? "s" : ""} added`, 5000);
    else if (manual) toast("Synced with GitHub");
    render();
  } catch (e) {
    st.textContent = "Sync failed";
    settings.lastError = e.message + " (" + new Date().toLocaleString() + ")"; Store.set("settings", settings);
    if (manual) toast(e.message, 6000); else { console.warn(e); toast("Sync failed: " + e.message, 6000); }
  }
}

// ===================================================================== helpers
function categoryList(type) {
  const t = type === E.INCOME ? "income" : "expense";
  const out = new Map();
  for (const c of S.categories[t] || []) out.set(c.name, new Set(c.subs));
  const counts = {};
  for (const x of live()) if (x.type === type && x.category) {
    counts[x.category] = (counts[x.category] || 0) + 1;
    if (!out.has(x.category)) out.set(x.category, new Set());
    if (x.sub) out.get(x.category).add(x.sub);
  }
  return [...out.entries()].map(([name, subs]) => ({ name, subs: [...subs].sort(), n: counts[name] || 0 }))
    .sort((a, b) => (a.name === "Other") - (b.name === "Other") || bare(a.name).localeCompare(bare(b.name)));
}
function accountList() {
  const set = new Set();
  for (const t of live()) { if (t.account) set.add(t.account); if (t.toAccount) set.add(t.toAccount); }
  for (const v of Object.values(S.rules.accounts || {})) set.add(v);
  for (const k of Object.keys(S.accountMeta || {})) set.add(k);
  for (const k of Object.keys(S.balances || {})) set.add(k);
  for (const d of Object.values(S.docs || {})) if (!d.deleted) set.add(d.account);
  return [...set].filter(a => a && a !== UNLINKED).sort();
}
function catOptions(type, selected) {
  const list = categoryList(type);
  if (selected && !list.some(c => c.name === selected)) list.push({ name: selected, subs: [] });
  return list.map(c => `<option ${c.name === selected ? "selected" : ""}>${esc(c.name)}</option>`).join("") + `<option value="__new">＋ New category…</option>`;
}
function catKey(type) { return type === E.INCOME ? "income" : "expense"; }
function subsOf(type, cat) { return categoryList(type).find(c => c.name === cat)?.subs || []; }
function subOptions(type, cat, selected) {
  const subs = subsOf(type, cat);
  if (selected && !subs.includes(selected)) subs.push(selected);
  return `<option value="">${subs.length ? "— no subcategory —" : "— none yet —"}</option>`
    + subs.map(x => `<option ${x === selected ? "selected" : ""}>${esc(x)}</option>`).join("")
    + `<option value="__newsub">＋ New subcategory…</option>`;
}
function addSub(type, cat, name) {
  const list = S.categories[catKey(type)];
  let c = list.find(c => c.name === cat);
  if (!c) list.push(c = { name: cat, subs: [] });
  if (!c.subs.includes(name)) { c.subs.push(name); save({ categories: true }); }
}
/** handles the "New subcategory…" choice; returns the chosen value */
function onSubSelect(sel, type, cat) {
  if (sel.value !== "__newsub") return sel.value;
  const name = prompt(`New subcategory of ${bare(cat) || cat}:`)?.trim();
  if (!name) { sel.value = ""; return ""; }
  addSub(type, cat, name);
  sel.innerHTML = subOptions(type, cat, name);
  sel.value = name;
  return name;
}
function onCatSelect(sel, type) {
  if (sel.value !== "__new") return;
  const name = prompt("New category name (you can start it with an emoji):");
  if (!name?.trim()) { sel.selectedIndex = 0; return; }
  const key = type === E.INCOME ? "income" : "expense";
  if (!S.categories[key].some(c => c.name === name.trim())) { S.categories[key].push({ name: name.trim(), subs: [] }); save({ categories: true }); }
  sel.insertAdjacentHTML("afterbegin", `<option>${esc(name.trim())}</option>`);
  sel.value = name.trim();
}
function months() {
  const set = new Set(live().map(t => t.date.slice(0, 7)));
  return [...set].sort().reverse();
}
function txIcon(t) {
  if (t.type === E.TRANSFER) return "⇄";
  return emojiOf(t.category) || (t.type === E.INCOME ? "＋" : (t.category || "?").slice(0, 1).toUpperCase());
}
function txTitle(t) { return t.note || (t.raw ? E.cleanNote(t.raw) : "") || (t.type === E.TRANSFER ? "Transfer" : bare(t.category) || "—"); }
function txMeta(t) {
  if (t.type === E.TRANSFER) return `${t.account || "?"} → ${t.toAccount || "?"}`;
  if (t.splits?.length > 1) return [`Split: ${t.splits.map(s => bare(s.category)).filter((v, i, a) => a.indexOf(v) === i).join(", ")}`, t.account].join(" · ");
  return [bare(t.category) + (t.sub ? " · " + t.sub : ""), t.account].filter(Boolean).join(" · ");
}
function amtHTML(t) {
  const cls = t.type === E.INCOME ? "in" : t.type === E.TRANSFER ? "tr" : "";
  const sign = t.type === E.INCOME ? "+" : t.type === E.TRANSFER ? "" : "−";
  return `<div class="amt num ${cls}">${sign}${money(t.amount)}</div>`;
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function updateBadge() {
  const n = live().filter(t => t.review).length;
  const b = $("#reviewBadge"); b.hidden = !n; b.textContent = n > 99 ? "99+" : n;
}

// ===================================================================== router
const views = { accounts: accountsView, overview, transactions, review, subs: subsView, import: importView, settings: settingsView };
function current() { const v = location.hash.slice(1).split("?")[0]; return views[v] ? v : "accounts"; }
function render() {
  const v = current();
  $$(".nav a").forEach(a => a.classList.toggle("active", a.dataset.view === v));
  hideTip();
  views[v]($("#main"));
  updateBadge();
}
window.addEventListener("hashchange", () => { render(); $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); });

// =================================================================== overview
function overview(el) {
  const all = live();
  if (!all.length) {
    el.innerHTML = `<div class="page-head"><h1>Overview</h1></div>
      <div class="card empty"><div class="big">📥</div><h2>No transactions yet</h2>
      <p>Import your bank statements (CSV or PDF) or a Money Manager export to get started.</p>
      <a class="btn primary" href="#import">Import statements</a>${settings.sync ? ` <button class="btn" id="emptySync">Sync from GitHub</button>` : ""}</div>`;
    if ($("#emptySync")) $("#emptySync").onclick = () => doSync(true);
    return;
  }
  const ms = months();
  if (!ui.month || !ms.includes(ui.month)) ui.month = ms[0];
  const m = ui.month;
  const sum = E.summarize(all, m);
  // 12-month window ending at the selected month
  const end = new Date(m + "-15T12:00");
  const series = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(end); d.setMonth(d.getMonth() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const s = E.summarize(all, k);
    series.push({ k, spent: s.spent, income: s.income });
  }
  const prior = series.slice(0, 11).filter(x => x.spent > 0);
  const avg = prior.length ? prior.reduce((a, x) => a + x.spent, 0) / prior.length : 0;
  const reviewN = all.filter(t => t.review).length;
  const cats = Object.entries(sum.byCat).sort((a, b) => b[1].total - a[1].total);
  const maxCat = cats.length ? cats[0][1].total : 1;
  const merchants = {};
  for (const t of all) if (t.type === E.EXPENSE && t.date.startsWith(m)) { const k = txTitle(t); (merchants[k] ||= { total: 0, n: 0 }); merchants[k].total += t.amount; merchants[k].n++; }
  const topM = Object.entries(merchants).sort((a, b) => b[1].total - a[1].total).slice(0, 8);
  const idx = ms.indexOf(m);

  el.innerHTML = `
    <div class="page-head"><h1>Overview</h1><div class="spacer"></div>
      <div class="month-pick"><button class="icon-btn" id="mPrev" aria-label="Previous month" ${idx >= ms.length - 1 ? "disabled" : ""}>‹</button>
      <span>${monthName(m)}</span><button class="icon-btn" id="mNext" aria-label="Next month" ${idx <= 0 ? "disabled" : ""}>›</button></div></div>
    ${bannersHTML()}
    <div class="tiles">
      <div class="tile"><div class="label">Spent</div><div class="value num">${fmt0.format(sum.spent)}</div>
        <div class="sub">${avg ? (sum.spent > avg ? "▲ " : "▼ ") + fmt0.format(Math.abs(sum.spent - avg)) + " vs 11-mo avg" : "&nbsp;"}</div></div>
      <div class="tile"><div class="label">Income</div><div class="value num">${fmt0.format(sum.income)}</div><div class="sub">&nbsp;</div></div>
      <div class="tile"><div class="label">Net</div><div class="value num">${sum.net < 0 ? "−" : ""}${fmt0.format(Math.abs(sum.net))}</div><div class="sub">${sum.income && sum.net >= 0 ? Math.round((sum.net / sum.income) * 100) + "% of income kept" : sum.net < 0 ? "spent more than came in" : "&nbsp;"}</div></div>
      <a class="tile" href="#review"><div class="label">To review</div><div class="value num">${reviewN}</div><div class="sub">${reviewN ? "tap to sort them out" : "all caught up ✓"}</div></a>
    </div>
    <div class="grid two">
      <div class="card"><h2>Spending by category</h2>
        ${cats.length ? `<div class="hbar-list">${cats.map(([c, v]) => {
          const subs = Object.entries(v.subs).sort((a, b) => b[1].total - a[1].total);
          const open = ui.openCat === c;
          const hasSubs = subs.some(([k]) => k);
          return `
          <div class="hbar ${open ? "open" : ""}" data-cat="${esc(c)}" aria-expanded="${open}" data-tip="${esc(`<b>${esc(c)}</b><div class=row><span>Spent</span><span>${money(v.total)}</span></div><div class=row><span>Share</span><span>${Math.round((v.total / sum.spent) * 100)}%</span></div><div class=row><span>Transactions</span><span>${v.n}</span></div>${hasSubs ? `<div class=row><span>Subcategories</span><span>${subs.filter(([k]) => k).length}</span></div>` : ""}`)}">
            <div class="lab"><span class="caret">${hasSubs ? (open ? "▾" : "▸") : ""}</span>${esc(c)}</div><div class="track"><div class="fill" style="width:${(v.total / maxCat) * 100}%"></div></div>
            <div class="val">${fmt0.format(v.total)}</div></div>
          ${open ? `<div class="hsub-list">${subs.map(([k, sv]) => `
            <div class="hbar hsub" data-cat="${esc(c)}" data-sub="${esc(k)}" data-tip="${esc(`<b>${esc(k || "No subcategory")}</b><div class=row><span>Spent</span><span>${money(sv.total)}</span></div><div class=row><span>Of ${esc(bare(c))}</span><span>${Math.round((sv.total / v.total) * 100)}%</span></div><div class=row><span>Transactions</span><span>${sv.n}</span></div>`)}">
              <div class="lab">${k ? esc(k) : '<span class="muted">No subcategory</span>'}</div><div class="track"><div class="fill" style="width:${(sv.total / v.total) * 100}%"></div></div>
              <div class="val">${fmt0.format(sv.total)}</div></div>`).join("")}
            <button class="btn small ghost hsub-all" data-all="${esc(c)}">See all ${esc(bare(c))} transactions →</button></div>` : ""}`;
        }).join("")}</div>
          <div class="legend-note">Click a category to break it into subcategories, then click one to see its transactions. Transfers between your own accounts aren't counted.</div>`
        : `<p class="muted">No spending this month.</p>`}
      </div>
      <div class="stack">
        <div class="card"><h2>Monthly spending</h2><div id="trend"></div></div>
        ${(() => {
          const subs = getSubs().filter(x => x.active);
          if (!subs.length) return "";
          const soon = subs.filter(x => x.next >= today()).sort((a, b) => a.next.localeCompare(b.next))[0];
          return `<a class="card tile-link" href="#subs"><h2 style="margin-bottom:4px">Subscriptions</h2>
            <div class="value num" style="font-size:22px;font-weight:650">${money(subs.reduce((a, x) => a + x.monthly, 0))}<span class="muted small" style="font-weight:400"> / month · ${subs.length} active</span></div>
            ${soon ? `<div class="muted small" style="margin-top:4px">Next: ${esc(soon.name)} ${money(soon.amount)} on ${shortDate(soon.next)}</div>` : ""}</a>`;
        })()}
        <div class="card"><h2>Top places</h2><div class="merchants">${topM.map(([k, v]) => `
          <div class="merchant" data-q="${esc(k)}"><span>${esc(k)} <span class="muted small">×${v.n}</span></span><span class="num">${money(v.total)}</span></div>`).join("") || `<p class="muted">Nothing yet.</p>`}</div></div>
      </div>
    </div>`;

  bindBanners(el);
  $("#mPrev").onclick = () => { ui.month = ms[idx + 1]; render(); };
  $("#mNext").onclick = () => { ui.month = ms[idx - 1]; render(); };
  const goTx = (cat, sub) => { ui.filters = { q: "", month: m, account: "", category: cat, sub: sub ?? "", type: "expense" }; location.hash = "transactions"; };
  $$(".hbar", el).forEach(h => {
    h.onclick = () => {
      if (h.classList.contains("hsub")) return goTx(h.dataset.cat, h.dataset.sub || "__none");
      const subs = sum.byCat[h.dataset.cat]?.subs || {};
      if (!Object.keys(subs).some(k => k)) return goTx(h.dataset.cat);
      ui.openCat = ui.openCat === h.dataset.cat ? null : h.dataset.cat; render();
    };
    bindTip(h, h.dataset.tip);
  });
  $$("[data-all]", el).forEach(b => (b.onclick = () => goTx(b.dataset.all)));
  $$(".merchant", el).forEach(h => (h.onclick = () => { ui.filters = { q: h.dataset.q, month: m, account: "", category: "", sub: "", type: "" }; location.hash = "transactions"; }));
  drawTrend($("#trend"), series, m);
}

function drawTrend(el, series, sel) {
  const W = 380, H = 180, pl = 40, pr = 6, pt = 10, pb = 24;
  const max = Math.max(...series.map(s => s.spent), 1);
  const step = niceStep(max / 3);
  const top = Math.ceil(max / step) * step;
  const bw = (W - pl - pr) / series.length;
  const y = v => pt + (H - pt - pb) * (1 - v / top);
  let g = "";
  for (let v = 0; v <= top + 0.01; v += step)
    g += `<line class="gridline" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text class="axis-label" x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + "k" : v}</text>`;
  const bars = series.map((s, i) => {
    const x = pl + i * bw + bw * 0.18, w = bw * 0.64, h = Math.max(0, y(0) - y(s.spent));
    const r = Math.min(4, w / 2, h);
    const path = h > 0 ? `M${x},${y(0)} V${y(0) - h + r} q0,-${r} ${r},-${r} H${x + w - r} q${r},0 ${r},${r} V${y(0)} Z` : "";
    const lab = new Date(s.k + "-15T12:00").toLocaleDateString("en-CA", { month: "narrow" });
    return `<g data-i="${i}"><rect class="hit" x="${pl + i * bw}" y="${pt}" width="${bw}" height="${H - pt}"/>
      <path class="bar ${s.k === sel ? "sel" : ""}" d="${path}"/>
      <text class="axis-label" x="${x + w / 2}" y="${H - 6}" text-anchor="middle" ${s.k === sel ? 'style="fill:var(--text);font-weight:600"' : ""}>${lab}</text></g>`;
  }).join("");
  el.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending per month, last 12 months">${g}${bars}</svg>
    <div class="legend-note">Last 12 months. Darker bar = selected month. Click a bar to jump to it.</div>`;
  $$("g[data-i]", el).forEach(n => {
    const s = series[+n.dataset.i];
    bindTip(n, `<b>${monthName(s.k)}</b><div class=row><span>Spent</span><span>${money(s.spent)}</span></div><div class=row><span>Income</span><span>${money(s.income)}</span></div><div class=row><span>Net</span><span>${money(s.income - s.spent)}</span></div>`);
    n.onclick = () => { if (months().includes(s.k)) { ui.month = s.k; render(); } };
  });
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(x || 1))); const n = x / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

function bindTip(node, html) {
  const tip = $("#tip");
  const show = e => {
    tip.innerHTML = html; tip.hidden = false;
    const pt = e.touches ? e.touches[0] : e;
    const r = tip.getBoundingClientRect();
    let x = pt.clientX + 14, y = pt.clientY + 14;
    if (x + r.width > innerWidth - 8) x = pt.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = pt.clientY - r.height - 14;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  };
  node.addEventListener("pointermove", show);
  node.addEventListener("pointerleave", hideTip);
}
function hideTip() { const t = $("#tip"); if (t) t.hidden = true; }

// =============================================================== transactions
function filtered() {
  const f = ui.filters, q = norm(f.q);
  return live().filter(t =>
    (!f.month || t.date.startsWith(f.month)) &&
    (!f.account || t.account === f.account || t.toAccount === f.account) &&
    (!f.category || [t, ...(t.splits || [])].some(p => p.category === f.category &&
      (!f.sub || (f.sub === "__none" ? !p.sub : p.sub === f.sub)))) &&
    (!f.type || t.type === f.type) &&
    (!q || norm([t.note, t.raw, t.desc, t.category, t.sub, t.account, t.toAccount, t.amount.toFixed(2)].join(" ")).includes(q))
  ).sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || 0) - (a.updatedAt || 0));
}
const norm = E.norm;

function transactions(el) {
  const f = ui.filters;
  const allCats = [...new Set([...categoryList(E.EXPENSE), ...categoryList(E.INCOME)].map(c => c.name))].sort((a, b) => bare(a).localeCompare(bare(b)));
  el.innerHTML = `
    <div class="page-head"><h1>Activity</h1><div class="spacer"></div><label class="btn" title="Scan a receipt and split it by category">📷 Receipt<input type="file" id="rcptIn" accept="image/*" hidden></label><button class="btn primary" id="addTx">＋ Add</button></div>
    <div class="filters">
      <input type="search" id="fq" placeholder="Search store, note, amount…" value="${esc(f.q)}" aria-label="Search">
      <select id="fm" aria-label="Month"><option value="">All months</option>${months().map(m => `<option value="${m}" ${m === f.month ? "selected" : ""}>${monthName(m)}</option>`).join("")}</select>
      <select id="fa" aria-label="Account"><option value="">All accounts</option>${accountList().map(a => `<option ${a === f.account ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>
      <select id="fc" aria-label="Category"><option value="">All categories</option>${allCats.map(c => `<option ${c === f.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
      ${f.category ? (() => {
        const subs = [...new Set(live().filter(t => t.category === f.category && t.sub).map(t => t.sub))].sort();
        return subs.length ? `<select id="fs" aria-label="Subcategory"><option value="">All subcategories</option>${subs.map(x => `<option ${x === f.sub ? "selected" : ""}>${esc(x)}</option>`).join("")}<option value="__none" ${f.sub === "__none" ? "selected" : ""}>No subcategory</option></select>` : "";
      })() : ""}
      <select id="ft" aria-label="Type"><option value="">All types</option>${[["expense", "Spending"], ["income", "Income"], ["transfer", "Transfers"]].map(([v, l]) => `<option value="${v}" ${v === f.type ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div>
    <div id="txSummary" class="muted small" style="margin:-6px 4px 4px"></div>
    <div id="txList"></div>`;
  const upd = () => { ui.limit = 150; drawList(); };
  $("#fq").oninput = e => { f.q = e.target.value; upd(); };
  for (const [id, k] of [["fm", "month"], ["fa", "account"], ["ft", "type"]]) $("#" + id).onchange = e => { f[k] = e.target.value; upd(); };
  $("#fc").onchange = e => { f.category = e.target.value; f.sub = ""; transactions(el); };
  if ($("#fs")) $("#fs").onchange = e => { f.sub = e.target.value; upd(); };
  $("#addTx").onclick = () => openEdit(null);
  $("#rcptIn").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) scanReceipt(f, null); };
  drawList();
}

function drawList() {
  const list = filtered();
  const spent = list.filter(t => t.type === E.EXPENSE).reduce((a, t) => a + t.amount, 0);
  const inc = list.filter(t => t.type === E.INCOME).reduce((a, t) => a + t.amount, 0);
  $("#txSummary").textContent = `${list.length} transactions · spent ${money(spent)} · income ${money(inc)}`;
  const shown = list.slice(0, ui.limit);
  const byDay = {};
  for (const t of shown) (byDay[t.date] ||= []).push(t);
  $("#txList").innerHTML = shown.length ? Object.entries(byDay).map(([d, ts]) => `
    <div class="tx-day"><div class="tx-day-head"><span>${dayName(d)}</span></div>
      ${ts.map(t => `<div class="tx" data-id="${t.id}" tabindex="0" role="button">
        <div class="ico">${esc(txIcon(t))}</div>
        <div class="main"><div class="title">${t.review ? '<span class="flag" title="Needs review"></span>' : ""}${esc(txTitle(t))}</div><div class="meta">${esc(txMeta(t))}</div></div>
        ${amtHTML(t)}</div>`).join("")}</div>`).join("")
    + (list.length > shown.length ? `<div style="text-align:center;margin-top:16px"><button class="btn" id="more">Show more (${list.length - shown.length} left)</button></div>` : "")
    : `<div class="card empty"><div class="big">🔍</div><p>No transactions match.</p></div>`;
  $$(".tx", $("#txList")).forEach(n => { n.onclick = () => openEdit(S.txs[n.dataset.id]); n.onkeydown = e => { if (e.key === "Enter") n.click(); }; });
  const more = $("#more"); if (more) more.onclick = () => { ui.limit += 300; drawList(); };
}

// ================================================================ edit dialog
function openEdit(t, onDone) {
  const isNew = !t;
  t = t ? { ...t } : { id: uid(), date: today(), account: accountList()[0] || "", amount: 0, type: E.EXPENSE, category: "", sub: "", note: "", desc: "", raw: "", source: "manual" };
  const dlg = $("#editDlg");
  const accts = accountList();
  const sameMerchant = t.note ? live().filter(x => x.id !== t.id && x.note === t.note && x.type === t.type) : [];
  dlg.innerHTML = `<form class="dlg" method="dialog">
    <div class="dlg-head"><h2 style="margin:0">${isNew ? "Add transaction" : "Edit transaction"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    ${t.raw ? `<div class="rv-raw">${esc(t.raw)}${t.file ? `<br><span class="small">from ${esc(t.file)}</span>` : ""}</div>` : ""}
    ${t.review ? `<div class="rv-why">${esc(t.review)}</div>` : ""}
    <div class="seg" id="typeSeg">${[["expense", "Spending"], ["income", "Income"], ["transfer", "Transfer"]].map(([v, l]) => `<button type="button" data-v="${v}" class="${t.type === v ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="two">
      <label class="field">Amount<input type="number" step="0.01" min="0" name="amount" value="${t.amount || ""}" required inputmode="decimal"></label>
      <label class="field">Date<input type="date" name="date" value="${t.date}" required></label>
    </div>
    <div class="two">
      <label class="field"><span id="acctLab">Account</span><input type="text" name="account" list="acctList" value="${esc(t.account)}"></label>
      <label class="field" id="toWrap">To account<input type="text" name="toAccount" list="acctList" value="${esc(t.toAccount || "")}"></label>
      <label class="field" id="catWrap">Category<select name="category"></select></label>
    </div>
    <datalist id="acctList">${accts.map(a => `<option value="${esc(a)}">`).join("")}</datalist>
    <div class="two" id="subRow">
      <label class="field">Subcategory<select name="sub"></select></label>
      <label class="field">Name / store<input type="text" name="note" value="${esc(t.note)}"></label>
    </div>
    <label class="field">Note<input type="text" name="desc" value="${esc(t.desc)}" placeholder="optional"></label>
    ${!isNew ? `<div id="splitWrap" class="split-box">
      ${t.splits?.length ? `<div class="small"><b>Split from receipt</b>${t.receipt?.store ? " · " + esc(t.receipt.store) : ""}</div>
        ${t.splits.map(s => `<div class="split-line"><span>${esc(s.category)}${s.sub ? ` <span class="muted">· ${esc(s.sub)}</span>` : ""}<br><span class="muted small">${esc(s.items.slice(0, 4).join(", "))}${s.items.length > 4 ? ` +${s.items.length - 4}` : ""}</span></span><span class="num">${money(s.amount)}</span></div>`).join("")}
        <div class="row-gap"><button type="button" class="btn small" id="splitEdit">Edit items</button><label class="btn small ghost">New photo<input type="file" accept="image/*" id="splitPhoto" hidden></label><button type="button" class="btn small ghost" id="splitRemove">Remove split</button></div>`
      : `<label class="btn small">📷 Split with a receipt photo<input type="file" accept="image/*" id="splitPhoto" hidden></label>`}
    </div>` : ""}
    <div id="applyWrap" class="stack" style="gap:6px">
      ${sameMerchant.length ? `<label class="check"><input type="checkbox" name="applyAll"> Also set the category on ${sameMerchant.length} other “${esc(t.note)}” transaction${sameMerchant.length > 1 ? "s" : ""}</label>` : ""}
      <label class="check" id="trackWrap"><input type="checkbox" name="trackSub" ${(S.rules.subs_force || []).includes(E.norm(t.note || (t.raw ? E.cleanNote(t.raw) : ""))) ? "checked" : ""}> Track as a subscription</label>
      ${t.raw ? `<label class="check"><input type="checkbox" name="remember" ${t.review ? "checked" : ""}> Remember this category for “${esc(E.cleanNote(t.raw))}” on future imports</label>` : ""}
    </div>
    <div class="dlg-foot">
      ${isNew ? "" : `<button type="button" class="btn danger left" id="delTx">Delete</button>`}
      <button class="btn" value="cancel" formnovalidate>Cancel</button>
      <button class="btn primary" value="save" id="saveTx">${t.review ? "Save & mark reviewed" : "Save"}</button>
    </div></form>`;
  const form = $("form", dlg);
  let type = t.type;
  const fillCats = () => {
    const sel = form.category;
    sel.innerHTML = catOptions(type, t.type === type ? t.category : "");
    if (!t.category || t.type !== type) sel.value = categoryList(type)[0]?.name || "";
    fillSubs();
  };
  const fillSubs = () => {
    const keep = t.type === type && form.category.value === t.category ? t.sub : "";
    form.sub.innerHTML = subOptions(type, form.category.value, keep);
    form.sub.value = keep || "";
  };
  form.sub.onchange = () => onSubSelect(form.sub, type, form.category.value);
  const applyType = () => {
    const tr = type === E.TRANSFER;
    $("#toWrap").hidden = !tr; $("#catWrap").hidden = tr; $("#subRow").querySelector("label").hidden = tr;
    $("#acctLab").textContent = tr ? "From account" : "Account";
    $("#applyWrap").hidden = tr;
    $("#trackWrap").hidden = type !== E.EXPENSE;
    if ($("#splitWrap")) $("#splitWrap").hidden = type !== E.EXPENSE;
    $("#catWrap").classList.toggle("dim", !!t.splits?.length);
    $$("#typeSeg button").forEach(b => b.classList.toggle("on", b.dataset.v === type));
  };
  $$("#typeSeg button").forEach(b => (b.onclick = () => { type = b.dataset.v; fillCats(); applyType(); }));
  form.category.onchange = () => { onCatSelect(form.category, type); fillSubs(); };
  fillCats(); applyType();
  if ($("#splitPhoto")) $("#splitPhoto").onchange = e => { const f = e.target.files[0]; if (f) { dlg.close(); scanReceipt(f, S.txs[t.id]); } };
  if ($("#splitEdit")) $("#splitEdit").onclick = () => { dlg.close(); openReceipt({ ...S.txs[t.id].receipt }, S.txs[t.id]); };
  if ($("#splitRemove")) $("#splitRemove").onclick = () => { touch(S.txs[t.id], { splits: null, receipt: null }); save(); dlg.close(); render(); toast("Split removed"); };
  if ($("#delTx")) $("#delTx").onclick = () => {
    if (!confirm("Delete this transaction?")) return;
    touch(S.txs[t.id], { deleted: true }); save(); dlg.close(); render(); toast("Deleted");
  };
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const fd = new FormData(form);
    const amt = Math.abs(parseFloat(fd.get("amount")));
    if (!amt) { e.preventDefault(); form.amount.focus(); return; }
    const ch = {
      type, amount: Math.round(amt * 100) / 100, date: fd.get("date"), account: fd.get("account").trim(),
      toAccount: type === E.TRANSFER ? fd.get("toAccount").trim() : "",
      category: type === E.TRANSFER ? "" : fd.get("category"), sub: type === E.TRANSFER || fd.get("sub") === "__newsub" ? "" : (fd.get("sub") || "").trim(),
      note: fd.get("note").trim(), desc: fd.get("desc").trim(), review: "",
    };
    const base = isNew ? t : S.txs[t.id];
    touch(base, ch);
    let extra = 0;
    if (fd.get("applyAll")) for (const x of sameMerchant) { touch(S.txs[x.id], { category: ch.category, sub: ch.sub, review: "" }); extra++; }
    if (fd.get("remember") && t.raw && type !== E.TRANSFER) rememberRule(t.raw, ch);
    const subKey = E.norm(ch.note || (t.raw ? E.cleanNote(t.raw) : ""));
    const forced = new Set(S.rules.subs_force || []);
    const wasForced = forced.has(subKey);
    if (type === E.EXPENSE && subKey && !!fd.get("trackSub") !== wasForced) {
      if (fd.get("trackSub")) forced.add(subKey); else forced.delete(subKey);
      S.rules.subs_force = [...forced];
    }
    save({ rules: !!fd.get("remember") || (!!fd.get("trackSub") !== wasForced) });
    render(); onDone?.();
    toast(isNew ? "Added" : extra ? `Saved, plus ${extra} more` : "Saved");
  };
  dlg.showModal();
  if (isNew) form.amount.focus();
}

function rememberRule(raw, ch) {
  const note = E.cleanNote(raw);
  const match = escapeRe(note);
  const r = S.rules;
  if (ch.type === E.INCOME) {
    r.bank_rules = (r.bank_rules || []).filter(x => x.match !== match);
    r.bank_rules.unshift({ match, type: "income", note: ch.note || note, category: ch.category, sub: ch.sub });
  } else {
    r.merchant_rules = (r.merchant_rules || []).filter(x => x.match !== match);
    r.merchant_rules.unshift({ match, note: ch.note || note, category: ch.category, sub: ch.sub });
  }
}

// ===================================================================== review
function review(el) {
  const list = live().filter(t => t.review).sort((a, b) => b.date.localeCompare(a.date));
  const groups = {};
  for (const t of list) (groups[t.review] ||= []).push(t);
  el.innerHTML = `<div class="page-head"><h1>Review</h1><div class="spacer"></div>
      ${list.length ? `<span class="muted">${list.length} to check</span>` : ""}</div>
    ${list.length ? `<p class="muted" style="margin-top:-8px">Pick the right category and tap <b>OK</b>. “Remember” teaches the app so the same store is sorted automatically next time.</p>
    <div class="filters"><select id="rvGroup"><option value="">All reasons (${list.length})</option>${Object.entries(groups).map(([k, v]) => `<option value="${esc(k)}">${esc(k)} (${v.length})</option>`).join("")}</select></div>
    <div id="rvList"></div>`
    : `<div class="card empty"><div class="big">✅</div><h2>All caught up</h2><p>Nothing needs a second look.</p></div>`}`;
  if (!list.length) return;
  const draw = () => {
    const g = $("#rvGroup").value;
    const items = (g ? groups[g] : list).slice(0, 60);
    $("#rvList").innerHTML = items.map(t => `
      <div class="card rv" data-id="${t.id}">
        <div class="rv-top"><div><b>${esc(txTitle(t))}</b> <span class="muted small">${dayName(t.date)} · ${esc(t.type === E.TRANSFER ? txMeta(t) : t.account)}</span></div>${amtHTML(t)}</div>
        ${t.raw ? `<div class="rv-raw">${esc(t.raw)}</div>` : ""}
        <div class="rv-why">${esc(t.review)}</div>
        ${t.type === E.TRANSFER ? `<div class="rv-row"><button class="btn small" data-act="edit">Fix transfer…</button><button class="btn small" data-act="ok">It's fine</button></div>` : `
        <div class="rv-row">
          <select data-f="category" aria-label="Category">${catOptions(t.type, t.category)}</select>
          <select data-f="sub" aria-label="Subcategory">${subOptions(t.type, t.category, t.sub)}</select>
        </div>
        <div class="rv-row">
          <input type="text" data-f="note" value="${esc(t.note)}" aria-label="Name / store" placeholder="Name / store">
        </div>
        <div class="rv-row">
          ${t.raw ? `<label class="check small"><input type="checkbox" data-f="remember"> Remember</label>` : ""}
          <span style="flex:1"></span>
          <button class="btn small ghost" data-act="edit">More…</button>
          <button class="btn small primary" data-act="ok">OK</button>
        </div>`}
      </div>`).join("") + ((g ? groups[g] : list).length > 60 ? `<p class="muted small" style="text-align:center">Showing 60 — the rest appear as you clear these.</p>` : "");
    $$(".rv", $("#rvList")).forEach(card => {
      const t = S.txs[card.dataset.id];
      const sel = $("[data-f=category]", card), subSel = $("[data-f=sub]", card);
      if (sel) sel.onchange = () => { onCatSelect(sel, t.type); subSel.innerHTML = subOptions(t.type, sel.value, ""); };
      if (subSel) subSel.onchange = () => onSubSelect(subSel, t.type, sel.value);
      $$("[data-act]", card).forEach(b => b.onclick = () => {
        if (b.dataset.act === "edit") return openEdit(t);
        const ch = { review: "" };
        if (sel) { ch.category = sel.value; ch.sub = subSel.value === "__newsub" ? "" : subSel.value; ch.note = $("[data-f=note]", card).value.trim() || t.note; }
        if ($("[data-f=remember]", card)?.checked) { rememberRule(t.raw, { ...t, ...ch }); save({ rules: true }); }
        touch(t, ch); save();
        card.style.transition = "opacity .2s"; card.style.opacity = 0;
        setTimeout(() => { if (!live().some(x => x.review)) render(); else { review(el); } }, 200);
      });
    });
  };
  if (ui.rvGroup && groups[ui.rvGroup]) $("#rvGroup").value = ui.rvGroup;
  $("#rvGroup").onchange = () => { ui.rvGroup = $("#rvGroup").value; draw(); };
  draw();
}

// ===================================================================== import
async function readFile(file) {
  const name = file.name, lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const items = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      for (const it of tc.items) if (it.str && it.str.trim()) items.push({ page: p, x: it.transform[4], y: it.transform[5], s: it.str });
    }
    return { name, kind: "pdf", items };
  }
  if (/\.(xlsx|xls|ods)$/.test(lower)) {
    const XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs");
    const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
    const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
    return { name, kind: "grid", grid };
  }
  const text = await file.text();
  if (lower.endsWith(".json")) return { name, kind: "json", text };
  return { name, kind: "csv", text };
}

async function handleFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  toast("Reading " + files.length + " file" + (files.length > 1 ? "s" : "") + "…", 60000);
  const parsed = [];
  for (const f of files) {
    try { parsed.push(await readFile(f)); }
    catch (e) { parsed.push({ name: f.name, kind: "error", error: "Couldn't read: " + e.message }); }
  }
  // JSON: a Pocketbook backup or a rules file
  for (const j of parsed.filter(p => p.kind === "json")) {
    try {
      const data = JSON.parse(j.text);
      if (data.txs && data.rules) { await restoreBackup(data); j.done = `Backup merged (${Object.keys(data.txs).length} transactions)`; }
      else if (data.merchant_rules || data.accounts) {
        if (confirm(`Replace your categorizing rules with the ones in ${j.name}?`)) { S.rules = { ...DEFAULT_RULES, ...data }; save({ rules: true }); j.done = "Rules loaded"; }
        else j.done = "Skipped";
      } else j.error = "Unrecognised JSON file";
    } catch (e) { j.error = "Bad JSON: " + e.message; }
  }
  const stmt = parsed.filter(p => ["csv", "pdf", "grid"].includes(p.kind));
  const extra = parsed.filter(p => !["csv", "pdf", "grid"].includes(p.kind)).map(p => ({ name: p.name, error: p.error, done: p.done }));
  ui.pending = { files: stmt, extra };
  runConvert();
  $("#toast").hidden = true;
  if (current() !== "import") location.hash = "import"; else render();
}

function runConvert() {
  const p = ui.pending; if (!p) return;
  // Money Manager history first so statement lines can be matched against it
  const res = E.convert(p.files, S.rules, live());
  p.balances = res.balances; p.coverage = res.coverage;
  p.info = res.info; p.txs = res.txs;
  ui.importTab = p.txs.some(t => t.status === "new") ? "new" : "all";
}

async function restoreBackup(data) {
  const before = Object.keys(S.txs).length;
  S = Store.merge(S, { txs: {}, ...data });
  await Store.set("state", S); save();
  return Object.keys(S.txs).length - before;
}

function importView(el) {
  const p = ui.pending;
  el.innerHTML = `<div class="page-head"><h1>Import</h1></div>
    <div class="drop" id="drop">
      <div class="big" style="font-size:34px">📄</div>
      <p><b>Drop statement files here</b> or</p>
      <p><label class="btn primary">Choose files<input type="file" id="fileIn" multiple accept=".csv,.pdf,.xls,.xlsx,.json,text/csv,application/pdf" hidden></label></p>
      <p class="muted small">Bank CSV downloads (TD, Wealthsimple and most other banks), PC Financial PDF statements,<br>Money Manager exports (.xls/.xlsx), or a Pocketbook backup. Files never leave this device.</p>
    </div>
    ${canFolder ? `<div class="card banner" style="margin-top:12px"><span>📂 ${folderState === "none" ? "<b>Auto-import folder:</b> pick the folder you save statement downloads to, and new files in it are imported whenever you open Pocketbook." : `<b>Auto-import folder</b> is on${settings.folderScan ? " · last checked " + new Date(settings.folderScan).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""}.`}</span>
      <span class="row-gap">${folderState === "none" ? `<button class="btn small primary" id="pickFolder">Choose folder…</button>` : `<button class="btn small" data-act="scan">Check now</button><button class="btn small ghost" id="pickFolder">Change</button><button class="btn small ghost" id="dropFolder">Turn off</button>`}</span></div>`
    : `<p class="muted small" style="margin-top:10px">Tip: on a computer, Chrome or Edge can watch a folder and import new statement files automatically.</p>`}
    <div id="importResult"></div>
    ${!p ? `<details class="card" style="margin-top:16px"><summary>Where do I get my statements?</summary>
      <ul class="small">
        <li><b>TD (chequing, savings, TFSA, credit card)</b>: EasyWeb → select account → <i>Download</i> → choose dates → <i>Spreadsheet (.csv)</i>. TD lets you go back about 18 months.</li>
        <li><b>Wealthsimple</b>: web app → Activity → <i>Export</i> (CSV), or Settings → Documents for monthly statements.</li>
        <li><b>PC Financial Mastercard</b>: pcfinancial.ca → Statements → download the PDF for each month.</li>
        <li><b>Other banks</b>: look for “Download transactions” → CSV. Any CSV with Date, Description and Amount (or Debit/Credit) columns works.</li>
        <li><b>Money Manager app</b>: Settings → Backup → Export to Excel, then import the file here to bring in your history with your categories.</li>
      </ul>
      <p class="small muted">Import as often as you like — anything already in the app is recognised and skipped.</p></details>` : ""}`;
  const drop = $("#drop");
  bindBanners(el);
  if ($("#pickFolder")) $("#pickFolder").onclick = pickFolder;
  if ($("#dropFolder")) $("#dropFolder").onclick = async () => { await Store.set("folder", null); folderState = "none"; render(); };
  $("#fileIn").onchange = e => handleFiles(e.target.files);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); handleFiles(e.dataTransfer.files); };
  if (p) drawImport();
}

function drawImport() {
  const p = ui.pending, box = $("#importResult");
  const counts = { new: 0, exists: 0, dup: 0, skipped: 0 };
  for (const t of p.txs) counts[t.status]++;
  const sel = p.txs.filter(t => t.include).length;
  const confirms = p.txs.filter(t => t.status === "exists" && t.matchId && S.txs[t.matchId]?.source === "wallet" && !S.txs[t.matchId].confirmed).length;
  const accts = accountList();
  const tabs = [["new", `New (${counts.new})`], ["exists", `Already have (${counts.exists + counts.dup})`], ["skipped", `Skipped (${counts.skipped})`], ["all", "All"]];
  const rows = p.txs.filter(t => ui.importTab === "all" || t.status === ui.importTab || (ui.importTab === "exists" && t.status === "dup"));
  box.innerHTML = `
    <div class="file-list">${[...p.info, ...p.extra].map((f, i) => `
      <div class="card file-row">
        <div class="name">${esc(f.name)}</div>
        ${f.error ? `<span class="err small">${esc(f.error)}</span>` : f.done ? `<span class="small">${esc(f.done)}</span>` : `
          <span class="muted small">${f.kind === "mm" ? "Money Manager history" : f.kind === "ws" ? "Wealthsimple" : f.kind === "card" ? "Credit card" : f.kind === "generic" ? "Bank CSV" : "Bank account"} · ${f.rows} rows · ${f.from} → ${f.to}${f.note ? " · " + esc(f.note) : ""}</span>
          ${f.kind === "mm" || f.kind === "ws" ? `<span class="small">${esc(f.account)}</span>` : `
          <select data-file="${i}" aria-label="Account for ${esc(f.name)}">
            ${f.account ? "" : `<option value="">Which account is this?</option>`}
            ${[...new Set([f.account, ...accts].filter(Boolean))].map(a => `<option ${a === f.account ? "selected" : ""}>${esc(a)}</option>`).join("")}
            <option value="__new">＋ New account…</option></select>`}`}
      </div>`).join("")}</div>
    ${p.txs.length ? `
    <div class="page-head" style="margin-bottom:10px">
      <div class="seg" id="impTabs">${tabs.map(([k, l]) => `<button data-k="${k}" class="${ui.importTab === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="spacer"></div>
      <button class="btn" id="impCancel">Clear</button>
      <button class="btn primary" id="impGo" ${sel || confirms ? "" : "disabled"}>${sel ? `Add ${sel} transaction${sel === 1 ? "" : "s"}` : `Confirm ${confirms} Apple Pay purchase${confirms === 1 ? "" : "s"}`}</button>
    </div>
    <p class="muted small" style="margin:-4px 0 10px">${counts.new ? `Anything marked <span class="flag"></span> will wait for you in Review. You can change categories now or later.` : "Nothing new in these files — it's all already in the app."}</p>
    <div class="table-wrap" style="max-height:60vh">
      <table><thead><tr><th></th><th>Date</th><th>Account</th><th>Description</th><th>Category</th><th class="r">Amount</th></tr></thead>
      <tbody>${rows.slice(0, 500).map(t => {
        const i = p.txs.indexOf(t);
        return `<tr>
          <td><input type="checkbox" data-inc="${i}" ${t.include ? "checked" : ""} aria-label="Include"></td>
          <td class="num" style="white-space:nowrap">${t.date}</td>
          <td class="small">${esc(t.type === E.TRANSFER ? (t.account || "?") + " → " + (t.toAccount || "?") : t.account)}</td>
          <td>${t.review && t.status === "new" ? '<span class="flag"></span>' : ""}${esc(txTitle(t))}<div class="raw">${esc(t.status === "new" ? t.raw || t.desc : t.status === "exists" ? "matches " + (t.match || "") : t.status === "dup" ? "already imported" : t.review)}</div></td>
          <td>${t.type === E.TRANSFER ? '<span class="muted small">Transfer</span>' : t.status === "new" ? `<select data-cat="${i}">${catOptions(t.type, t.category)}</select><select data-sub="${i}" style="margin-top:4px">${subOptions(t.type, t.category, t.sub)}</select>` : esc(t.category) + (t.sub ? ` <span class="muted small">· ${esc(t.sub)}</span>` : "")}</td>
          <td class="r num" style="white-space:nowrap">${t.type === E.INCOME ? "+" : t.type === E.EXPENSE ? "−" : ""}${money(t.amount)}</td></tr>`;
      }).join("")}</tbody></table>
      ${rows.length > 500 ? `<p class="muted small" style="padding:8px 12px">Showing first 500 of ${rows.length}.</p>` : ""}
    </div>` : ""}`;
  $$("[data-file]", box).forEach(s => s.onchange = () => {
    let v = s.value;
    if (v === "__new") { v = prompt("Account name (e.g. “RBC Chequing”):")?.trim(); if (!v) { drawImport(); return; } }
    const f = p.files.find(x => x.name === p.info[+s.dataset.file].name);
    if (f) f.account = v;
    runConvert(); drawImport();
  });
  $$("#impTabs button", box).forEach(b => b.onclick = () => { ui.importTab = b.dataset.k; drawImport(); });
  $$("[data-inc]", box).forEach(c => c.onchange = () => { p.txs[+c.dataset.inc].include = c.checked; drawImport(); });
  $$("[data-cat]", box).forEach(s => s.onchange = () => {
    const t = p.txs[+s.dataset.cat];
    onCatSelect(s, t.type);
    t.category = s.value; t.sub = ""; t.review = "";
    $(`[data-sub="${s.dataset.cat}"]`, box).innerHTML = subOptions(t.type, t.category, "");
  });
  $$("[data-sub]", box).forEach(s => s.onchange = () => {
    const t = p.txs[+s.dataset.sub];
    t.sub = onSubSelect(s, t.type, t.category);
  });
  if ($("#impCancel")) $("#impCancel").onclick = () => { ui.pending = null; render(); };
  if ($("#impGo")) $("#impGo").onclick = () => {
    const n = commitImport(p.txs);
    applyStatementInfo(p);
    const keys = p.files.map(f => f.seenKey).filter(Boolean);
    if (keys.length) Store.get("seenFiles").then(seen => { seen = seen || {}; keys.forEach(k => (seen[k] = 1)); Store.set("seenFiles", seen); });
    ui.pending = null;
    const rv = live().filter(t => t.review).length;
    toast(n ? `Added ${n} transactions${rv ? ` · ${rv} to review` : ""}` : "Apple Pay purchases matched to your statement", 5000);
    location.hash = rv ? "review" : "overview";
  };
}

/** Add the included rows of a convert() result. Returns how many were added. */
function commitImport(txs) {
  const now = Date.now();
  let n = 0;
  for (const t of txs) {
    // a statement line that matches an Apple Pay entry confirms it: keep the entry, attach the bank's wording
    if (t.status === "exists" && t.matchId && S.txs[t.matchId]?.source === "wallet" && !S.txs[t.matchId].confirmed)
      touch(S.txs[t.matchId], { raw: t.raw, confirmed: true });
    if (!t.include) continue;
    const { include, status, match, matchId, file, ...rest } = t;
    S.txs[t.id] = { ...rest, file: file || "", updatedAt: now };
    n++;
  }
  // Money Manager history brings its categories along
  for (const t of txs) if (t.include && t.category && t.type !== E.TRANSFER) {
    const key = t.type === E.INCOME ? "income" : "expense";
    if (!S.categories[key].some(c => c.name === t.category)) S.categories[key].push({ name: t.category, subs: [] });
  }
  save({ categories: true });
  return n;
}

// =================================================================== receipts
let tessLoad;
function loadTesseract() {
  return (tessLoad ||= new Promise((res, rej) => {
    if (window.Tesseract) return res(window.Tesseract);
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
    s.onload = () => res(window.Tesseract); s.onerror = () => { tessLoad = null; rej(new Error("Couldn't load the text reader (are you offline?)")); };
    document.head.appendChild(s);
  }));
}
/** Downscale + greyscale + stretch contrast: faster and more accurate OCR, kinder to phone memory. */
async function prepImage(file) {
  const bmp = await createImageBitmap(file).catch(async () => {
    const img = new Image(); img.src = URL.createObjectURL(file); await img.decode(); return img;
  });
  const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const im = g.getImageData(0, 0, c.width, c.height), px = im.data;
  let lo = 255, hi = 0;
  const lum = new Uint8ClampedArray(px.length / 4);
  for (let i = 0; i < lum.length; i++) { const v = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) | 0; lum[i] = v; }
  const hist = new Array(256).fill(0); for (const v of lum) hist[v]++;
  let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > lum.length * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > lum.length * 0.02) { hi = v; break; } }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < lum.length; i++) { const v = Math.max(0, Math.min(255, ((lum[i] - lo) * 255) / span)); px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; }
  g.putImageData(im, 0, 0);
  return c;
}
async function scanReceipt(file, tx) {
  toast("Reading receipt… 0%", 120000);
  try {
    const T = await loadTesseract();
    const canvas = await prepImage(file);
    const worker = await T.createWorker("eng", 1, { logger: m => { if (m.status === "recognizing text") $("#toast").textContent = `Reading receipt… ${Math.round(m.progress * 100)}%`; } });
    await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(canvas);
    await worker.terminate();
    $("#toast").hidden = true;
    const r = E.parseReceipt(data.text);
    if (!r.items.length) toast("Couldn't find item prices on that photo — you can type them in.", 6000);
    r.items = r.items.map(i => ({ ...i, ...categorizeItem(i.name, r.store, tx) }));
    r.raw = data.text;
    openReceipt(r, tx);
  } catch (e) { toast("Receipt scan failed: " + e.message, 7000); console.error(e); }
}

function findCat(re, fallback) {
  const list = categoryList(E.EXPENSE);
  return list.find(c => re.test(bare(c.name)) || re.test(c.name))?.name || fallback;
}
function findSub(cat, re, fallback) {
  return subsOf(E.EXPENSE, cat).find(x => re.test(x)) || fallback;
}
const BUCKET_TO = {
  pet: () => { const c = findCat(/🐈|🐕|🐾|🐶|🐱|\bpets?\b|\bcats?\b|\bdogs?\b/i, "🐾 Pets"); return [c, findSub(c, /food/i, "")]; },
  grocery: () => { const c = findCat(/^food|grocer/i, "🍜 Food"); return [c, findSub(c, /grocer/i, "Groceries")]; },
  prepared: () => { const c = findCat(/^food/i, "🍜 Food"); return [c, findSub(c, /eating out|restaurant|take ?out/i, "Eating out")]; },
  alcohol: () => { const c = findCat(/^food/i, "🍜 Food"); return [c, findSub(c, /alcohol|drinks|liquor/i, "Alcohol")]; },
  household: () => { const c = findCat(/household|housing|home/i, "🏠 Housing"); return [c, findSub(c, /suppl|clean|household/i, c.match(/household/i) ? "" : "Supplies")]; },
  personal: () => { const c = findCat(/personal care/i, null) || findCat(/shopping/i, "💄 Shopping"); return [c, c.match(/personal/i) ? "" : findSub(c, /personal|beauty|care/i, "Personal care")]; },
  pharmacy: () => { const c = findCat(/health/i, "🧘🏼 Health"); return [c, findSub(c, /pharm|medic/i, "Pharmacy")]; },
  electronics: () => { const c = findCat(/electronic/i, null) || findCat(/shopping/i, "💄 Shopping"); return [c, c.match(/electronic/i) ? "" : findSub(c, /electronic|tech/i, "Electronics")]; },
  clothing: () => { const c = findCat(/cloth/i, null) || findCat(/shopping/i, "💄 Shopping"); return [c, c.match(/cloth/i) ? "" : findSub(c, /cloth|apparel/i, "Clothes")]; },
  office: () => { const c = findCat(/shopping/i, "💄 Shopping"); return [c, findSub(c, /office|station|suppl/i, "Supplies")]; },
  toys: () => { const c = findCat(/shopping/i, "💄 Shopping"); return [c, findSub(c, /toy|gift/i, "Toys")]; },
  baby: () => [findCat(/family|baby|kids/i, "🫶 Family"), ""],
};
/** learned item rule > keyword bucket > the purchase's own category */
function categorizeItem(name, store, tx) {
  const learned = (S.rules.item_rules || {})[E.itemKey(name)];
  if (learned) return { category: learned.category, sub: learned.sub || "", how: "learned" };
  const b = E.itemBucket(name);
  if (b && BUCKET_TO[b]) { const [category, sub] = BUCKET_TO[b](); return { category, sub, how: "guess" }; }
  const fallback = tx?.category && tx.type === E.EXPENSE ? tx.category : (E.learnHistory(live())[E.norm(E.cleanNote(store || ""))]?.[1] || "Other");
  return { category: fallback, sub: tx?.category === fallback ? tx.sub || "" : "", how: "unsure" };
}

/** the account most of the last 60 days of spending went through */
function recentCardAccount() {
  const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10), n = {};
  let latest = "";
  for (const t of live()) if (t.type === E.EXPENSE && t.account) { if (t.date >= since) n[t.account] = (n[t.account] || 0) + 1; if (t.date > latest) latest = t.date; }
  if (!Object.keys(n).length) for (const t of live()) if (t.type === E.EXPENSE && t.account && E.days(latest, t.date) < 60) n[t.account] = (n[t.account] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}
/** candidate purchases for a receipt: same total, close date, similar store */
function receiptMatches(r) {
  const storeKey = E.norm(r.store || "").split(" ")[0] || "";
  return live().filter(t => t.type === E.EXPENSE).map(t => {
    let score = 0;
    if (r.total && Math.abs(t.amount - r.total) < 0.015) score += 10; else if (r.total && Math.abs(t.amount - r.total) < 1) score += 2;
    const dd = r.date ? Math.abs(E.days(t.date, r.date)) : Math.abs(E.days(t.date, today()));
    if (dd <= 3) score += 5; else if (dd <= 10) score += 2; else if (dd > 45) score -= 10;
    if (storeKey.length > 2 && E.norm(txTitle(t) + " " + (t.raw || "")).includes(storeKey)) score += 4;
    return { t, score };
  }).filter(x => x.score >= 9).sort((a, b) => b.score - a.score).slice(0, 6).map(x => x.t);
}

function openReceipt(r, tx) {
  r.items = (r.items || []).map(i => ({ ...i }));
  const dlg = $("#editDlg");
  dlg.classList.add("wide");
  const matches = tx ? [tx] : receiptMatches(r);
  let linkId = tx ? tx.id : matches[0]?.id || "__new";
  const accts = accountList();
  const draw = () => {
    const sum = r.items.reduce((a, i) => a + (+i.amount || 0), 0);
    const total = +r.total || 0;
    const extra = total ? total - sum : 0;
    const preview = E.buildSplits(r.items.map(i => ({ ...i, amount: +i.amount || 0 })), total || sum);
    dlg.innerHTML = `<form class="dlg" method="dialog">
      <div class="dlg-head"><h2 style="margin:0">Receipt</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
      <div class="two three">
        <label class="field">Store<input type="text" name="store" value="${esc(r.store || "")}"></label>
        <label class="field">Date<input type="date" name="date" value="${esc(r.date || today())}"></label>
        <label class="field">Total paid<input type="number" step="0.01" min="0" name="total" value="${total ? total.toFixed(2) : ""}" inputmode="decimal"></label>
      </div>
      <label class="field">Purchase this receipt belongs to
        <select name="link">${tx ? `<option value="${tx.id}">${esc(txTitle(tx))} · ${money(tx.amount)} · ${shortDate(tx.date)}</option>` :
          matches.map(m => `<option value="${m.id}" ${m.id === linkId ? "selected" : ""}>${esc(txTitle(m))} · ${money(m.amount)} · ${shortDate(m.date)} · ${esc(m.account)}</option>`).join("") +
          `<option value="__new" ${linkId === "__new" ? "selected" : ""}>Add as a new purchase…</option>`}</select></label>
      ${linkId === "__new" && !tx ? `<label class="field">Paid from<input type="text" name="account" list="rcptAccts" value="${esc(r.account || recentCardAccount() || accts[0] || "")}"><datalist id="rcptAccts">${accts.map(a => `<option value="${esc(a)}">`).join("")}</datalist></label>
        <p class="muted small" style="margin:-4px 0 0">When the bank statement arrives later, it's matched to this purchase instead of being added twice.</p>` : ""}
      <div class="items">
        <div class="item head small muted"><span>Item</span><span>Price</span><span>Category</span><span></span></div>
        ${r.items.map((i, n) => `<div class="item ${i.how === "unsure" ? "unsure" : ""}" data-n="${n}">
          <input type="text" data-f="name" value="${esc(i.name)}" aria-label="Item name">
          <input type="number" step="0.01" data-f="amount" value="${(+i.amount || 0).toFixed(2)}" aria-label="Price" inputmode="decimal">
          <span class="cat2"><select data-f="category" aria-label="Category">${catOptions(E.EXPENSE, i.category)}</select><select data-f="sub" aria-label="Subcategory">${subOptions(E.EXPENSE, i.category, i.sub)}</select></span>
          <button type="button" class="icon-btn" data-del="${n}" aria-label="Remove item">✕</button></div>`).join("")}
        <button type="button" class="btn small ghost" id="addItem">＋ Add item</button>
      </div>
      <div class="rcpt-sum small">
        <div><span>Items</span><span class="num">${money(sum)}</span></div>
        ${total ? `<div><span>Tax &amp; other ${extra >= 0 ? "(spread across items)" : ""}</span><span class="num">${money(extra)}</span></div>` : ""}
        ${total && (extra < -0.01 || extra > total * 0.2) ? `<div class="rv-why">${extra < 0 ? "Items add up to more than the total" : "Items add up to a lot less than the total"} — a price may have been misread. Check against the photo.</div>` : ""}
        <div class="split-preview">${preview.map(s => `<span class="chip">${esc(bare(s.category) || s.category)}${s.sub ? " · " + esc(s.sub) : ""} <b class="num">${money(s.amount)}</b></span>`).join("")}</div>
      </div>
      <label class="check small"><input type="checkbox" name="learn" checked> Remember these item categories for next time</label>
      ${r.raw ? `<details class="small"><summary class="muted">What the scanner read</summary><pre class="ocr">${esc(r.raw)}</pre></details>` : ""}
      <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save split</button></div>
    </form>`;
    const form = $("form", dlg);
    const sync = () => {
      r.store = form.store.value; r.date = form.date.value; r.total = parseFloat(form.total.value) || 0;
      if (form.account) r.account = form.account.value;
      $$(".item[data-n]", form).forEach(row => {
        const i = r.items[+row.dataset.n];
        i.name = $("[data-f=name]", row).value; i.amount = parseFloat($("[data-f=amount]", row).value) || 0;
        i.category = $("[data-f=category]", row).value; i.sub = $("[data-f=sub]", row).value === "__newsub" ? "" : $("[data-f=sub]", row).value;
      });
    };
    $$(".item[data-n]", form).forEach(row => {
      const i = r.items[+row.dataset.n];
      const cs = $("[data-f=category]", row), ss = $("[data-f=sub]", row);
      cs.onchange = () => { onCatSelect(cs, E.EXPENSE); ss.innerHTML = subOptions(E.EXPENSE, cs.value, ""); i.how = "set"; sync(); draw(); };
      ss.onchange = () => { onSubSelect(ss, E.EXPENSE, cs.value); i.how = "set"; sync(); draw(); };
      $("[data-f=amount]", row).onchange = () => { sync(); draw(); };
      $("[data-f=name]", row).onchange = () => {
        sync();
        if (i.how !== "set") Object.assign(i, categorizeItem(i.name, r.store, tx));
        draw();
      };
    });
    form.total.onchange = () => { sync(); draw(); };
    form.link.onchange = () => { sync(); linkId = form.link.value; draw(); };
    $$("[data-del]", form).forEach(b => b.onclick = () => { sync(); r.items.splice(+b.dataset.del, 1); draw(); });
    $("#addItem").onclick = () => { sync(); r.items.push({ name: "", amount: 0, category: r.items[0]?.category || "Other", sub: "", how: "set" }); draw(); $$(".item[data-n] [data-f=name]", form).pop()?.focus(); };
    form.onsubmit = e => {
      if (e.submitter?.value !== "save") { dlg.classList.remove("wide"); return; }
      sync();
      const items = r.items.filter(i => i.name.trim() && i.amount > 0);
      if (!items.length) { e.preventDefault(); toast("Add at least one item with a price"); return; }
      const total = r.total || items.reduce((a, i) => a + i.amount, 0);
      const splits = E.buildSplits(items, total);
      const receipt = { store: r.store, date: r.date, total, items: items.map(({ name, amount, category, sub }) => ({ name, amount, category, sub })) };
      let target = linkId !== "__new" ? S.txs[linkId] : null;
      if (target && Math.abs(target.amount - total) > 0.015 && !confirm(`That purchase is ${money(target.amount)} but the receipt total is ${money(total)}. Split it anyway? (The parts will be scaled to ${money(target.amount)}.)`)) { e.preventDefault(); return; }
      if (target && Math.abs(target.amount - total) > 0.015) splits.splice(0, splits.length, ...E.buildSplits(items, target.amount));
      const main = splits[0];
      if (target) touch(target, { splits, receipt, category: main.category, sub: main.sub, review: "" });
      else {
        const id = uid();
        touch({ id }, { id, date: r.date || today(), account: (r.account || "").trim() || accountList()[0] || "Cash", amount: Math.round(total * 100) / 100, type: E.EXPENSE,
          category: main.category, sub: main.sub, note: (r.store || "Receipt").toUpperCase(), desc: "", raw: "", source: "manual", splits, receipt, toAccount: "" });
      }
      if (form.learn.checked) {
        S.rules.item_rules ||= {};
        for (const i of items) { const k = E.itemKey(i.name); if (k.length > 1) S.rules.item_rules[k] = { category: i.category, sub: i.sub || "" }; }
      }
      for (const s of splits) if (s.sub) addSub(E.EXPENSE, s.category, s.sub);
      save({ rules: form.learn.checked });
      dlg.classList.remove("wide");
      render();
      toast(`Split into ${splits.length} categor${splits.length === 1 ? "y" : "ies"}`);
    };
  };
  dlg.onclose = () => dlg.classList.remove("wide");
  draw();
  if (!dlg.open) dlg.showModal();
}

// ============================================================== subscriptions
function getSubs() {
  const asOf = {};
  for (const t of live()) if (t.account && t.date > (asOf[t.account] || "")) asOf[t.account] = t.date;
  const list = E.detectSubscriptions(live(), { force: S.rules.subs_force || [], ignore: S.rules.subs_ignore || [], today: today(), asOf });
  const seen = {};
  for (const x of list) seen[x.name] = (seen[x.name] || 0) + 1;
  for (const x of list) x.display = seen[x.name] > 1 ? `${x.name} · ${money(x.amount)}` : x.name;
  return list;
}
const shortDate = d => new Date(d + "T12:00").toLocaleDateString("en-CA", { month: "short", day: "numeric", ...(d.slice(0, 4) !== today().slice(0, 4) && Math.abs(Date.parse(d) - Date.now()) > 120 * 864e5 ? { year: "numeric" } : {}) });

function subsView(el) {
  const all = getSubs();
  const active = all.filter(x => x.active);
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const stopped = all.filter(x => !x.active && x.last >= yearAgo).sort((a, b) => b.last.localeCompare(a.last));
  const monthly = active.reduce((a, x) => a + x.monthly, 0);
  const t0 = today(), in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const upcoming = active.filter(x => x.next >= t0 && x.next <= in30).sort((a, b) => a.next.localeCompare(b.next));
  const late = active.filter(x => x.next < t0).sort((a, b) => a.next.localeCompare(b.next));
  const changes = active.filter(x => x.priceChange);
  const row = x => `
    <div class="sub-row ${ui.openSub === x.id ? "open" : ""}" data-sid="${x.id}">
      <div class="sub-head" role="button" tabindex="0" aria-expanded="${ui.openSub === x.id}">
        <div class="ico">${esc(emojiOf(x.category) || "↻")}</div>
        <div class="main"><div class="title">${esc(x.display)}</div>
          <div class="meta">${x.label} · ${esc(bare(x.category) || "—")}${x.sub ? " · " + esc(x.sub) : ""} · ${x.active ? `next ${shortDate(x.next)}` : `last ${shortDate(x.last)}`}</div></div>
        <div class="amt num">${money(x.amount)}<div class="muted small" style="font-weight:400">${x.freq === "monthly" ? "/ month" : `≈ ${money(x.monthly)}/mo`}</div></div>
      </div>
      ${ui.openSub === x.id ? `<div class="sub-body">
        ${x.priceChange ? `<div class="rv-why">Price changed: ${money(x.priceChange.from)} → ${money(x.priceChange.to)}</div>` : ""}
        <div class="kv small"><span class="muted">Charged</span><span>${x.charges.length} times since ${shortDate(x.charges[x.charges.length - 1].date)} ${x.charges[x.charges.length - 1].date.slice(0, 4)} · ${money(x.total)} in total</span>
          <span class="muted">Yearly cost</span><span>${money(x.monthly * 12)}</span><span class="muted">Account</span><span>${esc(x.account || "—")}</span></div>
        <div class="charges">${x.charges.slice(0, 12).map(c => `<div class="charge" data-tx="${c.id}"><span>${dayName(c.date)}</span><span class="num">${money(c.amount)}</span></div>`).join("")}</div>
        <div class="row-gap"><button class="btn small" data-act="tx">See all transactions</button>
          <button class="btn small ghost" data-act="ignore">Not a subscription</button>
          ${x.forced ? `<button class="btn small ghost" data-act="unforce">Stop tracking</button>` : ""}</div>
      </div>` : ""}
    </div>`;
  el.innerHTML = `<div class="page-head"><h1>Subscriptions</h1></div>
    ${all.length ? `
    <div class="tiles">
      <div class="tile"><div class="label">Per month</div><div class="value num">${money(monthly)}</div><div class="sub">${active.length} active</div></div>
      <div class="tile"><div class="label">Per year</div><div class="value num">${fmt0.format(monthly * 12)}</div><div class="sub">at today's prices</div></div>
      <div class="tile"><div class="label">Next 30 days</div><div class="value num">${fmt0.format(upcoming.reduce((a, x) => a + x.amount, 0))}</div><div class="sub">${upcoming.length} charge${upcoming.length === 1 ? "" : "s"} coming</div></div>
      <div class="tile"><div class="label">Price changes</div><div class="value num">${changes.length}</div><div class="sub">${changes.length ? esc(changes.map(x => x.name).slice(0, 2).join(", ")) : "none lately"}</div></div>
    </div>
    <div class="grid two">
      <div class="card"><h2>Active</h2><div class="sub-list">${active.map(row).join("") || `<p class="muted">None right now.</p>`}</div></div>
      <div class="stack">
        <div class="card"><h2>Coming up</h2>
          ${late.length ? late.map(x => `<div class="merchant" data-open="${x.id}"><span>${esc(x.display)} <span class="muted small">expected ${shortDate(x.next)}</span></span><span class="num">${money(x.amount)}</span></div>`).join("") : ""}
          ${upcoming.map(x => `<div class="merchant" data-open="${x.id}"><span><span class="muted small num" style="display:inline-block;min-width:52px">${shortDate(x.next)}</span>${esc(x.display)}</span><span class="num">${money(x.amount)}</span></div>`).join("") || (late.length ? "" : `<p class="muted small">Nothing due in the next 30 days.</p>`)}
          ${late.length ? `<p class="muted small">The first ${late.length === 1 ? "one is" : late.length + " are"} past the expected date — probably just not in your imported statements yet.</p>` : ""}
        </div>
        ${stopped.length ? `<div class="card"><h2>Stopped or cancelled?</h2><p class="muted small" style="margin-top:-6px">No charge for a while.</p><div class="sub-list">${stopped.map(row).join("")}</div></div>` : ""}
      </div>
    </div>
    <p class="legend-note">Found automatically: charges from the same place, for about the same amount, at regular intervals (weekly to yearly), plus anything in a Subscription category. Missing one? Open any of its transactions and tick <b>Track as a subscription</b>.</p>`
    : `<div class="card empty"><div class="big">↻</div><h2>No subscriptions found yet</h2><p>Once a few months of statements are imported, repeating charges show up here. You can also open a transaction and tick <b>Track as a subscription</b>.</p></div>`}`;
  $$(".sub-row", el).forEach(r => {
    const x = all.find(s => s.id === r.dataset.sid);
    const head = $(".sub-head", r);
    head.onclick = () => { ui.openSub = ui.openSub === x.id ? null : x.id; subsView(el); };
    head.onkeydown = e => { if (e.key === "Enter") head.click(); };
    $$(".charge", r).forEach(c => (c.onclick = () => openEdit(S.txs[c.dataset.tx])));
    $$("[data-act]", r).forEach(b => b.onclick = () => {
      if (b.dataset.act === "tx") { ui.filters = { q: x.name, month: "", account: "", category: "", sub: "", type: "expense" }; location.hash = "transactions"; return; }
      if (b.dataset.act === "ignore") { S.rules.subs_ignore = [...new Set([...(S.rules.subs_ignore || []), x.id])]; }
      if (b.dataset.act === "unforce") { S.rules.subs_force = (S.rules.subs_force || []).filter(k => k !== x.key); }
      save({ rules: true }); subsView(el); toast(b.dataset.act === "ignore" ? `Hid ${x.name}` : "Stopped tracking");
    });
  });
  $$("[data-open]", el).forEach(m => (m.onclick = () => { ui.openSub = m.dataset.open; subsView(el); $(`[data-sid="${m.dataset.open}"]`, el)?.scrollIntoView({ block: "center", behavior: "smooth" }); }));
}

// ============================================================ watched folder
// Chrome/Edge on a computer can keep access to a folder; new statement files in it are imported on open.
const canFolder = "showDirectoryPicker" in window;
let folderState = "none"; // none | needs-permission | ok

async function folderHandle() { try { return await Store.get("folder"); } catch { return null; } }

async function pickFolder() {
  try {
    const h = await window.showDirectoryPicker({ id: "pocketbook-statements", mode: "read", startIn: "documents" });
    await Store.set("folder", h);
    await Store.set("seenFiles", {});
    await scanFolder(true);
  } catch (e) { if (e.name !== "AbortError") toast("Couldn't open that folder: " + e.message, 6000); }
}

async function scanFolder(interactive) {
  const h = await folderHandle();
  if (!h) { folderState = "none"; return; }
  let perm = await h.queryPermission({ mode: "read" });
  if (perm !== "granted" && interactive) perm = await h.requestPermission({ mode: "read" });
  if (perm !== "granted") { folderState = "needs-permission"; render(); return; }
  folderState = "ok";
  const seen = (await Store.get("seenFiles")) || {};
  const fresh = [];
  async function walk(dir, depth, prefix) {
    for await (const entry of dir.values()) {
      if (entry.kind === "directory") { if (depth < 3) await walk(entry, depth + 1, prefix + entry.name + "/"); continue; }
      if (!/\.(csv|pdf|xlsx?|json)$/i.test(entry.name) || entry.name.startsWith("~$")) continue;
      const f = await entry.getFile();
      const key = prefix + f.name + "|" + f.size + "|" + f.lastModified;
      if (!seen[key]) fresh.push({ f, key });
    }
  }
  try { await walk(h, 0, ""); } catch (e) { toast("Couldn't read the folder: " + e.message, 6000); return; }
  settings.folderScan = Date.now(); Store.set("settings", settings);
  if (!fresh.length) { if (interactive) toast("No new files in " + h.name); render(); return; }
  toast(`Reading ${fresh.length} new file${fresh.length > 1 ? "s" : ""} from ${h.name}…`, 60000);
  const parsed = [];
  for (const { f, key } of fresh) { try { const r = await readFile(f); r.key = key; parsed.push(r); } catch { seen[key] = 1; } }
  const json = parsed.filter(p => p.kind === "json");
  for (const j of json) { seen[j.key] = 1; try { const d = JSON.parse(j.text); if (d.txs && d.rules) await restoreBackup(d); } catch {} }
  const files = parsed.filter(p => p.kind !== "json");
  const res = E.convert(files, S.rules, live());
  const unsure = res.info.filter(i => i.needsAccount).map(i => i.name);
  if (unsure.length) {
    // can't tell which account some files belong to: hand them to the Import page for a quick look
    for (const p of files) if (!unsure.includes(p.name)) seen[p.key] = 1;
    commitImport(res.txs.filter(t => !unsure.includes(t.file)));
    applyStatementInfo({ balances: res.balances, coverage: res.coverage.filter(c => c.account) });
    await Store.set("seenFiles", seen);
    ui.pending = { files: files.filter(p => unsure.includes(p.name)), extra: [] };
    files.filter(p => unsure.includes(p.name)).forEach(p => (p.seenKey = p.key));
    runConvert();
    $("#toast").hidden = true;
    location.hash = "import"; render();
    toast("Which account are these files for? Pick it, then Add.", 6000);
    return;
  }
  for (const p of files) seen[p.key] = 1;
  const n = commitImport(res.txs);
  applyStatementInfo(res);
  await Store.set("seenFiles", seen);
  const rv = res.txs.filter(t => t.include && t.review).length;
  toast(n ? `Imported ${n} new transaction${n > 1 ? "s" : ""} from ${h.name}${rv ? ` · ${rv} to review` : ""}` : `Checked ${fresh.length} file${fresh.length > 1 ? "s" : ""} — nothing new`, 6000);
  render();
}

/** accounts with statements whose newest transaction is over 35 days old (ignoring ones unused for 6+ months) */
function staleAccounts() {
  const last = {};
  for (const t of live()) if (t.source === "file" && t.account && t.account !== "Unassigned") last[t.account] = t.date > (last[t.account] || "") ? t.date : last[t.account];
  const now = Date.now();
  return Object.entries(last).map(([a, d]) => ({ a, d, age: Math.floor((now - Date.parse(d)) / 864e5) }))
    .filter(x => x.age > 35 && x.age < 200).sort((x, y) => y.age - x.age);
}

function bannersHTML() {
  let h = "";
  if (canFolder && folderState === "needs-permission")
    h += `<div class="card banner"><span>📂 Allow Pocketbook to check your statements folder for new files.</span><button class="btn small primary" data-act="folder">Check folder</button></div>`;
  const stale = staleAccounts();
  if (stale.length)
    h += `<div class="card banner"><span>⏰ Time to download statements: ${stale.slice(0, 4).map(x => `<b>${esc(x.a)}</b> (last ${new Date(x.d + "T12:00").toLocaleDateString("en-CA", { month: "short", day: "numeric" })})`).join(", ")}${stale.length > 4 ? ` and ${stale.length - 4} more` : ""}.</span>${canFolder && folderState === "ok" ? `<button class="btn small" data-act="scan">Check folder</button>` : `<a class="btn small" href="#import">Import</a>`}</div>`;
  return h;
}
function bindBanners(el) {
  $$("[data-act=folder],[data-act=scan]", el).forEach(b => (b.onclick = () => scanFolder(true)));
}

// ============================================================ Apple Pay (Shortcuts)
const UNLINKED = "Apple Pay (unlinked card)";
function parseWalletAmount(v) {
  let s = String(v ?? "").replace(/[^0-9.,-]/g, "");
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  return Math.abs(E.money(s.replace(/,/g, "")));
}
function walletAccount(card) {
  const map = S.rules.wallet_cards || {};
  if (map[card]) return map[card];
  const accts = accountList();
  const c = E.norm(card);
  return accts.find(a => E.norm(a) === c) || "";
}
/** Turn Shortcut inbox files into transactions. Returns number added. */
function addWalletItems(inbox) {
  const history = E.learnHistory(live());
  let n = 0;
  for (const f of inbox) {
    const id = "w" + E.hash(f.path);
    if (S.txs[id]) continue;
    let d;
    try { d = JSON.parse(f.text); } catch {
      d = Object.fromEntries(f.text.split(/\r?\n/).map(l => l.split(/:\s*/)).filter(x => x.length > 1).map(([k, ...v]) => [k.trim().toLowerCase(), v.join(":").trim()]));
    }
    const lower = Object.fromEntries(Object.entries(d || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const merchant = String(lower.merchant || lower.name || "Apple Pay purchase").trim();
    const amount = parseWalletAmount(lower.amount);
    if (!amount) continue;
    const card = String(lower.card || lower.pass || lower["card or pass"] || "").trim();
    const fm = f.name.match(/(\d{4})-?(\d{2})-?(\d{2})/);
    const date = E.toISO(lower.date || "") || (fm ? `${fm[1]}-${fm[2]}-${fm[3]}` : today());
    const account = walletAccount(card);
    const t = E.classify("card", account || UNLINKED, { date, desc: merchant, debit: amount, credit: 0 }, S.rules, history);
    Object.assign(t, { id, source: "wallet", card, file: "Apple Pay" + (card ? " · " + card : ""), updatedAt: Date.now() });
    if (!account) t.review = `Apple Pay card “${card || "unknown"}” isn't linked to an account yet — set it in Settings › Apple Pay`;
    S.txs[id] = t;
    n++;
  }
  return n;
}

// =================================================================== settings
function subCount(t, cat, sub) {
  const type = t === "Income" ? E.INCOME : E.EXPENSE;
  let n = 0; for (const x of live()) if (x.type === type && x.category === cat && x.sub === sub) n++;
  return n;
}
function settingsView(el) {
  const sync = settings.sync;
  const accts = accountList();
  const counts = {}; for (const t of live()) { counts[t.account] = (counts[t.account] || 0) + 1; if (t.toAccount) counts[t.toAccount] = (counts[t.toAccount] || 0) + 1; }
  const cats = [...categoryList(E.EXPENSE).map(c => ({ ...c, t: "Spending" })), ...categoryList(E.INCOME).map(c => ({ ...c, t: "Income" }))];
  const mr = S.rules.merchant_rules || [];
  el.innerHTML = `<div class="page-head"><h1>Settings</h1></div>
  <div class="stack">
    <section class="card">
      <h2>Sync between devices</h2>
      ${sync ? `<div class="kv"><span class="muted">Repo</span><span>${esc(sync.repo)}</span><span class="muted">Last sync</span><span>${settings.lastSync ? new Date(settings.lastSync).toLocaleString() : "never"}</span>
        <span class="muted">On this device</span><span>${live().length} transactions</span>
        ${settings.lastError ? `<span class="muted">Last problem</span><span style="color:var(--bad)">${esc(settings.lastError)}</span>` : ""}</div>
        <div class="row-gap" style="margin-top:12px"><button class="btn primary" id="syncNow">Sync now</button><button class="btn" id="syncOff">Disconnect</button></div>`
      : `<p class="muted small">Your data lives on this device. To use the same data on your phone and computer, keep a copy in your own <b>private</b> GitHub repository:</p>
        <ol class="steps small">
          <li>Create a private repo, e.g. <code>finance-data</code> (github.com/new → Private).</li>
          <li>Create a fine-grained token: GitHub → Settings → Developer settings → Fine-grained tokens → <i>Only select repositories</i> → that repo → Permissions → <b>Contents: Read and write</b>.</li>
          <li>Paste both below, on each device.</li>
        </ol>
        <div class="two" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <label class="field">Repo (owner/name)<input type="text" id="sRepo" placeholder="yourname/finance-data" autocapitalize="off" autocomplete="off"></label>
          <label class="field">Token<input type="password" id="sTok" placeholder="github_pat_…" autocomplete="off"></label>
        </div>
        <div class="row-gap" style="margin-top:12px"><button class="btn primary" id="syncOn">Connect & sync</button></div>
        <p class="muted small">The token is stored only on this device. The app itself is public; your data only ever goes to the repo you choose.</p>`}
    </section>

    <details class="card" id="applePay"><summary>Apple Pay purchases (iPhone Shortcuts)</summary>
      <p class="small">Every time you tap your phone or watch to pay, an iPhone automation sends the store and amount to Pocketbook. It shows up the next time the app syncs and is categorized like everything else. When the bank statement arrives later, it's matched to the same purchase instead of being added twice.</p>
      ${sync ? "" : `<p class="small rv-why">This needs <b>Sync between devices</b> turned on first (above): purchases are dropped into your private repo for the app to pick up.</p>`}
      <h3 style="margin-top:14px">Set it up once on your iPhone (iOS 17 or later)</h3>
      <ol class="steps big small">
        <li>Open <b>Shortcuts</b> → <b>Automation</b> tab → <b>＋</b> → <b>Wallet</b> (it may be called <i>Transaction</i>).</li>
        <li>Under <i>When I tap</i>, choose all your cards; leave categories and merchants as <i>Any</i>. Pick <b>Run Immediately</b> → Next → <b>New Blank Automation</b>.</li>
        <li>Add a <b>Dictionary</b> action with four <i>Text</i> items:
          <div class="kv" style="margin:6px 0 0 4px">
            <span class="kbd">merchant</span><span>Shortcut Input → <b>Merchant</b></span>
            <span class="kbd">amount</span><span>Shortcut Input → <b>Amount</b></span>
            <span class="kbd">card</span><span>Shortcut Input → <b>Card or Pass</b></span>
            <span class="kbd">date</span><span><b>Current Date</b> → tap it → Date Format <i>Custom</i> → <span class="kbd">yyyy-MM-dd</span></span>
          </div>
          (Tap the variable, then choose the property, e.g. Merchant.)</li>
        <li>Add <b>Base64 Encode</b> (input: the Dictionary). Tap the arrow and set <i>Line Breaks</i> to <b>None</b>.</li>
        <li>Add <b>Random Number</b> between 1000 and 99999.</li>
        <li>Add <b>Get Contents of URL</b> with the URL<br>
          <span class="kbd">https://api.github.com/repos/${esc(sync?.repo || "yourname/finance-data")}/contents/inbox/</span><b>Current Date</b><span class="kbd">-</span><b>Random Number</b><span class="kbd">.json</span><br>
          (insert <i>Current Date</i> with Custom format <span class="kbd">yyyyMMdd-HHmmss</span>). Then tap the arrow:
          <ul>
            <li>Method: <b>PUT</b></li>
            <li>Headers: <span class="kbd">Authorization</span> = <span class="kbd">Bearer </span> followed by your GitHub token, and <span class="kbd">Accept</span> = <span class="kbd">application/vnd.github+json</span></li>
            <li>Request Body: <b>JSON</b>, two Text fields: <span class="kbd">message</span> = <span class="kbd">apple pay</span>, and <span class="kbd">content</span> = the <b>Base64 Encoded</b> variable</li>
          </ul></li>
        <li>Tap Done. Make a small Apple Pay purchase, then open Pocketbook: it should appear within a few seconds of syncing.</li>
      </ol>
      <p class="muted small">Use the same fine-grained token as sync (only that one private repo, Contents read &amp; write). It's stored in the automation on your phone. Only tap-to-pay with Wallet triggers this — online purchases and physical cards don't.</p>
      ${(() => {
        const cards = [...new Set(live().filter(t => t.source === "wallet").map(t => t.card || ""))];
        if (!cards.length) return "";
        const map = S.rules.wallet_cards || {};
        return `<h3 style="margin-top:14px">Which account is each Wallet card?</h3>
          <div class="table-wrap"><table><tbody>${cards.map(c => `<tr><td>${esc(c || "(no card name)")}</td><td><select data-wcard="${esc(c)}">
            <option value="">— choose —</option>${accts.map(a => `<option ${(map[c] || walletAccount(c)) === a ? "selected" : ""}>${esc(a)}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>`;
      })()}
    </details>

    <section class="card">
      <h2>Backup</h2>
      <p class="muted small">${live().length} transactions on this device. A backup file can be restored here or on another device (drop it on the Import page).</p>
      <div class="row-gap"><button class="btn" id="dlBackup">Download backup</button><button class="btn" id="dlCsv">Export CSV</button>
        <label class="btn">Restore / merge backup<input type="file" id="rsBackup" accept=".json,application/json" hidden></label></div>
    </section>

    <details class="card"><summary>Accounts (${accts.length})</summary>
      <p class="muted small">Rename an account to fix a name, or rename one to match another to merge them.</p>
      <div class="table-wrap"><table><tbody>${accts.map(a => `<tr><td>${esc(a)}</td><td class="r muted small">${counts[a] || 0}</td><td class="r"><button class="btn small" data-ren-acct="${esc(a)}">Rename</button></td></tr>`).join("")}</tbody></table></div>
    </details>

    <details class="card" id="catBox"><summary>Categories (${cats.length})</summary>
      <p class="muted small">Rename to fix or merge categories everywhere. Tap a subcategory to rename or remove it. Add a category with ＋ New category in any category menu.</p>
      <div class="table-wrap"><table><tbody>${cats.map(c => `<tr><td><div>${esc(c.name)} <span class="muted small">· ${c.t} · ${c.n}</span></div>
        <div class="chips">${c.subs.map(x => `<button class="chip" data-sub-edit="${esc(x)}" data-cat="${esc(c.name)}" data-t="${c.t}">${esc(x)} <span class="muted">${subCount(c.t, c.name, x)}</span></button>`).join("")}
        <button class="chip add" data-sub-add="${esc(c.name)}" data-t="${c.t}">＋ Subcategory</button></div></td>
        <td class="r" style="vertical-align:top"><button class="btn small" data-ren-cat="${esc(c.name)}" data-t="${c.t}">Rename</button></td></tr>`).join("")}</tbody></table></div>
    </details>

    <details class="card" id="rulesBox"><summary>Auto-categorize rules (${mr.length} stores)</summary>
      <p class="muted small">When a statement line matches a store, it gets that category. New rules are added when you tick “Remember”. History also helps: a store you've categorized before gets the same category.</p>
      <div class="table-wrap rules-list"><table><thead><tr><th>Matches</th><th>Category</th><th></th></tr></thead><tbody>
        ${mr.map((r, i) => `<tr><td><code>${esc(r.match)}</code>${r.amount != null ? ` <span class="muted small">= $${r.amount}</span>` : ""}</td><td>${esc(r.category)}${r.sub ? ` <span class="muted small">· ${esc(r.sub)}</span>` : ""}</td><td class="r"><button class="icon-btn" data-del-rule="${i}" aria-label="Delete rule">✕</button></td></tr>`).join("")}
      </tbody></table></div>
      <details style="margin-top:12px"><summary class="small">Advanced: edit all rules as JSON</summary>
        <p class="muted small">Includes account numbers → names (<code>accounts</code>), transfer rules, bank income rules and name aliases. Rules are regular expressions, first match wins.</p>
        <textarea id="rulesJson" spellcheck="false">${esc(JSON.stringify(S.rules, null, 2))}</textarea>
        <div class="row-gap" style="margin-top:8px"><button class="btn" id="saveRules">Save rules</button></div>
      </details>
      <div class="row-gap" style="margin-top:12px"><button class="btn" id="recat">Re-apply rules to transactions waiting for review</button></div>
    </details>

    <details class="card"><summary>Install as an app</summary>
      <ul class="small">
        <li><b>iPhone</b>: open this page in Safari → Share → <i>Add to Home Screen</i>.</li>
        <li><b>Android</b>: Chrome menu → <i>Install app</i>.</li>
        <li><b>Windows / Mac</b>: in Chrome or Edge, click the install icon in the address bar (or menu → <i>Install Pocketbook</i>). It then opens in its own window from the Start menu / desktop.</li>
      </ul>
    </details>

    <section class="card">
      <h2>Danger zone</h2>
      <button class="btn danger" id="wipe">Erase all data on this device</button>
      <p class="muted small">Doesn't touch your sync repo.</p>
    </section>
  </div>`;

  if (sync) {
    $("#syncNow").onclick = () => doSync(true);
    $("#syncOff").onclick = async () => { if (!confirm("Stop syncing on this device? (Your data stays here and in the repo.)")) return; settings.sync = null; await Store.set("settings", settings); $("#syncStatus").textContent = ""; render(); };
  } else $("#syncOn").onclick = async () => {
    const repo = $("#sRepo").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, ""), token = $("#sTok").value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) return toast("Enter the repo as owner/name and a token");
    settings.sync = { repo, token }; await Store.set("settings", settings);
    await doSync(true);
    render();
  };
  $$("[data-wcard]").forEach(sel => sel.onchange = () => {
    const card = sel.dataset.wcard, acct = sel.value;
    S.rules.wallet_cards = { ...(S.rules.wallet_cards || {}), [card]: acct };
    let n = 0;
    for (const t of live()) if (t.source === "wallet" && (t.card || "") === card) {
      touch(t, { account: acct, review: /isn't linked to an account/.test(t.review) ? "" : t.review }); n++;
    }
    save({ rules: true }); toast(`${n} Apple Pay purchase${n === 1 ? "" : "s"} moved to ${acct}`);
  });
  $("#dlBackup").onclick = () => download(`pocketbook-backup-${today()}.json`, JSON.stringify(S), "application/json");
  $("#dlCsv").onclick = () => {
    const head = ["Date", "Type", "Account", "To account", "Category", "Subcategory", "Name", "Note", "Amount", "Bank description"];
    const lines = live().sort((a, b) => a.date.localeCompare(b.date)).map(t => [t.date, t.type, t.account, t.toAccount, t.splits?.length > 1 ? "Split: " + t.splits.map(s => `${s.category}${s.sub ? " / " + s.sub : ""} ${s.amount.toFixed(2)}`).join("; ") : t.category, t.sub, t.note, t.desc, (t.type === E.EXPENSE ? -t.amount : t.amount).toFixed(2), t.raw]);
    download(`pocketbook-${today()}.csv`, [head, ...lines].map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n"), "text/csv");
  };
  $("#rsBackup").onchange = e => handleFiles(e.target.files);
  $$("[data-ren-acct]").forEach(b => b.onclick = () => {
    const old = b.dataset.renAcct, nu = prompt(`Rename “${old}” to:`, old)?.trim();
    if (!nu || nu === old) return;
    for (const t of live()) { if (t.account === old) touch(t, { account: nu }); if (t.toAccount === old) touch(t, { toAccount: nu }); }
    for (const [k, v] of Object.entries(S.rules.accounts || {})) if (v === old) S.rules.accounts[k] = nu;
    S.rules.account_aliases = { ...(S.rules.account_aliases || {}), [old]: nu };
    save({ rules: true }); render(); toast("Renamed");
  });
  $$("[data-sub-add]").forEach(b => b.onclick = () => {
    const type = b.dataset.t === "Income" ? E.INCOME : E.EXPENSE, cat = b.dataset.subAdd;
    const name = prompt(`New subcategory of ${bare(cat) || cat}:`)?.trim();
    if (!name) return;
    addSub(type, cat, name); render(); $("#catBox").open = true; toast("Added");
  });
  $$("[data-sub-edit]").forEach(b => b.onclick = () => {
    const type = b.dataset.t === "Income" ? E.INCOME : E.EXPENSE, cat = b.dataset.cat, old = b.dataset.subEdit;
    const nu = prompt(`Rename “${old}” (in ${bare(cat)}). Clear the box to remove it — its transactions keep the category but lose the subcategory.`, old);
    if (nu === null) return;
    const name = nu.trim();
    if (name === old) return;
    let n = 0;
    for (const t of live()) if (t.type === type && t.category === cat && t.sub === old) { touch(t, { sub: name }); n++; }
    const c = S.categories[catKey(type)].find(c => c.name === cat);
    if (c) { c.subs = c.subs.filter(x => x !== old); if (name && !c.subs.includes(name)) c.subs.push(name); }
    for (const r of [...(S.rules.merchant_rules || []), ...(S.rules.bank_rules || [])]) if (r.category === cat && r.sub === old) r.sub = name;
    save({ rules: true, categories: true }); render(); $("#catBox").open = true;
    toast(name ? `Renamed on ${n} transaction${n === 1 ? "" : "s"}` : `Removed from ${n} transaction${n === 1 ? "" : "s"}`);
  });
  $$("[data-ren-cat]").forEach(b => b.onclick = () => {
    const old = b.dataset.renCat, nu = prompt(`Rename category “${old}” to:`, old)?.trim();
    if (!nu || nu === old) return;
    const type = b.dataset.t === "Income" ? E.INCOME : E.EXPENSE, key = type === E.INCOME ? "income" : "expense";
    for (const t of live()) if (t.type === type && t.category === old) touch(t, { category: nu });
    const list = S.categories[key], c = list.find(c => c.name === old);
    if (c) { if (list.some(x => x.name === nu)) list.splice(list.indexOf(c), 1); else c.name = nu; }
    for (const r of [...(S.rules.merchant_rules || []), ...(S.rules.bank_rules || [])]) if (r.category === old) r.category = nu;
    S.rules.category_aliases = { ...(S.rules.category_aliases || {}), [old]: nu };
    save({ rules: true, categories: true }); render(); toast("Renamed");
  });
  $$("[data-del-rule]").forEach(b => b.onclick = () => { S.rules.merchant_rules.splice(+b.dataset.delRule, 1); save({ rules: true }); settingsView(el); $("#rulesBox").open = true; });
  $("#saveRules").onclick = () => {
    try { S.rules = { ...DEFAULT_RULES, ...JSON.parse($("#rulesJson").value) }; save({ rules: true }); toast("Rules saved"); }
    catch (e) { toast("That's not valid JSON: " + e.message, 6000); }
  };
  $("#recat").onclick = () => {
    const hist = E.learnHistory(live());
    let n = 0;
    for (const t of live().filter(t => t.review && t.raw && t.type === E.EXPENSE)) {
      const r = E.matchRule(S.rules.merchant_rules, t.raw, t.amount);
      const h = hist[E.norm(E.cleanNote(t.raw))];
      if (r) { touch(t, { category: r.category, sub: r.sub || "", note: r.note || t.note, review: r.review ? t.review : "" }); n++; }
      else if (h && h[0] === E.EXPENSE) { touch(t, { category: h[1], sub: h[2], review: "" }); n++; }
    }
    save(); toast(`Updated ${n} transaction${n === 1 ? "" : "s"}`); render();
  };
  $("#wipe").onclick = async () => {
    if (!confirm("Erase every transaction, rule and setting on this device? This can't be undone (download a backup first if unsure).")) return;
    S = blankState(); settings = { sync: null, lastSync: 0 };
    await Store.set("state", S); await Store.set("settings", settings); render(); toast("Erased");
  };
}

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ======================================================================= boot
(async function boot() {
  try {
    const saved = await Store.get("state");
    if (saved) S = { ...blankState(), ...saved, rules: { ...DEFAULT_RULES, ...(saved.rules || {}) } };
    settings = (await Store.get("settings")) || settings;
  } catch (e) { console.error(e); toast("Couldn't open local storage: " + e.message, 8000); }
  // files shared to the app / dropped anywhere
  document.addEventListener("dragover", e => e.preventDefault());
  document.addEventListener("drop", e => { if (!e.target.closest("#drop")) { e.preventDefault(); handleFiles(e.dataTransfer.files); } });
  render();
  if (settings.sync) await doSync();
  if (canFolder && (await folderHandle())) scanFolder(false);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
})();


// =================================================================== accounts
/** remember statement balances and which dates each account's statements cover */
function applyStatementInfo(res) {
  S.balances ||= {}; S.coverage ||= {};
  for (const b of res.balances || []) {
    if (!b.account) continue;
    const m = S.balances[b.account];
    if (!m || b.asOf >= m.asOf) S.balances[b.account] = { amount: b.amount, asOf: b.asOf, source: b.source || "", updatedAt: Date.now() };
  }
  for (const d of res.docs || []) {
    S.docs ||= {};
    const id = "d" + E.hash(d.account + "|" + d.key);
    S.docs[id] = { id, account: d.account, key: d.key, label: d.label, period: d.period, file: d.file || "", amount: d.amount ?? null, asOf: d.asOf || null, updatedAt: Date.now() };
    const kind = docKind(d.account);
    if (kind && !(S.accountMeta || {})[d.account]) setAcctMeta(d.account, { type: DOC_PRESETS[kind].type, preset: kind });
  }
  for (const c of res.coverage || []) {
    if (!c.account || !c.from || !c.to) continue;
    const list = (S.coverage[c.account] ||= []);
    if (!list.some(r => r.from === c.from && r.to === c.to)) list.push({ from: c.from, to: c.to });
  }
  save();
}

const ACCT_TYPES = { bank: "Bank account", credit: "Credit card", invest: "Investment", loan: "Student loan", school: "School account", tax: "Taxes", cash: "Cash", other: "Other" };
function acctMeta(a) {
  const m = (S.accountMeta || {})[a] || {};
  const guess = /credit|card|mastercard|visa|pc financial|amex/i.test(a) ? "credit"
    : /tfsa|rrsp|fhsa|resp|invest|trade|crypto|^wealthsimple$/i.test(a) ? "invest" : /^cash$/i.test(a) ? "cash" : "bank";
  const kind = m.preset || docKind(a);
  return { type: m.type || (kind ? DOC_PRESETS[kind].type : guess), url: m.url || "", hidden: !!m.hidden, preset: kind || "", since: m.since || null };
}
function setAcctMeta(a, ch) {
  S.accountMeta ||= {};
  S.accountMeta[a] = { ...acctMeta(a), ...(S.accountMeta[a] || {}), ...ch };
  S.accountMetaAt = Date.now(); save();
}
const creditSet = () => new Set(accountList().filter(a => acctMeta(a).type === "credit"));

/** how one transaction moves an account's balance */
function effectOn(t, a) {
  if (t.type === E.EXPENSE) return t.account === a ? -t.amount : 0;
  if (t.type === E.INCOME) return t.account === a ? t.amount : 0;
  return (t.toAccount === a ? t.amount : 0) - (t.account === a ? t.amount : 0);
}
const itemEffect = (it, a) => effectOn({ type: it.type, account: it.account, toAccount: it.toAccount, amount: it.amount }, a);
const addDaysISO = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

/** statement balance + anything recorded after the statement date */
function balanceOf(a, txs) {
  const b = (S.balances || {})[a];
  if (!b) return null;
  let v = b.amount;
  for (const t of txs) if (t.date > b.asOf) v += effectOn(t, a);
  return { amount: Math.round(v * 100) / 100, asOf: b.asOf, manual: b.source === "manual" };
}

/** detected repeating items + ones added by hand, each with its account(s) */
function expectedItems(txs) {
  const asOf = {};
  for (const t of txs) for (const a of [t.account, t.toAccount]) if (a && t.date > (asOf[a] || "")) asOf[a] = t.date;
  const detected = E.detectRecurring(txs, { today: today(), asOf, credit: creditSet(), ignore: S.rules.subs_ignore || [], force: S.rules.subs_force || [] })
    .filter(x => x.active).map(x => ({ ...x, origin: "detected" }));
  const planned = Object.values(S.planned || {}).filter(p => !p.deleted).map(p => ({ ...p, origin: "planned", label: p.freq === "once" ? "One time" : (E.FREQ_LIST.find(f => f.key === p.freq)?.label || p.freq) }));
  return [...detected, ...planned];
}

function accountsView(el) {
  const txs = live();
  const items = expectedItems(txs);
  const horizon = addDaysISO(today(), 30);
  const recent = addDaysISO(today(), -200);
  const lastTx = {};
  for (const t of txs) for (const a of [t.account, t.toAccount]) if (a && t.date > (lastTx[a] || "")) lastTx[a] = t.date;
  const all = accountList().filter(a => a !== "Unassigned");
  const active = all.filter(a => !acctMeta(a).hidden && (acctMeta(a).preset || (lastTx[a] || "") >= recent || (S.balances || {})[a] || items.some(i => i.origin === "planned" && (i.account === a || i.toAccount === a))));
  const inactive = all.filter(a => !active.includes(a));
  const order = { bank: 0, credit: 1, invest: 2, loan: 3, school: 4, tax: 5, cash: 6, other: 7 };
  active.sort((x, y) => order[acctMeta(x).type] - order[acctMeta(y).type] || x.localeCompare(y));

  const info = active.map(a => {
    const bal = balanceOf(a, txs);
    const mine = items.filter(i => i.account === a || i.toAccount === a);
    const start = addDaysISO(lastTx[a] && (!bal || lastTx[a] > bal.asOf) ? lastTx[a] : (bal?.asOf || today()), 1);
    let change = 0, soon = 0;
    for (const it of mine) {
      change += E.occurrences(it, start, horizon).length * itemEffect(it, a);
      soon += E.occurrences(it, today(), horizon).length * itemEffect(it, a);
    }
    const rows = mine.map(it => ({ it, next: E.nextAfter(it, start), eff: itemEffect(it, a) })).sort((x, y) => x.next.localeCompare(y.next));
    const ranges = (S.coverage || {})[a] || [];
    const mmMonths = [...new Set(txs.filter(t => (t.account === a || t.toAccount === a) && t.source === "mm").map(t => t.date.slice(0, 7)))];
    const first = txs.filter(t => t.account === a || t.toAccount === a).reduce((x, t) => (x < t.date ? x : t.date), "9");
    const meta = acctMeta(a);
    const missing = !meta.preset && (ranges.length || bal) ? E.missingMonths(ranges, { today: today(), start: first, extraMonths: mmMonths }) : [];
    const docs = meta.preset ? docStatus(a, meta) : null;
    return { a, meta, bal, rows, change, soon, start, missing, docs };
  });
  const known = info.filter(x => x.bal);
  const sum = f => known.filter(f).reduce((s, x) => s + x.bal.amount, 0);
  const assets = sum(x => x.bal.amount > 0), debts = sum(x => x.bal.amount < 0);
  const next30 = info.reduce((s, x) => s + x.soon, 0);
  const signed = v => `${v < 0 ? "−" : ""}${money(Math.abs(v))}`;
  const balText = x => x.bal ? signed(x.bal.amount) : "—";
  const asOfText = x => x.bal ? `${x.bal.manual ? "set" : "as of"} ${shortDate(x.bal.asOf)}` : "balance not set";

  el.innerHTML = `<div class="page-head"><h1>Accounts</h1><div class="spacer"></div><button class="btn" id="addAcct">＋ Account</button><button class="btn primary" id="addPlan">＋ Expected item</button></div>
    ${bannersHTML()}
    <div class="tiles">
      <div class="tile"><div class="label">Net worth</div><div class="value num">${signed(assets + debts)}</div><div class="sub">${known.length} of ${info.length} accounts have a balance</div></div>
      <div class="tile"><div class="label">Cash &amp; savings</div><div class="value num">${money(assets)}</div><div class="sub">&nbsp;</div></div>
      <div class="tile"><div class="label">Owed</div><div class="value num">${money(-debts)}</div><div class="sub">credit cards</div></div>
      <div class="tile"><div class="label">Expected next 30 days</div><div class="value num">${signed(next30)}</div><div class="sub">income minus bills, by ${shortDate(horizon)}</div></div>
    </div>
    <div class="acct-grid">${info.map(x => `
      <a class="acct-card" href="#accounts" data-jump="${esc(x.a)}">
        <div class="acct-top"><span class="acct-type">${ACCT_TYPES[x.meta.type]}</span>${x.missing.length || x.docs?.missing.length ? `<span class="acct-warn" title="Statements or documents missing">${x.missing.length || x.docs.missing.length} missing</span>` : ""}</div>
        <div class="acct-name">${esc(x.a)}</div>
        <div class="acct-bal num ${x.bal && x.bal.amount < 0 ? "neg" : ""}">${balText(x)}</div>
        <div class="muted small">${asOfText(x)}</div>
      </a>`).join("")}</div>
    ${info.map(x => `
    <section class="card acct-sec" id="acct-${E.hash(x.a)}">
      <div class="acct-head">
        <div><h2 style="margin:0">${esc(x.a)}</h2><div class="muted small">${ACCT_TYPES[x.meta.type]} · ${asOfText(x)}</div></div>
        <div class="acct-head-r"><div class="acct-bal num ${x.bal && x.bal.amount < 0 ? "neg" : ""}">${balText(x)}</div>
          ${x.bal && x.rows.length ? `<div class="muted small" title="Balance after the expected amounts below, up to ${shortDate(horizon)}">≈ ${signed(x.bal.amount + x.change)} by ${shortDate(horizon)}</div>` : ""}</div>
      </div>
      ${x.missing.length ? `<div class="missing"><div class="small"><b>Missing statements</b> <span class="muted">— download these to fill the gaps</span></div>
        <div class="miss-list">${x.missing.map(m => `<button class="btn small miss" data-dl="${esc(x.a)}" data-month="${m}">⬇ ${monthName(m, true)}</button>`).join("")}</div>
        <div class="dl-steps" hidden></div></div>` : ""}
      ${x.docs ? docsHTML(x) : ""}
      <div class="exp-list">
        ${x.rows.length ? x.rows.map(({ it, next, eff }) => `
          <div class="exp ${next < today() ? "late" : ""}" data-item="${esc(it.id)}" role="button" tabindex="0">
            <span class="exp-date num">${shortDate(next)}</span>
            <span class="exp-main"><span class="exp-name">${esc(it.name)}</span>
              <span class="muted small">${it.label}${it.type === E.TRANSFER ? (eff > 0 ? ` · from ${esc(it.account)}` : ` · to ${esc(it.toAccount)}`) : ""}${it.variable ? " · varies" : ""}${it.origin === "planned" ? " · added by you" : ""}${next < today() ? " · not in statements yet" : ""}</span></span>
            <span class="exp-amt num ${eff > 0 ? "pos" : ""}">${eff > 0 ? "+" : "−"}${money(Math.abs(eff))}</span>
          </div>`).join("") : (x.docs ? "" : `<p class="muted small" style="margin:6px 0">No repeating amounts found for this account yet.</p>`)}
      </div>
      <div class="row-gap" style="margin-top:8px">
        <button class="btn small ghost" data-add="${esc(x.a)}">＋ Add expected</button>
        <button class="btn small ghost" data-setbal="${esc(x.a)}">Set balance</button>
        <button class="btn small ghost" data-acctset="${esc(x.a)}">Account settings</button>
      </div>
    </section>`).join("")}
    ${inactive.length ? `<details class="card" style="margin-top:12px"><summary class="muted">Older or hidden accounts (${inactive.length})</summary>
      <div class="row-gap" style="margin-top:8px">${inactive.map(a => `<button class="btn small" data-acctset="${esc(a)}">${esc(a)}</button>`).join("")}</div></details>` : ""}
    <p class="legend-note">Balances come from your latest statement for each account, plus anything recorded since. Expected amounts are found from repeating transactions — tap one to change it, or add your own (rent, a bill that's due, a refund you're waiting on).</p>`;

  bindBanners(el);
  $("#addPlan").onclick = () => openPlan(null, active[0]);
  $("#addAcct").onclick = openAddAccount;
  $$("[data-docget]", el).forEach(b => b.onclick = () => showDocSteps(b, b.dataset.docget, b.dataset.key, b.dataset.label));
  $$("[data-dochave]", el).forEach(b => b.onclick = () => {
    S.docs ||= {};
    const a = b.dataset.dochave, key = b.dataset.key, id = "d" + E.hash(a + "|" + key);
    S.docs[id] = { id, account: a, key, label: b.dataset.label, period: "", file: "", amount: null, asOf: null, manual: true, updatedAt: Date.now() };
    save(); render(); toast("Marked as saved");
  });
  $$("[data-docdel]", el).forEach(b => b.onclick = () => { const x = S.docs[b.dataset.docdel]; if (x) { S.docs[x.id] = { ...x, deleted: true, updatedAt: Date.now() }; save(); render(); } });
  $$("[data-jump]", el).forEach(c => c.onclick = e => { e.preventDefault(); $(`#acct-${E.hash(c.dataset.jump)}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  $$("[data-add]", el).forEach(b => b.onclick = () => openPlan(null, b.dataset.add));
  $$("[data-setbal]", el).forEach(b => b.onclick = () => setBalance(b.dataset.setbal));
  $$("[data-acctset]", el).forEach(b => b.onclick = () => openAcctSettings(b.dataset.acctset));
  $$(".exp", el).forEach(r => {
    const it = items.find(i => i.id === r.dataset.item);
    r.onclick = () => openPlan(it, it.account);
    r.onkeydown = e => { if (e.key === "Enter") r.click(); };
  });
  $$("[data-dl]", el).forEach(b => b.onclick = () => showDownload(b, b.dataset.dl, b.dataset.month));
}

// ---------------------------------------------------------- statement downloads
const BANKS = [
  { re: /^TD\b|easyweb/i, name: "TD EasyWeb", url: "https://easyweb.td.com/",
    steps: (a, m, type) => type === "invest" && /tfsa/i.test(a) && false ? [] : [
      "Sign in to EasyWeb.",
      `Under <b>Accounts</b>, open <b>${esc(a)}</b>.`,
      `Choose <b>Account Activity</b> → <b>Search by Month</b> → <b>${monthName(m)}</b>.`,
      "Scroll to the bottom: pick <b>Spreadsheet (.csv)</b> next to Download, then <b>Download</b>.",
      `Save the file into <b>Documents › Work › Bank Statements</b> (any subfolder). Pocketbook picks it up next time it opens.`] },
  { re: /pc financial|pcf|president/i, name: "PC Financial", url: "https://www.pcfinancial.ca/",
    steps: (a, m) => {
      const [y, mo] = m.split("-").map(Number);
      const end = new Date(y, mo, 14), endPrev = new Date(y, mo - 1, 14);
      const fmt = d => d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
      return ["Click <b>Sign in</b> at the top of pcfinancial.ca.",
        "Go to <b>Accounts &amp; Cards</b> → <b>Accounts</b> → your Mastercard → <b>E-statements</b>.",
        `Download the statement ending <b>${fmt(end)}</b>, and the one ending <b>${fmt(endPrev)}</b> if you don't have it — statements run from the 15th to the 14th.`,
        "Save the PDFs into <b>Documents › Work › Bank Statements</b>."]; } },
  { re: /wealthsimple/i, name: "Wealthsimple", url: "https://my.wealthsimple.com/",
    steps: (a, m) => ["Sign in to Wealthsimple on the web.",
      "Open your <b>Profile</b> (top right) → <b>Documents</b> → <b>Generate document</b> → <b>Custom activity statement</b>.",
      `Pick <b>${monthName(m)}</b> (first to last day) and the account <b>${esc(a)}</b> — or all accounts — and choose <b>CSV</b>.`,
      "Save the file into <b>Documents › Work › Bank Statements</b>."] },
];
function bankFor(a) { return BANKS.find(b => b.re.test(a)) || null; }
function showDownload(btn, a, m) {
  const box = btn.closest(".missing").querySelector(".dl-steps");
  const bank = bankFor(a), meta = acctMeta(a);
  const url = meta.url || bank?.url;
  if (!url) { box.hidden = false; box.innerHTML = `<p class="small">I don't know this bank's website yet. Add it in <b>Account settings</b> and this button will take you there.</p>`; return; }
  window.open(url, "_blank", "noopener");
  box.hidden = false;
  box.innerHTML = `<div class="small"><b>${esc(a)} · ${monthName(m)}</b> — opened ${esc(meta.url ? "your saved statement page" : bank.name)} in a new tab.</div>
    ${bank ? `<ol class="steps small">${bank.steps(a, m, meta.type).map(s => `<li>${s}</li>`).join("")}</ol>` : ""}
    ${meta.url ? "" : `<p class="muted small">Tip: once you're signed in and on the download page, copy its address into <b>Account settings › Statement page</b> — this button will then go straight there (your bank asks you to sign in first if needed).</p>`}
    <div class="row-gap"><a class="btn small" href="${esc(url)}" target="_blank" rel="noopener">Open ${esc(bank?.name || "bank")} again</a><button class="btn small ghost" data-close>Close</button></div>`;
  $$(".miss", btn.parentElement).forEach(b => b.classList.toggle("on", b === btn));
  $("[data-close]", box).onclick = () => { box.hidden = true; btn.classList.remove("on"); };
}

// ---------------------------------------------------------- balances & account settings
function setBalance(a) {
  const cur = balanceOf(a, live());
  const isCredit = acctMeta(a).type === "credit";
  const v = prompt(`Current balance of ${a}${isCredit ? " (amount you owe)" : ""}:`, cur ? Math.abs(cur.amount).toFixed(2) : "");
  if (v == null || v.trim() === "") return;
  const n = parseFloat(v.replace(/[$,\s]/g, ""));
  if (isNaN(n)) return toast("That doesn't look like a number");
  S.balances ||= {};
  S.balances[a] = { amount: isCredit ? -Math.abs(n) : n, asOf: today(), source: "manual", updatedAt: Date.now() };
  save(); render(); toast("Balance saved");
}

function openAcctSettings(a) {
  const m = acctMeta(a), dlg = $("#editDlg"), bank = m.preset ? { name: DOC_PRESETS[m.preset].name, url: DOC_PRESETS[m.preset].links[0].url } : bankFor(a);
  dlg.innerHTML = `<form class="dlg" method="dialog">
    <div class="dlg-head"><h2 style="margin:0">${esc(a)}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <label class="field">Type<select name="type">${Object.entries(ACCT_TYPES).map(([k, l]) => `<option value="${k}" ${k === m.type ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label class="field">Statement page (optional)<input type="url" name="url" value="${esc(m.url)}" placeholder="${esc(bank?.url || "https://…")}"></label>
    <p class="muted small" style="margin-top:-6px">Where the ⬇ buttons take you. Leave empty to use ${esc(bank?.name ? bank.name + "'s sign-in page" : "nothing")}.</p>
    ${m.preset ? `<label class="field">Track documents from (year)<input type="number" name="since" min="2000" max="2100" value="${esc(String(m.since || defaultSince(a)))}"></label>` : ""}
    <label class="check"><input type="checkbox" name="hidden" ${m.hidden ? "checked" : ""}> Hide this account (closed or not used)</label>
    <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div></form>`;
  const form = $("form", dlg);
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    setAcctMeta(a, { type: form.type.value, url: form.url.value.trim(), hidden: form.hidden.checked, ...(form.since ? { since: +form.since.value || null } : {}) });
    render(); toast("Saved");
  };
  dlg.showModal();
}

// ---------------------------------------------------------- expected items
function openPlan(it, acct) {
  const isNew = !it, detected = it?.origin === "detected";
  const p = it ? { ...it } : { name: "", type: E.EXPENSE, account: acct || accountList()[0] || "", toAccount: "", amount: 0, freq: "monthly", next: addDaysISO(today(), 7), category: "", sub: "" };
  const accts = accountList();
  const dlg = $("#editDlg");
  dlg.innerHTML = `<form class="dlg" method="dialog">
    <div class="dlg-head"><h2 style="margin:0">${isNew ? "Add expected amount" : "Expected amount"}</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    ${detected ? `<p class="muted small" style="margin:0">Found automatically from ${it.charges?.length || "several"} past transactions (last on ${shortDate(it.last)}). Saving changes turns it into one you manage.</p>` : ""}
    <div class="seg" id="ptype">${[["expense", "Bill / spending"], ["income", "Income"], ["transfer", "Transfer"]].map(([v, l]) => `<button type="button" data-v="${v}" class="${p.type === v ? "on" : ""}">${l}</button>`).join("")}</div>
    <label class="field">Name<input type="text" name="name" value="${esc(p.name)}" required placeholder="e.g. Rent, Paycheque, Phone bill"></label>
    <div class="two">
      <label class="field">Amount<input type="number" step="0.01" min="0" name="amount" value="${p.amount ? (+p.amount).toFixed(2) : ""}" required inputmode="decimal"></label>
      <label class="field">How often<select name="freq">${[...E.FREQ_LIST, { key: "once", label: "One time" }].map(f => `<option value="${f.key}" ${f.key === p.freq ? "selected" : ""}>${f.label}</option>`).join("")}</select></label>
    </div>
    <div class="two">
      <label class="field">Next date<input type="date" name="next" value="${esc(E.nextAfter(p, today()) || p.next)}" required></label>
      <label class="field"><span id="pAcctLab">Account</span><select name="account">${accts.map(a => `<option ${a === p.account ? "selected" : ""}>${esc(a)}</option>`).join("")}</select></label>
    </div>
    <label class="field" id="pTo">To account<select name="toAccount">${accts.map(a => `<option ${a === p.toAccount ? "selected" : ""}>${esc(a)}</option>`).join("")}</select></label>
    <label class="field" id="pCat">Category<select name="category"></select></label>
    <div class="dlg-foot">
      ${isNew ? "" : `<button type="button" class="btn danger left" id="pDel">${detected ? "Not expected" : "Delete"}</button>`}
      ${detected ? `<button type="button" class="btn ghost" id="pTx">See transactions</button>` : ""}
      <button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button>
    </div></form>`;
  const form = $("form", dlg);
  let type = p.type;
  const applyType = () => {
    $$("#ptype button").forEach(b => b.classList.toggle("on", b.dataset.v === type));
    $("#pTo").hidden = type !== E.TRANSFER; $("#pCat").hidden = type === E.TRANSFER;
    $("#pAcctLab").textContent = type === E.TRANSFER ? "From account" : type === E.INCOME ? "Paid into" : "Paid from";
    form.category.innerHTML = catOptions(type === E.INCOME ? E.INCOME : E.EXPENSE, p.type === type ? p.category : "");
  };
  $$("#ptype button").forEach(b => b.onclick = () => { type = b.dataset.v; applyType(); });
  form.category.onchange = () => onCatSelect(form.category, type);
  applyType();
  const hideDetected = () => { S.rules.subs_ignore = [...new Set([...(S.rules.subs_ignore || []), it.id])]; save({ rules: true }); };
  if ($("#pDel")) $("#pDel").onclick = () => {
    if (detected) hideDetected();
    else { S.planned[it.id] = { ...S.planned[it.id], deleted: true, updatedAt: Date.now() }; save(); }
    dlg.close(); render(); toast(detected ? "Won't show this one again" : "Deleted");
  };
  if ($("#pTx")) $("#pTx").onclick = () => { dlg.close(); ui.filters = { q: it.type === E.TRANSFER ? "" : it.name, month: "", account: it.account, category: "", sub: "", type: it.type }; location.hash = "transactions"; };
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const amt = Math.abs(parseFloat(form.amount.value));
    if (!amt || !form.name.value.trim()) { e.preventDefault(); return; }
    const id = it && !detected ? it.id : uid();
    S.planned ||= {};
    S.planned[id] = { id, name: form.name.value.trim(), type, account: form.account.value, toAccount: type === E.TRANSFER ? form.toAccount.value : "",
      amount: Math.round(amt * 100) / 100, freq: form.freq.value, next: form.next.value, category: type === E.TRANSFER ? "" : form.category.value, updatedAt: Date.now() };
    if (detected) hideDetected(); else save();
    render(); toast("Saved");
  };
  dlg.showModal();
}


// ---------------------------------------------------------- tax, school & student-loan accounts
const DOC_PRESETS = {
  cra: { name: "CRA (taxes)", type: "tax",
    blurb: "Tax returns, notices of assessment and what you owe or are owed.",
    links: [{ label: "CRA sign-in", url: "https://www.canada.ca/en/revenue-agency/services/e-services/cra-login-services.html" }],
    steps: (key, label) => {
      const y = key.split("-")[1];
      return key.startsWith("noa") ? ["Sign in to <b>CRA My Account</b> (CRA user ID or your bank's Sign-In Partner).", `Go to <b>Tax returns</b> → year <b>${y}</b> → <b>View notice of assessment</b>.`, "Print / save it as PDF."]
        : key.startsWith("return") ? ["Sign in to <b>CRA My Account</b>.", `Go to <b>Tax returns</b> → year <b>${y}</b> → <b>Proof of income statement</b> (the CRA's summary of your return), or save the return PDF from your tax software.`, "Save it as PDF."]
        : ["Sign in to <b>CRA My Account</b>.", "Open <b>Accounts and payments</b> → <b>Statement of account</b> (or <b>Tax returns</b> → <b>Tax slips</b> for T4s).", "Save it as PDF."];
    } },
  york: { name: "York University", type: "school",
    blurb: "Tuition, fees and payments on your York student account, plus T2202 tuition slips.",
    links: [{ label: "York Student Financial Services", url: "https://students.yorku.ca/sfs" }, { label: "York tax forms (T2202)", url: "https://students.yorku.ca/sfs/tax-forms-and-filing" }],
    steps: (key, label) => key.startsWith("t2202")
      ? ["Open York's <b>Tax forms</b> page and sign in with <b>Passport York</b>.", `In the <b>Tax Form Module</b>, choose <b>${key.split("-")[1]}</b> and save the T2202 as PDF.`]
      : ["Sign in with <b>Passport York</b> and open your <b>student account</b> (Student Financial Services → My Student Account / Student Financial Profile).", `Save or print the statement for <b>${label.split("· ")[1] || "this term"}</b> as PDF (Ctrl+P → Save as PDF works).`] },
  osap: { name: "OSAP / NSLSC", type: "loan",
    blurb: "OSAP funding each school year and your student loan balance with the NSLSC.",
    links: [{ label: "OSAP account", url: "https://osap.gov.on.ca/" }, { label: "NSLSC (student loan)", url: "https://www.csnpe-nslsc.canada.ca/en/home" }],
    steps: (key, label) => key.startsWith("osap")
      ? ["Sign in to your <b>OSAP</b> account.", `Open the <b>${label.replace(" funding summary", "")}</b> application → <b>View funding</b> / <b>Funding summary</b>.`, "Save it as PDF (Ctrl+P → Save as PDF)."]
      : ["Sign in to <b>NSLSC</b> through <b>My Service Canada Account</b> (GCKey or your bank's Sign-In Partner).", "From <b>My Dashboard</b>, open your loan balance / <b>statements</b> (My Account → My Funding shows the repayment schedule).", "Save it as PDF."] },
};
const docKind = a => Object.entries(E.DOC_ACCOUNTS).find(([, n]) => n === a)?.[0] || (S.accountMeta || {})[a]?.preset || null;
function defaultSince(a) {
  const ys = Object.values(S.docs || {}).filter(d => !d.deleted && d.account === a && /^\d{4}/.test(d.period)).map(d => +d.period.slice(0, 4));
  return ys.length ? Math.min(...ys) : +today().slice(0, 4) - 3;
}
function docStatus(a, meta) {
  const kind = meta.preset, since = meta.since || defaultSince(a);
  const have = Object.values(S.docs || {}).filter(d => !d.deleted && d.account === a).sort((x, y) => (y.period || "").localeCompare(x.period || "") || x.label.localeCompare(y.label));
  const keys = have.map(d => d.key);
  const missing = E.expectedDocs(kind, since, today()).filter(x => !keys.some(k => k === x.key || k.startsWith(x.key + "-")));
  return { kind, since, have, missing };
}
function docsHTML(x) {
  const p = DOC_PRESETS[x.docs.kind];
  return `<p class="muted small" style="margin:-4px 0 8px">${p.blurb} ${p.links.map(l => `<a href="${l.url}" target="_blank" rel="noopener">${l.label} ↗</a>`).join(" · ")}</p>
    ${x.docs.missing.length ? `<div class="missing"><div class="small"><b>Missing documents</b> <span class="muted">since ${x.docs.since}</span></div>
      <div class="miss-list">${x.docs.missing.map(m => `<span class="miss-doc"><button class="btn small miss" data-docget="${esc(x.a)}" data-key="${m.key}" data-label="${esc(m.label)}">⬇ ${esc(m.label)}</button><button class="icon-btn small-x" title="I have this one" data-dochave="${esc(x.a)}" data-key="${m.key}" data-label="${esc(m.label)}">✓</button></span>`).join("")}</div>
      <div class="dl-steps" hidden></div></div>` : `<p class="small" style="color:var(--good)">✓ All documents since ${x.docs.since} are saved.</p>`}
    ${x.docs.have.length ? `<details class="small" style="margin-bottom:8px"><summary class="muted">Saved documents (${x.docs.have.length})</summary>
      <div class="doc-list">${x.docs.have.map(d => `<div class="doc"><span>${esc(d.label)}${d.file ? ` <span class="muted">· ${esc(d.file)}</span>` : d.manual ? ` <span class="muted">· marked by you</span>` : ""}</span>
        <span>${d.amount != null ? `<span class="num ${d.amount < 0 ? "neg" : ""}">${d.amount < 0 ? "owing " : "credit "}${money(Math.abs(d.amount))}</span>` : ""}<button class="icon-btn" title="Remove" data-docdel="${d.id}">✕</button></span></div>`).join("")}</div></details>` : ""}`;
}
function showDocSteps(btn, a, key, label) {
  const meta = acctMeta(a), p = DOC_PRESETS[meta.preset];
  const link = meta.url || (key.startsWith("t2202") ? p.links[1]?.url : key.startsWith("nslsc") ? p.links[1]?.url : p.links[0].url) || p.links[0].url;
  window.open(link, "_blank", "noopener");
  const box = btn.closest(".missing").querySelector(".dl-steps");
  box.hidden = false;
  box.innerHTML = `<div class="small"><b>${esc(label)}</b> — opened ${esc(new URL(link).hostname)} in a new tab.</div>
    <ol class="steps small">${p.steps(key, label).map(s => `<li>${s}</li>`).join("")}<li>Save the PDF into <b>Documents › Work › Bank Statements</b> — Pocketbook recognises it and ticks it off.</li></ol>
    <div class="row-gap"><a class="btn small" href="${esc(link)}" target="_blank" rel="noopener">Open again</a><button class="btn small ghost" data-close>Close</button></div>`;
  $$(".miss", btn.closest(".miss-list")).forEach(b => b.classList.toggle("on", b === btn));
  $("[data-close]", box).onclick = () => { box.hidden = true; btn.classList.remove("on"); };
}
function openAddAccount() {
  const dlg = $("#editDlg");
  const have = new Set(accountList());
  dlg.innerHTML = `<form class="dlg" method="dialog">
    <div class="dlg-head"><h2 style="margin:0">Add an account</h2><button class="icon-btn" value="cancel" formnovalidate aria-label="Close">✕</button></div>
    <div class="stack" style="gap:8px">${Object.entries(DOC_PRESETS).map(([k, p]) => `<button type="button" class="btn preset" data-preset="${k}" ${have.has(p.name) ? "disabled" : ""}>
      <span><b>${esc(p.name)}</b><br><span class="muted small">${have.has(p.name) ? "Already added" : esc(p.blurb)}</span></span></button>`).join("")}</div>
    <label class="field">Or another account (name)<input type="text" name="custom" placeholder="e.g. RBC Chequing, Car loan"></label>
    <label class="field">Type<select name="type">${Object.entries(ACCT_TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
    <div class="dlg-foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Add</button></div></form>`;
  const form = $("form", dlg);
  $$("[data-preset]", dlg).forEach(b => b.onclick = () => {
    const k = b.dataset.preset, p = DOC_PRESETS[k];
    setAcctMeta(p.name, { type: p.type, preset: k });
    dlg.close(); render(); toast(`Added ${p.name}`);
    setTimeout(() => $(`#acct-${E.hash(p.name)}`)?.scrollIntoView({ behavior: "smooth" }), 100);
  });
  form.onsubmit = e => {
    if (e.submitter?.value !== "save") return;
    const n = form.custom.value.trim();
    if (!n) { e.preventDefault(); return; }
    setAcctMeta(n, { type: form.type.value });
    render(); toast(`Added ${n}`);
  };
  dlg.showModal();
}
