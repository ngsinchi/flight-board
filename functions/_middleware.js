// Keep in sync with APP_VER in index.html.
// Default "/" (and stale ?app=) must land on a new path /b/<ver>
// so iPhone cache that ignores ?app= cannot keep serving the old board.
import { APP_VER } from "./_lib/app-ver.js";

function boardPath() {
  return "/b/" + APP_VER;
}

function redirectToBoard(url) {
  const next = new URL(boardPath(), url);
  url.searchParams.forEach((v, k) => {
    if (k !== "app" && k !== "t" && k !== "v") next.searchParams.set(k, v);
  });
  return new Response(null, {
    status: 302,
    headers: {
      Location: next.pathname + next.search,
      "Cache-Control": "no-cache, no-store, must-revalidate",
    },
  });
}

async function serveBoard(context, url, req) {
  const assets = context.env && context.env.ASSETS;
  if (!assets || !assets.fetch) {
    return new Response("Board assets unavailable", { status: 500 });
  }
  let res = await assets.fetch(new Request(new URL("/index.html", url).toString(), req));
  let hops = 0;
  while (res.status >= 300 && res.status < 400 && hops < 4) {
    const loc = res.headers.get("Location");
    if (!loc) break;
    const next = new URL(loc, url);
    if (next.pathname === boardPath() || next.pathname.startsWith("/b/")) break;
    res = await assets.fetch(new Request(next.toString(), req));
    hops += 1;
  }
  const headers = new Headers(res.headers);
  headers.delete("Location");
  headers.set("Cache-Control", "no-cache, no-store, must-revalidate");
  return new Response(res.body, {
    status: res.status >= 400 ? res.status : 200,
    headers,
  });
}

function isStaticAsset(pathname) {
  return /\.(js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|json|txt|woff2?|ttf)$/i.test(pathname || "");
}

export async function onRequest(context) {
  const req = context.request;
  if (req.method !== "GET" && req.method !== "HEAD") return context.next();
  const url = new URL(req.url);
  if (isStaticAsset(url.pathname)) return context.next();
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const dest = boardPath();

  if (path === dest) return serveBoard(context, url, req);

  if (path === "/" || path === "/index.html" || path.startsWith("/b/")) {
    return redirectToBoard(url);
  }
  return context.next();
}
