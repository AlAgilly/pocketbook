// Pocketbook engine: statement parsing, categorizing, transfer pairing, de-duplication.
// Pure logic (no DOM) so it runs in the browser and in Node for testing.

export const EXPENSE = "expense", INCOME = "income", TRANSFER = "transfer";

// ------------------------------------------------------------------ helpers

export const norm = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

export function money(s) {
  if (typeof s === "number") return Math.round(s * 100) / 100;
  s = String(s ?? "").replace(/[,$\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!s) return 0;
  const v = parseFloat(s);
  return isNaN(v) ? 0 : Math.round(v * 100) / 100;
}

export function days(a, b) {
  return Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
}

// Small stable string hash (FNV-1a 53-bit-ish) -> base36 id
export function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function safeRe(pattern) {
  try { return new RegExp(pattern, "i"); } catch { return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }
}

// Robust CSV reader (quotes, commas, newlines in quotes)
export function readCSV(text) {
  text = text.replace(/^﻿/, "");
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); rows.push(row); row = []; cur = "";
    } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}

// --------------------------------------------------------------- CSV formats

/** Returns {kind, rows} — kind: 'bank' (TD bank), 'card' (TD credit card), 'ws' (Wealthsimple), 'generic', or null */
export function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  if (text.startsWith("effective_date,")) return { kind: "ws", rows: parseWealthsimple(text) };
  if (/^"?Account Name"?,"?Account Type"?/.test(text)) return { kind: "holdings", rows: [] };
  const recs = readCSV(text);
  const rows = []; let kind = null;
  for (const rec of recs) {
    if (rec.length < 4 || !rec[0].trim()) continue;
    const d = rec[0].trim();
    let dt;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { kind = kind || "bank"; dt = d; }
    else if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(d)) {
      kind = kind || "card";
      const [m, dd, y] = d.split("/");
      dt = `${y}-${m.padStart(2, "0")}-${dd.padStart(2, "0")}`;
    } else continue;
    rows.push({ date: dt, desc: rec[1].replace(/\s+/g, " ").trim(), debit: money(rec[2]), credit: money(rec[3]),
                balance: rec.length > 4 ? money(rec[4]) : null });
  }
  if (rows.length && recs.filter(r => r.length >= 4).length - rows.length <= 2) return { kind, rows };
  const g = parseGenericCSV(recs);
  return g ? { kind: "generic", rows: g } : { kind: null, rows: [] };
}

// Any bank CSV with a header row: Date / Description / Amount (or Debit + Credit)
function parseGenericCSV(recs) {
  const hi = recs.findIndex(r => r.some(c => /date/i.test(c)) && r.some(c => /amount|debit|withdraw|credit|deposit/i.test(c)));
  if (hi < 0) return null;
  const h = recs[hi].map(c => c.trim().toLowerCase());
  const col = re => h.findIndex(c => re.test(c));
  const iDate = col(/^(transaction |posted |post |trans\.? )?date/) >= 0 ? col(/^(transaction |posted |post |trans\.? )?date/) : col(/date/);
  const iDesc = [col(/desc|payee|merchant|narrative|details|memo|name/), col(/^transaction$/)].find(i => i >= 0) ?? -1;
  const iAmt = col(/^amount|amount \(|^cad/);
  const iDebit = col(/debit|withdraw|money out|paid out/), iCredit = col(/credit|deposit|money in|paid in/);
  if (iDate < 0 || (iAmt < 0 && iDebit < 0)) return null;
  const rows = [];
  for (const r of recs.slice(hi + 1)) {
    const date = toISO(r[iDate]);
    if (!date) continue;
    let debit = 0, credit = 0;
    if (iAmt >= 0) { const a = money(r[iAmt]); if (a < 0) debit = -a; else credit = a; }
    else { debit = Math.abs(money(r[iDebit])); credit = iCredit >= 0 ? Math.abs(money(r[iCredit])) : 0; }
    const desc = (iDesc >= 0 ? r[iDesc] : r.filter((_, i) => i !== iDate).join(" ")).replace(/\s+/g, " ").trim();
    rows.push({ date, desc, debit, credit, balance: null });
  }
  return rows.length ? rows : null;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

export function toISO(s) {
  if (s instanceof Date) return `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, "0")}-${String(s.getDate()).padStart(2, "0")}`;
  s = String(s || "").trim();
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) {   // assume MM/DD/YYYY unless impossible
    let [mm, dd] = [+m[1], +m[2]];
    if (mm > 12) [mm, dd] = [dd, mm];
    return `${m[3]}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }
  if ((m = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/))) return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  if ((m = s.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})/))) return `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

export function parseWealthsimple(text) {
  const recs = readCSV(text);
  const h = recs[0];
  const rows = recs.slice(1).map(v => {
    const r = Object.fromEntries(h.map((k, i) => [k, v[i] ?? ""]));
    const amt = money(r.net_cash_amount || r.quantity);
    return {
      date: r.effective_date, time: r.effective_time || "", ws_account: r.account_id, ws_type: r.account_type || "",
      activity: r.activity_type || "", subtype: r.activity_sub_type || "",
      desc: (r.description || "").replace(/\s*\(executed at [^)]*\)/, "").trim(),
      debit: amt < 0 ? -amt : 0, credit: amt > 0 ? amt : 0, balance: null,
    };
  }).filter(r => r.date);
  rows.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return rows;
}

// ---------------------------------------------------- PC Financial PDF statements
// `items`: [{page, x, y, s}] text pieces from pdf.js (y grows upward).

export function pdfLines(items) {
  const out = [];
  const pages = [...new Set(items.map(i => i.page))];
  for (const p of pages) {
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

const AMT = /^-?\$[\d,]+\.\d\d$/;
function pdfDate(s) {
  const m = s.trim().match(/([A-Za-z]+)\.? ?(\d{1,2}), (\d{4})/);
  return m ? { y: +m[3], m: MONTHS[m[1].slice(0, 3).toLowerCase()], d: +m[2] } : null;
}

export function parsePCF(items) {
  const text = pdfLines(items);
  if (!/President/.test(text) || !/Statement period/.test(text)) return null;
  const per = text.match(/Statement period:\s*([A-Za-z]+\.? ?\d{1,2}, \d{4})\s*-\s*([A-Za-z]+\.? ?\d{1,2}, \d{4})/);
  if (!per) return null;
  const start = pdfDate(per[1]), end = pdfDate(per[2]);
  const info = { start: iso(start), end: iso(end) };
  for (const [k, label] of [["prev", "Previous Balance"], ["bal", "Statement Balance"]]) {
    const m = text.match(new RegExp(label + "\\s*\\$?(-?[\\d,]+\\.\\d\\d)"));
    if (m) info[k] = money(m[1]);
  }
  const rows = [];
  const dateRe = /^\d{2}\/\d{2}$/;
  for (const p of [...new Set(items.map(i => i.page))]) {
    const its = items.filter(i => i.page === p && i.s.trim());
    // anchors: "DD/MM DD/MM" pairs (transaction date, posting date)
    const anchors = [];
    for (const a of its) {
      if (!dateRe.test(a.s.trim())) continue;
      const b = its.find(o => o !== a && dateRe.test(o.s.trim()) && Math.abs(o.y - a.y) < 1 && o.x > a.x && o.x - a.x < 80);
      if (b && !anchors.some(x => x.b === a)) anchors.push({ a, b, y: a.y });
    }
    const used = new Set();
    for (const an of anchors) {
      // the transaction's own amount is the nearest money value to the right on (nearly) the same line
      let cands = its.filter(o => AMT.test(o.s.trim()) && o.x > an.b.x && Math.abs(o.y - an.y) <= 4 && !used.has(o));
      if (!cands.length) // foreign currency: CAD amount sits a line or two below
        cands = its.filter(o => AMT.test(o.s.trim()) && o.x > an.b.x && o.x < an.b.x + 320 && an.y - o.y > 0 && an.y - o.y < 26 && !used.has(o));
      cands.sort((u, v) => Math.abs(u.y - an.y) - Math.abs(v.y - an.y) || u.x - v.x);
      const amt = cands[0];
      if (!amt) continue;
      used.add(amt);
      const near = its.filter(o => o.x > an.b.x + 5 && o.x < amt.x && Math.abs(o.y - an.y) <= 4 && !AMT.test(o.s.trim()))
        .filter(o => anchors.every(x => x === an || Math.abs(x.y - o.y) > Math.abs(an.y - o.y)));
      let desc = near.sort((u, v) => u.x - v.x).map(o => o.s.trim()).join(" ").replace(/\s+/g, " ").trim();
      if (/^Total /.test(desc)) continue;
      desc = desc.replace(/\s+[A-Z]{2}$/, "");             // drop trailing province
      const [dd, mm] = an.a.s.trim().split("/").map(Number);
      let yr = end.y;
      if (start.y !== end.y && mm >= start.m) yr = start.y;
      const value = money(amt.s);
      rows.push({ date: `${yr}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`, desc: desc || "(no description)",
                  debit: value > 0 ? value : 0, credit: value < 0 ? -value : 0, balance: null });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { info, rows };
}
const iso = d => `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;

// -------------------------------------------------------- Money Manager exports
// `grid`: array of rows (arrays) from SheetJS; first row is the header.

export function parseMoneyManager(grid, rules = {}) {
  const head = (grid[0] || []).map(h => String(h || "").trim());
  if (!["Period", "Date"].includes(head[0]) || head[6] !== "Income/Expense") return null;
  // Column positions are the same in every Money Manager export version (headers vary)
  const accAlias = rules.account_aliases || {}, catAlias = rules.category_aliases || {};
  const txs = [], seen = {};
  for (const r of grid.slice(1)) {
    const kind = String(r[6] || "").trim();
    if (!["Exp.", "Expense", "Income", "Transfer-Out"].includes(kind)) continue;   // Transfer-In mirrors Transfer-Out; balance rows are adjustments
    const date = toISO(r[0]);
    if (!date || /^Modified Bal/i.test(s(r[2]))) continue;
    const amount = Math.abs(money(r[8] ?? r[5]));
    const acct = s(r[1]);
    const t = {
      date, account: accAlias[acct] || acct, amount,
      type: kind === "Income" ? INCOME : kind === "Transfer-Out" ? TRANSFER : EXPENSE,
      category: "", sub: "", toAccount: "", note: s(r[4]), desc: s(r[7]), raw: "", source: "mm",
    };
    if (t.type === TRANSFER) t.toAccount = accAlias[s(r[2])] || s(r[2]);
    else { t.category = catAlias[s(r[2])] || s(r[2]) || "Other"; t.sub = s(r[3]); }
    // Same transaction appears in overlapping exports (sometimes with renamed accounts/categories, or without a time):
    // key on the day + things that rarely change.
    const alnum = v => norm(v).replace(/[^a-z0-9]/g, "");
    const key = ["mm", date, t.type, amount, alnum(t.category), alnum(t.note)].join("|");
    seen[key] = (seen[key] || 0) + 1;
    t.id = "m" + hash(key + "|" + seen[key]);
    txs.push(t);
  }
  return txs;
}
const s = v => (v == null ? "" : String(v)).trim();

// ------------------------------------------------------------- categorizing

export function cleanNote(desc) {
  let s = String(desc).toUpperCase();
  s = s.replace(/\s+_[A-Z]$/, "");
  s = s.replace(/^(SQ|TST|SP|PP|PAYPAL|IZ|DD)\s?\*\s?/, "");
  s = s.replace(/\s*#\s*\d+.*$/, "");
  s = s.replace(/\s+[A-Z]?\d{3,}.*$/, "");
  s = s.replace(/\s+(ON|QC|BC|AB|MB|SK|NS|NB|NL|PE)$/, "");
  return s.trim() || String(desc).toUpperCase();
}

export function matchRule(list, desc, amount) {
  for (const r of list || []) {
    if (r.amount != null && r.amount !== "" && Math.abs(+r.amount - amount) > 0.005) continue;
    if (r.match && safeRe(r.match).test(desc)) return r;
  }
  return null;
}

/** merchant note -> most common [type, category, sub] from past transactions */
export function learnHistory(txs) {
  const seen = {};
  for (const t of txs) {
    if (t.deleted || t.type === TRANSFER || !t.note || !t.category || t.review) continue;
    for (const key of new Set([norm(t.note), t.raw && norm(cleanNote(t.raw))].filter(Boolean))) {
      const k2 = [t.type, t.category, (t.sub || "").trim()].join("\u0001");
      (seen[key] ||= {})[k2] = (seen[key][k2] || 0) + 1;
    }
  }
  const out = {};
  for (const [k, c] of Object.entries(seen)) out[k] = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0].split("\u0001");
  return out;
}

function fillMerchant(tx, rule, desc, history) {
  tx.type = EXPENSE;
  if (rule) {
    Object.assign(tx, { note: rule.note || cleanNote(desc), category: rule.category, sub: rule.sub || "", desc: rule.desc || "" });
    if (rule.review) tx.review = "Best guess — please check";
    return tx;
  }
  const note = cleanNote(desc);
  const hit = history[norm(note)];
  if (hit && hit[0] === EXPENSE) { Object.assign(tx, { note, category: hit[1], sub: hit[2] }); return tx; }
  const g = guessCategory(desc);
  if (g) { Object.assign(tx, { note, category: g[0], sub: g[1] || "", review: "Auto-guessed — please check" }); return tx; }
  Object.assign(tx, { note, category: "Other", review: "New merchant — pick a category" });
  return tx;
}

// Last-resort keyword guesses for merchants the rules and history have never seen.
const GUESSES = [
  [/TIM HORTONS|STARBUCKS|SECOND CUP|COFFEE|CAFE|BALZAC|DAVIDSTEA|KRISPY/, "🍜 Food", "Coffee"],
  [/UBER\s?EATS|DOORDASH|SKIP ?THE|SKIPTHEDISHES|FANTUAN/, "🍜 Food", "Delivery"],
  [/MCDONALD|WENDY|BURGER|POPEYES|KFC|SUBWAY|PIZZA|A&W|HARVEY|CHIPOTLE|SHAWARMA|KEBAB|SUSHI|RAMEN|PHO|RESTAURANT|GRILL|BBQ|TACO|DINER|BUBBLE TEA|CHATIME|GONG CHA|FRESHII|MARY BROWN|DAIRY QUEEN|OSMOW|BAR & |PUB\b|KITCHEN|BAKERY|SWEETS/, "🍜 Food", "Eating out"],
  [/LOBLAW|NO FRILLS|NOFRILLS|RCSS|SUPERSTORE|METRO\b|SOBEYS|FRESHCO|FOOD BASICS|FARM BOY|WALMART SUPERCENTER|COSTCO|T&T|LONGO|ZEHRS|FORTINOS|GROCERY|SUPERMARKET|MARKET/, "🍜 Food", "Groceries"],
  [/PRESTO|TTC|GO TRANSIT|METROLINX|UP EXPRESS|MIWAY|YRT|VIVA\b/, "🚖 Transport", "Public transit"],
  [/UBER|LYFT|TAXI|BECK/, "🚖 Transport", "Taxi"],
  [/SHELL|ESSO|PETRO[- ]?CAN|PIONEER|ULTRAMAR|HUSKY|CANADIAN TIRE GAS|MOBIL|COSTCO GAS|FUEL|GAS BAR/, "🚖 Transport", "Gas"],
  [/PARKING|IMPARK|GREEN P|INDIGO PARK|PRECISE PARK|HONK/, "🚖 Transport", "Parking"],
  [/NETFLIX|SPOTIFY|DISNEY|CRAVE|PRIME VIDEO|APPLE\.COM\/BILL|APPLE BILL|YOUTUBE|GOOGLE \*|OPENAI|CHATGPT|ANTHROPIC|CLAUDE|ADOBE|MICROSOFT|XBOX|PLAYSTATION|NINTENDO|PATREON|AUDIBLE/, "🔂 Subscription", ""],
  [/ROGERS|BELL\b|TELUS|FIDO|KOODO|VIRGIN|FREEDOM MOB|PUBLIC MOBILE|CHATR|LUCKY MOBILE|ENBRIDGE|HYDRO|ALECTRA|TORONTO HYDRO|ENERCARE/, "Utilities", ""],
  [/SHOPPERS|REXALL|PHARMA|DRUG MART|DENTAL|DENTIST|CLINIC|PHYSIO|OPTOM|GOODLIFE|FIT4LESS|PLANET FITNESS|LA FITNESS|GYM/, "🧘🏼 Health", ""],
  [/AMAZON|AMZN|WALMART|WINNERS|HOMESENSE|MARSHALLS|H&M|ZARA|UNIQLO|GAP\b|OLD NAVY|NIKE|ADIDAS|SPORT CHEK|BEST BUY|IKEA|DOLLARAMA|CANADIAN TIRE|HOME DEPOT|LOWE|STAPLES|INDIGO|SEPHORA|ETSY|SHEIN|TEMU|ALIEXPRESS|EBAY|SIMONS|ARITZIA|LULULEMON|APPLE STORE|MICHAELS/, "💄 Shopping", ""],
  [/CINEPLEX|LANDMARK CIN|TICKETMASTER|MUSEUM|GALLERY|THEATRE|THEATER|STUBHUB|EVENTBRITE|STEAM|BOWLING|ESCAPE/, "🖼️ Culture", ""],
  [/AIR CANADA|WESTJET|FLAIR|PORTER|SUNWING|AIRBNB|EXPEDIA|BOOKING\.COM|HOTEL|MARRIOTT|HILTON|VIA RAIL/, "✈️ Travel", ""],
  [/UNIVERSITY|COLLEGE|TUITION|YORKU|BOOKSTORE|COURSERA|UDEMY/, "📙 Education", ""],
  [/INTEREST CHARGE|ANNUAL FEE|SERVICE CHARGE|MONTHLY FEE|OVERDRAFT|NSF/, "Bank", "Fees"],
];
export function guessCategory(desc) {
  const up = String(desc).toUpperCase();
  for (const [re, c, s] of GUESSES) if (re.test(up)) return [c, s];
  return null;
}

// ---------------------------------------------------------------- classify

export function detectAccount(kind, rows, rules) {
  const accts = rules.accounts || {};
  if (kind === "card") return accts["C/C"] || "Credit Card";
  if (kind === "ws" || kind === "generic") return "";
  const mentioned = {};
  for (const r of rows) for (const n of r.desc.match(/\d{7,}/g) || []) mentioned[n.slice(-7)] = 1;
  const own = Object.keys(accts).filter(n => n !== "C/C" && /^\d+$/.test(n) && !mentioned[n]);
  const descs = rows.map(r => r.desc).join(" ");
  // the account your pay lands in (per your salary income rules) is usually savings
  const pay = (rules.bank_rules || []).filter(r => r.type === "income" && /salary/i.test(r.category || "")).map(r => r.match).join("|");
  if ((pay && safeRe(pay).test(descs)) || (/PTS TO/.test(descs) && !/PTS FRM/.test(descs)))
    for (const n of own) if (/Savings/i.test(accts[n])) return accts[n];
  if (own.length === 1) return accts[own[0]];
  if (/E-TRANSFER|SEND E-TFR|TFR-TO C\/C/.test(descs))
    for (const n of own) if (/Checking|Chequing/i.test(accts[n])) return accts[n];
  for (const n of own) if (/TFSA/i.test(accts[n])) return accts[n];
  return own.length ? accts[own[0]] : "";
}

export function classify(kind, account, row, rules, history) {
  const desc = row.desc, up = desc.toUpperCase();
  const outgoing = !!row.debit;
  const amount = Math.round((row.debit || row.credit) * 100) / 100;
  const accts = rules.accounts || {};
  let tx = { date: row.date, account, amount, raw: desc, note: "", desc: "", category: "", sub: "", review: "", toAccount: "", type: EXPENSE };

  const transfer = (other, note, otherIsSource = false) => {
    Object.assign(tx, { type: TRANSFER, note });
    if (otherIsSource) { tx.account = other; tx.toAccount = account; tx.mirror = true; }
    else tx.toAccount = other;
    if (!other) tx.review = "Which account is this transfer with?";
    return tx;
  };

  if (kind === "card") {
    const pay = !outgoing ? matchRule(rules.card_payments, desc, amount) : null;
    if (pay) {
      tx = transfer(pay.from || "", pay.note || "TFR", true);
      if (!pay.from) { tx.unknownSource = true; tx.review = pay.review || "Card payment — which account paid it?"; }
      return tx;
    }
    if (!outgoing && /PAYMENT|PYMT/.test(up)) return transfer("", "Card payment", true);
    const r = matchRule(rules.merchant_rules, desc, amount);
    if (!outgoing) {
      Object.assign(tx, { type: INCOME, category: "Other", note: r ? r.note : cleanNote(desc), desc: "Refund",
                          review: "Refund / credit on card — check category" });
      return tx;
    }
    return fillMerchant(tx, r, desc, history);
  }

  if (kind === "ws") return classifyWS(tx, row, rules, transfer);

  let m = up.match(/^(PTS|SSV) (TO|FRM): *\d*?(\d{7})$/);
  if (m) return m[2] === "TO" ? transfer(accts[m[3]] || "", m[1]) : transfer(accts[m[3]] || "", m[1], true);

  m = up.match(/^\w+ TFR-(TO|FR) (C\/C|\d{7})$/);
  if (m) {
    const [, dir, num] = m;
    const people = rules.people_accounts || {};
    if (people[num]) {
      Object.assign(tx, { type: dir === "FR" ? INCOME : EXPENSE, category: people[num][0], sub: people[num][1], note: "TFR" });
      return tx;
    }
    const other = accts[num] || "";
    if (!other) {
      Object.assign(tx, { type: dir === "FR" ? INCOME : EXPENSE, category: "Other", note: "TFR",
        review: `Transfer ${dir === "FR" ? "from" : "to"} account ending ${num} — whose is it?` });
      return tx;
    }
    return transfer(other, "TFR", dir === "FR");
  }

  let r = matchRule(rules.transfer_rules, desc, amount);
  if (r) return transfer(outgoing ? r.other : (r.other_in || r.other), r.note, !outgoing);

  if (/E-TFR|E-TRANSFER|INTERAC/.test(up)) {
    Object.assign(tx, { type: outgoing ? EXPENSE : INCOME, note: "E-TFR", category: "Other",
      review: "E-transfer — who was it " + (outgoing ? "to" : "from") + "?" });
    if (up.startsWith("RECLAIM")) tx.reclaim = true;
    tx.ref = desc.includes("***") ? desc.split("***").pop().split(" ")[0] : "";
    return tx;
  }

  r = matchRule(rules.bank_rules, desc, amount);
  if (r) {
    Object.assign(tx, { type: r.type === "income" ? INCOME : EXPENSE, note: r.note || cleanNote(desc), category: r.category,
                        sub: r.sub || "", review: r.review ? "Check this one" : "" });
    return tx;
  }

  if (!outgoing) {
    const hit = history[norm(cleanNote(desc))];
    if (hit && hit[0] === INCOME) { Object.assign(tx, { type: INCOME, note: cleanNote(desc), category: hit[1], sub: hit[2] }); return tx; }
    if (/INTEREST/.test(up)) { Object.assign(tx, { type: INCOME, note: "INTEREST", category: "Bank", sub: "Interest" }); return tx; }
    if (/PAY|PAYROLL|SALARY|DIRECT DEP/.test(up)) { Object.assign(tx, { type: INCOME, note: cleanNote(desc), category: "💰 Salary", review: "Looks like pay — check" }); return tx; }
    Object.assign(tx, { type: INCOME, category: "Other", note: cleanNote(desc), desc: "", review: "Money in — refund? check category" });
    return tx;
  }
  return fillMerchant(tx, matchRule(rules.merchant_rules, desc, amount), desc, history);
}

function wsPartner(row, rows, rules) {
  if (!["TRANSFER", "TRANSFER_TF", "EFT"].includes(row.subtype) || "partner" in row) return;
  const amt = row.credit - row.debit;
  for (const o of rows) {
    if (o !== row && o.ws_account !== row.ws_account && o.date === row.date && o.time.slice(0, 5) === row.time.slice(0, 5)
        && Math.abs((o.credit - o.debit) + amt) < 0.005) {
      row.partner = (rules.accounts || {})[o.ws_account] || "";
      o.partner = (rules.accounts || {})[row.ws_account] || "";
      return;
    }
  }
  row.partner = null;
}

function classifyWS(tx, row, rules, transfer) {
  const sub = row.subtype, outgoing = !!row.debit, ws = rules.wealthsimple || {};
  if (row.activity === "Interest") Object.assign(tx, { type: INCOME, note: "INTEREST", category: "Bank", sub: "Interest" });
  else if (sub === "AFT_IN") {
    Object.assign(tx, { type: INCOME, note: "DIRECT DEPOSIT", category: "💰 Salary" });
    if (tx.amount < (ws.salary_min ?? 100)) Object.assign(tx, { category: "Other", review: "Small direct deposit — salary or something else?" });
  } else if (sub === "GIVEAWAY" || row.activity === "BonusPayment") Object.assign(tx, { type: INCOME, note: "WEALTHSIMPLE GIVEAWAY", category: "Other" });
  else if (sub === "E_TRFOUT" || sub === "E_TRFIN") Object.assign(tx, { type: outgoing ? EXPENSE : INCOME, note: "E-TFR", category: "Other",
    review: "E-transfer — who was it " + (outgoing ? "to" : "from") + "?" });
  else if (sub === "SPEND") Object.assign(tx, { type: EXPENSE, note: "WEALTHSIMPLE CARD", category: "Other",
    review: "Card purchase — the Wealthsimple export has no store name; check your WS app" });
  else if (row.partner) {
    if (outgoing) return transfer(row.partner, "TFR");
    tx = transfer(row.partner, "TFR", true);
    tx.status = "skipped"; tx.review = "Other side of a transfer already in this import";
    return tx;
  } else if (sub === "EFT") {
    tx = transfer(ws[outgoing ? "eft_out_to" : "eft_in_from"] || "", "TFR", !outgoing);
    tx.unknownSource = !outgoing;
    return tx;
  } else if (["BUY", "SELL", "DIV", "Trade", "Dividend"].includes(sub) || ["Trade", "Dividend"].includes(row.activity)) {
    if (row.activity === "Dividend" || sub === "DIV") Object.assign(tx, { type: INCOME, note: "DIVIDEND", category: "Bank", sub: "Dividends" });
    else { tx.status = "skipped"; tx.review = "Investment trade (stays inside the account)"; tx.type = TRANSFER; tx.toAccount = tx.account; }
  } else {
    tx = transfer("", "TFR", !outgoing);
    tx.unknownSource = !outgoing;
    return tx;
  }
  return tx;
}

// ---------------------------------------------------------------- pipeline

/**
 * files: [{name, kind:'csv'|'pdf'|'grid', text?, items?, grid?, account?}]
 * existing: transactions already in the app
 * returns {info: [...per file], txs: [...] } — each tx has status 'new' | 'exists' | 'dup' | 'skipped'
 */
export function convert(files, rules, existing, opts = {}) {
  const startDate = opts.startDate || "1900-01-01";
  const live = existing.filter(t => !t.deleted);
  const history = learnHistory(live);
  const info = [], txs = [];
  const mmTxs = [];
  const balances = [], coverage = [], docs = [];

  for (const f of files) {
    let kind, rows, account = f.account || "", note = "";
    if (f.kind === "pdf") {
      const p = parsePCF(f.items || []);
      if (!p) {
        // not a card statement: maybe a tax, school or student-loan document
        // no readable text (scanned / password-protected): the file name may still say what it is
        const doc = recognizeDoc((f.items || []).length ? pdfLines(f.items) : "", f.name) || (!(f.items || []).length ? recognizeDoc(f.name.replace(/\.pdf$/i, ""), f.name) : null);
        if (doc) {
          docs.push({ ...doc, file: f.name });
          if (doc.amount != null && doc.asOf) balances.push({ account: doc.account, amount: doc.amount, asOf: doc.asOf, source: f.name });
          info.push({ name: f.name, done: `Filed under ${doc.account}: ${doc.label}${doc.amount != null ? ` (balance ${doc.amount < 0 ? "−" : ""}$${Math.abs(doc.amount).toFixed(2)})` : ""}` });
        } else info.push({ name: f.name, error: (f.items || []).length ? "Not a recognised statement PDF (PC Financial statements, CRA notices and returns, York University and OSAP/NSLSC documents are supported; for other banks download CSV instead)." : "This PDF has no readable text (scanned or password-protected)." });
        continue;
      }
      kind = "card"; rows = p.rows; account = account || rules.pcf_account || "PC Financial";
      note = p.info.bal != null ? `Statement balance $${p.info.bal.toFixed(2)}` : "";
      if (p.info.bal != null) balances.push({ account, amount: -p.info.bal, asOf: p.info.end, source: f.name });
      coverage.push({ account, from: p.info.start, to: p.info.end });
    } else if (f.kind === "grid") {
      const mm = parseMoneyManager(f.grid, rules);
      if (mm) {
        mmTxs.push(...mm);
        info.push({ name: f.name, kind: "mm", account: [...new Set(mm.map(t => t.account))].join(", "), rows: mm.length,
                    from: mm.reduce((a, t) => a < t.date ? a : t.date, "9"), to: mm.reduce((a, t) => a > t.date ? a : t.date, "0") });
        continue;
      }
      const csv = f.grid.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
      ({ kind, rows } = parseCSV(csv));
      account = account || detectAccount(kind, rows || [], rules);
    } else {
      ({ kind, rows } = parseCSV(f.text || ""));
      if (kind === "holdings") {
        const h = parseHoldings(f.text || "", rules);
        balances.push(...h.map(b => ({ ...b, source: f.name })));
        info.push({ name: f.name, done: h.length ? "Balances: " + h.map(b => `${b.account} $${b.amount.toFixed(2)}`).join(", ") : "Holdings snapshot — no linked accounts found" });
        continue;
      }
      account = account || (kind ? detectAccount(kind, rows, rules) : "");
    }
    if (!kind || !rows?.length) { info.push({ name: f.name, error: "Couldn't find any transactions in this file." }); continue; }
    if (kind === "ws") account = [...new Set(rows.map(r => (rules.accounts || {})[r.ws_account] || r.ws_account + " (unlinked)"))].sort().join(", ");
    info.push({ name: f.name, kind, account, rows: rows.length, note, needsAccount: !account && kind !== "ws",
                from: rows.reduce((a, r) => a < r.date ? a : r.date, "9"), to: rows.reduce((a, r) => a > r.date ? a : r.date, "0") });
    {
      const from = info[info.length - 1].from, to = info[info.length - 1].to;
      if (kind === "ws") for (const a of new Set(rows.map(r => (rules.accounts || {})[r.ws_account]).filter(Boolean))) coverage.push({ account: a, from, to });
      else if (account && f.kind !== "pdf") {
        coverage.push({ account, from, to });
        // TD files carry a running balance: the newest line's balance is the account balance on that day
        if ((kind === "bank" || kind === "card") && rows.some(r => r.balance != null)) {
          const asc = rows[0].date <= rows[rows.length - 1].date;
          const withBal = rows.filter(r => r.balance != null && r.date === to);
          const last = asc ? withBal[withBal.length - 1] : withBal[0];
          if (last) balances.push({ account, amount: kind === "card" ? -last.balance : last.balance, asOf: to, source: f.name });
        }
      }
    }
    const occ = {};
    for (const row of rows) {
      if (row.date < startDate || !(row.debit || row.credit)) continue;
      let acct = account;
      if (kind === "ws") { acct = (rules.accounts || {})[row.ws_account] || ""; wsPartner(row, rows, rules); }
      const tx = classify(kind, acct || "Unassigned", row, rules, history);
      if (kind === "ws" && !acct) tx.review = `Wealthsimple account ${row.ws_account} (${row.ws_type}) isn't linked to an account name — add it under Settings › Rules › accounts`;
      // fingerprint of the statement line itself, so re-importing the same file is a no-op
      const fp = [acct || "?", row.date, row.desc, row.debit, row.credit, row.time || ""].join("|");
      occ[fp] = (occ[fp] || 0) + 1;
      tx.id = "f" + hash(fp + "|" + occ[fp]);
      tx.file = f.name; tx.source = "file";
      txs.push(tx);
    }
  }

  cancelReclaimed(txs);
  pairETransfers(txs);
  pairTransfers(txs, new Set(info.map(i => i.account)));
  const known = new Set(live.map(t => t.id));
  const batch = new Set();
  for (const t of mmTxs) { if (known.has(t.id) || batch.has(t.id)) t.status = "dup"; batch.add(t.id); }
  // Money Manager entries for things already imported from a statement (or Apple Pay) are "exists"
  markExisting(mmTxs, live.filter(t => t.source === "file" || t.source === "wallet"), known);
  // MM entries already cover statement lines -> statement lines matching them are "exists"
  markExisting(txs, [...live.filter(t => t.source !== "file"), ...mmTxs.filter(t => t.status === "new")], known);
  const all = [...mmTxs, ...txs];
  all.sort((a, b) => a.date.localeCompare(b.date) || (a.account || "").localeCompare(b.account || ""));
  for (const t of all) {
    t.include = t.status === "new";
    delete t.mirror; delete t.reclaim; delete t.ref; delete t.unknownSource;
  }
  return { info, txs: all, balances, coverage, docs };
}

/** Wealthsimple "holdings" export: market value per account (cash + positions). */
export function parseHoldings(text, rules = {}) {
  const recs = readCSV(text);
  const h = recs[0] || [];
  const iNum = h.indexOf("Account Number"), iName = h.indexOf("Account Name"), iVal = h.indexOf("Market Value");
  if (iNum < 0 || iVal < 0) return [];
  const asOfM = text.match(/As of (\d{4}-\d{2}-\d{2})/);
  const asOf = asOfM ? asOfM[1] : null;
  const sums = {};
  for (const r of recs.slice(1)) {
    if (!r[iNum]) continue;
    const acct = (rules.accounts || {})[r[iNum]] || ("Wealthsimple " + (r[iName] || r[iNum]));
    sums[acct] = (sums[acct] || 0) + money(r[iVal]);
  }
  return asOf ? Object.entries(sums).map(([account, amount]) => ({ account, amount: Math.round(amount * 100) / 100, asOf })) : [];
}

function cancelReclaimed(txs) {
  for (const r of txs.filter(t => t.reclaim))
    for (const s of txs)
      if (s.ref && s.ref === r.ref && s !== r && s.type === EXPENSE && Math.abs(s.amount - r.amount) < 0.005) {
        s.status = r.status = "skipped";
        s.review = r.review = "Cancelled e-transfer (sent then reclaimed)";
      }
}

function pairETransfers(txs) {
  const outs = txs.filter(t => t.type === EXPENSE && t.note === "E-TFR" && !t.status);
  const ins = txs.filter(t => !t.status && ((t.type === INCOME && t.note === "E-TFR") || (t.type === TRANSFER && t.unknownSource && t.mirror)));
  for (const o of outs) {
    const hit = ins.find(i => (i.type === TRANSFER ? i.toAccount : i.account) !== o.account
      && Math.abs(i.amount - o.amount) < 0.005 && Math.abs(days(i.date, o.date)) <= 1);
    if (!hit) continue;
    Object.assign(o, { type: TRANSFER, toAccount: hit.type === TRANSFER ? hit.toAccount : hit.account, category: "", sub: "", review: "",
                       desc: "E-transfer between your accounts" });
    hit.status = "skipped"; hit.review = "Other side of a transfer already in this import";
    ins.splice(ins.indexOf(hit), 1);
  }
}

function pairTransfers(txs, loaded) {
  const pool = {};
  const key = t => [t.account, t.toAccount, t.amount].join("|");
  for (const t of txs) if (t.type === TRANSFER && !t.mirror && t.status !== "skipped") (pool[key(t)] ||= []).push(t);
  for (const t of txs) {
    if (t.type !== TRANSFER || !t.mirror || t.status) continue;
    const c = pool[key(t)] || [];
    const hit = c.find(x => Math.abs(days(x.date, t.date)) <= 5);
    if (hit) { c.splice(c.indexOf(hit), 1); t.status = "skipped"; t.review = "Other side of a transfer already in this import"; }
  }
}

function markExisting(txs, existing, knownIds) {
  const pool = {};
  const keyFor = t => t.type === TRANSFER ? "tr|" + [t.account, t.toAccount].sort().join("|") + "|" + t.amount
                                          : "io|" + t.type + "|" + t.account + "|" + t.amount;
  for (const e of existing) (pool[keyFor(e)] ||= []).push(e);
  const used = new Set();
  for (const t of txs) if (!t.status && knownIds.has(t.id)) t.status = "dup";
  for (const w of [0, 3]) {
    for (const t of txs) {
      if (t.status) continue;
      for (const e of pool[keyFor(t)] || []) {
        if (used.has(e.id) || Math.abs(days(e.date, t.date)) > w) continue;
        used.add(e.id);
        t.status = "exists"; t.matchId = e.id; t.match = `${e.date} ${e.note || ""} ${e.category || "transfer"}`.trim();
        break;
      }
    }
  }
  // last pass: same account and amount within 3 days, even if it was recorded differently (e.g. a card purchase logged as a transfer to PayPal)
  const loose = {};
  for (const e of existing) for (const a of new Set([e.account, e.toAccount].filter(Boolean))) (loose[a + "|" + e.amount] ||= []).push(e);
  for (const t of txs) {
    if (t.status) continue;
    const e = (loose[t.account + "|" + t.amount] || []).concat(t.toAccount ? loose[t.toAccount + "|" + t.amount] || [] : [])
      .find(e => !used.has(e.id) && Math.abs(days(e.date, t.date)) <= 3);
    if (e) { used.add(e.id); t.status = "exists"; t.matchId = e.id; t.match = `${e.date} ${e.note || ""} ${e.category || "transfer"}`.trim(); }
  }
  for (const t of txs) { t.status ||= "new"; if (t.status === "exists" || t.status === "dup") t.review = ""; }
}

// ---------------------------------------------------------------- reporting

export function monthKey(d) { return d.slice(0, 7); }

export function summarize(txs, month) {
  let spent = 0, income = 0;
  const byCat = {};
  for (const t of txs) {
    if (t.deleted || t.date.slice(0, 7) !== month) continue;
    if (t.type === EXPENSE) {
      spent += t.amount;
      // a receipt-split purchase counts each part under its own category
      for (const part of t.splits?.length ? t.splits : [t]) {
        const c = (byCat[part.category || "Other"] ||= { total: 0, n: 0, subs: {} });
        c.total += part.amount; c.n++;
        const sc = (c.subs[part.sub || ""] ||= { total: 0, n: 0 });
        sc.total += part.amount; sc.n++;
      }
    }
    else if (t.type === INCOME) income += t.amount;
  }
  return { spent, income, net: income - spent, byCat };
}

// ------------------------------------------------------------ subscriptions
const FREQS = [
  { key: "weekly", label: "Weekly", lo: 5, hi: 9, perMonth: 52 / 12, days: 7 },
  { key: "biweekly", label: "Every 2 weeks", lo: 12, hi: 17, perMonth: 26 / 12, days: 14 },
  { key: "monthly", label: "Monthly", lo: 25, hi: 36, perMonth: 1, months: 1 },
  { key: "bimonthly", label: "Every 2 months", lo: 54, hi: 70, perMonth: 1 / 2, months: 2 },
  { key: "quarterly", label: "Quarterly", lo: 82, hi: 100, perMonth: 1 / 3, months: 3 },
  { key: "yearly", label: "Yearly", lo: 345, hi: 385, perMonth: 1 / 12, months: 12 },
];
const NOT_SUBS = /^(E-TFR|TFR|INTEREST|INTEREST CHARGE|WEALTHSIMPLE CARD|ATM|CASH)$/i;
const isSubCat = c => /subscri/i.test(c || "");
const BILLISH = /subscri|utilit|insur|phone|internet|hydro|rent|bill|gym|fitness|membership|tuition|loan|fee/i;
const addDays = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d, n) => {
  const x = new Date(d + "T12:00"), day = x.getDate();
  x.setDate(1); x.setMonth(x.getMonth() + n);
  x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()));
  return x.toISOString().slice(0, 10);
};
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/**
 * Finds recurring charges. opts: {force: [merchant keys], ignore: [sub ids], today: 'YYYY-MM-DD'}
 * Returns [{id, name, key, category, sub, freq, label, amount, monthly, last, next, active, charges, priceChange}]
 */
export function detectSubscriptions(txs, opts = {}) {
  const force = new Set(opts.force || []), ignore = new Set(opts.ignore || []);
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const groups = {};
  for (const t of txs) {
    if (t.deleted || t.type !== EXPENSE || !t.amount) continue;
    const name = t.note || (t.raw ? cleanNote(t.raw) : "");
    if (!name) continue;
    const key = norm(name);
    if (NOT_SUBS.test(name.trim()) && !force.has(key)) continue;
    (groups[key] ||= { name, list: [] }).list.push(t);
  }
  const out = [];
  for (const [key, g] of Object.entries(groups)) {
    const forced = force.has(key);
    // split one store into price clusters (e.g. two different Google plans)
    const clusters = [];
    for (const t of [...g.list].sort((a, b) => a.date.localeCompare(b.date))) {
      const c = clusters.find(c => Math.abs(t.amount - c.ref) / c.ref <= 0.2);
      if (c) { c.list.push(t); c.ref = t.amount; } else clusters.push({ ref: t.amount, list: [t] });
    }
    for (const c of clusters) {
      const list = c.list;
      const subCat = list.some(t => isSubCat(t.category));
      const billish = subCat || forced || list.some(t => BILLISH.test((t.category || "") + " " + (t.sub || "")));
      // everyday shopping that happens to repeat must look really regular: near-identical amounts, more charges
      if (!billish) {
        const amts = list.map(t => t.amount), md = median(amts);
        if (amts.some(a => Math.abs(a - md) > md * 0.06)) continue;
      }
      if (list.length < 2 || (list.length < 3 && !subCat && !forced)) continue;
      const dates = [...new Set(list.map(t => t.date))];
      if (dates.length < 2) continue;
      const gaps = dates.slice(1).map((d, i) => days(d, dates[i]));
      const m = median(gaps);
      let f = FREQS.find(f => m >= f.lo && m <= f.hi);
      const regular = f && gaps.filter(x => x >= f.lo * 0.8 && x <= f.hi * 1.25).length >= Math.max(1, Math.ceil(gaps.length * 0.6));
      if (!regular) {
        if (!(forced || subCat)) continue;
        f = FREQS.reduce((best, x) => Math.abs((x.lo + x.hi) / 2 - m) < Math.abs((best.lo + best.hi) / 2 - m) ? x : best, FREQS[1]);
      }
      if (f.key === "weekly" && !forced && !subCat && list.length < 6) continue;
      if (!billish && f.key !== "monthly" && list.length < 4) continue;
      if (f.key === "yearly" && !forced && !subCat && list.length < 2) continue;
      const last = list[list.length - 1];
      const next = f.days ? addDays(last.date, f.days) : addMonths(last.date, f.months);
      const period = f.days || f.months * 30.4;
      // judge "still active" against how far that account's statements go, not today's date
      const asOf = (opts.asOf && opts.asOf[last.account]) || today;
      const overdue = days(asOf > last.date ? asOf : last.date, last.date);
      const prev = list.length > 1 ? list[list.length - 2] : null;
      const id = "s" + hash(key + "|" + list[0].id);
      if (ignore.has(id)) continue;
      out.push({
        id, key, name: g.name, category: last.category, sub: last.sub, account: last.account,
        freq: f.key, label: f.label, amount: last.amount, monthly: last.amount * f.perMonth,
        last: last.date, next, active: overdue <= period * 1.6 + 5, forced,
        charges: list.slice().reverse(),
        priceChange: prev && Math.abs(last.amount - prev.amount) > Math.max(0.02, prev.amount * 0.01) ? { from: prev.amount, to: last.amount } : null,
        total: list.reduce((a, t) => a + t.amount, 0),
      });
    }
  }
  return out.sort((a, b) => b.monthly - a.monthly);
}

// ------------------------------------------------------------------ receipts
const SKIP_LINE = /\b(SUB ?-?TOTAL|TOTAL|BALANCE|TAX|HST|GST|PST|QST|CHANGE|CASH|TEND|VISA|MASTERCARD|MASTER CARD|AMEX|DEBIT|CREDIT|INTERAC|APPROVED|AUTH|ACCOUNT|CARD ?#|REF ?#|TRANS|TERMINAL|SAVED|YOU SAVED|POINTS|PC OPTIMUM|BONUS|ITEMS SOLD|# ?ITEMS|PAYMENT|ROUNDING|TIP|GRATUITY|AMOUNT|PURCHASE)\b/i;
const PRICE_END = /^(.*?)[\s.:]+(-?\$?\s?\d{1,4}[.,]\d{2})\s*(-)?\s*[A-Z0-9*]{0,2}\s*$/;

/**
 * Pull items and totals out of OCR'd receipt text.
 * Returns {store, date, items:[{name, amount, qty}], subtotal, tax, total}
 */
export function parseReceipt(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const amountOf = s => money(s.replace(",", ".").replace(/[$\s]/g, ""));
  let total = null, subtotal = null, tax = 0, date = null;
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], up = l.toUpperCase();
    if (!date) {
      const d = l.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/) || l.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/);
      if (d) {
        if (d[1].length === 4) date = `${d[1]}-${d[2].padStart(2, "0")}-${d[3].padStart(2, "0")}`;
        else {
          const y = d[3].length === 2 ? "20" + d[3] : d[3];
          let a = +d[1], b = +d[2];                       // Canadian receipts mix MM/DD and DD/MM
          if (a > 12) [a, b] = [b, a];
          date = `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
        }
        if (isNaN(Date.parse(date))) date = null;
      }
    }
    const m = l.match(PRICE_END);
    if (!m) continue;
    let amt = amountOf(m[2]);
    if (m[3] || /^-/.test(m[2])) amt = -Math.abs(amt);
    const label = m[1].trim();
    if (/\bSUB ?-?TOTAL\b/i.test(up)) { subtotal = amt; continue; }
    if (/\b(TOTAL|BALANCE DUE|AMOUNT DUE)\b/i.test(up) && !/SAVED|ITEMS/.test(up)) { if (total == null || amt > total) total = amt; continue; }
    if (/\b(TAX|HST|GST|PST|QST)\b/i.test(up)) { tax += amt; continue; }
    if (SKIP_LINE.test(up)) continue;
    let name = label.replace(/^\d{6,}\s*/, "").replace(/\s\d{6,}\b/g, "").replace(/^[\d\s]+(?=[A-Za-z])/, "").trim();
    if (/^\d+\s*@\s*\$?$/.test(label) || /^\d+\s*@$/.test(label)) {
      // "2 @ 0.98" is just quantity detail; "2 @ 0.98 1.96" under an unpriced name line is that item's price
      const prev = lines[i - 1];
      const twoPrices = /\d[.,]\d{2}\D+\d[.,]\d{2}/.test(l);
      if (twoPrices && prev && /[A-Za-z]{2,}/.test(prev) && !PRICE_END.test(prev) && !SKIP_LINE.test(prev)) name = prev;
      else continue;
    }
    if (!/[A-Za-z]{2,}/.test(name)) {
      // price on its own line: attach to the previous unpriced line
      const prev = lines[i - 1];
      if (prev && /[A-Za-z]{2,}/.test(prev) && !PRICE_END.test(prev) && !SKIP_LINE.test(prev)) name = prev;
      else continue;
    }
    // discounts / coupons reduce the item above
    if ((amt < 0 || /\b(DISC|DISCOUNT|COUPON|SAVINGS|ROLLBACK|PRICE ?MATCH|INSTANT SAV|MULTI)\b/i.test(name)) && items.length) {
      items[items.length - 1].amount = Math.round((items[items.length - 1].amount - Math.abs(amt)) * 100) / 100;
      continue;
    }
    if (amt <= 0) continue;
    const q = name.match(/^(\d+)\s*[@xX]\s*/);
    items.push({ name: name.replace(/^(\d+)\s*[@xX]\s*/, "").slice(0, 60), amount: amt, qty: q ? +q[1] : 1 });
  }
  const store = (lines.find(l => /[A-Za-z]{3,}/.test(l) && !/^(welcome|thank|receipt|store|tel|phone|www|http)/i.test(l)) || "")
    .replace(/[^A-Za-z0-9&'.\- ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  if (total == null && subtotal != null) total = Math.round((subtotal + tax) * 100) / 100;
  return { store, date, items, subtotal, tax: Math.round(tax * 100) / 100, total };
}

// Item → spending bucket. Buckets are mapped to the user's own categories by the app.
export const ITEM_BUCKETS = [
  ["pet", /\b(CAT|CATS|KITTEN|KITTY|DOG|DOGS|PUPPY|PET|PETS|LITTER|PURINA|WHISKAS|FRISKIES|MEOW ?MIX|FANCY FEAST|IAMS|TEMPTATIONS|TIDY CATS|SHEBA|BLUE BUFFALO|PEDIGREE|MILK-BONE|KIBBLE|CATNIP|SCRATCH|ARM HAMMER CLUMP|FRESH STEP)\b/],
  ["alcohol", /\b(BEER|WINE|VODKA|WHISKY|WHISKEY|RUM|GIN|TEQUILA|CIDER|SELTZER|LCBO|IPA|LAGER)\b/],
  ["baby", /\b(DIAPER|DIAPERS|PAMPERS|HUGGIES|WIPES BABY|FORMULA|BABY)\b/],
  ["pharmacy", /\b(TYLENOL|ADVIL|ASPIRIN|VITAMIN|VITAMINS|BANDAGE|BAND-AID|ALLERGY|REACTINE|CLARITIN|COUGH|COLD ?FX|MEDICINE|RX|PRESCRIPTION|IBUPROFEN|ACETAMINOPHEN|MULTIVIT|PROBIOTIC|THERMOMETER|CONTACT LENS|SOLUTION)\b/],
  ["personal", /\b(SHAMPOO|CONDITIONER|SOAP|BODY ?WASH|DEODORANT|DEOD|TOOTHPASTE|TOOTHBRUSH|FLOSS|MOUTHWASH|RAZOR|SHAVE|LOTION|SUNSCREEN|MAKEUP|MASCARA|LIPSTICK|NAIL|COTTON|TAMPON|PADS|ALWAYS|TAMPAX|DOVE|OLAY|NIVEA|CERAVE|HAIR|COLGATE|CREST|GILLETTE|VENUS|Q-TIPS|SKIN)\b/],
  ["household", /\b(PAPER TOWEL|TOWEL|TOILET|BATH TISSUE|TISSUE|KLEENEX|CHARMIN|BOUNTY|DETERGENT|TIDE|GAIN|DOWNY|BLEACH|CLOROX|LYSOL|CLEANER|DISH|DAWN|CASCADE|SPONGE|GARBAGE|TRASH|BAGS|ZIPLOC|FOIL|WRAP|BATTERY|BATTERIES|LIGHT ?BULB|BULB|FABRIC|SOFTENER|DRYER|WINDEX|SWIFFER|MOP|BROOM|CANDLE|AIR FRESH|FEBREZE|STORAGE|HANGER|PLATES|CUPS|NAPKIN|STRAW)\b/],
  ["electronics", /\b(CABLE|CHARGER|USB|HDMI|HEADPHONE|EARBUD|AIRPODS|MOUSE|KEYBOARD|PHONE CASE|SCREEN PROTECTOR|SD CARD|FLASH DRIVE|SPEAKER|ADAPTER|POWER ?BANK|TV|MONITOR|LAPTOP|TABLET|IPAD|CONTROLLER)\b/],
  ["clothing", /\b(SHIRT|T-?SHIRT|TEE|PANTS|JEANS|SHORTS|SOCKS|SOCK|UNDERWEAR|BRA|BOXER|DRESS|SKIRT|JACKET|COAT|HOODIE|SWEATER|LEGGING|HAT|CAP|GLOVES|SCARF|SHOES|SNEAKER|BOOTS|SANDAL|SLIPPER|PAJAMA|BELT)\b/],
  ["office", /\b(PEN|PENS|PENCIL|NOTEBOOK|PAPER|BINDER|STAPLER|TAPE|ENVELOPE|MARKER|HIGHLIGHTER|PRINTER|INK|TONER|FOLDER|STICKY)\b/],
  ["toys", /\b(LEGO|TOY|TOYS|PUZZLE|BOARD GAME|PLUSH|BARBIE|HOT WHEELS|NERF)\b/],
  ["prepared", /\b(HOT FOOD|DELI MEAL|ROTISSERIE|SANDWICH|SUB|COMBO|MEAL|SUSHI|PIZZA SLICE|COFFEE|LATTE|CAPPUCCINO|ESPRESSO|TEA LATTE|SMOOTHIE|BUBBLE TEA|FRIES|BURGER|WRAP COMBO|DONUT|MUFFIN|CROISSANT)\b/],
  ["grocery", /\b(CHIPS|CRISPS|DORITOS|LAYS|LAY'S|RUFFLES|PRINGLES|CHEETOS|TOSTITOS|POPCORN|PRETZEL|CRACKER|CRACKERS|COOKIE|COOKIES|OREO|CANDY|CHOCOLATE|CHOC|GUM|SNACK|BAR|BARS|GRANOLA|CEREAL|OATS|OATMEAL|BREAD|BAGEL|BUN|BUNS|TORTILLA|WRAPS|RICE|PASTA|NOODLE|NOODLES|RAMEN|SPAGHETTI|FLOUR|SUGAR|SALT|PEPPER|SPICE|OIL|OLIVE|BUTTER|MARG|MILK|2% |1% |SKIM|CREAM|CHEESE|CHS|YOGURT|YOGHURT|YOG|EGG|EGGS|LARGE EGGS|CHICKEN|CHKN|BEEF|PORK|HAM|BACON|TURKEY|SAUSAGE|SALAMI|FISH|SALMON|TUNA|SHRIMP|TOFU|BEAN|BEANS|LENTIL|CHICKPEA|HUMMUS|SOUP|SAUCE|KETCHUP|MUSTARD|MAYO|DRESSING|SALSA|JAM|PEANUT|NUTELLA|HONEY|SYRUP|COFFEE BEANS|GROUND COFFEE|K-CUP|TEA|JUICE|POP|SODA|COKE|COCA|PEPSI|SPRITE|GINGER ALE|WATER|SPARKLING|GATORADE|ENERGY|RED BULL|ICE CREAM|FROZEN|PIZZA|FRIES|NUGGETS|APPLE|APPLES|BANANA|BANANAS|ORANGE|ORANGES|GRAPE|GRAPES|BERRY|BERRIES|STRAWBERR|BLUEBERR|LEMON|LIME|AVOCADO|AVOCADOS|TOMATO|TOMATOES|POTATO|POTATOES|ONION|ONIONS|GARLIC|CARROT|CARROTS|LETTUCE|SALAD|SPINACH|CUCUMBER|PEPPERS|BROCCOLI|CORN|MUSHROOM|CELERY|CABBAGE|PRODUCE|ORGANIC|MEAT|DELI|BAKERY|DAIRY|GV|GREAT VALUE|PC |NO NAME|SELECTION|COMPLIMENTS)\b/],
];

export function itemBucket(name) {
  const up = " " + String(name).toUpperCase().replace(/[^A-Z0-9%&'\- ]/g, " ") + " ";
  const forms = [up, up.replace(/([A-Z]{3,})S\b/g, "$1"), up.replace(/([A-Z]{3,})ES\b/g, "$1")];
  for (const [bucket, re] of ITEM_BUCKETS) if (forms.some(f => re.test(f))) return bucket;
  return null;
}
export const itemKey = name => norm(name).replace(/[^a-z ]/g, " ").replace(/\b(ea|kg|lb|g|ml|l|pk|ct)\b/g, " ").replace(/\s+/g, " ").trim();


/** Spread tax/fees (total minus item sum) over the items and group them into category splits. */
export function buildSplits(items, total) {
  const live = items.filter(i => i.amount > 0);
  const sum = live.reduce((a, i) => a + i.amount, 0);
  if (!sum) return [];
  const factor = total && total > 0 ? total / sum : 1;
  const groups = {};
  for (const i of live) {
    const k = (i.category || "Other") + "\u0001" + (i.sub || "");
    (groups[k] ||= { category: i.category || "Other", sub: i.sub || "", amount: 0, items: [] });
    groups[k].amount += i.amount * factor;
    groups[k].items.push(i.name);
  }
  const out = Object.values(groups).map(g => ({ ...g, amount: Math.round(g.amount * 100) / 100 }));
  const target = Math.round((total && total > 0 ? total : sum) * 100) / 100;
  const diff = Math.round((target - out.reduce((a, g) => a + g.amount, 0)) * 100) / 100;
  if (diff) { const big = out.reduce((a, g) => (g.amount > a.amount ? g : a)); big.amount = Math.round((big.amount + diff) * 100) / 100; }
  return out.sort((a, b) => b.amount - a.amount);
}


// ----------------------------------------------------- recurring (all kinds)
export function nextAfter(item, d) {
  if (item.freq === "once") return item.next;
  const f = FREQS.find(x => x.key === item.freq) || FREQS[2];
  let n = item.next;
  for (let i = 0; i < 400 && n < d; i++) n = f.days ? addDays(n, f.days) : addMonths(n, f.months);
  return n;
}
/** dates an item is expected on between from and to (inclusive) */
export function occurrences(item, from, to) {
  if (item.freq === "once") return item.next >= from && item.next <= to ? [item.next] : [];
  const f = FREQS.find(x => x.key === item.freq) || FREQS[2];
  const out = [];
  let n = item.next;
  for (let i = 0; i < 400 && n <= to; i++) { if (n >= from) out.push(n); n = f.days ? addDays(n, f.days) : addMonths(n, f.months); }
  return out;
}
export const FREQ_LIST = FREQS.map(f => ({ key: f.key, label: f.label }));
export const perMonth = freq => freq === "once" ? 0 : (FREQS.find(f => f.key === freq) || FREQS[2]).perMonth;

function recurFrom(list, opts) {
  // list: same-kind transactions sorted by date. Returns a recurring summary or null.
  const dates = [...new Set(list.map(t => t.date))];
  if (dates.length < (opts.min || 3)) return null;
  const gaps = dates.slice(1).map((d, i) => days(d, dates[i]));
  const m = median(gaps);
  const f = FREQS.find(f => m >= f.lo && m <= f.hi);
  if (!f) return null;
  const ok = gaps.filter(x => x >= f.lo * 0.8 && x <= f.hi * 1.25).length;
  if (ok < Math.ceil(gaps.length * 0.6)) return null;
  const last = list[list.length - 1];
  const recent = list.slice(-3).map(t => t.amount);
  const amount = opts.useLast ? last.amount : Math.round(median(recent) * 100) / 100;
  const next = f.days ? addDays(last.date, f.days) : addMonths(last.date, f.months);
  const period = f.days || f.months * 30.4;
  const asOf = (opts.asOf && opts.asOf[opts.account]) || opts.today;
  const overdue = days(asOf > last.date ? asOf : last.date, last.date);
  const active = overdue <= period * 1.6 + 5 && days(opts.today, last.date) <= 400;   // also drop things from long-closed accounts
  return { freq: f.key, label: f.label, amount, monthly: amount * f.perMonth, last: last.date, next, active, charges: list.slice().reverse() };
}

function clusterBy(list, tol) {
  const clusters = [];
  for (const t of list) {
    const c = tol == null ? clusters[0] : clusters.find(c => Math.abs(t.amount - c.ref) <= c.ref * tol);
    if (c) { c.list.push(t); c.ref = t.amount; } else clusters.push({ ref: t.amount, list: [t] });
  }
  return clusters;
}

/**
 * Everything that repeats, per account: bills & subscriptions (expense), pay & other income, and transfers
 * between accounts. opts: {ignore, force, today, asOf: {account: lastStatementDate}, credit: Set of card accounts}
 */
export function detectRecurring(txs, opts = {}) {
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const ignore = new Set(opts.ignore || []), credit = opts.credit || new Set();
  const out = [];
  for (const s of detectSubscriptions(txs, { ...opts, ignore: [] })) {
    const id = "r" + hash("x|" + s.id);
    if (ignore.has(id) || ignore.has(s.id)) continue;
    out.push({ ...s, id, type: EXPENSE, toAccount: "" });
  }
  const live = txs.filter(t => !t.deleted).sort((a, b) => a.date.localeCompare(b.date));
  // income: paycheques vary, so allow a wide band for salary-like deposits
  const inc = {};
  for (const t of live) if (t.type === INCOME && t.amount) {
    const name = t.note || (t.raw ? cleanNote(t.raw) : "") || t.category || "Income";
    (inc[t.account + "|" + norm(name)] ||= { name, account: t.account, list: [] }).list.push(t);
  }
  for (const [key, g] of Object.entries(inc)) {
    const salary = g.list.some(t => /salary|pay|wage/i.test((t.category || "") + " " + g.name));
    for (const c of clusterBy(g.list, salary ? null : 0.15)) {
      const r = recurFrom(c.list, { today, asOf: opts.asOf, account: g.account, min: 3 });
      if (!r) continue;
      const id = "r" + hash("i|" + key + "|" + c.list[0].id);
      if (ignore.has(id)) continue;
      const last = c.list[c.list.length - 1];
      out.push({ ...r, id, type: INCOME, name: g.name, account: g.account, toAccount: "", category: last.category, sub: last.sub, variable: salary });
    }
  }
  // transfers: card payments vary in size, savings transfers are usually fixed
  const tr = {};
  for (const t of live) if (t.type === TRANSFER && t.amount && t.account && t.toAccount && t.account !== t.toAccount)
    (tr[t.account + "→" + t.toAccount] ||= { account: t.account, toAccount: t.toAccount, list: [] }).list.push(t);
  for (const [key, g] of Object.entries(tr)) {
    const toCard = credit.has(g.toAccount);
    for (const c of clusterBy(g.list, toCard ? null : 0.2)) {
      const r = recurFrom(c.list, { today, asOf: opts.asOf, account: g.account, min: 3, useLast: !toCard });
      if (!r) continue;
      const id = "r" + hash("t|" + key + "|" + c.list[0].id);
      if (ignore.has(id)) continue;
      out.push({ ...r, id, type: TRANSFER, name: toCard ? `Payment to ${g.toAccount}` : `Transfer to ${g.toAccount}`, account: g.account, toAccount: g.toAccount, category: "", sub: "", variable: toCard });
    }
  }
  return out;
}

/** Months (YYYY-MM) in the window with no statement coverage. ranges: [{from,to}], extraMonths: months known from other history */
export function missingMonths(ranges, { today, start, extraMonths = [] } = {}) {
  const covered = new Set();
  for (const r of ranges) for (let d = r.from; d && d <= r.to; d = addDays(d, 1)) covered.add(d);
  const have = new Set(extraMonths);
  const out = [];
  const t = new Date(today + "T12:00");
  for (let i = 12; i >= 1; i--) {
    const m = new Date(t.getFullYear(), t.getMonth() - i, 1);
    const key = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`;
    if (start && key < start.slice(0, 7)) continue;
    if (have.has(key)) continue;
    const dim = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    let n = 0;
    for (let d = 1; d <= dim; d++) if (covered.has(`${key}-${String(d).padStart(2, "0")}`)) n++;
    if (n < dim - 4) out.push(key);
  }
  return out;
}


// ------------------------------------------------- tax, school & student-loan documents
export const DOC_ACCOUNTS = { cra: "CRA (taxes)", york: "York University", osap: "OSAP / NSLSC" };
const MONTHS_RE = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.? \\d{1,2},? \\d{4}";
const amt = s => money(String(s).replace(/[$,\s]/g, ""));
function dateIn(text, label) {
  const m = text.match(new RegExp(label + "[:\\s]*(" + MONTHS_RE + "|\\d{4}-\\d{2}-\\d{2})", "i"));
  return m ? toISO(m[1].replace(",", "").replace(/(\w+)\.? (\d+) (\d{4})/, "$1 $2, $3")) : null;
}
const fileDate = name => (String(name).match(/(20\d{2})-(\d{2})-(\d{2})/) || [])[0] || null;
const fileYear = name => +((String(name).match(/(?<!\d)(20\d{2})(?!\d)/) || [])[1] || 0);
const fileYM = name => { const m = String(name).match(/(?<!\d)(20\d{2})-(\d{2})(?!\d)/); return m ? [+m[1], +m[2]] : null; };

/** Work out what a PDF is: {account, key, label, period, amount?, asOf?} — amount is the balance (negative = you owe). */
export function recognizeDoc(text, name = "") {
  const t = String(text).replace(/\s+/g, " ");
  if (!t.trim()) return null;
  const asOfDoc = dateIn(t, "As of") || dateIn(t, "Date issued") || dateIn(t, "Date") || fileDate(name);
  // --- York tuition slips (they mention the tax return too, so check them first)
  if (/York University/i.test(t) && /T2202|Tuition and Enrolment Certificate/i.test(t)) {
    let y = +((t.match(/Year\s*\/?\s*(?:Année)?\s*(20\d{2})/i) || [])[1] || fileYear(name));
    if (!y) { const m = t.match(/T2202A?\s*\(\s*(\d)\s*(\d)\s*\)/); if (m) y = 2000 + +(m[1] + m[2]); }
    return { account: DOC_ACCOUNTS.york, key: `t2202-${y}`, label: `T2202 tuition slip ${y}`, period: String(y), amount: null, asOf: null };
  }
  // --- CRA
  if (/Income Tax and Benefit Return/i.test(t) && !/Balance from this assessment|T451|Account summary/i.test(t)) {
    const y = +((t.match(/T1\s*(20\d{2})/) || t.match(/(20\d{2})\s*Income Tax and Benefit Return/i) || [])[1] || fileYear(name));
    if (y) return { account: DOC_ACCOUNTS.cra, key: `return-${y}`, label: `Tax return ${y}`, period: String(y), amount: null, asOf: null };
  }
  if (/Notice of (re)?assessment/i.test(t) && /Tax year|Balance from this assessment|T451|Account summary|Amount due/i.test(t)) {
    const y = +((t.match(/Tax year\s*(20\d{2})/i) || [])[1] || fileYear(name) - 1);
    const re = /Notice of reassessment/i.test(t);
    const due = t.match(/Amount due:?\s*\$\s?([\d,]+\.\d\d)/i) || t.match(/Balance due\s*\$?\s?([\d,]+\.\d\d)/i);
    const ref = t.match(/(?:Your refund|Refund amount|refund of)[:\s]*\$\s?([\d,]+\.\d\d)/i);
    let asOf = fileDate(name) || asOfDoc;
    if (!asOf) { const pay = dateIn(t, "Pay by"); if (pay) { const x = new Date(pay + "T12:00"); x.setDate(x.getDate() - 27); asOf = x.toISOString().slice(0, 10); } }
    return { account: DOC_ACCOUNTS.cra, key: `noa-${y}`, label: `Notice of ${re ? "reassessment" : "assessment"} ${y}`, period: String(y), asOf,
             amount: due ? -amt(due[1]) : ref ? amt(ref[1]) : null };
  }
  if (/Income Tax and Benefit Return/i.test(t)) {
    const y = +((t.match(/T1\s*(20\d{2})/) || t.match(/(20\d{2})\s*Income Tax and Benefit Return/i) || [])[1] || fileYear(name));
    if (y) return { account: DOC_ACCOUNTS.cra, key: `return-${y}`, label: `Tax return ${y}`, period: String(y), amount: null, asOf: null };
  }
  if (/\bT4\b/.test(t) && /Statement of remuneration paid|Employment income|T4 slip/i.test(t)) {
    const y = +((t.match(/(20\d{2})\s*T4 slip/i) || t.match(/T4\s*\(?(20\d{2})/) || [])[1] || fileYear(name));
    const from = (t.match(/T4 slip \(\w+\) from ([A-Z0-9 .,&'-]{3,40}?)\s+Box/) || [])[1] || "";
    return { account: DOC_ACCOUNTS.cra, key: `t4-${y}-${hash(from || name)}`, label: `T4 ${y}${from ? " · " + from.trim() : ""}`, period: String(y), amount: null, asOf: null };
  }
  if (/Statement of account/i.test(t) && /Income tax|Canada Revenue|Balance forward/i.test(t)) {
    const d = asOfDoc || fileDate(name);
    return { account: DOC_ACCOUNTS.cra, key: `soa-${d}`, label: `Statement of account ${d || ""}`.trim(), period: d ? d.slice(0, 4) : "", amount: null, asOf: d };
  }
  // --- York University
  if (/York University/i.test(t) && /statement|account summary|balance|fees/i.test(t)) {
    const d = asOfDoc || fileDate(name);
    const bal = t.match(/(?:Balance(?: owing| due)?|Amount due|Total due)[:\s]*\$?\s?(-?[\d,]+\.\d\d)/i);
    return { account: DOC_ACCOUNTS.york, key: d ? termKey(d) : `stmt-${hash(name)}`, label: d ? `Account statement · ${termLabel(termKey(d))}` : "Account statement", period: d || "",
             amount: bal ? -amt(bal[1]) : null, asOf: d };
  }
  // --- student loans
  if (/National Student Loans? Service Cent|NSLSC|Canada Student Loan|Canada-Ontario Integrated Student Loan/i.test(t)) {
    const d = asOfDoc || fileDate(name);
    const bal = t.match(/(?:total|outstanding|current|loan)\s+balance[^$\d]{0,30}\$?\s?([\d,]+\.\d\d)/i);
    const y = d ? +d.slice(0, 4) : fileYear(name);
    return { account: DOC_ACCOUNTS.osap, key: `nslsc-${y}`, label: `NSLSC loan statement ${y}`, period: String(y), amount: bal ? -amt(bal[1]) : null, asOf: d };
  }
  if (/\bOSAP\b|Ontario Student Assistance/i.test(t)) {
    const ay = t.match(/(?<!\d)(20\d{2})\s*[-–\/]\s*(20)?(\d{2})(?!\d)/);
    const d = asOfDoc || fileDate(name), ym = fileYM(name);
    const y = ay && +ay[1] + 1 === 2000 + +ay[3] % 100 ? +ay[1] : d ? (+d.slice(5, 7) >= 8 ? +d.slice(0, 4) : +d.slice(0, 4) - 1) : ym ? (ym[1] >= 8 ? ym[0] : ym[0] - 1) : 0;
    const what = (String(name).replace(/\.pdf$/i, "").replace(/\s*\(.*?\)\s*/g, " ").replace(/\bOSAP\b/i, "").trim()) || "document";
    if (!y) return { account: DOC_ACCOUNTS.osap, key: `osap-doc-${hash(name)}`, label: `OSAP ${what}`, period: "", amount: null, asOf: null };
    return { account: DOC_ACCOUNTS.osap, key: `osap-${y}-${hash(name)}`, label: `OSAP ${y}-${String(y + 1).slice(2)} · ${what}`, period: String(y), amount: null, asOf: null };
  }
  return null;
}
export function termKey(d) {
  const y = +d.slice(0, 4), m = +d.slice(5, 7);
  return `term-${y}-${m >= 9 ? "fall" : m >= 5 ? "summer" : "winter"}`;
}
export function termLabel(k) { const [, y, s] = k.split("-"); return `${s[0].toUpperCase() + s.slice(1)} ${y}`; }

/** The documents each kind of account should have, newest first. */
export function expectedDocs(kind, since, today) {
  const ty = +today.slice(0, 4), tm = +today.slice(5, 7);
  const out = [];
  if (kind === "cra") {
    const last = tm >= 5 ? ty - 1 : ty - 2;            // returns are due April 30
    for (let y = last; y >= since; y--) {
      out.push({ key: `return-${y}`, label: `Tax return ${y}` });
      out.push({ key: `noa-${y}`, label: `Notice of assessment ${y}` });
    }
  } else if (kind === "york") {
    const lastSlip = tm >= 3 ? ty - 1 : ty - 2;         // T2202 slips post at the end of February
    for (let y = lastSlip; y >= since; y--) out.push({ key: `t2202-${y}`, label: `T2202 tuition slip ${y}` });
    const terms = [];
    // term statements: only the last two years are worth chasing
    for (let y = Math.max(since, ty - 1); y <= ty; y++) for (const [s, m] of [["winter", 1], ["summer", 5], ["fall", 9]]) if (y < ty || m <= tm) terms.push(`term-${y}-${s}`);
    for (const k of terms.reverse()) out.push({ key: k, label: `Account statement · ${termLabel(k)}` });
  } else if (kind === "osap") {
    const ay = tm >= 8 ? ty : ty - 1;
    for (let y = ay; y >= since; y--) out.push({ key: `osap-${y}`, label: `OSAP ${y}-${String(y + 1).slice(2)} funding summary` });
    for (let y = ty - 1; y >= since; y--) out.push({ key: `nslsc-${y}`, label: `NSLSC loan statement ${y}` });
  }
  return out;
}
