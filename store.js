// Local storage (IndexedDB) + sync to the user's own private GitHub repo.
// The new app keeps its data in pocketbook-v2.json; the old app's pocketbook.json is left alone.

const DB = "pocketbook", STORE = "kv";
export const FILE = "pocketbook-v2.json";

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

/** Accounts merge one by one: the most recent edit of each account wins (deletes are kept as tombstones). */
export function merge(a, b) {
  const accounts = { ...(a.accounts || {}) };
  for (const [id, x] of Object.entries(b.accounts || {})) {
    if (!accounts[id] || (x.updatedAt || 0) > (accounts[id].updatedAt || 0)) accounts[id] = x;
  }
  // keep anything the other side has that this version doesn't know about yet
  const prefs = (b.prefs?.updatedAt || 0) > (a.prefs?.updatedAt || 0) ? b.prefs : a.prefs;
  return { ...b, ...a, accounts, prefs, version: 2 };
}

const b64 = s => { const bytes = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), c => c.charCodeAt(0)));

function gh(cfg, path, opts = {}) {
  return fetch(`https://api.github.com/repos/${cfg.repo}/contents/${path}`, {
    ...opts, cache: "no-store",
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers || {}) },
  });
}

/** Pull, merge, push. Returns the merged state. */
export async function sync(cfg, local) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let remote = null, sha;
    const r = await gh(cfg, FILE);
    if (r.status === 200) {
      const meta = await r.json();
      sha = meta.sha;
      const text = meta.content ? unb64(meta.content) : await (await gh(cfg, FILE, { headers: { Accept: "application/vnd.github.raw+json" } })).text();
      remote = JSON.parse(text);
    } else if (r.status === 401 || r.status === 403) throw new Error("GitHub refused the token — it needs Contents: read & write on that repo.");
    else if (r.status === 404) {
      const repo = await fetch(`https://api.github.com/repos/${cfg.repo}`, { headers: { Authorization: `Bearer ${cfg.token}` } });
      if (repo.status === 404) throw new Error(`Repo ${cfg.repo} not found (or the token can't see it).`);
    } else throw new Error("GitHub error " + r.status);

    const merged = remote ? merge(local, remote) : local;
    const put = await gh(cfg, FILE, {
      method: "PUT",
      body: JSON.stringify({ message: "Pocketbook sync " + new Date().toISOString(), content: b64(JSON.stringify(merged)), sha }),
    });
    if (put.status === 409 || put.status === 422) continue;   // changed in between: try again
    if (!put.ok) throw new Error("GitHub save failed (" + put.status + ")");
    return merged;
  }
  throw new Error("Sync kept conflicting — try again.");
}

// ---------------------------------------------------------------- statement files
// Files live in the sync repo under statements/<account id>/; each device keeps a local copy once opened.
const bufToB64 = buf => { const bytes = new Uint8Array(buf); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };

export async function putFile(cfg, path, buf) {
  await set("file:" + path, buf);
  if (!cfg) return;
  let sha;
  const head = await gh(cfg, path);
  if (head.status === 200) sha = (await head.json()).sha;
  const r = await gh(cfg, path, { method: "PUT", body: JSON.stringify({ message: "Pocketbook: statement " + path.split("/").pop(), content: bufToB64(buf), sha }) });
  if (!r.ok) throw new Error("Couldn't upload the file (GitHub " + r.status + ")");
}

export async function getFile(cfg, path) {
  const local = await get("file:" + path);
  if (local) return local;
  if (!cfg) throw new Error("This file isn't on this device, and sync is off.");
  const r = await gh(cfg, path, { headers: { Accept: "application/vnd.github.raw+json" } });
  if (!r.ok) throw new Error("Couldn't fetch the file (GitHub " + r.status + ")");
  const buf = await r.arrayBuffer();
  await set("file:" + path, buf);
  return buf;
}
