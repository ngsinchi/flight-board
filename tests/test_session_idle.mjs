#!/usr/bin/env node
/**
 * Session idle-timeout tests against in-memory SQLite. Does not touch production D1.
 */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COOKIE,
  IDLE_AGE,
  createSession,
  ensureSessionSchema,
  getSession,
  isIdleExpired,
  resetSessionSchemaCache,
  touchSession,
} from "../functions/_lib/auth.js";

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

function reqWith(token) {
  return new Request("https://example.com/", {
    headers: { Cookie: `${COOKIE}=${token}` },
  });
}

function fresh(opts = {}) {
  resetSessionSchemaCache();
  const raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE users (
    staff_id TEXT PRIMARY KEY,
    password_hash TEXT,
    is_admin INTEGER
  );
  CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    staff_id TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );`);
  raw.prepare("INSERT INTO users (staff_id, password_hash, is_admin) VALUES (?, ?, ?)").run("1000741", "x", 1);
  const env = { DB: d1FromSqlite(raw), raw };
  return { raw, env };
}

async function main() {
  const now = Date.now();
  assert.equal(isIdleExpired(new Date(now - 119 * 60 * 1000).toISOString(), now), false);
  assert.equal(isIdleExpired(new Date(now - 120 * 60 * 1000).toISOString(), now), true);
  assert.equal(isIdleExpired("", now), true);
  assert.equal(IDLE_AGE, 120 * 60);
  ok("isIdleExpired boundaries");

  let { raw, env } = fresh();
  const created = await createSession(env, "1000741", false);
  const sess = await getSession(env, reqWith(created.token));
  assert.equal(sess.staff_id, "1000741");
  assert.ok(sess.last_active_at);

  assert.match(created.cookie, /Max-Age=43200/, "Safari needs Max-Age so fetch Set-Cookie is stored");
  assert.match(created.cookie, /Expires=/i);
  assert.doesNotMatch(created.cookie, /Max-Age=604800/, "must not issue a 7-day cookie");
  assert.match(created.cookie, /HttpOnly/);
  assert.match(created.cookie, /Secure/);

  ok("createSession is valid immediately");

  raw.prepare("UPDATE sessions SET last_active_at = ? WHERE token = ?")
    .run(new Date(Date.now() - 121 * 60 * 1000).toISOString(), created.token);
  const expired = await getSession(env, reqWith(created.token));
  assert.equal(expired, null);
  const gone = raw.prepare("SELECT token FROM sessions WHERE token = ?").get(created.token);
  assert.equal(gone, undefined);
  ok("idle session is rejected and deleted");

  ({ raw, env } = fresh());
  const s2 = await createSession(env, "1000741", true);
  raw.prepare("UPDATE sessions SET last_active_at = ? WHERE token = ?")
    .run(new Date(Date.now() - 90 * 60 * 1000).toISOString(), s2.token);
  assert.ok(await getSession(env, reqWith(s2.token)));
  await touchSession(env, s2.token);
  const touched = raw.prepare("SELECT last_active_at FROM sessions WHERE token = ?").get(s2.token);
  const ageMs = Date.now() - Date.parse(touched.last_active_at);
  assert.ok(ageMs < 5000, "touch should refresh last_active_at");

  assert.match(s2.cookie, /Max-Age=43200/, "persist/stay still must not be a 7-day cookie");
  assert.doesNotMatch(s2.cookie, /Max-Age=604800/);

  ok("touchSession refreshes activity");

  ({ raw, env } = fresh());
  const future = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  raw.prepare("INSERT INTO sessions (token, staff_id, expires_at) VALUES (?, ?, ?)")
    .run("oldtok", "1000741", future);
  await ensureSessionSchema(env);
  const backfilled = raw.prepare("SELECT last_active_at FROM sessions WHERE token = ?").get("oldtok");
  assert.ok(backfilled.last_active_at);
  const oldSess = await getSession(env, reqWith("oldtok"));
  assert.equal(oldSess.staff_id, "1000741");
  ok("old sessions are backfilled and still accepted");


  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const loginSrc = readFileSync(join(root, "functions/api/auth/login.js"), "utf8");
  const meSrc = readFileSync(join(root, "functions/api/auth/me.js"), "utf8");
  const authSrc = readFileSync(join(root, "functions/_lib/auth.js"), "utf8");
  assert.equal(loginSrc.includes("body.stay"), false, "login must ignore stay/persist");
  assert.match(meSrc, /sessionCookie\(sess\.token\)/);
  assert.match(authSrc, /COOKIE_MAX_AGE = 12 \* 60 \* 60/);
  assert.match(authSrc, /Max-Age=\$\{age\}/);
  ok("login and /me issue a 12h cookie Safari will store, not a 7-day cookie");

  console.log(passed + " passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
