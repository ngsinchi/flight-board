import { buildTimesCsv, excelFvGap, excelRequestPlan } from "../_lib/flight-times.js";
import { attachActionTimes } from "../_lib/action-times.js";
import { buildBoardSnapshot } from "../_lib/board-snapshot.js";

async function loadActionJobs(db) {
  if (!db) return [];
  try {
    const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const res = await db.prepare(
      `SELECT action, body, flights, status, created_at, updated_at
       FROM escort_done_jobs
       WHERE status IN ('sent', 'error') AND (created_at >= ? OR updated_at >= ?)
       LIMIT 2000`
    ).bind(since, since).all();
    return res.results || [];
  } catch {
    return [];
  }
}

async function loadLdPlanStands(db, dates) {
  if (!db) return [];
  const out = [];
  for (const ymd of dates || []) {
    if (!ymd) continue;
    try {
      const res = await db.prepare(
        "SELECT ymd, flight, dir, st FROM ld_plans WHERE ymd = ? AND st IS NOT NULL AND TRIM(st) != ''"
      ).bind(ymd).all();
      out.push(...(res.results || []));
    } catch {
      try {
        const res = await db.prepare(
          "SELECT flight, dir, st FROM ld_plans WHERE ymd = ? AND st IS NOT NULL AND TRIM(st) != ''"
        ).bind(ymd).all();
        out.push(...(res.results || []).map((r) => ({ ...r, ymd })));
      } catch {
        // ignore a missing table or a single-day query failure
      }
    }
  }
  return out;
}

async function withActionTimes(csv, db, dates) {
  const jobs = await loadActionJobs(db);
  const plans = await loadLdPlanStands(db, dates);
  const todayYmd = (dates && dates[0]) || "";
  return attachActionTimes(csv || "", jobs, todayYmd, plans, dates);
}

function unauthorized() {
  return new Response("Unauthorized\n", {
    status: 401,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function badDate() {
  return new Response("Bad date\n", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export function excelCacheUsable(csv) {
  const header = String(csv || "").replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] || "";
  return header.split(",").includes("ymd");
}

export function excelCacheHeaders(plan, now) {
  const headers = { "X-Excel-Dates": (plan.dates || []).join(",") };
  const gap = excelFvGap(plan.dates, now);
  if (gap) headers["X-Excel-Source-Gap"] = gap;
  return headers;
}

function csvResponse(csv, extra = {}) {
  const headers = {
    "Content-Type": "text/csv; charset=utf-8",
    "Cache-Control": "public, max-age=30, s-maxage=30",
    "Access-Control-Allow-Origin": "*",
    ...extra
  };
  return new Response(csv, { status: 200, headers });
}

async function ensureSchema(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS excel_feed (
      ymd TEXT PRIMARY KEY,
      csv TEXT NOT NULL,
      built_at INTEGER NOT NULL
    )`
  ).run();
}

async function loadFeed(db, ymd) {
  try {
    return await db.prepare("SELECT csv, built_at FROM excel_feed WHERE ymd = ?").bind(ymd).first();
  } catch {
    await ensureSchema(db);
    return await db.prepare("SELECT csv, built_at FROM excel_feed WHERE ymd = ?").bind(ymd).first();
  }
}

async function saveFeed(db, ymd, csv) {
  await ensureSchema(db);
  await db.prepare(
    "INSERT INTO excel_feed (ymd, csv, built_at) VALUES (?, ?, ?) ON CONFLICT(ymd) DO UPDATE SET csv = excluded.csv, built_at = excluded.built_at"
  ).bind(ymd, csv, Date.now()).run();
}

async function refresh(db, cacheKey, prevCsv, opts) {
  const csv = await buildTimesCsv(prevCsv || "", opts);
  await saveFeed(db, cacheKey, csv);
  return csv;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (context.request.method !== "GET" && context.request.method !== "HEAD") {
    return new Response("Method Not Allowed\n", { status: 405 });
  }
  const key = url.searchParams.get("key") || "";
  const expected = context.env.EXCEL_FEED_KEY || "";
  if (!expected || key !== expected) return unauthorized();

  const now = new Date();
  const plan = excelRequestPlan(url, now);
  if (plan.error) return badDate();
  const extra = excelCacheHeaders(plan, now);
  const db = context.env.DB;
  const buildOpts = { db, now, dates: plan.dates };
  const force = url.searchParams.get("refresh") === "1";
  const existing = db ? await loadFeed(db, plan.cacheKey) : null;
  const staleMs = 2 * 60 * 1000;
  const usable = !!(existing && existing.csv && excelCacheUsable(existing.csv));
  const stale = !usable || (Date.now() - Number(existing.built_at || 0) > staleMs);

  if (usable && !force) {
    if (stale && context.waitUntil && db) {
      context.waitUntil(
        refresh(db, plan.cacheKey, existing.csv, buildOpts)
          .then(() => buildBoardSnapshot(db))
          .catch(() => {})
      );
    } else if (db && context.waitUntil) {
      context.waitUntil(buildBoardSnapshot(db).catch(() => {}));
    }
    const csv = await withActionTimes(existing.csv, db, plan.dates);
    return csvResponse(csv, { "X-Excel-Cache": stale ? "stale" : "fresh", ...extra });
  }

  if (!db) {
    const csv = await withActionTimes(await buildTimesCsv("", buildOpts), db, plan.dates);
    return csvResponse(csv, { "X-Excel-Cache": "miss", ...extra });
  }

  const built = await refresh(db, plan.cacheKey, (existing && existing.csv) || "", buildOpts);
  const csv = await withActionTimes(built, db, plan.dates);
  if (context.waitUntil) context.waitUntil(buildBoardSnapshot(db).catch(() => {}));
  return csvResponse(csv, { "X-Excel-Cache": "built", ...extra });
}
