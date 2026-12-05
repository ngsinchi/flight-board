import { APP_VER } from "../_lib/app-ver.js";
import { MAINTENANCE_MODE } from "../_lib/maintenance.js";

export async function onRequestGet() {
  return new Response(JSON.stringify({ ok: true, app: APP_VER, maintenance: MAINTENANCE_MODE }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
    },
  });
}

export async function onRequest(context) {
  if (context.request.method !== "GET" && context.request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Allow: "GET, HEAD",
      },
    });
  }
  return onRequestGet();
}
