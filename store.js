// Local storage (IndexedDB) + optional sync to the user's own private GitHub repo.

const DB = "pocketbook", STORE = "kv";

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function get(key) {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction(STORE).objectStore(STORE).get(key);
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
}
export async function set(key, val) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(val, key);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}

// ------------------------------------------------------------------- merge
// Transactions merge per id by updatedAt (deletes are tombstones). Rules/categories: newest wins.
export function merge(a, b) {
  const txs = { ...a.txs };
  for (const [id, t] of Object.entries(b.txs || {})) {
    const mine = txs[id];
    if (!mine || (t.updatedAt || 0) > (mine.updatedAt || 0)) txs[id] = t;
  }
  const newer = (k) => ((b[k + "At"] || 0) > (a[k + "At"] || 0) ? b : a);
  // expected items: per id, newest edit wins (deletes are tombstones)
  const planned = { ...(a.planned || {}) };
  for (const [id, p] of Object.entries(b.planned || {})) if (!planned[id] || (p.updatedAt || 0) > (planned[id].updatedAt || 0)) planned[id] = p;
  // balances: per account, the most recent statement date wins, then the newest edit
  const balances = { ...(a.balances || {}) };
  for (const [acct, x] of Object.entries(b.balances || {})) {
    const m = balances[acct];
    if (!m || x.asOf > m.asOf || (x.asOf === m.asOf && (x.updatedAt || 0) > (m.updatedAt || 0))) balances[acct] = x;
  }
  // statement coverage: union of date ranges
  const coverage = {};
  for (const src of [a.coverage || {}, b.coverage || {}])
    for (const [acct, list] of Object.entries(src)) {
      const seen = new Set((coverage[acct] ||= []).map(r => r.from + "|" + r.to));
      for (const r of list) if (!seen.has(r.from + "|" + r.to)) { coverage[acct].push(r); seen.add(r.from + "|" + r.to); }
    }
  const docs = { ...(a.docs || {}) };
  for (const [id, x] of Object.entries(b.docs || {})) if (!docs[id] || (x.updatedAt || 0) > (docs[id].updatedAt || 0)) docs[id] = x;
  return {
    ...b, ...a,          // keep anything the other side has that this version doesn't know about yet
    txs, planned, balances, coverage, docs,
    accountMeta: newer("accountMeta").accountMeta || {}, accountMetaAt: newer("accountMeta").accountMetaAt || 0,
    rules: newer("rules").rules, rulesAt: newer("rules").rulesAt || 0,
    categories: newer("categories").categories, categoriesAt: newer("categories").categoriesAt || 0,
    budgets: newer("budgets").budgets || {}, budgetsAt: newer("budgets").budgetsAt || 0,
  };
}

// ------------------------------------------------------------- GitHub sync
const b64 = s => { const bytes = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), c => c.charCodeAt(0)));

export async function ghRequest(cfg, path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers || {}) },
    cache: "no-store",
  });
  return r;
}

/** Pull remote, merge with local, push result. Returns merged state. */
export async function sync(cfg, local) {
  const FILE = "pocketbook.json";
  for (let attempt = 0; attempt < 3; attempt++) {
    let remote = null, sha;
    const r = await ghRequest(cfg, FILE);
    if (r.status === 200) {
      const meta = await r.json();
      sha = meta.sha;
      let text;
      if (meta.content) text = unb64(meta.content);
      else { // > 1 MB: fetch raw
        const raw = await ghRequest(cfg, FILE, { headers: { Accept: "application/vnd.github.raw+json" } });
        text = await raw.text();
      }
      remote = JSON.parse(text);
    } else if (r.status === 401 || r.status === 403) throw new Error("GitHub refused the token — check it has Contents: read & write on that repo.");
    else if (r.status === 404) {
      const repo = await fetch(`https://api.github.com/repos/${cfg.repo}`, { headers: { Authorization: `Bearer ${cfg.token}` } });
      if (repo.status === 404) throw new Error(`Repo ${cfg.repo} not found (or the token can't see it).`);
    } else throw new Error("GitHub error " + r.status);

    const merged = remote ? merge(local, remote) : local;
    const body = { ...merged, settings: undefined };
    const put = await ghRequest(cfg, FILE, {
      method: "PUT",
      body: JSON.stringify({ message: "Pocketbook sync " + new Date().toISOString(), content: b64(JSON.stringify(body)), sha }),
    });
    if (put.status === 409 || put.status === 422) continue; // someone else pushed in between; retry
    if (!put.ok) throw new Error("GitHub save failed (" + put.status + ")");
    return merged;
  }
  throw new Error("Sync kept conflicting — try again.");
}

// ------------------------------------------------- Apple Pay inbox (iPhone Shortcut)
// The Shortcut drops one small JSON file per purchase into inbox/ in the sync repo.
export async function listInbox(cfg) {
  const r = await ghRequest(cfg, "inbox");
  if (r.status === 404) return [];
  if (!r.ok) throw new Error("GitHub error " + r.status + " reading inbox");
  const list = (await r.json()).filter(f => f.type === "file" && /\.(json|txt)$/i.test(f.name));
  const out = [];
  for (const f of list.slice(0, 100)) {
    const g = await ghRequest(cfg, f.path);
    if (!g.ok) continue;
    const meta = await g.json();
    out.push({ path: f.path, name: f.name, sha: meta.sha, text: unb64(meta.content || "") });
  }
  return out;
}
export async function deleteFile(cfg, path, sha) {
  const r = await ghRequest(cfg, path, { method: "DELETE", body: JSON.stringify({ message: "Pocketbook: imported " + path, sha }) });
  if (!r.ok && r.status !== 404) throw new Error("delete failed " + r.status);
}
