#!/usr/bin/env node
/**
 * Parking stands (停機位) come from FlightView ST via fv_page_cache.
 * A slow origin must not hide a stand that is already cached, a missing ST
 * stays blank, and an HKIA boarding gate is never a stand.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  fvPagesFromCache,
  fvRefreshPlan,
  hkiaParkingStand,
  publishedFvTotal,
  refreshFvCache,
  serveFvPage,
} from "../functions/_lib/flight-times.js";
import { onRequest } from "../functions/api/fv.js";

const YMD = "2026-11-29";
const JOB = { al: "CX", arrDep: "D", dateFilter: YMD };
let passed = 0;
function ok(name) {
  passed += 1;
  console.log("ok - " + name);
}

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
  };
}

function fresh() {
  return d1FromSqlite(new DatabaseSync(":memory:"));
}

function fvRow(flight, st, extra) {
  return Object.assign({ Flight: flight, ST: st == null ? "" : st, STD: "16:35", Status: "" }, extra || {});
}

async function ready(db) {
  await refreshFvCache(db, JOB, {
    pages: [],
    respectLock: false,
    fetchPage: async () => { throw new Error("schema only"); },
  });
}

async function seed(db, pages, fetchedAt, arrDep = "D") {
  const ins = db.prepare(
    `INSERT INTO fv_page_cache (ymd, airline, arr_dep, page, total_pages, rows_json, fetched_at, last_update_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const [page, rows] of Object.entries(pages)) {
    ins.run(YMD, "CX", arrDep, Number(page), 13, JSON.stringify(rows), fetchedAt, "13:40:00");
  }
}

function depPages() {
  return {
    1: [fvRow("CX840", ""), fvRow("CX502", ""), fvRow("CX416", "")],
    2: [fvRow("CX380", "")],
    3: [fvRow("CX635", "N66"), fvRow("CX500", "S35"), fvRow("CX838", "N24")],
    4: [fvRow("CX100", "W67")],
    5: [fvRow("CX101", "N1")],
    6: [fvRow("CX102", "N2")],
    7: [fvRow("CX103", "N3")],
    8: [fvRow("CX104", "S1")],
    9: [],
    10: [],
    11: [],
    12: [],
    13: [],
  };
}

function standOf(rows, flight) {
  const row = (rows || []).find(r => r.Flight === flight);
  return row ? String(row.ST || "") : undefined;
}

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
assert.equal(html.includes("item.gate"), false, "boarding gate must not be copied into 停機位");
assert.match(html, /primaryStand\(r\.ST \|\| ""\)/);
assert.match(html, /primaryStand\(item\.stand \|\| ""\)/);
ok("client uses FV ST and HKIA stand, never the gate");

const mid = fs.readFileSync(new URL("../functions/api/_middleware.js", import.meta.url), "utf8");
assert.equal(mid.includes("/api/fv"), false, "/api/fv stays on the login-required path");
ok("fv proxy stays login-required");

assert.equal(hkiaParkingStand({ stand: "", gate: "12" }), "");
assert.equal(hkiaParkingStand({ gate: "23" }), "");
assert.equal(hkiaParkingStand({ stand: "N66", gate: "12" }), "N66");
assert.equal(hkiaParkingStand({ stand: "S3 (L)", gate: "1" }), "S3");
assert.equal(hkiaParkingStand(null), "");
ok("HKIA gate is not a parking stand");

{
  const now = Date.now();
  const cached = [
    { page: 1, total_pages: 13, rows_json: JSON.stringify([fvRow("LH796", "")]), fetched_at: now },
    { page: 2, total_pages: 13, rows_json: JSON.stringify([fvRow("CX780", "S3")]), fetched_at: now },
    { page: 3, total_pages: 13, rows_json: "[]", fetched_at: now },
    { page: 14, total_pages: 13, rows_json: "[]", fetched_at: now },
  ];
  const view = fvPagesFromCache(cached, now);
  assert.equal(standOf(view.rows, "LH796"), "");
  assert.equal(standOf(view.rows, "CX780"), "S3");
  assert.equal(view.endConfirmed, true);
  assert.equal(view.lastFilled, 2);
  assert.equal(publishedFvTotal(view), 2);
  assert.deepEqual(fvRefreshPlan(cached, now).need, []);
  const stale = fvRefreshPlan(cached, now + 9 * 60 * 1000);
  assert.deepEqual(stale.need, [3, 2, 1]);
  assert.equal(stale.need.includes(14), false);
  ok("empty ST stays empty and a stale total_pages tail is not more pages");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  const now = Date.now();
  await ready(db);
  await seed(raw, depPages(), now);
  let originHits = 0;
  const served = await serveFvPage(db, {
    airline: "CX", arrDep: "D", dateFilter: YMD, page: 3,
  }, {
    now,
    waitUntil() { throw new Error("fresh cache must not refresh"); },
    fetchPage: async () => { originHits += 1; throw new Error("origin"); },
  });
  assert.equal(originHits, 0);
  assert.equal(served.body.total_pages, 8, "publish the last page that has rows, not 13");
  assert.equal(standOf(served.body.rows, "CX635"), "N66");
  assert.equal(standOf(served.body.rows, "CX500"), "S35");
  assert.equal(standOf(served.body.rows, "CX838"), "N24");
  assert.equal(standOf(served.body.rows, "CX840"), undefined, "page 3 is not the blank page-1 flights");
  const morning = await serveFvPage(db, {
    airline: "CX", arrDep: "D", dateFilter: YMD, page: 1,
  }, { now, waitUntil() {} });
  assert.equal(standOf(morning.body.rows, "CX840"), "");
  assert.equal(standOf(morning.body.rows, "CX502"), "");
  assert.equal(standOf(morning.body.rows, "CX416"), "");
  assert.equal(morning.body.total_pages, 8);
  ok("cached later-page stands are served and unassigned flights stay blank");
}

{
  const db = fresh();
  const background = [];
  const served = await serveFvPage(db, {
    airline: "CX", arrDep: "D", dateFilter: YMD, page: 1,
  }, {
    waitUntil(p) { background.push(p); },
    fetchPage: async (page) => {
      if (page === 1) {
        return {
          rows: [fvRow("CX635", "N66"), fvRow("CX840", "")],
          total_pages: 13,
          last_update_time: "13:40:00",
        };
      }
      return { rows: [], total_pages: 13, last_update_time: "13:40:00" };
    },
  });
  await Promise.all(background);
  assert.equal(standOf(served.body.rows, "CX635"), "N66");
  assert.equal(standOf(served.body.rows, "CX840"), "");
  ok("a cold cache still returns page 1, including a blank stand");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  const now = Date.now();
  await ready(db);
  await seed(raw, {
    1: [fvRow("CX001", "N10", { STA: "10:00" })],
    2: [fvRow("CX780", "S3", { STA: "16:30", Status: "Landed" })],
    3: [],
  }, now, "a");
  const served = await serveFvPage(db, {
    airline: "CX", arrDep: "a", dateFilter: YMD, page: 2,
  }, { now, waitUntil() {} });
  assert.equal(standOf(served.body.rows, "CX780"), "S3");
  assert.equal(served.body.total_pages, 2);
  ok("arrival stand on a later page is served");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  const fetchedAt = Date.now() - 9 * 60 * 1000;
  await ready(db);
  await seed(raw, depPages(), fetchedAt);
  const seen = [];
  const plan = fvRefreshPlan(await (async () => {
    const res = await db.prepare(
      "SELECT page, total_pages, rows_json, fetched_at, last_update_time FROM fv_page_cache WHERE ymd = ? AND airline = ? AND arr_dep = ?"
    ).bind(YMD, "CX", "D").all();
    return res.results;
  })(), Date.now());
  assert.equal(plan.need.includes(13), false);
  assert.equal(plan.need.includes(10), false);
  assert.equal(plan.need[0], 9, "re-probe the boundary, then the later data pages");
  const out = await refreshFvCache(db, JOB, {
    respectLock: false,
    maxPages: 8,
    fetchPage: async (page) => {
      seen.push(page);
      if (page >= 9) return { rows: [], total_pages: 13, last_update_time: "13:50:00" };
      const prev = depPages()[page] || [];
      return { rows: prev, total_pages: 13, last_update_time: "13:50:00" };
    },
  });
  assert.equal(out.locked, false);
  assert.deepEqual(seen.slice().sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9]);
  const background = [];
  const served = await serveFvPage(db, {
    airline: "CX", arrDep: "D", dateFilter: YMD, page: 3,
  }, {
    waitUntil(p) { background.push(p); },
    fetchPage: async (page) => ({
      rows: depPages()[page] || [],
      total_pages: 8,
      last_update_time: "13:50:00",
    }),
  });
  await Promise.all(background);
  assert.equal(standOf(served.body.rows, "CX635"), "N66");
  ok("stale refresh keeps later-page stands and does not walk an empty tail");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  const now = Date.now();
  await ready(db);
  await seed(raw, { 3: [fvRow("CX635", "N66")] }, now);
  // Boundary so the explicit refresh of page 3 is not treated as an open tail.
  await seed(raw, { 4: [] }, now);
  const out = await refreshFvCache(db, JOB, {
    respectLock: false,
    pages: [3],
    fetchPage: async () => { throw new Error("origin slower than the worker budget"); },
  });
  assert.deepEqual(out.refreshed, []);
  const served = await serveFvPage(db, {
    airline: "CX", arrDep: "D", dateFilter: YMD, page: 3,
  }, {
    now,
    waitUntil() {},
    fetchPage: async () => { throw new Error("must not be required to answer"); },
  });
  assert.equal(standOf(served.body.rows, "CX635"), "N66");
  ok("a timed-out origin leaves the cached stand in place");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  await ready(db);
  await db.prepare(
    "INSERT INTO fv_refresh_lock (ymd, airline, arr_dep, started_at) VALUES (?, ?, ?, ?)"
  ).bind(YMD, "CX", "D", Date.now()).run();
  let called = false;
  const out = await refreshFvCache(db, JOB, {
    fetchPage: async () => { called = true; return { rows: [fvRow("CX1", "N1")], total_pages: 1 }; },
  });
  assert.equal(out.locked, true);
  assert.equal(called, false);
  ok("one refresh holds the slice while origin is in flight");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  const now = Date.now();
  await ready(db);
  await seed(raw, depPages(), now);
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("fresh board read must not call origin"); };
  try {
    const res = await onRequest({
      request: new Request("https://board.test/api/fv?page=3&ha_filter=all&flight_id=CX&date_filter=" + YMD + "&arr_dep=D"),
      env: { DB: db },
      waitUntil() { throw new Error("fresh cache must not schedule origin"); },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.total_pages, 8);
    assert.equal(standOf(body.rows, "CX635"), "N66");
    assert.equal(standOf(body.rows, "CX500"), "S35");
  } finally {
    globalThis.fetch = original;
  }
  ok("logged-in /api/fv returns the cached page");
}

{
  const raw = new DatabaseSync(":memory:");
  const db = d1FromSqlite(raw);
  const fetchedAt = Date.now() - 9 * 60 * 1000;
  await ready(db);
  await seed(raw, depPages(), fetchedAt);
  const pending = [];
  let release = () => {};
  const gate = new Promise((resolve) => { release = resolve; });
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    pending.push(String(url));
    await gate;
    return new Response(JSON.stringify({
      rows: depPages()[3],
      total_pages: 13,
      last_update_time: "13:50:00",
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const started = Date.now();
    const res = await Promise.race([
      onRequest({
        request: new Request("https://board.test/api/fv?page=3&ha_filter=all&flight_id=CX&date_filter=" + YMD + "&arr_dep=D"),
        env: { DB: db },
        waitUntil(p) { p.catch(() => {}); },
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("response waited on slow origin")), 500)),
    ]);
    assert.ok(Date.now() - started < 500);
    const body = await res.json();
    assert.equal(standOf(body.rows, "CX635"), "N66");
    assert.equal(standOf(body.rows, "CX838"), "N24");
    await new Promise(r => setTimeout(r, 30));
    assert.ok(pending.length >= 1, "stale cache still refreshes after the response");
    assert.ok(pending.some(url => /page=3/.test(url) || /page=8/.test(url) || /page=9/.test(url)));
    release();
    await new Promise(r => setTimeout(r, 50));
  } finally {
    release();
    globalThis.fetch = original;
  }
  ok("slow origin does not block a cached later-page stand");
}

console.log("test_fv_stands ok (" + passed + ")");
