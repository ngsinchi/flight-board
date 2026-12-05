import { getSession, json } from "../_lib/auth.js";
import {
  MAINTENANCE_MODE,
  isMaintenanceBypass,
  maintenanceBody,
} from "../_lib/maintenance.js";

function pathnameOf(context) {
  return new URL(context.request.url).pathname;
}

function pathEnds(path, suffix) {
  return path === suffix || path.endsWith(suffix);
}

function isOpenPath(path) {
  return (
    pathEnds(path, "/api/app-ver") || pathEnds(path, "/app-ver") ||
    pathEnds(path, "/api/auth/login") || pathEnds(path, "/auth/login") ||
    pathEnds(path, "/api/auth/logout") || pathEnds(path, "/auth/logout")
  );
}

function isExcelFeedPath(path) {
  return path === "/api/excel" || path.endsWith("/api/excel");
}

function isWriterPath(path) {
  return (
    pathEnds(path, "/api/myorder") || pathEnds(path, "/api/done") ||
    pathEnds(path, "/api/wa-lease") || pathEnds(path, "/api/ld-plan")
  );
}

function hasWriterKeyHeader(request) {
  const header = request.headers.get("X-MyOrder-Key") || "";
  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  return !!(header || bearer);
}

function isLegacyPublicPath(path) {
  return (
    pathEnds(path, "/api/auth/login") || pathEnds(path, "/auth/login") ||
    pathEnds(path, "/api/auth/logout") || pathEnds(path, "/auth/logout") ||
    pathEnds(path, "/api/app-ver") || pathEnds(path, "/app-ver") ||
    isExcelFeedPath(path) ||
    pathEnds(path, "/api/myorder") ||
    pathEnds(path, "/api/done") ||
    pathEnds(path, "/api/wa-lease") ||
    pathEnds(path, "/api/ld-plan")
  );
}

export async function onRequest(context) {
  const path = pathnameOf(context);

  if (isOpenPath(path) || isExcelFeedPath(path)) {
    return context.next();
  }

  if (MAINTENANCE_MODE) {
    // Jack write-key traffic keeps its own auth; do not change those rules.
    if (isWriterPath(path) && hasWriterKeyHeader(context.request)) {
      return context.next();
    }
    const sess = await getSession(context.env, context.request);
    if (!sess || !isMaintenanceBypass(sess.staff_id)) {
      return json(maintenanceBody(), 403);
    }
    context.data = context.data || {};
    context.data.sess = sess;
    return context.next();
  }

  if (isLegacyPublicPath(path)) {
    return context.next();
  }
  const sess = await getSession(context.env, context.request);
  if (!sess) return json({ error: "未登入" }, 401);
  context.data = context.data || {};
  context.data.sess = sess;
  return context.next();
}
