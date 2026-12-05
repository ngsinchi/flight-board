import { json } from "../_lib/auth.js";
import { serveBoardSnapshot } from "../_lib/board-snapshot.js";

export async function onRequestGet(context) {
  const db = context.env && context.env.DB;
  const waitUntil = context.waitUntil ? (p) => context.waitUntil(p) : null;
  const body = await serveBoardSnapshot(db, { waitUntil, now: new Date() });
  return json(body, 200, {
    "Cache-Control": "private, no-store, must-revalidate",
  });
}

export async function onRequest(context) {
  if (context.request.method !== "GET" && context.request.method !== "HEAD") {
    return json({ error: "Method Not Allowed" }, 405, { Allow: "GET, HEAD" });
  }
  return onRequestGet(context);
}
