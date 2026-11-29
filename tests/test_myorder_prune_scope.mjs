#!/usr/bin/env node
/**
 * GET must prune only the requested staff. All-staff expiry runs on the
 * scheduled sweep (POST /api/myorder {sweep:true} or the 00:30/06:30 worker).
 * Expiry rules themselves are unchanged. Does not touch production D1.
 */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  onRequestGet,
  onRequestPost,
  pruneStoredOrders,
} from "../functions/api/myorder.js";
import { runAllStaffSweep } from "../myorder-sweep-worker/worker.js";
import { feedYmd } from "../functions/_lib/flight-times.js";
import { shiftYmd } from "../functions/_lib/myorder-expiry.js";

const TEST_KEY = "test-prune-key-not-used-in-production";
const STAFF_A = "1001111";
const STAFF_B = "1002222";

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
      return {
        bind(...args) {
          return make(args);
        },
        ...make([]),
      };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

function envWith(db) {
  return { DB: d1FromSqlite(db), MYORDER_WRITE_KEY: TEST_KEY };
}

function req(method, url, body, key) {
  const headers = { "Content-Type": "application/json" };
  if (key !== null) headers["X-MyOrder-Key"] = key === undefined ? TEST_KEY : key;
  const init = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(url, init);
}

async function readJson(resp) {
  return { status: resp.status, data: await resp.json() };
}

function flightsOf(db, staffId, ymd) {
  const row = db.prepare(
    "SELECT flights FROM my_orders WHERE staff_id = ? AND ymd = ?"
  ).get(staffId, ymd);
  if (!row) return null;
  try {
    return JSON.parse(row.flights || "[]");
  } catch {
    return [];
  }
}

function flightNos(list) {
  return (list || []).map((f) => f.flight);
}

function seedOrder(db, staffId, ymd, flights) {
  db.prepare(
    "INSERT INTO my_orders (staff_id, ymd, flights, misc, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).run(staffId, ymd, JSON.stringify(flights), "[]", "2026-11-01T00:00:00.000Z");
}

function freshDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE my_orders (
      staff_id TEXT NOT NULL,
      ymd TEXT NOT NULL,
      flights TEXT NOT NULL,
      misc TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (staff_id, ymd)
    )
  `);
  return db;
}

const today = feedYmd(0);
const yesterday = shiftYmd(today, -1);
const older = shiftYmd(today, -2);
const expired = [{ flight: "CX100", dir: "A", time: "08:00" }];
const keepToday = [{ flight: "CX200", dir: "A", time: "10:00" }];
const keepYday = [{ flight: "CX300", dir: "A", time: "22:00" }];

{
  const db = freshDb();
  seedOrder(db, STAFF_A, older, expired);
  seedOrder(db, STAFF_A, yesterday, keepYday);
  seedOrder(db, STAFF_A, today, keepToday);
  seedOrder(db, STAFF_B, older, expired);
  seedOrder(db, STAFF_B, today, keepToday);

  const { status, data } = await readJson(await onRequestGet({
    request: req("GET", `https://example.test/api/myorder?staff_id=${STAFF_A}`),
    env: envWith(db),
  }));
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.staff_id, STAFF_A);
  assert.equal(flightsOf(db, STAFF_A, older), null, "A's expired ymd+2 row is deleted");
  assert.deepEqual(flightNos(flightsOf(db, STAFF_A, today)), ["CX200"]);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_A, yesterday)), ["CX300"], "yesterday leftover stays without official actual");
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, older)), ["CX100"], "GET A must not prune B");
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, today)), ["CX200"]);
  console.log("ok - GET prunes only the requested staff");
}

{
  const db = freshDb();
  seedOrder(db, STAFF_A, older, expired);
  seedOrder(db, STAFF_B, older, expired);
  seedOrder(db, STAFF_B, today, keepToday);

  const denied = await readJson(await onRequestPost({
    request: req("POST", "https://example.test/api/myorder", { sweep: true }, null),
    env: envWith(db),
  }));
  assert.equal(denied.status, 401);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_A, older)), ["CX100"]);

  const bad = await readJson(await onRequestPost({
    request: req("POST", "https://example.test/api/myorder", { hello: true }),
    env: envWith(db),
  }));
  assert.equal(bad.status, 400);

  const { status, data } = await readJson(await onRequestPost({
    request: req("POST", "https://example.test/api/myorder", { sweep: true }),
    env: envWith(db),
  }));
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.sweep, "all");
  assert.equal(data.today, today);
  assert.equal(flightsOf(db, STAFF_A, older), null);
  assert.equal(flightsOf(db, STAFF_B, older), null);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, today)), ["CX200"]);
  console.log("ok - POST sweep prunes every staff and needs the write key");
}

{
  const db = freshDb();
  seedOrder(db, STAFF_A, older, expired);
  seedOrder(db, STAFF_B, older, expired);
  seedOrder(db, STAFF_B, yesterday, keepYday);
  await runAllStaffSweep(d1FromSqlite(db));
  assert.equal(flightsOf(db, STAFF_A, older), null);
  assert.equal(flightsOf(db, STAFF_B, older), null);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, yesterday)), ["CX300"]);
  console.log("ok - scheduled worker sweep prunes every staff; expiry rules unchanged");
}

{
  const db = freshDb();
  seedOrder(db, STAFF_A, older, expired);
  seedOrder(db, STAFF_B, older, expired);
  await pruneStoredOrders(d1FromSqlite(db), { staffId: STAFF_A, nowMs: Date.now(), todayYmd: today });
  assert.equal(flightsOf(db, STAFF_A, older), null);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, older)), ["CX100"]);
  console.log("ok - pruneStoredOrders with staffId leaves other staff alone");
}

console.log("test_myorder_prune_scope ok");
