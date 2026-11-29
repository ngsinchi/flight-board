#!/usr/bin/env node
/**
 * Lease API tests against in-memory SQLite. Does not touch production D1.
 * Uses a fake writer key only. Run with:
 *   node --experimental-default-type=module functions/api/test_wa_lease.mjs
 */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  canAcquire,
  sanitizeCursor,
  leaseIsExpired,
  formatStatus,
  TTL_MS,
  onRequestGet,
  onRequestPost,
} from "../functions/api/wa-lease.js";

const TEST_KEY = "test-lease-key-not-used-in-production";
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
      return {
        bind(...args) {
          return make(args);
        },
        ...make([]),
      };
    },
  };
}

function envWith(db) {
  return { DB: d1FromSqlite(db), MYORDER_WRITE_KEY: TEST_KEY };
}

function req(method, body, key) {
  const headers = { "Content-Type": "application/json" };
  if (key !== null) headers["X-MyOrder-Key"] = key === undefined ? TEST_KEY : key;
  const init = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request("https://example.test/api/wa-lease", init);
}

async function readJson(resp) {
  const data = await resp.json();
  return { status: resp.status, data };
}

async function getLease(db, headers) {
  return readJson(await onRequestGet({ request: req("GET", undefined, headers), env: envWith(db) }));
}

async function postLease(db, body, key) {
  return readJson(await onRequestPost({ request: req("POST", body, key), env: envWith(db) }));
}

function freshDb() {
  return new DatabaseSync(":memory:");
}

// --- pure helpers ---
{
  const now = 1_000_000;
  assert.equal(canAcquire(null, { requester: "box", now }), true);
  assert.equal(canAcquire({ holder: "", expires_at: 0, status: "" }, { requester: "home", now }), true);
  assert.equal(canAcquire({ holder: "home", expires_at: now - 1, status: "ok", token: "t" }, { requester: "box", now }), true);
  const healthyHome = { holder: "home", expires_at: now + TTL_MS, status: "ok", token: "abc" };
  assert.equal(canAcquire(healthyHome, { requester: "box", now, token: "nope" }), false);
  assert.equal(canAcquire(healthyHome, { requester: "box", now }), false);
  const healthyBox = { holder: "box", expires_at: now + TTL_MS, status: "ok", token: "xyz" };
  assert.equal(canAcquire(healthyBox, { requester: "home", now }), true);
  assert.equal(canAcquire(healthyBox, { requester: "box", now, token: "xyz" }), true);
  assert.equal(canAcquire({ holder: "home", expires_at: now + TTL_MS, status: "qr", token: "t" }, { requester: "box", now }), true);
  assert.equal(canAcquire({ holder: "home", expires_at: now + TTL_MS, status: "disconnected", token: "t" }, { requester: "box", now }), true);
  assert.equal(canAcquire({ holder: "box", expires_at: now + TTL_MS, status: "yielded", token: "t" }, { requester: "home", now }), true);
  assert.equal(canAcquire(healthyHome, { requester: "other", now }), false);
  assert.equal(leaseIsExpired(healthyHome, now), false);
  assert.equal(leaseIsExpired(healthyHome, now + TTL_MS + 1), true);
  ok("pure canAcquire / expiry rules");
}

{
  const cur = sanitizeCursor({
    seen: ["a", "a", "b", "", "x".repeat(200)],
    bubbles: { wid1: "mid1", bad: "y".repeat(200), "": "z" },
    body: "should-not-keep",
    phone: "123",
  });
  assert.deepEqual(cur.seen, ["a", "b"]);
  assert.deepEqual(cur.bubbles, { wid1: "mid1" });
  assert.equal("body" in cur, false);
  assert.equal("phone" in cur, false);
  ok("sanitizeCursor keeps only seen and bubbles");
}

// --- HTTP + SQLite CAS ---
{
  const db = freshDb();
  const deny = await getLease(db, "wrong-key");
  assert.equal(deny.status, 401);
  assert.equal(deny.data.error, "未授權");
  const missing = await getLease(db, null);
  assert.equal(missing.status, 401);
  const empty = await getLease(db);
  assert.equal(empty.status, 200);
  assert.equal(empty.data.holder, "");
  assert.equal(empty.data.expired, true);
  assert.equal(empty.data.held, false);
  ok("GET requires writer key and is read-only for empty lease");
}

{
  const db = freshDb();
  const home = await postLease(db, { action: "acquire", node: "home" });
  assert.equal(home.status, 200);
  assert.equal(home.data.ok, true);
  assert.equal(home.data.holder, "home");
  assert.equal(home.data.status, "ok");
  assert.equal(typeof home.data.token, "string");
  assert.ok(home.data.token.length > 8);
  assert.ok(home.data.expires_at > Date.now());
  ok("acquire when empty");
}

{
  const db = freshDb();
  const first = await postLease(db, { action: "acquire", node: "home" });
  const second = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.equal(second.data.ok, false);
  assert.equal(second.data.holder, "home");
  ok("two-node CAS: second acquire fails while healthy");
}

{
  const db = freshDb();
  await postLease(db, { action: "acquire", node: "home" });
  const steal = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(steal.status, 409);
  assert.equal(steal.data.holder, "home");
  ok("box cannot steal fresh home lease");
}

{
  const db = freshDb();
  const box = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(box.status, 200);
  const take = await postLease(db, { action: "acquire", node: "home" });
  assert.equal(take.status, 200);
  assert.equal(take.data.holder, "home");
  assert.notEqual(take.data.token, box.data.token);
  const stale = await postLease(db, { action: "renew", node: "box", token: box.data.token });
  assert.equal(stale.status, 409);
  ok("home can take back from box");
}

{
  const db = freshDb();
  const home = await postLease(db, { action: "acquire", node: "home" });
  const marked = await postLease(db, {
    action: "mark",
    node: "home",
    token: home.data.token,
    status: "qr",
    reason: "qr",
  });
  assert.equal(marked.status, 200);
  assert.equal(marked.data.status, "qr");
  assert.equal(marked.data.holder, "");
  const box = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(box.status, 200);
  assert.equal(box.data.holder, "box");
  ok("after mark qr, the other node can acquire immediately");
}

{
  const db = freshDb();
  const home = await postLease(db, { action: "acquire", node: "home" });
  await postLease(db, { action: "mark", node: "home", token: home.data.token, status: "disconnected" });
  const box = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(box.status, 200);
  assert.equal(box.data.holder, "box");
  ok("after mark disconnected, the other node can acquire immediately");
}

{
  const db = freshDb();
  const home = await postLease(db, { action: "acquire", node: "home" });
  const bad = await postLease(db, { action: "renew", node: "home", token: "not-the-token" });
  assert.equal(bad.status, 409);
  const good = await postLease(db, { action: "renew", node: "home", token: home.data.token });
  assert.equal(good.status, 200);
  assert.equal(good.data.holder, "home");
  assert.ok(good.data.expires_at >= home.data.expires_at);
  ok("renew rejected with bad token, accepted with valid token");
}

{
  const db = freshDb();
  const cursor = { seen: ["mid-aaa", "mid-bbb"], bubbles: { "wa-id-1": "mid-aaa" }, body: "secret-text" };
  const home = await postLease(db, { action: "acquire", node: "home" });
  const renewed = await postLease(db, {
    action: "renew",
    node: "home",
    token: home.data.token,
    cursor,
  });
  assert.equal(renewed.status, 200);
  const status = await getLease(db);
  assert.deepEqual(status.data.cursor.seen, ["mid-aaa", "mid-bbb"]);
  assert.deepEqual(status.data.cursor.bubbles, { "wa-id-1": "mid-aaa" });
  assert.equal("body" in (status.data.cursor), false);
  assert.equal(status.data.token, undefined);
  ok("cursor round-trip on renew; GET hides token and bodies");
}

{
  const db = freshDb();
  const home = await postLease(db, { action: "acquire", node: "home" });
  await postLease(db, { action: "yield", node: "home", token: home.data.token, reason: "hand back" });
  const box = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(box.status, 200);
  assert.equal(box.data.holder, "box");
  ok("yield releases so the other node can acquire immediately");
}

{
  const db = freshDb();
  const expiredAt = Date.now() - 1000;
  // Seed an expired healthy-looking home lease, then box should acquire.
  await postLease(db, { action: "acquire", node: "home" });
  db.prepare("UPDATE wa_reader_lease SET expires_at = ? WHERE id = 'escort'").run(expiredAt);
  const box = await postLease(db, { action: "acquire", node: "box" });
  assert.equal(box.status, 200);
  assert.equal(box.data.holder, "box");
  ok("acquire when expired");
}

{
  const status = formatStatus(null, Date.now());
  assert.equal(status.expired, true);
  assert.equal(status.held, false);
  assert.equal(status.preferred, "home");
  ok("formatStatus for missing row");
}

console.log(`\n${passed} passed`);
