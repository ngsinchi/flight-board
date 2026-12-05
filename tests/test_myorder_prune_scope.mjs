#!/usr/bin/env node
/**
 * GET must prune only the requested staff. All-staff expiry runs on the
 * scheduled sweep (POST /api/myorder {sweep:true} or the 00:30/06:30 worker).
 * Does not touch production D1.
 */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  onRequestGet,
  onRequestPost,
  onRequestPut,
  pruneStoredOrders,
  removeFlightsFromStaff,
} from "../functions/api/myorder.js";
import { runAllStaffSweep } from "../myorder-sweep-worker/worker.js";
import { feedYmd } from "../functions/_lib/flight-times.js";
import { shiftYmd, hkYmdAt } from "../functions/_lib/myorder-expiry.js";
import { carryOrderedAt } from "../functions/api/myorder.js";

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
// Outside 22:00–23:59, so a yesterday row with no receipt today still drops.
const keepYday = [{ flight: "CX300", dir: "A", time: "10:30" }];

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
  assert.equal(flightsOf(db, STAFF_A, yesterday), null, "yesterday leftover without a receipt today is deleted");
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
  assert.equal(flightsOf(db, STAFF_B, yesterday), null, "sweep drops a stale yesterday order");
  console.log("ok - scheduled worker sweep prunes every staff");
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

{
  const db = freshDb();
  seedOrder(db, STAFF_A, yesterday, [{ flight: "CX663", dir: "D", time: "08:00" }]);
  const { status, data } = await readJson(await onRequestPut({
    request: req("PUT", "https://example.test/api/myorder", {
      staff_id: STAFF_A,
      ymd: yesterday,
      merge: true,
      flights: [{ flight: "CX702", dir: "A", time: "23:10" }],
    }),
    env: envWith(db),
  }));
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.deepEqual(flightNos(data.flights), ["CX702"], "writer merge keeps the new delayed arrival and drops stale CX663");
  assert.equal(hkYmdAt(Date.parse(data.flights[0].ordered_at)), today);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_A, yesterday)), ["CX702"]);

  const again = await readJson(await onRequestGet({
    request: req("GET", `https://example.test/api/myorder?staff_id=${STAFF_A}`),
    env: envWith(db),
  }));
  assert.equal(again.status, 200);
  const kept = (again.data.orders || []).find((o) => o.ymd === yesterday);
  assert.ok(kept, "yesterday row stays while the delayed arrival is active");
  assert.deepEqual(flightNos(kept.flights), ["CX702"]);
  console.log("ok - writer order today for yesterday flight survives prune");
}

{
  const prev = [{ flight: "CX702", dir: "A", ordered_at: "2026-11-29T04:00:00.000Z", info: "1A" }];
  const carried = carryOrderedAt(prev, [{ flight: "CX702", dir: "A", time: "23:10", info: "1A" }]);
  assert.equal(carried[0].ordered_at, "2026-11-29T04:00:00.000Z", "session write must not wipe a writer receipt");
  const stamped = carryOrderedAt(prev, [{ flight: "CX702", dir: "A", ordered_at: "2026-11-29T05:00:00.000Z" }]);
  assert.equal(stamped[0].ordered_at, "2026-11-29T05:00:00.000Z", "a new writer receipt replaces the old one");
  console.log("ok - carryOrderedAt keeps the stored receipt");
}

{
  const db = freshDb();
  const writtenLastNight = "2020-01-01T00:00:00.000Z";
  seedOrder(db, STAFF_A, yesterday, [
    { flight: "CX2048", dir: "A", time: "23:37", ordered_at: writtenLastNight },
    { flight: "CX419", dir: "A", time: "22:00", ordered_at: writtenLastNight },
    { flight: "CX100", dir: "A", time: "18:20", ordered_at: writtenLastNight },
    { flight: "CX507", dir: "A", time: "00:13", ordered_at: writtenLastNight },
  ]);
  seedOrder(db, STAFF_B, yesterday, [
    { flight: "CX880", dir: "A", time: "23:59", ordered_at: writtenLastNight },
  ]);

  const { status, data } = await readJson(await onRequestGet({
    request: req("GET", `https://example.test/api/myorder?staff_id=${STAFF_A}&ymd=${yesterday}`),
    env: envWith(db),
  }));
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal((data.orders || []).length, 1);
  assert.equal(data.orders[0].ymd, yesterday);
  const keptNos = (list) => flightNos(list).slice().sort();
  assert.deepEqual(keptNos(data.orders[0].flights), ["CX2048", "CX419"]);
  assert.deepEqual(keptNos(flightsOf(db, STAFF_A, yesterday)), ["CX2048", "CX419"]);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, yesterday)), ["CX880"], "GET A must not prune B's late arrival");

  await runAllStaffSweep(d1FromSqlite(db));
  assert.deepEqual(keptNos(flightsOf(db, STAFF_A, yesterday)), ["CX2048", "CX419"], "sweep keeps the late window");
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, yesterday)), ["CX880"]);

  await removeFlightsFromStaff(d1FromSqlite(db), STAFF_A, [
    { flight: "CX2048", dir: "arr", ymd: yesterday },
    { flight: "CX419", dir: "A", ymd: yesterday },
  ]);
  const afterDone = await readJson(await onRequestGet({
    request: req("GET", `https://example.test/api/myorder?staff_id=${STAFF_A}&ymd=${yesterday}`),
    env: envWith(db),
  }));
  assert.equal(afterDone.status, 200);
  assert.deepEqual(afterDone.data.orders || [], [], "Done removes the late arrivals and GET does not restore them");
  assert.equal(flightsOf(db, STAFF_A, yesterday), null);
  assert.deepEqual(flightNos(flightsOf(db, STAFF_B, yesterday)), ["CX880"], "Done for A leaves B's late arrival");
  console.log("ok - late-evening arrivals survive midnight until Done; earlier and 00:13 flights expire");
}

console.log("test_myorder_prune_scope ok");
