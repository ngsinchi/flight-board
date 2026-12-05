const AIRLINES = ["CX","LH","LD","LX","3S","NH","C6","MS","6E","CK","MU"];
const ICAO = {CX:"CPA",LH:"DLH",LD:"AHK",LX:"SWR","3S":"BOX",NH:"ANA",C6:"MFX",MS:"MSR",CK:"CKK",MU:"CES","6E":"IGO"};
const ICAO_TO_IATA = {CPA:"CX",DLH:"LH",GEC:"LH",AHK:"LD",DHK:"LD",SWR:"LX",BOX:"3S",ANA:"NH",MFX:"C6",MSR:"MS",CKK:"CK",CES:"MU",IGO:"6E"};
const FV = "https://fv.menziescnac.com/data2";
const HKIA = "https://www.hongkongairport.com/flightinfo-rest/rest/flights";

function pad2(n) { return String(n).padStart(2, "0"); }
function hasVal(v) { return v !== null && v !== undefined && String(v).trim() !== ""; }
function fillVal(a, b) { return hasVal(a) ? a : (hasVal(b) ? b : (a || b || "")); }
function normNo(no) { return String(no || "").replace(/\s+/g, "").toUpperCase(); }

function hhmm(v) {
  if (!hasVal(v)) return "";
  const m = String(v).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? pad2(m[1]) + ":" + m[2] : "";
}

function hkClockParts(now) {
  const instant = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
  });
  const p = {};
  for (const x of fmt.formatToParts(instant)) p[x.type] = x.value;
  return p;
}

function hkNow(now) {
  const p = hkClockParts(now);
  return new Date(p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second + "+08:00");
}
function asHkDate(now) {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now;
  if (typeof now === "number" && Number.isFinite(now)) return new Date(now);
  if (typeof now === "string" && now) {
    const parsed = Date.parse(now);
    if (Number.isFinite(parsed)) return new Date(parsed);
  }
  if (now && typeof now.getTime === "function") {
    const t = now.getTime();
    if (typeof t === "number" && !Number.isNaN(t)) return now;
  }
  return hkNow();
}
function asHkTime(now) {
  if (typeof now === "number" && Number.isFinite(now)) return now;
  return asHkDate(now).getTime();
}

export function hkYmd(offset, now) {
  const d = new Date(hkNow(now).getTime());
  d.setDate(d.getDate() + (offset || 0));
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit" });
  const p = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  return p.year + "-" + p.month + "-" + p.day;
}


// Control Sheet starts the next HKT calendar day's tab at 22:00:00 inclusive.
const EXCEL_NEXT_DAY_AT = "22:00:00";
const EXCEL_DATE_PARAMS = ["ymd", "date", "day", "target", "for"];

export function excelNextDayOpen(now) {
  const p = hkClockParts(now);
  let clock = p.hour + ":" + p.minute + ":" + p.second;
  if (p.hour === "24") clock = "00:00:00";
  return clock >= EXCEL_NEXT_DAY_AT;
}

export function parseExcelYmd(raw, now) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const low = s.toLowerCase();
  if (low === "today") return hkYmd(0, now);
  if (low === "tomorrow") return hkYmd(1, now);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return s;
}

export function excelFeedDates(now, query) {
  const instant = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  if (query) {
    const ymd = parseExcelYmd(query, instant);
    if (!ymd) return null;
    return [ymd];
  }
  const today = hkYmd(0, instant);
  if (!excelNextDayOpen(instant)) return [today];
  return [today, hkYmd(1, instant)];
}

export function excelRequestPlan(url, now) {
  const instant = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  let raw = "";
  if (url && url.searchParams) {
    for (const name of EXCEL_DATE_PARAMS) {
      const v = url.searchParams.get(name);
      if (v && String(v).trim()) { raw = String(v).trim(); break; }
    }
  }
  if (raw) {
    const ymd = parseExcelYmd(raw, instant);
    if (!ymd) return { error: "bad date" };
    return { dates: [ymd], cacheKey: ymd, explicit: true };
  }
  const dates = excelFeedDates(instant, "");
  return { dates, cacheKey: dates.join("+"), explicit: false };
}

export function excelFvGap(dates, now) {
  const instant = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const today = hkYmd(0, instant);
  const tomorrow = hkYmd(1, instant);
  const missing = (dates || []).filter(d => d !== today && d !== tomorrow);
  if (!missing.length) return "";
  return "FV date_filter accepts only today or tomorrow (a YYYY-MM-DD returns HTTP 500); " + missing.join(",") + " is served from HKIA only";
}

function shiftYmd(ymd, days) {
  if (!ymd) return "";
  const d = new Date(ymd + "T12:00:00+08:00");
  d.setTime(d.getTime() + (days || 0) * 86400000);
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit" });
  const p = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  return p.year + "-" + p.month + "-" + p.day;
}

function parseHms(v) {
  const m = String(v || "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? { h: +m[1], m: +m[2], s: +(m[3] || 0) } : null;
}

function dayStamp(ymd, timeStr) {
  const hm = parseHms(timeStr);
  if (!hm || !ymd) return null;
  return new Date(ymd + "T" + pad2(hm.h) + ":" + pad2(hm.m) + ":" + pad2(hm.s) + "+08:00");
}

function airlineOf(flight) {
  const main = normNo(flight);
  const codes = AIRLINES.slice().sort((a, b) => b.length - a.length);
  for (const a of codes) {
    if (main.startsWith(a) && (main.length === a.length || (main.length > a.length && /\d/.test(main.charAt(a.length))))) return a;
  }
  return null;
}

function flightKey(no) {
  let s = normNo(no);
  if (!s) return "";
  for (const icao of Object.keys(ICAO_TO_IATA)) {
    if (s.startsWith(icao) && s.length > icao.length && /\d/.test(s.charAt(icao.length))) {
      s = ICAO_TO_IATA[icao] + s.slice(icao.length);
      break;
    }
  }
  const al = airlineOf(s);
  if (!al) return s;
  const m = s.slice(al.length).match(/^0*(\d+)(.*)$/);
  return m ? al + m[1] + (m[2] || "") : s;
}

function flightKeyBase(no) {
  return flightKey(no).replace(/D$/i, "");
}

function parseStatusYmd(s) {
  const m = String(s || "").match(/\((\d{1,2})\/(\d{1,2})\/(\d{4})\)/);
  if (!m) return "";
  return m[3] + "-" + pad2(+m[2]) + "-" + pad2(+m[1]);
}

function dateFilterFromYmd(ymd) {
  if (!ymd || ymd === hkYmd(0)) return "today";
  if (ymd === hkYmd(1)) return "tomorrow";
  return ymd;
}

function parseHkiaStatus(s) {
  s = String(s || "").trim();
  if (!s) return { label: "", time: "", ymd: "" };
  const ymd = parseStatusYmd(s);
  const m = s.match(/^(At gate|Dep|Est at|Landed|Cancelled)\s*(\d{1,2}:\d{2})?(?::\d{2})?(?:\s*\(\d{1,2}\/\d{1,2}\/\d{4}\))?$/i);
  if (!m) {
    const m2 = s.match(/(\d{1,2}:\d{2})(?::\d{2})?/);
    return { label: s, time: m2 ? m2[1] : "", ymd: ymd };
  }
  const map = { "at gate": "At gate", dep: "Dep", "est at": "Est at", landed: "Landed", cancelled: "Cancelled" };
  return { label: map[m[1].toLowerCase()] || m[1], time: m[2] || "", ymd: ymd };
}

function isActualStatus(s) {
  const x = (s || "").trim().toLowerCase();
  return x === "at gate" || x === "dep" || x.startsWith("at gate ") || x.startsWith("dep ");
}

function applyActualRules(r) {
  if (r.dir === "arr") {
    const st = (r.status || "").toLowerCase();
    if (st !== "at gate" && hasVal(r.atd)) {
      if (!hasVal(r.etd)) r.etd = r.atd;
      r.atd = "";
    }
  }
  return r;
}

function dutyYmd(r) {
  if (r && r.ymd) return r.ymd;
  if (r && r.date === "tomorrow") return hkYmd(1);
  if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.date || "")) return r.date;
  return hkYmd(0);
}

function actualStamp(timeStr, r, now) {
  const opYmd = (r && (r.opYmd || r.ymd)) || dutyYmd(r);
  let at = dayStamp(opYmd, timeStr);
  if (!at) return null;
  const schedYmd = (r && r.schedYmd) || opYmd;
  const std = r ? dayStamp(schedYmd, r.std) : null;
  if (schedYmd === opYmd && std && at.getTime() < std.getTime() - 6 * 60 * 60 * 1000) {
    at = new Date(at.getTime() + 24 * 60 * 60 * 1000);
  } else if (std && at.getTime() > std.getTime() + 6 * 60 * 60 * 1000) {
    const ts = asHkTime(now);
    if (at.getTime() > ts + 5 * 60 * 1000) {
      const rolled = new Date(at.getTime() - 24 * 60 * 60 * 1000);
      if (rolled.getTime() <= ts + 5 * 60 * 1000) at = rolled;
    }
  }
  return at;
}
function dropFutureActuals(r) {
  const rec = Object.assign({}, r);
  if (!hasVal(rec.atd)) return rec;
  const at = actualStamp(rec.atd, rec);
  if (at && at.getTime() > hkNow().getTime() + 5 * 60 * 1000) {
    rec.atd = "";
    if (isActualStatus(rec.status)) rec.status = hasVal(rec.etd) ? "Est at" : "";
  }
  return rec;
}

function stripStaleActuals(r) {
  const rec = dropFutureActuals(r);
  if (!hasVal(rec.atd) || !hasVal(rec.std)) return rec;
  const at = actualStamp(rec.atd, rec);
  const schedYmd = rec.schedYmd || rec.ymd || dutyYmd(rec);
  const stdAt = dayStamp(schedYmd, rec.std);
  if (!stdAt || !at) return rec;
  if (at.getTime() < stdAt.getTime() - 6 * 60 * 60 * 1000) {
    rec.atd = "";
    if (isActualStatus(rec.status)) rec.status = hasVal(rec.etd) ? "Est at" : "";
  }
  return rec;
}

function applyDayDelay(r) {
  if (!r) return r;
  const hadActual = hasVal(r.atd) || isActualStatus(r.status);
  const rec = stripStaleActuals(r);
  const sched = rec.schedYmd || (rec.dayDelay ? "" : rec.ymd) || dutyYmd(rec);
  let op = rec.opYmd || "";
  if (!op && sched) {
    const stdAt = dayStamp(sched, rec.std);
    const probe = hasVal(rec.atd) ? rec.atd : rec.etd;
    const opAt = dayStamp(sched, probe);
    if (stdAt && opAt && opAt.getTime() < stdAt.getTime() - 6 * 60 * 60 * 1000) {
      // Already-operated actuals on an early-morning clock belong to yesterday's
      // schedule (FV often keeps them under "today"). Only estimates shift op
      // to tomorrow. The 6h threshold itself is unchanged.
      if (hadActual) {
        rec.schedYmd = shiftYmd(sched, -1);
        rec.opYmd = sched;
        rec.ymd = sched;
        rec.date = dateFilterFromYmd(sched);
        const fl = normNo(rec.flight);
        if (fl && !/D$/i.test(fl)) rec.flight = fl + "D";
        rec.dayDelay = true;
        return rec;
      }
      op = shiftYmd(sched, 1);
    }
  }
  if (sched && op && op > sched) {
    const fl = normNo(rec.flight);
    if (fl && !/D$/i.test(fl)) rec.flight = fl + "D";
    rec.schedYmd = sched;
    rec.opYmd = op;
    rec.ymd = op;
    rec.date = dateFilterFromYmd(op);
    rec.dayDelay = true;
  } else if (rec.dayDelay || /D$/i.test(normNo(rec.flight))) {
    rec.flight = normNo(rec.flight).replace(/D$/i, "");
    if (sched) {
      rec.ymd = sched;
      rec.date = dateFilterFromYmd(sched);
    }
    rec.dayDelay = false;
    rec.opYmd = "";
  }
  return rec;
}

function timesFarBeforeStd(ymd, timeStr, std) {
  const stdAt = dayStamp(ymd, std);
  const at = dayStamp(ymd, timeStr);
  return !!(stdAt && at && at.getTime() < stdAt.getTime() - 6 * 60 * 60 * 1000);
}
function timeLaterThan(ymd, a, b) {
  if (timesFarBeforeStd(ymd, a, b)) return true;
  if (timesFarBeforeStd(ymd, b, a)) return false;
  const ta = dayStamp(ymd, a), tb = dayStamp(ymd, b);
  return !!(ta && tb && ta.getTime() > tb.getTime());
}
function distinctEtd(rec) {
  return hasVal(rec && rec.etd) && (!hasVal(rec.std) || hhmm(rec.etd) !== hhmm(rec.std));
}
function schedYmdOf(r) {
  return (r && (r.schedYmd || r.ymd || dutyYmd(r))) || "";
}
function adoptDelayedTime(rec, otherTime, ymd) {
  if (!rec || !hasVal(otherTime)) return rec;
  if (!hasVal(rec.std)) { rec.std = otherTime; return rec; }
  if (hhmm(rec.std) === hhmm(otherTime)) return rec;
  const day = ymd || schedYmdOf(rec);
  if (distinctEtd(rec)) {
    if (timeLaterThan(day, rec.std, otherTime)) rec.std = otherTime;
    return rec;
  }
  if (timeLaterThan(day, otherTime, rec.std)) rec.etd = otherTime;
  else { rec.etd = rec.std; rec.std = otherTime; }
  return rec;
}


function isMovedDayDelayOf(prev, rec) {
  const base = flightKeyBase(prev.flight);
  if (!base || /D$/i.test(flightKey(prev.flight))) return false;
  if (rec.dir !== prev.dir || flightKey(rec.flight) !== base + "D") return false;
  if (prev.std && rec.std && hhmm(prev.std) !== hhmm(rec.std)) return false;
  if (prev.schedYmd && rec.schedYmd && prev.schedYmd === rec.schedYmd) return true;
  const prevDay = prev.ymd || dutyYmd(prev);
  const recDay = rec.ymd || dutyYmd(rec);
  if (prevDay && recDay && prevDay === recDay) {
    if (hasVal(prev.atd) && hasVal(rec.atd) && hhmm(prev.atd) === hhmm(rec.atd)) return true;
    if (hasVal(prev.etd) && hasVal(rec.etd) && hhmm(prev.etd) === hhmm(rec.etd)) return true;
    const ymd = prev.schedYmd || prev.ymd || dutyYmd(prev);
    if (hasVal(prev.atd) && timesFarBeforeStd(ymd, prev.atd, prev.std)) return true;
  }
  return false;
}

function absorbDayDelayFields(dst, src) {
  dst.atd = fillVal(dst.atd, src.atd);
  dst.etd = fillVal(dst.etd, src.etd);
  dst.st = fillVal(dst.st, src.st);
  if (src.status && (!dst.status || (isActualStatus(src.status) && !isActualStatus(dst.status)))) dst.status = src.status;
  applyActualRules(dst);
}

function dropMovedDayDelaySources(rows) {
  const list = (rows || []).filter(Boolean).map(r => Object.assign({}, r));
  const delayed = list.filter(r => r.dayDelay || /D$/i.test(flightKey(r.flight)));
  delayed.forEach(d => {
    list.forEach(r => {
      if (!(r.dayDelay || /D$/i.test(flightKey(r.flight))) && isMovedDayDelayOf(r, d)) absorbDayDelayFields(d, r);
    });
  });
  return list.filter(r => {
    if (r.dayDelay || /D$/i.test(flightKey(r.flight))) return true;
    return !delayed.some(d => isMovedDayDelayOf(r, d));
  });
}

function foldDayDelays(rows) {
  const mapped = (rows || []).map(r => applyDayDelay(r));
  const map = new Map();
  mapped.forEach(h => {
    const k = h.date + "|" + h.dir + "|" + h.flight;
    if (!map.has(k)) { map.set(k, Object.assign({}, h)); return; }
    const d = map.get(k);
    d.atd = fillVal(d.atd, h.atd);
    d.std = fillVal(d.std, h.std);
    d.st = fillVal(d.st, h.st);
    d.schedYmd = (d.schedYmd && h.schedYmd) ? (d.schedYmd < h.schedYmd ? d.schedYmd : h.schedYmd) : fillVal(d.schedYmd, h.schedYmd);
    d.opYmd = (d.opYmd && h.opYmd) ? (d.opYmd > h.opYmd ? d.opYmd : h.opYmd) : fillVal(d.opYmd, h.opYmd);
    if (!d.atd && hasVal(h.etd)) d.etd = h.etd;
    else d.etd = fillVal(d.etd, h.etd);
    adoptDelayedTime(d, h.std, schedYmdOf(d) || schedYmdOf(h));
    if (h.status) {
      if (!d.status || (isActualStatus(h.status) && !isActualStatus(d.status))) d.status = h.status;
    }
    applyActualRules(d);
  });
  return dropMovedDayDelaySources(Array.from(map.values()).map(applyActualRules));
}

function isOfficialSrc(r) { return !!(r && /HKIA/i.test(r.src || "")); }
function dropContradictingFv(fv, hk) {
  const out = Object.assign({}, fv);
  if (!hk || !fv) return out;
  const cargo = isCargo(fv) || isCargo(hk);
  if (isActualStatus(hk.status)) return out;
  if (!(isActualStatus(fv.status) || hasVal(fv.atd))) return out;
  out.atd = "";
  if (isActualStatus(out.status)) out.status = hasVal(out.etd) ? "Est at" : "";
  if (!cargo) out.st = "";
  return out;
}
function mergeFlightFields(d, h) {
  const official = isOfficialSrc(d) && !isOfficialSrc(h) ? d : (isOfficialSrc(h) && !isOfficialSrc(d) ? h : null);
  const fvSide = official === d ? h : (official === h ? d : null);
  const left = official && fvSide && official === d ? official : (official && fvSide ? dropContradictingFv(d, official) : d);
  const right = official && fvSide && official === h ? official : (official && fvSide ? dropContradictingFv(h, official) : h);
  const src = (left.ymd && right.ymd && right.ymd > left.ymd) ? right : left;
  const other = src === left ? right : left;
  const out = Object.assign({}, src);
  out.src = (d.src && h.src && d.src !== h.src) ? "FV＋HKIA" : (src.src || other.src);
  const pick = field => official && hasVal(official[field]) ? official[field] : fillVal(src[field], other[field]);
  out.atd = pick("atd");
  out.std = pick("std");
  out.st = pick("st");
  if (official && hasVal(official.etd)) out.etd = official.etd;
  else if (!out.atd && hasVal(other.etd)) out.etd = other.etd;
  else out.etd = fillVal(src.etd, other.etd);
  adoptDelayedTime(out, other.std, schedYmdOf(out) || schedYmdOf(other));
  if (official && hasVal(official.status)) out.status = official.status;
  else if (other.status) {
    if (!out.status || (isActualStatus(other.status) && !isActualStatus(out.status))) out.status = other.status;
  }
  out.schedYmd = (src.schedYmd && other.schedYmd) ? (src.schedYmd < other.schedYmd ? src.schedYmd : other.schedYmd) : fillVal(src.schedYmd, other.schedYmd);
  out.opYmd = (src.opYmd && other.opYmd) ? (src.opYmd > other.opYmd ? src.opYmd : other.opYmd) : fillVal(src.opYmd, other.opYmd);
  if (other.dayDelay || src.dayDelay) out.dayDelay = true;
  return applyActualRules(out);
}


function officialDayDelayKey(r) {
  const rec = applyDayDelay(Object.assign({}, r));
  if (!(rec.dayDelay || /D$/i.test(flightKey(rec.flight)))) return "";
  return flightKeyBase(rec.flight) + "|" + rec.dir + "|" + (rec.schedYmd || "") + "|" + (rec.ymd || rec.opYmd || "");
}
function dropUnsupportedDayDelays(rows, hkiaRows) {
  if (!hkiaRows || !hkiaRows.length) return rows;
  const supported = new Set();
  const known = new Set();
  hkiaRows.forEach(h => {
    if (!h) return;
    known.add(flightKeyBase(h.flight) + "|" + h.dir);
    const k = officialDayDelayKey(h);
    if (k) supported.add(k);
  });
  return (rows || []).filter(r => {
    if (!(r && (r.dayDelay || /D$/i.test(flightKey(r.flight))))) return true;
    const base = flightKeyBase(r.flight) + "|" + r.dir;
    if (!known.has(base)) return true;
    const k = flightKeyBase(r.flight) + "|" + r.dir + "|" + (r.schedYmd || "") + "|" + (r.ymd || r.opYmd || "");
    return supported.has(k);
  });
}
function mergeRows(fvRows, hkiaRows) {
  const map = new Map();
  const key = r => r.date + "|" + r.dir + "|" + r.flight;
  const add = row => {
    const rec = applyDayDelay(Object.assign({}, row));
    const k = key(rec);
    if (!map.has(k)) { map.set(k, rec); return; }
    map.set(k, mergeFlightFields(map.get(k), rec));
  };
  (fvRows || []).forEach(add);
  (hkiaRows || []).forEach(add);
  return dropUnsupportedDayDelays(foldDayDelays(Array.from(map.values()).map(applyActualRules)), hkiaRows);
}

function isFreighterType(type) {
  const s = String(type || "").toUpperCase();
  return /\b(?:33Y|33X|74Y|74N|74F|77F|77Y|76F|75F|73F)\b/.test(s);
}
function isCargoAirline(al) {
  return al === "LD" || al === "CK" || al === "3S";
}
function isCargo(r) {
  const t = (r.t || "").toUpperCase();
  if (t === "F" || t === "H" || t === "A" || t === "M") return true;
  const al = (r.al || airlineOf(r.flight || "") || "").toUpperCase();
  if (isCargoAirline(al)) return true;
  if ((t === "T" || t === "K" || t === "P") && isFreighterType(r.type)) return true;
  return false;
}

function primaryStand(st) {
  let s = String(st || "").trim();
  if (!s) return "";
  s = s.replace(/\s*\([^)]*\)\s*/g, "").trim();
  return s;
}

function parkingStand(stand) {
  return primaryStand(stand || "");
}

// Passenger HKIA items have a boarding gate and no stand. 停機位 stays blank
// until FlightView (or a real HKIA stand) assigns one.
export function hkiaParkingStand(item) {
  return parkingStand(item && item.stand);
}

function fvClockToDate(clock, now) {
  const m = String(clock || "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  now = asHkDate(now);
  const ymd = hkYmd(0);
  const stamp = new Date(ymd + "T" + pad2(+m[1]) + ":" + pad2(+m[2]) + ":" + pad2(+(m[3] || 0)) + "+08:00");
  if (stamp.getTime() > now.getTime() + 10 * 60 * 1000) return new Date(stamp.getTime() - 24 * 60 * 60 * 1000);
  return stamp;
}
function isFvFeedStale(clock, now) {
  const t = fvClockToDate(clock, now);
  if (!t) return false;
  return asHkTime(now) - t.getTime() > 2 * 60 * 60 * 1000;
}
function dropStaleFvActuals(rec) {
  if (!rec) return rec;
  rec.fvStale = true;
  rec.atd = "";
  if (isActualStatus(rec.status)) rec.status = hasVal(rec.etd) ? "Est at" : "";
  rec.st = "";
  return rec;
}
function normalizeFv(r, dateFilter, arrDep, stale, stamp) {
  const flight = normNo(r.Flight || "");
  if (String(r.Flight || "").includes("[")) return null;
  const al = airlineOf(flight);
  if (!al) return null;
  const t = (r.T || "").toUpperCase();
  const cargo = isCargo({ al, t, type: r.Type || "", flight });
  if (al === "3S" && !cargo) return null;
  const arr = arrDep === "a";
  const stamped = stamp && stamp[dateFilter];
  const ymd = stamped || (dateFilter === "tomorrow" ? hkYmd(1) : (dateFilter === "today" ? hkYmd(0) : dateFilter));
  return {
    date: dateFilter, dir: arr ? "arr" : "dep", al, flight, t, ymd, schedYmd: ymd,
    type: r.Type || "", std: (arr ? r.STA : r.STD) || "", etd: (arr ? r.ETA : r.ETD) || "",
    atd: (arr ? r.ATA : r.ATD) || "", st: parkingStand(r.ST), status: r.Status || "", src: "FV"
  };
}

function normalizeHkia(item, dateFilter, arrival, cargo, ymd) {
  const fl = item.flight || [];
  if (!fl.length) return null;
  const flight = normNo(fl[0].no);
  const al = airlineOf(flight);
  if (!al) return null;
  if (al === "3S" && !cargo) return null;
  const stt = parseHkiaStatus(item.status);
  const etd = (stt.label === "Est at" || stt.label === "Landed") ? stt.time : "";
  const atd = (stt.label === "At gate" || stt.label === "Dep") ? stt.time : "";
  return {
    date: dateFilter, dir: arrival ? "arr" : "dep", al, flight,
    t: cargo ? "F" : "J", ymd: ymd || (dateFilter === "tomorrow" ? hkYmd(1) : hkYmd(0)),
    schedYmd: ymd || (dateFilter === "tomorrow" ? hkYmd(1) : hkYmd(0)), opYmd: stt.ymd || "",
    std: item.time || "", etd, atd, st: hkiaParkingStand(item), status: stt.label, src: "HKIA"
  };
}

async function fetchJson(url, headers, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms || 12000);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new Error("http " + res.status);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function fetchJsonRetry(url, headers, ms, tries) {
  let last;
  for (let i = 0; i < (tries || 2); i++) {
    try { return await fetchJson(url, headers, ms); }
    catch (e) {
      last = e;
      await new Promise(res => setTimeout(res, 400 * (i + 1)));
    }
  }
  throw last;
}

async function poolMap(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await fn(items[idx], idx); }
      catch (e) { out[idx] = e; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit || 5, items.length) }, worker));
  return out;
}

const FV_CACHE_TTL_MS = 8 * 60 * 1000;
const FV_PAGE_CONCURRENCY = 6;
const FV_MAX_PAGES = 20;
const FV_PROBE_WINDOW = 6;
const FV_SLOW_PAGE_MS = 26000;
const FV_REFRESH_LOCK_MS = 45 * 1000;
const FV_PAGE_LOCK_MS = 20 * 1000;
const fvSchemaReady = new WeakSet();
const parsedFvRows = new Map();
const PARSED_FV_CAP = 180;

function parseCachedRows(rec) {
  const raw = String((rec && rec.rows_json) || "");
  if (!raw || raw === "[]") return [];
  const key = [
    rec.page || "",
    rec.fetched_at || "",
    raw.length,
    raw.slice(0, 48),
    raw.slice(-24),
  ].join("|");
  const hit = parsedFvRows.get(key);
  if (hit) return hit;
  let part = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) part = parsed;
  } catch {
    part = [];
  }
  parsedFvRows.set(key, part);
  if (parsedFvRows.size > PARSED_FV_CAP) {
    parsedFvRows.delete(parsedFvRows.keys().next().value);
  }
  return part;
}

function pageHasRows(rec) {
  if (!rec) return false;
  if (rec.has_rows != null && rec.rows_json == null) return Number(rec.has_rows) > 0;
  const raw = rec.rows_json;
  if (typeof raw !== "string") return parseCachedRows(rec).length > 0;
  const s = raw.trim();
  return s.length > 2 && s !== "[]" && s !== "null";
}

async function ensureFvCacheSchema(db) {
  if (!db || fvSchemaReady.has(db)) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS fv_page_cache (
      ymd TEXT NOT NULL,
      airline TEXT NOT NULL,
      arr_dep TEXT NOT NULL,
      page INTEGER NOT NULL,
      total_pages INTEGER,
      rows_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      last_update_time TEXT,
      PRIMARY KEY (ymd, airline, arr_dep, page)
    )`
  ).run();
  try {
    await db.prepare("ALTER TABLE fv_page_cache ADD COLUMN last_update_time TEXT").run();
  } catch {}
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS fv_refresh_lock (
      ymd TEXT NOT NULL,
      airline TEXT NOT NULL,
      arr_dep TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      PRIMARY KEY (ymd, airline, arr_dep)
    )`
  ).run();
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS fv_page_lock (
      ymd TEXT NOT NULL,
      airline TEXT NOT NULL,
      arr_dep TEXT NOT NULL,
      page INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      PRIMARY KEY (ymd, airline, arr_dep, page)
    )`
  ).run();
  fvSchemaReady.add(db);
}

function fvCacheYmd(dateFilter) {
  if (dateFilter === "tomorrow") return hkYmd(1);
  if (dateFilter === "today") return hkYmd(0);
  return String(dateFilter || hkYmd(0));
}

async function readFvPages(db, ymd, airline, arrDep) {
  if (!db) return [];
  try {
    const res = await db.prepare(
      "SELECT page, total_pages, rows_json, fetched_at, last_update_time FROM fv_page_cache WHERE ymd = ? AND airline = ? AND arr_dep = ?"
    ).bind(ymd, airline, arrDep).all();
    return res.results || [];
  } catch {
    try {
      const res = await db.prepare(
        "SELECT page, total_pages, rows_json, fetched_at FROM fv_page_cache WHERE ymd = ? AND airline = ? AND arr_dep = ?"
      ).bind(ymd, airline, arrDep).all();
      return res.results || [];
    } catch {
      return [];
    }
  }
}

async function writeFvPage(db, ymd, airline, arrDep, page, totalPages, rows, lastUpdate) {
  if (!db) return;
  const stamp = lastUpdate || "";
  await db.prepare(
    `INSERT INTO fv_page_cache (ymd, airline, arr_dep, page, total_pages, rows_json, fetched_at, last_update_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(ymd, airline, arr_dep, page) DO UPDATE SET
       total_pages = excluded.total_pages,
       rows_json = excluded.rows_json,
       fetched_at = excluded.fetched_at,
       last_update_time = CASE
         WHEN excluded.last_update_time != '' THEN excluded.last_update_time
         ELSE fv_page_cache.last_update_time
       END`
  ).bind(ymd, airline, arrDep, page, totalPages || 1, JSON.stringify(rows || []), Date.now(), stamp).run();
}

// The logged-in board reads this cache through /api/fv. Origin total_pages is not
// trusted: empty tail pages (a stale "13" with data only through page 8) are a
// boundary, not more flights. A slow origin must not erase a stand already stored.
function fvPageShape(cached, now) {
  now = now || Date.now();
  const byPage = new Map();
  for (const rec of cached || []) {
    const page = Number(rec && rec.page);
    if (page >= 1) byPage.set(page, rec);
  }
  const filled = [];
  for (const [page, rec] of byPage) {
    if (!pageHasRows(rec)) continue;
    filled.push({
      page,
      fetchedAt: Number(rec.fetched_at || 0),
      lastUpdate: rec.last_update_time || "",
    });
  }
  filled.sort((a, b) => a.page - b.page);
  const lastFilled = filled.length ? filled[filled.length - 1].page : 0;
  const boundary = byPage.get(lastFilled + 1);
  const endConfirmed = !!(lastFilled >= 1 && boundary && !pageHasRows(boundary));
  let stale = false;
  let lastUpdate = "";
  for (const page of filled) {
    if (now - page.fetchedAt > FV_CACHE_TTL_MS) stale = true;
    if (page.lastUpdate) lastUpdate = page.lastUpdate;
  }
  if (boundary && now - Number(boundary.fetched_at || 0) > FV_CACHE_TTL_MS) stale = true;
  const have = new Set(filled.map((p) => p.page));
  const gaps = [];
  for (let p = 1; p <= lastFilled; p++) {
    if (!have.has(p)) gaps.push(p);
  }
  return { lastFilled, endConfirmed, stale, gaps, lastUpdate, pageCount: filled.length };
}

export function fvPagesFromCache(cached, now) {
  now = now || Date.now();
  const byPage = new Map();
  for (const rec of cached || []) {
    const page = Number(rec && rec.page);
    if (page >= 1) byPage.set(page, rec);
  }
  const filled = [];
  for (const [page, rec] of byPage) {
    const rows = parseCachedRows(rec);
    if (!rows.length) continue;
    filled.push({
      page,
      rows,
      fetchedAt: Number(rec.fetched_at || 0),
      lastUpdate: rec.last_update_time || ""
    });
  }
  filled.sort((a, b) => a.page - b.page);
  const lastFilled = filled.length ? filled[filled.length - 1].page : 0;
  const boundary = byPage.get(lastFilled + 1);
  const endConfirmed = !!(lastFilled >= 1 && boundary && parseCachedRows(boundary).length === 0);
  let stale = false;
  const rows = [];
  let lastUpdate = "";
  for (const page of filled) {
    if (now - page.fetchedAt > FV_CACHE_TTL_MS) stale = true;
    rows.push(...page.rows);
    if (page.lastUpdate) lastUpdate = page.lastUpdate;
  }
  if (boundary && now - Number(boundary.fetched_at || 0) > FV_CACHE_TTL_MS) stale = true;
  const have = new Set(filled.map(p => p.page));
  const gaps = [];
  for (let p = 1; p <= lastFilled; p++) {
    if (!have.has(p)) gaps.push(p);
  }
  return { rows, lastFilled, endConfirmed, stale, gaps, lastUpdate, pageCount: filled.length };
}

export function publishedFvTotal(view) {
  const last = Number(view && view.lastFilled) || 0;
  if (last < 1) return 1;
  if (view.endConfirmed) return last;
  return Math.min(FV_MAX_PAGES, last + 1);
}

export function fvRefreshPlan(cached, now) {
  now = now || Date.now();
  const view = fvPageShape(cached, now);
  const byPage = new Map();
  for (const rec of cached || []) byPage.set(Number(rec.page), rec);
  const need = [];
  const consider = (page) => {
    if (page < 1 || page > FV_MAX_PAGES || need.includes(page)) return;
    const rec = byPage.get(page);
    if (!rec || now - Number(rec.fetched_at || 0) > FV_CACHE_TTL_MS) need.push(page);
  };
  if (view.lastFilled < 1) {
    consider(1);
  } else {
    for (let p = 1; p <= view.lastFilled; p++) consider(p);
    if (!view.endConfirmed) {
      const start = view.lastFilled + 1;
      for (let p = start; p < start + FV_PROBE_WINDOW && p <= FV_MAX_PAGES; p++) consider(p);
    } else {
      consider(view.lastFilled + 1);
    }
  }
  // Later pages first so afternoon stands are refreshed before the time budget ends.
  need.sort((a, b) => b - a);
  return { need, view };
}

async function readFvMeta(db, ymd, airline, arrDep) {
  if (!db) return [];
  try {
    const res = await db.prepare(
      `SELECT page, fetched_at, last_update_time,
              CASE WHEN IFNULL(rows_json, '') IN ('', '[]') THEN 0 ELSE 1 END AS has_rows
       FROM fv_page_cache WHERE ymd = ? AND airline = ? AND arr_dep = ?`
    ).bind(ymd, airline, arrDep).all();
    return res.results || [];
  } catch {
    return readFvPages(db, ymd, airline, arrDep);
  }
}

async function readFvOne(db, ymd, airline, arrDep, page) {
  if (!db) return null;
  try {
    return await db.prepare(
      `SELECT page, rows_json, fetched_at, last_update_time
       FROM fv_page_cache WHERE ymd = ? AND airline = ? AND arr_dep = ? AND page = ?`
    ).bind(ymd, airline, arrDep, page).first();
  } catch {
    return null;
  }
}

async function takeFvPageLock(db, ymd, airline, arrDep, page, now) {
  try {
    const info = await db.prepare(
      `INSERT INTO fv_page_lock (ymd, airline, arr_dep, page, started_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ymd, airline, arr_dep, page) DO UPDATE SET started_at = excluded.started_at
       WHERE fv_page_lock.started_at <= excluded.started_at - ?`
    ).bind(ymd, airline, arrDep, page, now, FV_PAGE_LOCK_MS).run();
    const changes = info && info.meta ? Number(info.meta.changes || 0) : 0;
    return changes > 0;
  } catch {
    return true;
  }
}

async function takeFvLock(db, ymd, airline, arrDep, now) {
  try {
    const info = await db.prepare(
      `INSERT INTO fv_refresh_lock (ymd, airline, arr_dep, started_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(ymd, airline, arr_dep) DO UPDATE SET started_at = excluded.started_at
       WHERE fv_refresh_lock.started_at <= excluded.started_at - ?`
    ).bind(ymd, airline, arrDep, now, FV_REFRESH_LOCK_MS).run();
    const changes = info && info.meta ? Number(info.meta.changes || 0) : 0;
    return changes > 0;
  } catch {
    return true;
  }
}

function defaultFetchFvPage(job, page, timeoutMs) {
  const q = "&ha_filter=all&flight_id=" + encodeURIComponent(job.al)
    + "&date_filter=" + encodeURIComponent(job.dateFilter) + "&arr_dep=" + job.arrDep;
  const headers = { Accept: "application/json", "User-Agent": "Mozilla/5.0" };
  return fetchJsonRetry(FV + "?page=" + page + q, headers, timeoutMs, 1);
}

export async function refreshFvCache(db, job, opts = {}) {
  if (!db || !job) return { refreshed: [], locked: false };
  await ensureFvCacheSchema(db);
  const ymd = fvCacheYmd(job.dateFilter);
  const now = opts.now || Date.now();
  const lockPage = Number(opts.lockPage || 0);
  if (opts.respectLock !== false) {
    const got = lockPage
      ? await takeFvPageLock(db, ymd, job.al, job.arrDep, lockPage, now)
      : await takeFvLock(db, ymd, job.al, job.arrDep, now);
    if (!got) return { refreshed: [], locked: true };
  }
  let pages = Array.isArray(opts.pages) ? opts.pages.slice() : null;
  let lastFilled = 1;
  if (!pages) {
    const cached = await readFvPages(db, ymd, job.al, job.arrDep);
    const plan = fvRefreshPlan(cached, now);
    pages = plan.need.slice();
    if (plan.view.endConfirmed) pages = pages.filter(p => p <= plan.view.lastFilled + 1);
    lastFilled = plan.view.lastFilled || 1;
  }
  pages = [...new Set(pages.filter(p => p >= 1 && p <= FV_MAX_PAGES))];
  pages.sort((a, b) => b - a);
  const limit = opts.maxPages || pages.length;
  pages = pages.slice(0, limit);
  const timeout = opts.pageTimeoutMs || FV_SLOW_PAGE_MS;
  const fetcher = opts.fetchPage || (page => defaultFetchFvPage(job, page, timeout));
  const refreshed = [];
  await poolMap(pages, opts.concurrency || (pages.length > 1 ? FV_PAGE_CONCURRENCY : 1), async (page) => {
    let data;
    try { data = await fetcher(page); }
    catch { return; }
    if (!data || !Array.isArray(data.rows)) return;
    await writeFvPage(
      db, ymd, job.al, job.arrDep, page,
      Number(data.total_pages) || lastFilled || 1,
      data.rows,
      data.last_update_time || ""
    );
    refreshed.push(page);
  });
  return { refreshed, locked: false };
}

export function parseFvBoardQuery(params) {
  const get = (k) => (params && typeof params.get === "function") ? params.get(k) : (params ? params[k] : "");
  const airline = String(get("flight_id") || "").toUpperCase();
  const arrDep = String(get("arr_dep") || "");
  const ha = String(get("ha_filter") || "all");
  const dateFilter = String(get("date_filter") || "today");
  const pageNum = Number(get("page") || "1");
  const page = Math.max(1, Math.min(FV_MAX_PAGES, Number.isFinite(pageNum) && pageNum > 0 ? Math.floor(pageNum) : 1));
  const dateOk = dateFilter === "today" || dateFilter === "tomorrow" || dateFilter === "yesterday" || /^\d{4}-\d{2}-\d{2}$/.test(dateFilter);
  const board = AIRLINES.includes(airline) && (arrDep === "D" || arrDep === "a") && ha === "all" && dateOk;
  return { board, airline, arrDep, ha, dateFilter, page };
}

export async function serveFvPage(db, query, opts = {}) {
  await ensureFvCacheSchema(db);
  const ymd = fvCacheYmd(query.dateFilter);
  const now = opts.now || Date.now();
  const requested = Number(query.page || 1);
  let meta = await readFvMeta(db, ymd, query.airline, query.arrDep);
  let plan = fvRefreshPlan(meta, now);
  // Page 1 is fast. A cold cache can wait for it so the first paint is not blank.
  // Later pages stay on the background refresh: they are already in D1 when warm,
  // and a 20s+ origin must not hold this response.
  if (!plan.view.pageCount && requested === 1) {
    try {
      await refreshFvCache(db, { al: query.airline, arrDep: query.arrDep, dateFilter: query.dateFilter }, {
        pages: [1],
        pageTimeoutMs: 8000,
        maxPages: 1,
        fetchPage: opts.fetchPage,
        now,
        respectLock: false,
      });
    } catch {}
    meta = await readFvMeta(db, ymd, query.airline, query.arrDep);
    plan = fvRefreshPlan(meta, now);
  }
  // Refresh this page only. A warm slice already has the other pages in D1,
  // and the board asks for each one itself. While the tail is still open,
  // also fetch one boundary page so a cold day keeps discovering stands
  // without an 8-wide origin fan-out on this request.
  const refreshPages = [];
  if (plan.need.includes(requested)) refreshPages.push(requested);
  if (!plan.view.endConfirmed) {
    const probe = plan.need.find((p) => !refreshPages.includes(p));
    if (probe) refreshPages.push(probe);
  }
  if (refreshPages.length && typeof opts.waitUntil === "function") {
    for (const page of refreshPages) {
      opts.waitUntil(refreshFvCache(db, { al: query.airline, arrDep: query.arrDep, dateFilter: query.dateFilter }, {
        pages: [page],
        maxPages: 1,
        concurrency: 1,
        lockPage: page,
        pageTimeoutMs: opts.pageTimeoutMs || FV_SLOW_PAGE_MS,
        fetchPage: opts.fetchPage,
        now,
      }).catch(() => {}));
    }
  }
  const view = plan.view;
  const rec = await readFvOne(db, ymd, query.airline, query.arrDep, requested);
  const rows = rec ? parseCachedRows(rec) : [];
  return {
    status: 200,
    body: {
      rows,
      total_pages: publishedFvTotal(view),
      last_update_time: (rec && rec.last_update_time) || view.lastUpdate || ""
    }
  };
}

async function fetchFvOne(airline, arrDep, dateFilter) {
  const q = "&ha_filter=all&flight_id=" + encodeURIComponent(airline) + "&date_filter=" + dateFilter + "&arr_dep=" + arrDep;
  const headers = { Accept: "application/json", "User-Agent": "Mozilla/5.0" };
  const first = await fetchJsonRetry(FV + "?page=1" + q, headers, 8000);
  const stale = isFvFeedStale(first && first.last_update_time);
  let rows = first.rows || [];
  const total = first.total_pages || 1;
  if (total < 2) return { rows, stale, total, pageRows: { 1: first.rows || [] } };
  const pages = [];
  for (let p = 2; p <= total; p++) pages.push(p);
  const rest = await poolMap(pages, FV_PAGE_CONCURRENCY, p => fetchJsonRetry(FV + "?page=" + p + q, headers, 8000));
  const pageRows = { 1: first.rows || [] };
  rest.forEach((data, i) => {
    if (data && data.rows) {
      rows = rows.concat(data.rows);
      pageRows[pages[i]] = data.rows;
    }
  });
  return { rows, stale, total, pageRows };
}

async function fetchFvOneCached(db, job) {
  await ensureFvCacheSchema(db);
  const ymd = fvCacheYmd(job.dateFilter);
  const cached = await readFvPages(db, ymd, job.al, job.arrDep);
  const plan = fvRefreshPlan(cached);
  const known = new Set((cached || []).map(r => Number(r.page)));
  const missing = plan.need.filter(page => !known.has(page));
  // Pages already in D1 are returned even when origin is slower than the excel
  // refresh budget. Only gaps hit the network, and a timeout leaves stored stands.
  if (missing.length) {
    try {
      await refreshFvCache(db, job, { pageTimeoutMs: 8000, maxPages: 6, pages: missing });
    } catch {}
  }
  const view = fvPagesFromCache(await readFvPages(db, ymd, job.al, job.arrDep));
  return { rows: view.rows, stale: view.stale };
}

async function loadFv(dateFilters, db, stamp) {
  const jobs = [];
  // Departures first. The board itself reads fv_page_cache via /api/fv so a
  // slow later page does not blank a stand that is already stored.
  for (const dateFilter of dateFilters) {
    for (const arrDep of ["D", "a"]) {
      for (const al of AIRLINES) {
        jobs.push({ al, arrDep, dateFilter });
      }
    }
  }
  if (db) {
    try { await ensureFvCacheSchema(db); } catch {}
    const parts = [];
    // One airline/direction at a time so CX departures can finish all pages.
    for (const job of jobs) {
      try {
        const packed = await fetchFvOneCached(db, job);
        parts.push((packed.rows || []).map(r => normalizeFv(r, job.dateFilter, job.arrDep, packed.stale, stamp)).filter(Boolean));
      } catch {
        parts.push([]);
      }
    }
    return parts.flat();
  }
  const parts = await poolMap(jobs, 8, async job => {
    try {
      const packed = await fetchFvOne(job.al, job.arrDep, job.dateFilter);
      return (packed.rows || []).map(r => normalizeFv(r, job.dateFilter, job.arrDep, packed.stale, stamp)).filter(Boolean);
    } catch {
      return [];
    }
  });
  return parts.flatMap(x => Array.isArray(x) ? x : []);
}

async function loadHkia(days) {
  const headers = {
    Accept: "application/json",
    "User-Agent": "Mozilla/5.0",
    Referer: "https://www.hongkongairport.com/en/flights/arrivals/passenger.page"
  };
  const jobs = [];
  for (const d of days) for (const arrival of [true, false]) for (const cargo of [false, true]) {
    jobs.push({ d, arrival, cargo });
  }
  const settled = await poolMap(jobs, 8, async job => {
    const url = HKIA + "?date=" + job.d + "&arrival=" + job.arrival + "&cargo=" + job.cargo + "&lang=en";
    const blocks = await fetchJson(url, headers, 8000);
    const out = [];
    (blocks || []).forEach(block => {
      const df = dateFilterFromYmd(block.date);
      (block.list || []).forEach(item => {
        const rec = normalizeHkia(item, df, job.arrival, job.cargo, block.date);
        if (rec) out.push(rec);
      });
    });
    return out;
  });
  return settled.flatMap(x => Array.isArray(x) ? x : []);
}

function betterRow(a, b) {
  const score = r => (hasVal(r.atd) ? 4 : 0) + (hasVal(r.etd) ? 2 : 0) + (hasVal(r.st) ? 1 : 0);
  const aScore = score(a), bScore = score(b);
  if (bScore !== aScore) return bScore > aScore ? b : a;
  if (a.dayDelay !== b.dayDelay) return a.dayDelay ? a : b;
  return a;
}

function operatingYmd(r, now) {
  if (!r) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.ymd || "")) return r.ymd;
  if (r.date === "tomorrow") return hkYmd(1, now);
  if (r.date === "today") return hkYmd(0, now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.date || "")) return r.date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.opYmd || "")) return r.opYmd;
  return "";
}

function toCsvRows(rows, dates, now) {
  const want = new Set(dates || []);
  const map = new Map();
  (rows || []).forEach(r => {
    const ymd = operatingYmd(r, now);
    if (!ymd || !want.has(ymd)) return;
    const fl = flightKey(r.flight);
    if (!fl) return;
    const dir = r.dir === "arr" ? "A" : "D";
    const rec = { key: fl + dir, flight: fl, dir, eta: hhmm(r.etd), ata: hhmm(r.atd), bay: r.st || "", ymd, dayDelay: !!r.dayDelay };
    const id = ymd + "|" + rec.key;
    const prev = map.get(id);
    if (!prev) { map.set(id, rec); return; }
    const win = betterRow({ atd: prev.ata, etd: prev.eta, st: prev.bay, dayDelay: prev.dayDelay }, r);
    map.set(id, {
      key: rec.key,
      flight: rec.flight,
      dir,
      eta: hhmm(win.etd || win.eta),
      ata: hhmm(win.atd || win.ata),
      bay: primaryStand(win.st || win.bay || ""),
      ymd,
      dayDelay: !!win.dayDelay
    });
  });
  return Array.from(map.values()).sort((a, b) => (a.ymd + "|" + a.key).localeCompare(b.ymd + "|" + b.key));
}

function csvEscape(s) {
  const t = String(s || "");
  return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

function rowsToCsv(list) {
  const lines = ["key,flight,dir,eta,ata,bay,ymd"];
  for (const r of list) {
    lines.push([r.key, r.flight, r.dir, r.eta, r.ata, r.bay, r.ymd].map(csvEscape).join(","));
  }
  return "\uFEFF" + lines.join("\n") + "\n";
}

function parseCsv(text) {
  const raw = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/);
  const header = (lines.shift() || "").split(",");
  const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  return lines.filter(Boolean).map(line => {
    const cols = line.split(",");
    return {
      key: cols[idx.key] || "",
      flight: cols[idx.flight] || "",
      dir: cols[idx.dir] || "",
      eta: cols[idx.eta] || "",
      ata: cols[idx.ata] || "",
      bay: cols[idx.bay] || "",
      ymd: idx.ymd == null ? "" : (cols[idx.ymd] || "")
    };
  }).filter(r => r.key);
}

function mergePrev(fresh, prev) {
  // Fresh-only keys: do not keep previous CSV rows that are absent from the
  // new FV+HKIA merge (prevents stale day-delay leftovers in the Excel feed).
  const oldById = new Map();
  const oldByKey = new Map();
  (prev || []).forEach(r => {
    if (!r || !r.key) return;
    oldById.set((r.ymd || "") + "|" + r.key, r);
    const group = oldByKey.get(r.key);
    if (group) group.push(r);
    else oldByKey.set(r.key, [r]);
  });
  const freshCount = new Map();
  (fresh || []).forEach(r => {
    if (!r || !r.key) return;
    freshCount.set(r.key, (freshCount.get(r.key) || 0) + 1);
  });
  return (fresh || []).map(r => {
    let old = r && r.ymd ? oldById.get(r.ymd + "|" + r.key) : null;
    if (!old && r && r.key) {
      const group = oldByKey.get(r.key) || [];
      // A cache written before the ymd column has one row per flight. Reuse
      // it only when this key is unique on both sides, so today's bay/eta
      // cannot be copied onto tomorrow's row of the same flight number.
      if (group.length === 1 && !group[0].ymd && freshCount.get(r.key) === 1) old = group[0];
    }
    if (!old) return r;
    return {
      key: r.key,
      flight: r.flight || old.flight,
      dir: r.dir || old.dir,
      eta: hasVal(r.eta) ? r.eta : (old.eta || ""),
      ata: hasVal(r.ata) ? r.ata : (old.ata || ""),
      bay: hasVal(r.bay) ? r.bay : (old.bay || ""),
      ymd: r.ymd || old.ymd || ""
    };
  }).sort((a, b) => ((a.ymd || "") + "|" + a.key).localeCompare((b.ymd || "") + "|" + b.key));
}

function fvFiltersForDates(dates, now) {
  const today = hkYmd(0, now);
  const tomorrow = hkYmd(1, now);
  const filters = [];
  for (const d of dates || []) {
    if (d === today) filters.push("today");
    else if (d === tomorrow) filters.push("tomorrow");
  }
  return filters;
}

function looksBuildOpts(v) {
  return !!(v && typeof v === "object" && (
    v.now instanceof Date
    || Array.isArray(v.dates)
    || Object.prototype.hasOwnProperty.call(v, "ymd")
    || typeof v.loadFv === "function"
    || typeof v.loadHkia === "function"
    || Object.prototype.hasOwnProperty.call(v, "db")
  ));
}

export async function buildTimesCsv(prevCsv, dbOrOpts) {
  const opts = looksBuildOpts(dbOrOpts) ? dbOrOpts : { db: dbOrOpts || null };
  const now = (opts && opts.now) || new Date();
  const db = opts.db;
  let dates = opts.dates;
  if (!dates || !dates.length) {
    dates = excelFeedDates(now, opts.ymd || "");
  }
  if (!dates || !dates.length) {
    const err = new Error("bad date");
    err.code = "BAD_YMD";
    throw err;
  }
  const stamp = { today: hkYmd(0, now), tomorrow: hkYmd(1, now) };
  const fvFilters = fvFiltersForDates(dates, now);
  const loadFvFn = opts.loadFv || ((filters, st) => loadFv(filters, db, st));
  const loadHkiaFn = opts.loadHkia || loadHkia;
  const [fvRows, hkiaRows] = await Promise.all([
    fvFilters.length ? loadFvFn(fvFilters, stamp) : Promise.resolve([]),
    loadHkiaFn(dates)
  ]);
  const merged = mergeRows(fvRows, hkiaRows);
  const fresh = toCsvRows(merged, dates, now);
  return rowsToCsv(mergePrev(fresh, parseCsv(prevCsv)));
}

export async function loadFvCacheOnly(dateFilters, db, stamp) {
  if (!db) return [];
  try { await ensureFvCacheSchema(db); } catch {}
  const jobs = [];
  for (const dateFilter of dateFilters || []) {
    for (const arrDep of ["D", "a"]) {
      for (const al of AIRLINES) jobs.push({ al, arrDep, dateFilter });
    }
  }
  const readJob = async (job) => {
    const ymd = fvCacheYmd(job.dateFilter);
    const cached = await readFvPages(db, ymd, job.al, job.arrDep);
    const view = fvPagesFromCache(cached);
    return (view.rows || []).map(r => normalizeFv(r, job.dateFilter, job.arrDep, view.stale, stamp)).filter(Boolean);
  };
  if (typeof db.batch === "function") {
    const sql = "SELECT page, total_pages, rows_json, fetched_at, last_update_time FROM fv_page_cache WHERE ymd = ? AND airline = ? AND arr_dep = ?";
    try {
      const stmts = jobs.map(job => db.prepare(sql).bind(fvCacheYmd(job.dateFilter), job.al, job.arrDep));
      const packed = await db.batch(stmts);
      return packed.flatMap((res, i) => {
        const job = jobs[i];
        const cached = (res && (res.results || res)) || [];
        const list = Array.isArray(cached) ? cached : (cached.results || []);
        const view = fvPagesFromCache(list);
        return (view.rows || []).map(r => normalizeFv(r, job.dateFilter, job.arrDep, view.stale, stamp)).filter(Boolean);
      });
    } catch {
      // Fall through to per-query reads if the batch column set is older.
    }
  }
  const parts = await Promise.all(jobs.map(job => readJob(job).catch(() => [])));
  return parts.flat();
}

export function rowsFromHkiaBatchItems(items) {
  const out = [];
  for (const item of items || []) {
    const arrival = !!item.arrival;
    const cargo = !!item.cargo;
    (item.blocks || []).forEach(block => {
      const ymd = block && block.date;
      const df = dateFilterFromYmd(ymd);
      ((block && block.list) || []).forEach(it => {
        const rec = normalizeHkia(it, df, arrival, cargo, ymd);
        if (rec) out.push(rec);
      });
    });
  }
  return out;
}

export function csvRowsToBoardRows(rows) {
  return (rows || []).map(r => {
    const flight = normNo(r && r.flight);
    if (!flight) return null;
    const dir = (r.dir === "A" || r.dir === "arr") ? "arr" : "dep";
    const ymd = r.ymd || "";
    const eta = r.eta || "";
    const ata = r.ata || "";
    return {
      date: dateFilterFromYmd(ymd),
      dir,
      al: airlineOf(flight) || "",
      flight,
      t: "",
      ymd,
      schedYmd: ymd,
      type: "",
      std: "",
      etd: eta,
      atd: ata,
      st: r.bay || "",
      status: ata ? (dir === "arr" ? "At gate" : "Dep") : (eta ? "Est at" : ""),
      src: "Excel",
      route: "",
      reg: "",
      br: "",
      ha: ""
    };
  }).filter(r => r && r.flight && r.ymd);
}

export { hkYmd as feedYmd, parseCsv, mergePrev, applyDayDelay, mergeRows, dropUnsupportedDayDelays, actualStamp, dropFutureActuals, operatingYmd };

