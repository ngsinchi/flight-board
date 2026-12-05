#!/usr/bin/env node
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { hkYmd, parseCsv } from "../functions/_lib/flight-times.js";
import {
  buildBoardSnapshot,
  ensureSnapshotSchema,
  HKIA_BATCH_FRESH_MS,
  loadHkiaBatchCache,
  loadStoredSnapshot,
  saveHkiaBatchCache,
  serveBoardSnapshot,
} from "../functions/_lib/board-snapshot.js";
import { onRequest as onHkiaBatch } from "../functions/api/hkia-batch.js";
import { csvRowsToBoardRows } from "../functions/_lib/flight-times.js";

function d1FromSqlite(db) {
  return {
    prepare(sql) {
      const make = (bound) => ({
        async run() {
          const info = db.prepare(sql).run(...bound);
          return { success: true, meta: { changes: Number(info.changes || 0) } };
        },
        async first() {
          return db.prepare(sql).get(...bound) || null;
        },
        async all() {
          return { results: db.prepare(sql).all(...bound) };
        },
      });
      return { bind(...args) { return make(args); }, ...make([]) };
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.all());
      return out;
    },
  };
}

function rawDb() {
  return new DatabaseSync(":memory:");
}

async function ready(raw, d1) {
  raw.exec(`
    CREATE TABLE IF NOT EXISTS fv_page_cache (
      ymd TEXT NOT NULL,
      airline TEXT NOT NULL,
      arr_dep TEXT NOT NULL,
      page INTEGER NOT NULL,
      total_pages INTEGER,
      rows_json TEXT,
      fetched_at INTEGER,
      last_update_time TEXT,
      PRIMARY KEY (ymd, airline, arr_dep, page)
    );
    CREATE TABLE IF NOT EXISTS excel_feed (
      ymd TEXT PRIMARY KEY,
      csv TEXT NOT NULL,
      built_at INTEGER NOT NULL
    );
  `);
  await ensureSnapshotSchema(d1);
}

function fvPayload(flight, st, extra) {
  return Object.assign({
    Flight: flight,
    ST: st || "",
    STD: "09:00",
    STA: "10:00",
    ETD: "",
    ETA: "",
    ATD: "",
    ATA: "",
    Type: "333",
    T: "J",
    Status: ""
  }, extra || {});
}

function seedFv(raw, ymd, airline, arrDep, rows) {
  raw.prepare(
    `INSERT INTO fv_page_cache (ymd, airline, arr_dep, page, total_pages, rows_json, fetched_at, last_update_time)
     VALUES (?, ?, ?, 1, 1, ?, ?, '09:00:00')`
  ).run(ymd, airline, arrDep, JSON.stringify(rows), Date.now());
}

{
  const rows = csvRowsToBoardRows([
    { flight: "CX700", dir: "D", eta: "09:10", ata: "", bay: "N1", ymd: "2026-12-02" },
    { flight: "LH796", dir: "A", eta: "", ata: "10:05", bay: "D5", ymd: "2026-12-02" },
  ]);
  assert.equal(rows[0].dir, "dep");
  assert.equal(rows[0].al, "CX");
  assert.equal(rows[0].etd, "09:10");
  assert.equal(rows[0].st, "N1");
  assert.equal(rows[1].dir, "arr");
  assert.equal(rows[1].atd, "10:05");
  assert.equal(rows[1].status, "At gate");
  console.log("ok csvRowsToBoardRows maps A/D times and stands");
}

{
  const raw = rawDb();
  const db = d1FromSqlite(raw);
  const now = new Date();
  const today = hkYmd(0, now);
  await ready(raw, db);
  seedFv(raw, today, "CX", "D", [fvPayload("CX700", "N1")]);
  const hkiaItems = [{
    date: today,
    arrival: false,
    cargo: false,
    blocks: [{
      date: today,
      list: [{ flight: [{ no: "CX700" }], time: "09:00", status: "Dep 09:12", stand: "N1" }]
    }]
  }];
  await saveHkiaBatchCache(db, [hkYmd(-1, now), today, hkYmd(1, now)], hkiaItems);
  const t0 = Date.now();
  const built = await buildBoardSnapshot(db, now);
  const buildMs = Date.now() - t0;
  assert.ok(built && built.rows.length, "snapshot built from caches");
  assert.ok(built.rows.some(r => r.flight === "CX700"), "includes CX700 from cache");
  assert.equal(built.source, "cache");
  assert.ok(buildMs < 1000, "cache-only build " + buildMs + "ms");
  const stored = await loadStoredSnapshot(db);
  assert.ok(stored.rows.some(r => r.flight === "CX700"));
  console.log("ok buildBoardSnapshot uses FV+HKIA caches in " + buildMs + "ms");
}

{
  const raw = rawDb();
  const db = d1FromSqlite(raw);
  const now = new Date();
  const today = hkYmd(0, now);
  await ready(raw, db);
  const csv = "\ufeffkey,flight,dir,eta,ata,bay,ymd\nCX880D,CX880,D,18:00,,N20," + today + "\n";
  raw.prepare("INSERT INTO excel_feed (ymd, csv, built_at) VALUES (?, ?, ?)").run(today, csv, Date.now());
  const built = await buildBoardSnapshot(db, now);
  assert.ok(built && built.rows.some(r => r.flight === "CX880"));
  assert.equal(built.source, "excel");
  assert.equal(built.rows.find(r => r.flight === "CX880").st, "N20");
  console.log("ok excel_feed is the fallback when FV/HKIA caches are empty");
}

{
  const raw = rawDb();
  const db = d1FromSqlite(raw);
  const now = new Date();
  const today = hkYmd(0, now);
  await ready(raw, db);
  seedFv(raw, today, "CX", "D", [fvPayload("CX101", "N7")]);
  await buildBoardSnapshot(db, now);
  let builds = 0;
  const t0 = Date.now();
  const served = await serveBoardSnapshot(db, {
    now,
    waitUntil() { builds += 1; },
  });
  const serveMs = Date.now() - t0;
  assert.ok(served.rows.some(r => r.flight === "CX101"));
  assert.equal(served.ok, true);
  assert.ok(serveMs < 200, "stored snapshot served in " + serveMs + "ms");
  assert.equal(builds, 0, "fresh snapshot must not rebuild");
  console.log("ok serveBoardSnapshot returns stored rows in " + serveMs + "ms without rebuild");
}

{
  const raw = rawDb();
  const db = d1FromSqlite(raw);
  const now = new Date();
  const today = hkYmd(0, now);
  const dates = [hkYmd(-1, now), today, hkYmd(1, now)];
  await ready(raw, db);
  const items = [{
    date: today, arrival: true, cargo: false,
    blocks: [{ date: today, list: [{ flight: [{ no: "LH796" }], time: "10:00", status: "", stand: "D5" }] }]
  }];
  await saveHkiaBatchCache(db, dates, items);
  raw.prepare("UPDATE hkia_batch_cache SET fetched_at = ?").run(Date.now() - HKIA_BATCH_FRESH_MS - 1000);

  let originHits = 0;
  const prev = globalThis.fetch;
  globalThis.fetch = async () => {
    originHits += 1;
    await new Promise(res => setTimeout(res, 2000));
    throw new Error("origin should not block stale serve");
  };
  const background = [];
  try {
    const t0 = Date.now();
    const res = await onHkiaBatch({
      request: new Request("https://board.test/api/hkia-batch?dates=" + dates.join(",")),
      env: { DB: db },
      waitUntil(p) { background.push(p); },
    });
    const ms = Date.now() - t0;
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("X-Hkia-Cache"), "stale");
    assert.equal(body.items[0].blocks[0].list[0].flight[0].no, "LH796");
    assert.ok(ms < 200, "stale hkia-batch served in " + ms + "ms without waiting for origin");
    assert.equal(background.length, 1, "stale cache schedules a background refresh");
    const cached = await loadHkiaBatchCache(db, dates);
    assert.equal(cached.items[0].blocks[0].list[0].flight[0].no, "LH796");
    console.log("ok hkia-batch stale-while-revalidate returns cache in " + ms + "ms without origin");
  } finally {
    globalThis.fetch = prev;
    await Promise.all(background.map(p => Promise.resolve(p).catch(() => {})));
  }
}

{
  const raw = rawDb();
  const db = d1FromSqlite(raw);
  const now = new Date();
  const today = hkYmd(0, now);
  const dates = [today];
  await ready(raw, db);
  await saveHkiaBatchCache(db, dates, [{
    date: today, arrival: false, cargo: false,
    blocks: [{ date: today, list: [{ flight: [{ no: "CX1" }], time: "08:00", status: "", stand: "" }] }]
  }]);
  const prev = globalThis.fetch;
  let originHits = 0;
  globalThis.fetch = async () => { originHits += 1; throw new Error("fresh cache"); };
  try {
    const res = await onHkiaBatch({
      request: new Request("https://board.test/api/hkia-batch?dates=" + today),
      env: { DB: db },
      waitUntil() { throw new Error("fresh cache must not refresh"); },
    });
    const body = await res.json();
    assert.equal(res.headers.get("X-Hkia-Cache"), "fresh");
    assert.equal(body.items.length, 1);
    assert.equal(originHits, 0);
    console.log("ok fresh hkia-batch cache does not hit origin");
  } finally {
    globalThis.fetch = prev;
  }
}

console.log("test_board_snapshot ok");
