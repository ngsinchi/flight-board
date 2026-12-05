import { parseFvBoardQuery, serveFvPage } from "../_lib/flight-times.js";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

async function proxyFv(request) {
  const incoming = new URL(request.url);
  const upstream = new URL("https://fv.menziescnac.com/data2");
  upstream.search = incoming.search;
  const headers = {
    Accept: request.headers.get("Accept") || "application/json",
    "User-Agent": request.headers.get("User-Agent") || "Mozilla/5.0",
  };
  const res = await fetch(upstream.toString(), { headers });
  const out = new Headers(res.headers);
  out.set("Cache-Control", "public, s-maxage=45, max-age=20");
  out.delete("Set-Cookie");
  return new Response(res.body, { status: res.status, headers: out });
}

export async function onRequest(context) {
  const request = context.request;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Allow: "GET, HEAD",
      },
    });
  }
  const query = parseFvBoardQuery(new URL(request.url).searchParams);
  const db = context.env && context.env.DB;
  // Unknown queries keep the live proxy. The board's own pages are served from
  // fv_page_cache so a 20s+ origin does not drop later-page stands.
  if (!query.board || !db) return proxyFv(request);
  try {
    const served = await serveFvPage(db, query, {
      waitUntil: context.waitUntil ? (p) => context.waitUntil(p) : null,
    });
    if (request.method === "HEAD") {
      return new Response(null, {
        status: served.status,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    return json(served.body, served.status);
  } catch {
    return json({ rows: [], total_pages: 1, last_update_time: "" }, 200);
  }
}
