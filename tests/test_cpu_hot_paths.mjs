#!/usr/bin/env node
/**
 * Hot API paths must not repeat the heavy work, and the visible result stays
 * the same: late-evening arrivals stay until Done, FlightView stands stay the
 * cached ST, the Jack lease cursor round-trips, and the Excel action column
 * still updates when a job changes.
 */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { feedYmd } from "../functions/_lib/flight-times.js";
import { shiftYmd } from "../functions/_lib/myorder-expiry.js";
import {
  officialFeedParseCount,
  pruneStoredOrders,
  resetOfficialFeedCache,
} from "../functions/api/myorder.js";
import {
  getCursorSanitizeCount,
  onRequestGet as onLeaseGet,
  onRequestPost as onLeasePost,
  resetCursorMemo,
} from "../functions/api/wa-lease.js";
import { serveFvPage } from "../functions/_lib/flight-times.js";
import { onRequestGet as onDoneGet } from "../functions/api/done.js";
import { onRequest as onExcel, resetExcelOverlayCache } from "../functions/api/excel.js";

const KEY = "test-hot-path-key";
let passed = 0;
function ok(name) {
  passed += 1;
  console.log("ok - " + name);
}

function cpuMs() {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
}

function d1From(raw, log) {
  return {
    prepare(sql) {
      const make = (bound) => ({
        async run() {
          if (log) log.push(sql);
          const info = raw.prepare(sql).run(...bound);
          return { success: true, meta: { changes: Number(info.changes || 0) } };
        },
        async first() {
          if (log) log.push(sql);
          return raw.prepare(sql).get(...bound) || null;
        },
        async all() {
          if (log) log.push(sql);
          return { results: raw.prepare(sql).all(...bound) };
        },
      });
      return { bind(...args) { return make(args); }, ...make([]) };
    },
    async batch(stmts) {
      const out = [];
      for (const stmt of stmts) out.push(await stmt.run());
      return out;
    },
  };
}

function csvFor(ymd, rows) {
  const lines = ["key,flight,dir,eta,ata,bay,ymd"];
  for (const row of rows) {
    lines.push([row.flight + row.dir, row.flight, row.dir, row.eta || "", row.ata || "", row.bay || "", ymd].join(","));
  }
  return lines.join("\n") + "\n";
}

function filler(n, ymd) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({ flight: "LH" + (1000 + i), dir: "D", eta: "11:00", ata: i % 2 ? "11:05" : "", bay: "N1" });
  }
  rows.push({ flight: "CX100", dir: "A", eta: "10:00", ata: "09:00", bay: "S1" });
  return csvFor(ymd, rows);
}

async function readJson(res) {
  return { status: res.status, data: await res.json(), text: "" };
}

// --- MyOrder: parse each excel day once, then reuse it ---
{
  resetOfficialFeedCache();
  const today = feedYmd(0);
  const yesterday = shiftYmd(today, -1);
  const tomorrow = shiftYmd(today, 1);
  const raw = new DatabaseSync(":memory:");
  raw.exec(`
    CREATE TABLE my_orders (
      staff_id TEXT NOT NULL, ymd TEXT NOT NULL, flights TEXT NOT NULL,
      misc TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (staff_id, ymd)
    );
    CREATE TABLE excel_feed (
      ymd TEXT PRIMARY KEY, csv TEXT NOT NULL, built_at INTEGER NOT NULL
    );
  `);
  const sql = [];
  const db = d1From(raw, sql);
  for (const ymd of [yesterday, today, tomorrow]) {
    raw.prepare("INSERT INTO excel_feed (ymd, csv, built_at) VALUES (?, ?, ?)").run(ymd, filler(700, ymd), 1000);
  }
  raw.prepare("INSERT INTO my_orders (staff_id, ymd, flights, misc, updated_at) VALUES (?, ?, ?, '[]', ?)").run(
    "1003333",
    yesterday,
    JSON.stringify([
      { flight: "CX100", dir: "A", time: "10:00" },
      { flight: "CX880", dir: "A", time: "22:40" },
    ]),
    "2026-12-01T00:00:00.000Z"
  );
  const opts = { staffId: "1003333", nowMs: Date.now(), todayYmd: today };
  const cold0 = cpuMs();
  await pruneStoredOrders(db, opts);
  const cold = cpuMs() - cold0;
  const afterCold = officialFeedParseCount();
  assert.equal(afterCold, 3, "one parse per stored feed day");
  const kept = JSON.parse(raw.prepare("SELECT flights FROM my_orders WHERE staff_id = ? AND ymd = ?").get("1003333", yesterday).flights);
  assert.deepEqual(kept.map((f) => f.flight), ["CX880"], "22:40 arrival stays; daytime ATA+24h drops");

  const csvSelects = () => sql.filter((s) => /^SELECT csv FROM excel_feed/.test(s)).length;
  const selectsAfterCold = csvSelects();
  const warm0 = cpuMs();
  await pruneStoredOrders(db, opts);
  const warm = cpuMs() - warm0;
  assert.equal(officialFeedParseCount(), afterCold);
  assert.equal(csvSelects(), selectsAfterCold, "memory hit must not load the csv text");
  const kept2 = JSON.parse(raw.prepare("SELECT flights FROM my_orders WHERE staff_id = ? AND ymd = ?").get("1003333", yesterday).flights);
  assert.deepEqual(kept2, kept);

  resetOfficialFeedCache();
  const again0 = cpuMs();
  await pruneStoredOrders(db, opts);
  const again = cpuMs() - again0;
  assert.equal(officialFeedParseCount(), 0, "another isolate reads the stored index, it does not reparse");
  assert.equal(csvSelects(), selectsAfterCold);
  assert.ok(sql.some((s) => /official_actual_cache/.test(s)));
  console.log(`myorder prune cpu cold=${cold.toFixed(2)}ms warm=${warm.toFixed(2)}ms stored=${again.toFixed(2)}ms`);
  assert.ok(warm < cold, "warm prune is cheaper than the parse");
  assert.ok(warm < 8, "warm prune stays under the 10ms CPU cap, got " + warm.toFixed(2));
  assert.ok(again < 8, "stored-index prune stays under the 10ms CPU cap, got " + again.toFixed(2));

  raw.prepare("UPDATE excel_feed SET csv = ?, built_at = ? WHERE ymd = ?").run(
    csvFor(yesterday, [{ flight: "CX100", dir: "A", eta: "10:00", ata: "09:30", bay: "S1" }]),
    2000,
    yesterday
  );
  resetOfficialFeedCache();
  await pruneStoredOrders(db, opts);
  assert.equal(officialFeedParseCount(), 1, "a new built_at reparses that day only");
  ok("myorder reuses the official index and keeps the late-arrival rule");
}

// --- wa-lease: sanitize a full cursor once per write, not again on read ---
{
  resetCursorMemo();
  const raw = new DatabaseSync(":memory:");
  const sql = [];
  const env = { DB: d1From(raw, sql), MYORDER_WRITE_KEY: KEY };
  const seen = Array.from({ length: 500 }, (_, i) => "m" + i + "x".repeat(40));
  const bubbles = {};
  for (let i = 0; i < 500; i++) bubbles["b" + i + "k".repeat(20)] = "v" + i + "y".repeat(20);
  const cursor = { seen, bubbles, body: "do-not-keep" };
  function post(body) {
    return onLeasePost({
      request: new Request("https://example.test/api/wa-lease", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-MyOrder-Key": KEY },
        body: JSON.stringify(body),
      }),
      env,
    });
  }
  function get() {
    return onLeaseGet({
      request: new Request("https://example.test/api/wa-lease", {
        headers: { "X-MyOrder-Key": KEY },
      }),
      env,
    });
  }
  const acquired = await (await post({ action: "acquire", node: "home" })).json();
  assert.equal(acquired.ok, true);
  const creates = () => sql.filter((s) => /CREATE TABLE/.test(s)).length;
  const created = creates();
  assert.ok(created >= 1);
  const before = getCursorSanitizeCount();
  const renewed = await (await post({
    action: "renew", node: "home", token: acquired.token, cursor,
  })).json();
  assert.equal(renewed.ok, true);
  assert.equal(renewed.cursor.seen.length, 500);
  assert.equal(Object.keys(renewed.cursor.bubbles).length, 500);
  assert.equal("body" in renewed.cursor, false);
  assert.equal(getCursorSanitizeCount() - before, 1, "renew sanitizes the incoming cursor once");
  assert.equal(creates(), created, "later renew skips CREATE TABLE");
  const marked = getCursorSanitizeCount();
  const first = await (await get()).json();
  const second = await (await get()).json();
  assert.deepEqual(first.cursor, renewed.cursor);
  assert.deepEqual(second.cursor, renewed.cursor);
  assert.equal(getCursorSanitizeCount(), marked, "GET reuses the sanitized cursor");
  ok("wa-lease does not resanitize the stored cursor");
}

// --- /api/fv: serve one cached page and refresh only that page ---
{
  const raw = new DatabaseSync(":memory:");
  const sql = [];
  const db = d1From(raw, sql);
  const ymd = "2026-11-29";
  const fetchedAt = Date.now() - 9 * 60 * 1000;
  const { refreshFvCache } = await import("../functions/_lib/flight-times.js");
  await refreshFvCache(db, { al: "CX", arrDep: "D", dateFilter: ymd }, {
    pages: [],
    respectLock: false,
    fetchPage: async () => { throw new Error("schema only"); },
  });
  function row(flight, st) {
    return { Flight: flight, ST: st, STD: "16:35", Status: "" };
  }
  const pages = {
    1: [row("CX840", "")],
    2: [row("CX380", "")],
    3: [row("CX635", "N66"), row("CX500", "S35")],
    4: [row("CX100", "W67")],
    5: [row("CX101", "N1")],
    6: [row("CX102", "N2")],
    7: [row("CX103", "N3")],
    8: [row("CX104", "S1")],
    9: [],
  };
  const ins = raw.prepare(
    `INSERT INTO fv_page_cache (ymd, airline, arr_dep, page, total_pages, rows_json, fetched_at, last_update_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const [page, rows] of Object.entries(pages)) {
    ins.run(ymd, "CX", "D", Number(page), 9, JSON.stringify(rows), fetchedAt, "13:40:00");
  }
  const seen = [];
  const background = [];
  const served = await serveFvPage(db, { airline: "CX", arrDep: "D", dateFilter: ymd, page: 3 }, {
    now: Date.now(),
    waitUntil(p) { background.push(p); },
    fetchPage: async (page) => {
      seen.push(page);
      return { rows: pages[page] || [], total_pages: 8, last_update_time: "13:50:00" };
    },
  });
  await Promise.all(background);
  assert.deepEqual(seen, [3], "a stale page refreshes itself, not the other seven");
  assert.equal(served.body.rows.find((r) => r.Flight === "CX635").ST, "N66");
  assert.equal(served.body.total_pages, 8);
  assert.equal(sql.some((s) => /SELECT page, total_pages, rows_json/.test(s)), false, "listing pages does not pull every rows_json");
  const page4Bg = [];
  const page4 = await serveFvPage(db, { airline: "CX", arrDep: "D", dateFilter: ymd, page: 4 }, {
    now: Date.now(),
    waitUntil(p) { page4Bg.push(p); },
    fetchPage: async (page) => {
      seen.push(page);
      return { rows: pages[page] || [], total_pages: 8, last_update_time: "13:50:00" };
    },
  });
  await Promise.all(page4Bg);
  assert.equal(page4.body.rows.find((r) => r.Flight === "CX100").ST, "W67");
  assert.deepEqual(seen, [3, 4], "a different page is not blocked by the other page's lock");
  await serveFvPage(db, { airline: "CX", arrDep: "D", dateFilter: ymd, page: 3 }, {
    now: Date.now(),
    waitUntil() { throw new Error("fresh page must not refresh"); },
  });
  ok("fv hot path parses one page and refreshes one page");
}

// --- /api/done: writer poll does not repeat schema or session lookup ---
{
  const raw = new DatabaseSync(":memory:");
  const sql = [];
  const env = { DB: d1From(raw, sql), MYORDER_WRITE_KEY: KEY };
  function get(query) {
    return onDoneGet({
      request: new Request("https://example.test/api/done" + query, {
        headers: { "X-MyOrder-Key": KEY },
      }),
      env,
    });
  }
  const first = await readJson(await get("?status=pending"));
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.jobs, []);
  assert.ok(sql.some((s) => /CREATE TABLE/.test(s)));
  assert.equal(sql.some((s) => /FROM sessions/.test(s)), false);
  const mark = sql.length;
  const second = await readJson(await get("?status=sending"));
  assert.equal(second.status, 200);
  const rest = sql.slice(mark).join("\n");
  assert.equal(/CREATE TABLE/.test(rest), false);
  assert.equal(/DELETE FROM escort_done_jobs/.test(rest), false);
  assert.equal(/FROM sessions/.test(rest), false);
  ok("done writer poll skips schema, retention delete, and session lookup");
}

// --- /api/excel: cache hit does not reload 2000 jobs ---
{
  resetExcelOverlayCache();
  const raw = new DatabaseSync(":memory:");
  const sql = [];
  const db = d1From(raw, sql);
  raw.exec(`
    CREATE TABLE excel_feed (ymd TEXT PRIMARY KEY, csv TEXT NOT NULL, built_at INTEGER NOT NULL);
    CREATE TABLE escort_done_jobs (
      id TEXT PRIMARY KEY, staff_id TEXT, body TEXT, flights TEXT, status TEXT,
      error TEXT, created_at TEXT, updated_at TEXT, action TEXT
    );
  `);
  const ymd = "2026-12-05";
  const base = "\uFEFFkey,flight,dir,eta,ata,bay,ymd\nCX100D,CX100,D,10:00,,N12," + ymd + "\n";
  raw.prepare("INSERT INTO excel_feed (ymd, csv, built_at) VALUES (?, ?, ?)").run(ymd, base, Date.now());
  const nowIso = new Date().toISOString();
  raw.prepare(
    "INSERT INTO escort_done_jobs (id, staff_id, body, flights, status, error, created_at, updated_at, action) VALUES (?, ?, ?, ?, 'sent', '', ?, ?, 'done')"
  ).run("job1", "1003333", "*_Lee_*：09:15", JSON.stringify([{ flight: "CX100", dir: "dep", ymd }]), nowIso, nowIso);
  const env = { DB: db, EXCEL_FEED_KEY: KEY };
  function get() {
    return onExcel({
      request: new Request("https://example.test/api/excel?key=" + KEY + "&date=" + ymd),
      env,
      waitUntil(p) { p.catch(() => {}); },
    });
  }
  const heavy = () => sql.filter((s) => /LIMIT 2000/.test(s)).length;
  const a = await get();
  assert.equal(a.status, 200);
  assert.equal(a.headers.get("X-Excel-Cache"), "fresh");
  const textA = await a.text();
  assert.match(textA, /09:15/);
  assert.equal(heavy(), 1);
  const b = await get();
  const textB = await b.text();
  assert.equal(textB, textA);
  assert.equal(heavy(), 1, "second feed read does not load the jobs");
  resetExcelOverlayCache();
  const c = await get();
  assert.equal(await c.text(), textA);
  assert.equal(heavy(), 1, "a fresh isolate reads the stored overlay");
  raw.prepare("UPDATE escort_done_jobs SET body = ?, updated_at = ? WHERE id = ?").run(
    "*_Lee_*：09:16",
    new Date(Date.now() + 1000).toISOString(),
    "job1"
  );
  const d = await get();
  const textD = await d.text();
  assert.match(textD, /09:16/);
  assert.equal(heavy(), 2, "a new job timestamp rebuilds the overlay once");
  ok("excel cache hit skips the action-time rewrite");
}

console.log(`\n${passed} passed`);
