import {
  csvRowsToBoardRows,
  excelRequestPlan,
  hkYmd,
  loadFvCacheOnly,
  mergeRows,
  parseCsv,
  rowsFromHkiaBatchItems,
} from "./flight-times.js";

export const HKIA_BATCH_FRESH_MS = 20 * 1000;
export const SNAPSHOT_FRESH_MS = 45 * 1000;
export const SNAPSHOT_ID = "current";

export function hkiaCacheKey(dates) {
  return (dates || []).slice().sort().join(",");
}

export async function ensureSnapshotSchema(db) {
  if (!db) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS hkia_batch_cache (
      cache_key TEXT PRIMARY KEY,
      items_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    )`
  ).run();
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS board_snapshot (
      id TEXT PRIMARY KEY,
      rows_json TEXT NOT NULL,
      built_at INTEGER NOT NULL,
      source TEXT
    )`
  ).run();
}

export async function loadHkiaBatchCache(db, dates) {
  if (!db) return null;
  const key = typeof dates === "string" ? dates : hkiaCacheKey(dates);
  if (!key) return null;
  try {
    const row = await db.prepare(
      "SELECT items_json, fetched_at FROM hkia_batch_cache WHERE cache_key = ?"
    ).bind(key).first();
    if (!row || !row.items_json) return null;
    const items = JSON.parse(row.items_json);
    if (!Array.isArray(items) || !items.length) return null;
    return { items, fetched_at: Number(row.fetched_at || 0), cache_key: key };
  } catch (err) {
    if (String(err && err.message || err).includes("no such table")) {
      try { await ensureSnapshotSchema(db); } catch {}
    }
    return null;
  }
}

export async function saveHkiaBatchCache(db, dates, items) {
  if (!db || !items || !items.length) return;
  await ensureSnapshotSchema(db);
  const key = typeof dates === "string" ? dates : hkiaCacheKey(dates);
  await db.prepare(
    `INSERT INTO hkia_batch_cache (cache_key, items_json, fetched_at)
     VALUES (?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET items_json = excluded.items_json, fetched_at = excluded.fetched_at`
  ).bind(key, JSON.stringify(items), Date.now()).run();
}

export async function loadStoredSnapshot(db) {
  if (!db) return null;
  try {
    const row = await db.prepare(
      "SELECT rows_json, built_at, source FROM board_snapshot WHERE id = ?"
    ).bind(SNAPSHOT_ID).first();
    if (!row || !row.rows_json) return null;
    const rows = JSON.parse(row.rows_json);
    if (!Array.isArray(rows) || !rows.length) return null;
    return {
      rows,
      built_at: Number(row.built_at || 0),
      source: row.source || "cache"
    };
  } catch (err) {
    if (String(err && err.message || err).includes("no such table")) {
      try { await ensureSnapshotSchema(db); } catch {}
    }
    return null;
  }
}

export async function saveBoardSnapshot(db, rows, source, builtAt) {
  if (!db || !rows || !rows.length) return;
  await ensureSnapshotSchema(db);
  await db.prepare(
    `INSERT INTO board_snapshot (id, rows_json, built_at, source)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET rows_json = excluded.rows_json, built_at = excluded.built_at, source = excluded.source`
  ).bind(SNAPSHOT_ID, JSON.stringify(rows), builtAt || Date.now(), source || "cache").run();
}

export function pruneSnapshotRows(rows, now) {
  const yest = hkYmd(-1, now), today = hkYmd(0, now), tomorrow = hkYmd(1, now);
  return (rows || []).filter(r => {
    const ymd = r && r.ymd;
    return ymd === yest || ymd === today || ymd === tomorrow;
  });
}

async function loadExcelFeedRows(db, now) {
  if (!db) return [];
  const plan = excelRequestPlan({ searchParams: new URLSearchParams() }, now);
  const keys = [];
  if (plan && !plan.error) {
    if (plan.cacheKey) keys.push(plan.cacheKey);
    for (const ymd of plan.dates || []) if (!keys.includes(ymd)) keys.push(ymd);
  }
  const today = hkYmd(0, now);
  const tomorrow = hkYmd(1, now);
  const yest = hkYmd(-1, now);
  for (const k of [today, today + "+" + tomorrow, yest, tomorrow]) {
    if (!keys.includes(k)) keys.push(k);
  }
  const rows = [];
  const seen = new Set();
  for (const key of keys) {
    try {
      const row = await db.prepare("SELECT csv FROM excel_feed WHERE ymd = ?").bind(key).first();
      if (!row || !row.csv) continue;
      for (const rec of parseCsv(row.csv)) {
        const id = (rec.ymd || "") + "|" + (rec.key || rec.flight || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        rows.push(rec);
      }
    } catch {
      // excel_feed may be missing on a fresh DB
    }
  }
  return rows;
}

export async function buildBoardSnapshot(db, now = new Date()) {
  if (!db) return null;
  const stamp = { today: hkYmd(0, now), tomorrow: hkYmd(1, now) };
  const dates = [hkYmd(-1, now), hkYmd(0, now), hkYmd(1, now)];
  const fv = await loadFvCacheOnly(["today", "tomorrow"], db, stamp);
  const cached = await loadHkiaBatchCache(db, dates);
  const hkiaRows = rowsFromHkiaBatchItems(cached && cached.items);
  let rows = pruneSnapshotRows(mergeRows(fv || [], hkiaRows || []), now);
  let source = "cache";
  if (!rows.length) {
    rows = pruneSnapshotRows(csvRowsToBoardRows(await loadExcelFeedRows(db, now)), now);
    source = "excel";
  }
  if (!rows.length) return null;
  const built_at = Date.now();
  await saveBoardSnapshot(db, rows, source, built_at);
  return { rows, source, built_at };
}

export async function serveBoardSnapshot(db, opts = {}) {
  const now = opts.now || new Date();
  const stored = await loadStoredSnapshot(db);
  const rows = stored ? pruneSnapshotRows(stored.rows, now) : [];
  const age = stored ? Date.now() - stored.built_at : Infinity;
  const stale = !rows.length || age > SNAPSHOT_FRESH_MS;
  if (stale && typeof opts.waitUntil === "function") {
    opts.waitUntil(buildBoardSnapshot(db, now).catch(() => {}));
  }
  if (rows.length) {
    return {
      ok: true,
      rows,
      at: stored.built_at,
      source: stored.source,
      stale,
    };
  }
  const built = await buildBoardSnapshot(db, now);
  if (built && built.rows && built.rows.length) {
    return {
      ok: true,
      rows: built.rows,
      at: built.built_at,
      source: built.source,
      stale: false,
    };
  }
  return { ok: true, rows: [], at: 0, source: "", stale: true };
}
