#!/usr/bin/env node
/**
 * EV/Key claim tests against in-memory SQLite. Does not touch production D1.
 */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  evkeyText,
  ensureEvKeySchema,
  pruneExpiredClaims,
  releaseEvKeyClaims,
  mineOf,
  confirmEvKeyClaims,
} from "../functions/api/evkey.js";

const A = "1001026";
const B = "1001247";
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
  const raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    staff_id TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`);
  const future = new Date(Date.now() + 3600_000).toISOString();
  raw.prepare("INSERT INTO sessions (token, staff_id, expires_at) VALUES (?, ?, ?)").run("ta", A, future);
  raw.prepare("INSERT INTO sessions (token, staff_id, expires_at) VALUES (?, ?, ?)").run("tb", B, future);
  return { raw, db: d1FromSqlite(raw) };
}

async function main() {
  assert.equal(evkeyText("Lun", "989", "5", Date.parse("2026-11-19T03:40:00.000Z")), "*_Lun_*：11:40\nMyEV🚗989 MyKey🔑5");
  ok("evkey text");

  let { db } = fresh();
  await ensureEvKeySchema(db);
  await confirmEvKeyClaims(db, A, "989", "1");
  assert.deepEqual(await mineOf(db, A), { ev: "989", key: "1" });
  const steal = await confirmEvKeyClaims(db, B, "989", "5");
  assert.equal(steal.stolen.ev, A);
  assert.equal(steal.stolen.key, "");
  assert.deepEqual(await mineOf(db, A), { ev: "", key: "1" });
  assert.deepEqual(await mineOf(db, B), { ev: "989", key: "5" });
  ok("steal ev keeps other key");

  await confirmEvKeyClaims(db, A, "987", "5");
  assert.deepEqual(await mineOf(db, A), { ev: "987", key: "5" });
  assert.deepEqual(await mineOf(db, B), { ev: "989", key: "" });
  ok("steal key independently");

  await releaseEvKeyClaims(db, A);
  assert.deepEqual(await mineOf(db, A), { ev: "", key: "" });
  assert.deepEqual(await mineOf(db, B), { ev: "989", key: "" });
  ok("explicit release clears only that staff");

  const env2 = fresh();
  await ensureEvKeySchema(env2.db);
  await confirmEvKeyClaims(env2.db, A, "978", "3");
  env2.raw.prepare("UPDATE sessions SET expires_at = ? WHERE staff_id = ?")
    .run(new Date(Date.now() - 1000).toISOString(), A);
  await pruneExpiredClaims(env2.db);
  assert.deepEqual(await mineOf(env2.db, A), { ev: "978", key: "3" });
  ok("expired session keeps claims until another staff claims");

  console.log(passed + " passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
