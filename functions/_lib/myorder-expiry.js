/**
 * MyOrder flight auto-expiry.
 * Done still removes immediately (handled elsewhere).
 * Arrivals whose STA (`time`) or same-day official ATA is 22:00–23:59 HKT
 * stay until Done, including after Hong Kong midnight and after ATA+24h.
 * That is the board rule: those arrivals are removed only by Done.
 * Other flights expire 24 hours after official ATA/ATD (HKIA At gate / Dep).
 * With no official actual, keep Hong Kong today and tomorrow.
 * A writer order received today for yesterday's flight (delayed arrival) stays.
 * A yesterday order outside that late-arrival window, with no receipt today, drops.
 * An early-morning clock such as 00:13 is outside the window.
 * Dates after tomorrow still wait until HK today >= scheduled ymd+2.
 * Never treat MyOrder `time` as ATA/ATD for the 24h clock. `time` is the
 * STA/STD the board already uses for the 22:00–23:59 arrival exemption.
 */

const EXPIRE_AFTER_MS = 24 * 60 * 60 * 1000;

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function hkYmdAt(ms) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const p = {};
  for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p.year + "-" + p.month + "-" + p.day;
}

export function shiftYmd(ymd, days) {
  if (!ymd) return "";
  const d = new Date(ymd + "T12:00:00+08:00");
  d.setTime(d.getTime() + (days || 0) * 86400000);
  return hkYmdAt(d.getTime());
}

export function normDir(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "A" || s === "ARR" || s === "ARRIVAL") return "A";
  if (s === "D" || s === "DEP" || s === "DEPARTURE") return "D";
  return "";
}

function normFlight(raw) {
  return String(raw || "").replace(/\s+/g, "").toUpperCase();
}

export function flightKey(raw) {
  const f = normFlight(raw);
  const m = f.match(/^([A-Z]{2,3}|[A-Z0-9]{2,3})(\d{1,4})([A-Z]?)$/);
  if (!m) return f;
  return m[1] + (m[2].replace(/^0+/, "") || "0") + (m[3] || "");
}

export function flightKeyBase(raw) {
  return flightKey(raw).replace(/D$/i, "");
}

export function normTime(raw) {
  const s = String(raw || "").trim();
  let m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const h = Number(m[1]), min = Number(m[2]);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return pad2(h) + ":" + pad2(min);
  }
  m = s.match(/^(\d{3,4})$/);
  if (m) {
    const t = m[1].padStart(4, "0");
    const h = Number(t.slice(0, 2)), min = Number(t.slice(2));
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return pad2(h) + ":" + pad2(min);
  }
  return "";
}

export function officialActualMs(feedYmd, ataHhmm) {
  const tm = normTime(ataHhmm);
  if (!feedYmd || !tm) return null;
  const at = new Date(feedYmd + "T" + tm + ":00+08:00");
  return Number.isFinite(at.getTime()) ? at.getTime() : null;
}

export function buildOfficialActualIndex(feeds) {
  const index = new Map();
  for (const feed of feeds || []) {
    const feedYmd = String((feed && feed.ymd) || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(feedYmd)) continue;
    for (const row of (feed && feed.rows) || []) {
      if (!row) continue;
      const ata = normTime(row.ata);
      if (!ata) continue;
      const fl = flightKey(row.flight);
      const dir = normDir(row.dir);
      if (!fl) continue;
      const rec = { ata, feedYmd, flight: fl, dir };
      const keys = [fl + "|" + dir + "|" + feedYmd, flightKeyBase(fl) + "|" + dir + "|" + feedYmd];
      for (const k of keys) {
        const prev = index.get(k);
        if (!prev) {
          index.set(k, rec);
          continue;
        }
        // Prefer a row whose flight key matches the map key's flight form;
        // otherwise keep the first official actual on that feed day.
        if (prev.flight !== fl && rec.flight === fl) index.set(k, rec);
      }
    }
  }
  return index;
}

function uniqueOfficial(found) {
  const seen = new Set();
  const out = [];
  for (const rec of found) {
    const k = rec.flight + "|" + rec.dir + "|" + rec.feedYmd + "|" + rec.ata;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(rec);
  }
  return out;
}

export function lookupOfficialActual(index, flight, schedYmd, dir) {
  if (!index || !schedYmd) return null;
  const fl = flightKey(flight);
  const base = flightKeyBase(fl);
  if (!fl || !base) return null;
  const d = normDir(dir);
  const dirs = d ? [d] : ["A", "D"];
  const found = [];
  // Same scheduled day, plus the next day for midnight delays (CX702D).
  // Do not use the previous day's same flight number: that is a different
  // occurrence and would expire today's MyOrder after yesterday's ATA/ATD+24h
  // (e.g. daily CX752 / CX710).
  for (const delta of [0, 1]) {
    const feedYmd = shiftYmd(schedYmd, delta);
    for (const wantDir of dirs) {
      for (const wantFl of [fl, base, base + "D"]) {
        const rec = index.get(wantFl + "|" + wantDir + "|" + feedYmd)
          || index.get(flightKeyBase(wantFl) + "|" + wantDir + "|" + feedYmd);
        if (rec && rec.ata) found.push(rec);
      }
    }
  }
  const uniq = uniqueOfficial(found);
  if (!uniq.length) return null;
  if (!d && new Set(uniq.map((x) => x.dir).filter(Boolean)).size > 1) return null;
  const rankFeed = (feedYmd) => {
    if (feedYmd === schedYmd) return 0;
    if (feedYmd === shiftYmd(schedYmd, 1)) return 1;
    if (feedYmd === shiftYmd(schedYmd, -1)) return 2;
    return 3;
  };
  uniq.sort((a, b) => {
    const ra = rankFeed(a.feedYmd), rb = rankFeed(b.feedYmd);
    if (ra !== rb) return ra - rb;
    const ea = a.flight === fl || a.flight === base + "D" ? 0 : 1;
    const eb = b.flight === fl || b.flight === base + "D" ? 0 : 1;
    if (ea !== eb) return ea - eb;
    return (a.ata || "") < (b.ata || "") ? -1 : (a.ata || "") > (b.ata || "") ? 1 : 0;
  });
  return uniq[0];
}

export function orderedAtIsHkDay(orderedAt, todayYmd) {
  const t = Date.parse(orderedAt || "");
  if (!Number.isFinite(t) || !todayYmd) return false;
  return hkYmdAt(t) === todayYmd;
}

/** 22:00–23:59 inclusive. 21:59 and 00:00 are outside the board's late window. */
export function isLateEveningClock(timeStr) {
  const tm = normTime(timeStr);
  if (!tm) return false;
  const h = Number(tm.slice(0, 2));
  const m = Number(tm.slice(3, 5));
  const mins = h * 60 + m;
  return mins >= 22 * 60 && mins <= 23 * 60 + 59;
}

/**
 * Board rule: an arrival stays until Done when its STA, or its own day's
 * official ATA, is 22:00–23:59 HKT. `time` is that STA. A next-day ATA on
 * the same flight number is a different occurrence and does not qualify.
 */
export function isLateEveningArrival(flightRec, official) {
  if (normDir(flightRec && flightRec.dir) !== "A") return false;
  if (isLateEveningClock(flightRec && flightRec.time)) return true;
  if (!official || !official.ata) return false;
  const ymd = String((flightRec && (flightRec.ymd || flightRec.date)) || "");
  if (ymd && official.feedYmd && official.feedYmd !== ymd) return false;
  return isLateEveningClock(official.ata);
}

/**
 * official: { ata, feedYmd } | null
 * todayYmd: Hong Kong calendar date at nowMs
 * flightRec.ordered_at: writer receipt ISO, when a WhatsApp order included this flight today
 * flightRec.time: STA/STD. Used only for the 22:00–23:59 arrival exemption, not as ATA.
 */
export function shouldExpireMyOrderFlight(flightRec, official, nowMs, todayYmd) {
  if (isLateEveningArrival(flightRec, official)) return false;
  const ymd = String((flightRec && (flightRec.ymd || flightRec.date)) || "");
  if (official && official.ata && official.feedYmd) {
    const at = officialActualMs(official.feedYmd, official.ata);
    if (at != null) return nowMs >= at + EXPIRE_AFTER_MS;
  }
  if (!ymd || !todayYmd) return false;
  if (ymd === todayYmd || ymd === shiftYmd(todayYmd, 1)) return false;
  if (ymd === shiftYmd(todayYmd, -1) && orderedAtIsHkDay(flightRec && flightRec.ordered_at, todayYmd)) return false;
  if (ymd < todayYmd) return true;
  return todayYmd >= shiftYmd(ymd, 2);
}

export function pruneExpiredFlights(flights, ymd, officialIndex, nowMs, todayYmd) {
  return (flights || []).filter((f) => {
    if (!f) return false;
    const official = lookupOfficialActual(officialIndex, f.flight, ymd, f.dir);
    return !shouldExpireMyOrderFlight({ ...f, ymd }, official, nowMs, todayYmd);
  });
}

export function shouldDeleteEmptyOrderRow(ymd, flights, misc, todayYmd) {
  if (!ymd || !todayYmd || ymd >= todayYmd) return false;
  if ((flights || []).length) return false;
  if ((misc || []).length) return false;
  return true;
}

export { EXPIRE_AFTER_MS };
