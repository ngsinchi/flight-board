import { buildBoardSnapshot, HKIA_BATCH_FRESH_MS, loadHkiaBatchCache, saveHkiaBatchCache } from "../_lib/board-snapshot.js";

export async function onRequest(context) {
  const incoming = new URL(context.request.url);
  const dates = String(incoming.searchParams.get("dates") || "")
    .split(",")
    .map(s => s.trim())
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (!dates.length) {
    return new Response(JSON.stringify({ error: "bad dates" }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    });
  }
  const headers = {
    Accept: "application/json",
    "User-Agent": context.request.headers.get("User-Agent") || "Mozilla/5.0",
    Referer: "https://www.hongkongairport.com/en/flights/arrivals/passenger.page"
  };
  const db = context.env && context.env.DB;
  const cached = db ? await loadHkiaBatchCache(db, dates) : null;
  const usable = !!(cached && cached.items && cached.items.length);
  const stale = !usable || (Date.now() - Number(cached.fetched_at || 0) > HKIA_BATCH_FRESH_MS);

  if (usable) {
    if (stale && typeof context.waitUntil === "function") {
      context.waitUntil(refreshAndStore(db, dates, headers).catch(() => {}));
    }
    return batchResponse(cached.items, stale ? "stale" : "fresh");
  }

  const items = await fetchHkiaBatch(dates, headers);
  if (!items.length) {
    return new Response(JSON.stringify({ error: "hkia failed", items: [] }), {
      status: 502,
      headers: { "Content-Type": "application/json" }
    });
  }
  if (db && typeof context.waitUntil === "function") {
    context.waitUntil(storeAndRebuild(db, dates, items).catch(() => {}));
  } else if (db) {
    await storeAndRebuild(db, dates, items).catch(() => {});
  }
  return batchResponse(items, "built");
}

function batchResponse(items, cacheTag) {
  return new Response(JSON.stringify({ items }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, s-maxage=20, max-age=10",
      "X-Hkia-Cache": cacheTag
    }
  });
}

async function refreshAndStore(db, dates, headers) {
  const items = await fetchHkiaBatch(dates, headers);
  if (!items.length) return;
  await storeAndRebuild(db, dates, items);
}

async function storeAndRebuild(db, dates, items) {
  await saveHkiaBatchCache(db, dates, items);
  await buildBoardSnapshot(db).catch(() => {});
}

async function fetchHkiaBatch(dates, headers) {
  const jobs = [];
  for (const date of dates) {
    for (const arrival of [true, false]) {
      for (const cargo of [false, true]) {
        jobs.push(fetchHkia(date, arrival, cargo, headers));
      }
    }
  }
  const settled = await Promise.all(jobs);
  return settled.filter(Boolean);
}

async function fetchHkia(date, arrival, cargo, headers) {
  const upstream = new URL("https://www.hongkongairport.com/flightinfo-rest/rest/flights");
  upstream.searchParams.set("date", date);
  upstream.searchParams.set("arrival", arrival ? "true" : "false");
  upstream.searchParams.set("cargo", cargo ? "true" : "false");
  upstream.searchParams.set("lang", "en");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(upstream.toString(), { headers, signal: ctrl.signal });
    if (!res.ok) return null;
    const blocks = await res.json();
    return { date, arrival, cargo, blocks };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export { fetchHkiaBatch };
