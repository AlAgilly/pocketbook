// Statement readers: turn a downloaded statement into transactions.
// Pure functions (no DOM) so they run in the app and in Node.
// Every transaction: { date: "YYYY-MM-DD", desc, amount }  — amount > 0 is money in (or a card payment),
// amount < 0 is money out (or a card purchase).

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, "0");
export const money = s => { const v = parseFloat(String(s ?? "").replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1")); return isNaN(v) ? 0 : Math.round(v * 100) / 100; };
const AMT = /^-?\$[\d,]+\.\d\d$/;

export function readCSV(text) {
  text = String(text).replace(/^﻿/, "");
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

/** pdf.js text items → lines of text, top to bottom */
export function pdfLines(items) {
  const out = [];
  for (const p of [...new Set(items.map(i => i.page))]) {
    const lines = [];
    for (const it of items.filter(i => i.page === p)) {
      let l = lines.find(l => Math.abs(l.y - it.y) < 2.5);
      if (!l) lines.push(l = { y: it.y, items: [] });
      l.items.push(it);
    }
    lines.sort((a, b) => b.y - a.y);
    for (const l of lines) out.push(l.items.sort((a, b) => a.x - b.x).map(i => i.s.trim()).join(" ").replace(/\s+/g, " "));
  }
  return out.join("\n");
}

const longDate = s => { const m = String(s).match(/([A-Za-z]+)\.? ?(\d{1,2}),? (\d{4})/); return m ? { y: +m[3], m: MONTHS[m[1].slice(0, 3).toLowerCase()], d: +m[2] } : null; };
const isoOf = d => `${d.y}-${pad(d.m)}-${pad(d.d)}`;

// ------------------------------------------------------------------ TD bank / card CSV
/** TD EasyWeb "Spreadsheet (.csv)": date, description, money out, money in, balance */
export function parseTDcsv(text) {
  const rows = [];
  let card = false;
  for (const r of readCSV(text)) {
    if (r.length < 4) continue;
    let d = r[0].trim(), m;
    if ((m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/))) d = m[0];
    else if ((m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) { d = `${m[3]}-${pad(m[1])}-${pad(m[2])}`; card = true; }
    else continue;
    rows.push({ date: d, desc: r[1].replace(/\s+/g, " ").trim(), amount: Math.round((money(r[3]) - money(r[2])) * 100) / 100, balance: r[4] !== undefined && r[4] !== "" ? money(r[4]) : null });
  }
  if (!rows.length) return null;
  const dates = rows.map(r => r.date).sort();
  const asc = rows[0].date <= rows[rows.length - 1].date;
  const last = rows.filter(r => r.date === dates[dates.length - 1] && r.balance != null);
  const lastRow = asc ? last[last.length - 1] : last[0];
  return { kind: card ? "td-card" : "td-bank", from: dates[0], to: dates[dates.length - 1], rows,
           balance: lastRow ? (card ? -lastRow.balance : lastRow.balance) : null };
}

// ------------------------------------------------------------------ Wealthsimple activity CSV
export function parseWS(text) {
  const recs = readCSV(text);
  const h = recs[0] || [];
  if (h[0] !== "effective_date") return null;
  const ix = n => h.indexOf(n);
  const rows = recs.slice(1).map(v => {
    const amt = money(v[ix("net_cash_amount")] || v[ix("quantity")]);
    const desc = (v[ix("description")] || v[ix("activity_sub_type")] || "").replace(/\s*\(executed at [^)]*\)/, "").trim();
    return { date: v[ix("effective_date")], desc, amount: amt, wsAccount: v[ix("account_id")], time: v[ix("effective_time")] || "" };
  }).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.amount);
  if (!rows.length) return null;
  const dates = rows.map(r => r.date).sort();
  return { kind: "ws", from: dates[0], to: dates[dates.length - 1], rows, balance: null };
}

/** Wealthsimple chequing export (newer format, with payee names) */
export function parseWSChequing(text) {
  const recs = readCSV(text);
  const h = (recs[0] || []).map(x => x.trim());
  if (h[0] !== "transaction_date" || !h.includes("payee")) return null;
  const ix = n => h.indexOf(n);
  const rows = recs.slice(1).map(v => {
    const type = (v[ix("transaction_type")] || "").trim(), sub = (v[ix("transaction_sub_type")] || "").trim(), payee = (v[ix("payee")] || "").trim();
    const desc = payee ? `${payee}${type && !/^(Spend|Purchase)$/i.test(type) ? ` · ${type}` : ""}` : [type, sub].filter(Boolean).join(" ");
    return { date: v[ix("transaction_date")], desc: desc || "Wealthsimple", amount: money(v[ix("amount")]),
             wsAccount: (v[ix("account_number")] || "").trim(), wsName: (v[ix("account_name")] || "").trim(), status: (v[ix("status")] || "").trim() };
  }).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.amount && !/declined|cancel|fail|reject/i.test(r.status));
  if (!rows.length) return null;
  const dates = rows.map(r => r.date).sort();
  return { kind: "ws", from: dates[0], to: dates[dates.length - 1], rows: rows.map(({ status, ...r }) => r), balance: null };
}

// ------------------------------------------------------------------ TD Visa PDF statements
export function parseTDVisa(items) {
  const text = pdfLines(items);
  if (!/STATEMENT PERIOD:/i.test(text) || !/TD\b/.test(text)) return null;
  const per = text.match(/STATEMENT PERIOD:\s*([A-Za-z]+ \d{1,2},? \d{4}) to ([A-Za-z]+ \d{1,2},? \d{4})/i);
  if (!per) return null;
  const start = longDate(per[1]), end = longDate(per[2]);
  const nb = text.match(/NEW BALANCE\s*\$?\s?(-?[\d,]+\.\d\d)/i);
  const lim = text.match(/Credit Limit\s*\$?\s?([\d,]+(?:\.\d\d)?)/i);
  const rows = [];
  const dRe = /^([A-Z]{3}) (\d{1,2})$/;
  for (const p of [...new Set(items.map(i => i.page))]) {
    const its = items.filter(i => i.page === p && i.s.trim() && i.x < 355);      // left column only (the right is the summary box)
    const lines = [];
    for (const it of its) { let l = lines.find(l => Math.abs(l.y - it.y) < 2); if (!l) lines.push(l = { y: it.y, items: [] }); l.items.push(it); }
    for (const l of lines) {
      const s = l.items.sort((a, b) => a.x - b.x);
      const d1 = s[0]?.s.trim().match(dRe);
      if (!d1 || s[0].x > 60) continue;
      const amtItem = s.find(o => AMT.test(o.s.trim()));
      if (!amtItem) continue;
      const desc = s.filter(o => o.x > 120 && o.x < amtItem.x && !dRe.test(o.s.trim())).map(o => o.s.trim()).join(" ").replace(/\s+/g, " ").trim();
      if (/PREVIOUS STATEMENT BALANCE|TOTAL NEW BALANCE/i.test(desc)) continue;
      const mo = MONTHS[d1[1].toLowerCase()], day = +d1[2];
      const yr = start.y !== end.y && mo >= start.m ? start.y : end.y;
      const v = money(amtItem.s);                     // purchases are positive on the statement, payments negative
      rows.push({ date: `${yr}-${pad(mo)}-${pad(day)}`, desc: desc.replace(/\s+\d{3}-\d{3}-\d{4}$/, "") || "(no description)", amount: -v });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { kind: "td-visa", from: isoOf(start), to: isoOf(end), rows, balance: nb ? -money(nb[1]) : null, limit: lim ? money(lim[1]) : null };
}

// ------------------------------------------------------------------ PC Financial Mastercard PDF statements
export function parsePCF(items) {
  const text = pdfLines(items);
  if (!/President/.test(text) || !/Statement period/.test(text)) return null;
  const per = text.match(/Statement period:\s*([A-Za-z]+\.? ?\d{1,2}, \d{4})\s*-\s*([A-Za-z]+\.? ?\d{1,2}, \d{4})/);
  if (!per) return null;
  const start = longDate(per[1]), end = longDate(per[2]);
  const bal = text.match(/Statement Balance\s*\$?(-?[\d,]+\.\d\d)/);
  const lim = text.match(/Limit\s*\$?([\d,]+\.\d\d)/);
  const rows = [];
  const dateRe = /^\d{2}\/\d{2}$/;
  for (const p of [...new Set(items.map(i => i.page))]) {
    const its = items.filter(i => i.page === p && i.s.trim());
    const anchors = [];
    for (const a of its) {
      if (!dateRe.test(a.s.trim())) continue;
      const b = its.find(o => o !== a && dateRe.test(o.s.trim()) && Math.abs(o.y - a.y) < 1 && o.x > a.x && o.x - a.x < 80);
      if (b && !anchors.some(x => x.b === a)) anchors.push({ a, b, y: a.y });
    }
    const used = new Set();
    for (const an of anchors) {
      let cands = its.filter(o => AMT.test(o.s.trim()) && o.x > an.b.x && Math.abs(o.y - an.y) <= 4 && !used.has(o));
      if (!cands.length) cands = its.filter(o => AMT.test(o.s.trim()) && o.x > an.b.x && o.x < an.b.x + 320 && an.y - o.y > 0 && an.y - o.y < 26 && !used.has(o));
      cands.sort((u, v) => Math.abs(u.y - an.y) - Math.abs(v.y - an.y) || u.x - v.x);
      const amt = cands[0];
      if (!amt) continue;
      used.add(amt);
      const near = its.filter(o => o.x > an.b.x + 5 && o.x < amt.x && Math.abs(o.y - an.y) <= 4 && !AMT.test(o.s.trim()))
        .filter(o => anchors.every(x => x === an || Math.abs(x.y - o.y) > Math.abs(an.y - o.y)));
      let desc = near.sort((u, v) => u.x - v.x).map(o => o.s.trim()).join(" ").replace(/\s+/g, " ").trim();
      if (/^Total /.test(desc)) continue;
      desc = desc.replace(/\s+[A-Z]{2}$/, "");
      const [dd, mm] = an.a.s.trim().split("/").map(Number);
      const yr = start.y !== end.y && mm >= start.m ? start.y : end.y;
      rows.push({ date: `${yr}-${pad(mm)}-${pad(dd)}`, desc: desc || "(no description)", amount: -money(amt.s) });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { kind: "pcf", from: isoOf(start), to: isoOf(end), rows, balance: bal ? -money(bal[1]) : null, limit: lim ? money(lim[1]) : null };
}

/** Read any supported statement. file: {name, text?} for CSV, {name, items} for PDF (pdf.js items with page/x/y/s). */
export function parseStatement(file) {
  if (file.items) return parseTDVisa(file.items) || parsePCF(file.items);
  if (file.text) return parseWSChequing(file.text) || parseWS(file.text) || parseTDcsv(file.text);
  return null;
}

/**
 * Combine transactions from several statement files for one account.
 * PDF statements win for the dates they cover; CSV lines fill in the rest.
 * Lines repeated across overlapping CSV downloads are counted once (two real identical
 * charges on the same day still show twice).
 */
export function combine(parsed, { from = "0000-00-00" } = {}) {
  const pdfs = parsed.filter(p => p.pdf), csvs = parsed.filter(p => !p.pdf);
  const inPdf = d => pdfs.some(p => d >= p.from && d <= p.to);
  const out = [];
  for (const p of pdfs) for (const r of p.rows) if (r.date >= from) out.push({ ...r, src: p.src });
  const counts = {};
  for (const p of csvs) {
    const mine = {};
    for (const r of p.rows) {
      if (r.date < from || inPdf(r.date)) continue;
      const k = [r.date, r.desc, r.amount].join("|");
      mine[k] = (mine[k] || 0) + 1;
      if (mine[k] > (counts[k] || 0)) { counts[k] = mine[k]; out.push({ ...r, src: p.src }); }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || (a.desc || "").localeCompare(b.desc || ""));
}

// ------------------------------------------------------------------ recurring payments
/** a readable payee name: store numbers and phone numbers dropped, bank transfer codes spelled out */
export function payee(desc, amount) {
  const u = String(desc).toUpperCase().replace(/\s+/g, " ").trim();
  const dir = amount > 0 ? "from" : amount < 0 ? "to" : "with";
  let m;
  if ((m = u.match(/^PYMT MONEY ACCOUNT\s*(\d{4})/))) return `Transfer ${amount < 0 ? "to" : "from"} PC Money Account …${m[1]}`;
  if ((m = u.match(/^(?:PTS|SSV) (TO|FRM):\s*\d*?(\d{4})$/))) return `Transfer ${m[1] === "TO" ? "to" : "from"} …${m[2]}`;
  if ((m = u.match(/TFR-(TO|FR) (C\/C|\d+)/))) return m[2] === "C/C" ? "Payment to TD credit card" : `Transfer ${m[1] === "TO" ? "to" : "from"} …${m[2].slice(-4)}`;
  if (/PCF PAD/.test(u)) return "PC Financial payment";
  if (/^WS INVESTMENTS/.test(u)) return `Transfer ${dir} Wealthsimple`;
  if (/^PAYMENT - THANK YOU|^PAYMENT$/.test(u)) return "Payment received";
  return u.replace(/^(SQ|TST|SP|PP|IZ|DD)\s?\*\s?/, "").replace(/\s*#\s*\d+.*$/, "").replace(/\s+\d{3}-\d{3}-\d{4}.*$/, "")
    .replace(/\s+G\.CO\/HELPPAY.*$/, "").replace(/\*{2,}\w*/g, "").replace(/\s+[A-Z]?\d{3,}.*$/, "").replace(/\s+_[A-Z]$/, "").trim() || u;
}
/** the company behind a payee, so "GOOGLE *GOOGLE ONE" and "GOOGLE*GOOGLE ONE INTERNET" group together */
/** the company a bank line belongs to, e.g. "GOOGLE *Google One g.co/helppay" → "GOOGLE" */
export const matchRoot = desc => rootOf(payee(desc));
const rootOf = name => /^(Transfer|Payment|PC Financial|Wealthsimple)/.test(name) ? name : (name.match(/[A-Z][A-Z&']{2,}/) || [name])[0];
const FREQ = [
  { key: "weekly", label: "Weekly", lo: 5, hi: 9, days: 7 },
  { key: "biweekly", label: "Every 2 weeks", lo: 12, hi: 17, days: 14 },
  { key: "monthly", label: "Monthly", lo: 25, hi: 36, months: 1 },
  { key: "quarterly", label: "Every 3 months", lo: 82, hi: 100, months: 3 },
];
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
const addDays = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d, n) => { const x = new Date(d + "T12:00"), day = x.getDate(); x.setDate(1); x.setMonth(x.getMonth() + n); x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return x.toISOString().slice(0, 10); };

function regular(list, ref) {
  const dates = [...new Set(list.map(t => t.date))];
  if (dates.length < 3) return null;
  const gaps = dates.slice(1).map((d, i) => dayDiff(d, dates[i]));
  const f = FREQ.find(f => median(gaps) >= f.lo && median(gaps) <= f.hi);
  if (!f || gaps.filter(x => x >= f.lo * 0.8 && x <= f.hi * 1.25).length < Math.ceil(gaps.length * 0.6)) return null;
  const last = list[list.length - 1];
  if (dayDiff(ref, last.date) > (f.days || f.months * 30.4) * 1.6 + 5) return null;     // stopped
  return { f, last };
}

/** Repeating payments in one account's transactions: same company, regular gap; similar amount, or a bill that varies. */
export function recurring(txns, { asOf } = {}) {
  const ref = asOf || new Date().toISOString().slice(0, 10);
  const groups = {};
  for (const t of txns) {
    if (!t.amount) continue;
    const name = payee(t.desc, t.amount);
    if (/^(E-TRANSFER|SEND E-TFR|INTERAC|ATM)/.test(name)) continue;          // one-off person-to-person
    (groups[(t.amount < 0 ? "-" : "+") + rootOf(name)] ||= []).push({ ...t, name });
  }
  const out = [];
  for (const all of Object.values(groups)) {
    const list = all.slice().sort((a, b) => a.date.localeCompare(b.date));
    const clusters = [];
    for (const t of list) {
      const c = clusters.find(c => Math.abs(Math.abs(t.amount) - c.ref) <= Math.max(0.5, c.ref * 0.25));
      if (c) { c.list.push(t); c.ref = Math.abs(t.amount); } else clusters.push({ ref: Math.abs(t.amount), list: [t] });
    }
    let found = clusters.map(c => ({ list: c.list, r: regular(c.list, ref), variable: false })).filter(x => x.r);
    if (!found.length && list.length >= 4) {                                                            // e.g. a phone bill that changes
      const a = list.map(t => Math.abs(t.amount)), mean = a.reduce((x, y) => x + y, 0) / a.length;
      const sd = Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / a.length);
      const r = sd / mean <= 0.6 ? regular(list, ref) : null;
      if (r) found = [{ list, r, variable: true }];
    }
    for (const { list: l, r, variable } of found) {
      const names = {}; for (const t of l) names[t.name] = (names[t.name] || 0) + 1;
      const name = Object.entries(names).sort((a, b) => b[1] - a[1])[0][0];
      const amount = variable ? r.last.amount : Math.round(median(l.slice(-3).map(t => t.amount)) * 100) / 100;
      const next = r.f.days ? addDays(r.last.date, r.f.days) : addMonths(r.last.date, r.f.months);
      out.push({ name, freq: r.f.key, label: r.f.label, amount, last: r.last.date, next, count: l.length, variable, match: rootOf(name),
                 history: l.map(t => ({ date: t.date, desc: t.desc, amount: t.amount })).reverse() });
    }
  }
  return out.sort((a, b) => a.next.localeCompare(b.next));
}
