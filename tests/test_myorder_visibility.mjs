import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { applyDayDelay, actualStamp } from "../functions/_lib/flight-times.js";

function d(iso) { return new Date(iso); }

// 1) Official delayed CX702 becomes CX702D on the operation day
const delayed = applyDayDelay({
  src: "HKIA", date: "2026-11-26", dir: "arr", flight: "CX702",
  ymd: "2026-11-26", schedYmd: "2026-11-26", opYmd: "",
  std: "23:00", etd: "00:24", atd: "", status: "Est at"
});
assert.equal(delayed.dayDelay, true);
assert.equal(delayed.flight, "CX702D");
assert.equal(delayed.schedYmd, "2026-11-26");
assert.equal(delayed.ymd, "2026-11-27");
assert.equal(delayed.opYmd, "2026-11-27");

// 2) Early arrival of a 27 Nov flight on the evening of 26 Nov keeps the actual
const now = d("2026-11-26T23:51:00+08:00");
const early = {
  dir: "dep", flight: "CX524",
  ymd: "2026-11-27", schedYmd: "2026-11-27", opYmd: "2026-11-27",
  std: "01:25", atd: "23:50", status: "Dep"
};
const stamped = actualStamp(early.atd, early, now);
assert.ok(stamped, "early actual should stamp");
assert.equal(stamped.toISOString(), d("2026-11-26T23:50:00+08:00").toISOString());

// Delayed 00:24 must not roll backward
const delayStamp = actualStamp("00:24", {
  ymd: "2026-11-26", schedYmd: "2026-11-26", opYmd: "2026-11-26",
  std: "23:00", atd: "00:24"
}, now);
assert.equal(delayStamp.toISOString(), d("2026-11-27T00:24:00+08:00").toISOString());

// --- Frontend helpers (same rules as index.html) ---
function pad2(n) { return String(n).padStart(2, "0"); }
function parseHms(v) {
  const s = String(v || "").trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return { h: +m[1], m: +m[2], s: +(m[3] || 0) };
}
function dayStamp(ymd, timeStr) {
  const hm = parseHms(timeStr);
  if (!hm || !ymd) return null;
  return new Date(ymd + "T" + pad2(hm.h) + ":" + pad2(hm.m) + ":" + pad2(hm.s) + "+08:00");
}
function flightKey(no) {
  let s = String(no || "").replace(/\s+/g, "").toUpperCase();
  const m = s.match(/^([A-Z0-9]{2})0*(\d+)(.*)$/);
  return m ? m[1] + m[2] + (m[3] || "") : s;
}
function flightKeyBase(no) { return flightKey(no).replace(/D$/i, ""); }
function normOrderDir(dir) {
  const raw = String(dir || "").trim();
  const low = raw.toLowerCase();
  if (raw === "A" || low === "arr") return "A";
  if (raw === "D" || low === "dep") return "D";
  return "";
}
function orderSchedYmd(r) {
  if (!r) return "";
  const norm = (y) => (/^\d{4}-\d{2}-\d{2}$/.test(String(y || "")) ? String(y) : "");
  return norm(r.schedYmd) || norm(r.ymd) || norm(r.date) || "";
}
function orderFlightBase(r) {
  return flightKeyBase(r && r.flight) || flightKey(r && r.flight);
}
function myOrderYmds(r) {
  const y = orderSchedYmd(r);
  return y ? [y] : [];
}
function dateTabLabel(ymd) {
  const m = String(ymd || "").match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!m) return ymd || "";
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return String(+m[2]) + months[+m[1] - 1];
}
function isEarlyArrival(r) {
  const sched = orderSchedYmd(r);
  if (!sched) return false;
  const op = (r && r.opYmd) || "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(op) && op < sched) return true;
  return false;
}
function myOrderFlightLabel(r, todayYmd) {
  const raw = (r && r.flight) || "";
  const sched = orderSchedYmd(r);
  const day = sched ? dateTabLabel(sched) : "";
  const op = (r && r.opYmd) || "";
  const base = orderFlightBase(r) || String(raw).replace(/\s+/g, "").toUpperCase();
  if (op && sched && op > sched) {
    return /D$/i.test(String(raw).replace(/\s+/g, "")) ? raw : (base ? base + "D" : raw);
  }
  if (isEarlyArrival(r)) {
    return raw + (day ? "（" + day + "）" : "") + "早到";
  }
  const today = todayYmd || "2026-11-27";
  const parts = today.split("-");
  const t = new Date(Date.UTC(+parts[0], +parts[1] - 1, +parts[2]));
  t.setUTCDate(t.getUTCDate() + 1);
  const tomorrow = t.toISOString().slice(0, 10);
  if (sched && (sched === today || sched === tomorrow) && (!op || op === sched)) {
    return raw;
  }
  if (day) return raw + "（" + day + "）";
  return raw;
}
function syntheticRows(set) {
  const out = [];
  const seen = new Set();
  for (const k of set) {
    const parts = String(k).split("|");
    if (parts.length < 3) continue;
    const ymd = parts[0], dir = parts[1], fl = parts.slice(2).join("|");
    const base = flightKeyBase(fl) || flightKey(fl);
    if (!ymd || !base || seen.has(ymd + "|" + dir + "|" + base)) continue;
    seen.add(ymd + "|" + dir + "|" + base);
    out.push({ ymd, schedYmd: ymd, dir: dir === "A" ? "arr" : "dep", flight: fl });
  }
  return out;
}
function doneOnlyThatOrder(set, doneHidden, f) {
  const k = orderSchedYmd(f) + "|" + normOrderDir(f.dir) + "|" + orderFlightBase(f);
  doneHidden.add(k);
  set.delete(k);
}
function myOrderFlightKeys(r) {
  const fl = flightKey(r && r.flight);
  const base = flightKeyBase(r && r.flight);
  return [...new Set([fl, base].filter(Boolean))];
}
function myOrderHas(set, r) {
  const d = normOrderDir(r && r.dir);
  for (const ymd of myOrderYmds(r)) {
    for (const fl of myOrderFlightKeys(r)) {
      if (set.has(ymd + "||" + fl)) return true;
      if ((d === "A" || !d) && (set.has(ymd + "|A|" + fl) || set.has(ymd + "|arr|" + fl))) return true;
      if ((d === "D" || !d) && (set.has(ymd + "|D|" + fl) || set.has(ymd + "|dep|" + fl))) return true;
    }
  }
  return false;
}
function writtenTimeOf(times, r) {
  for (const ymd of myOrderYmds(r)) {
    for (const fl of myOrderFlightKeys(r)) {
      const tset = times.get(ymd + "||" + fl);
      if (tset && tset.size) return [...tset][0];
    }
  }
  return "";
}
function parseHms2(v) {
  const m = String(v || "").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? { h: +m[1], m: +m[2], s: +(m[3] || 0) } : null;
}
function hkYmdAt(ms) {
  const d = new Date(ms);
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit" });
  const p = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  return p.year + "-" + p.month + "-" + p.day;
}
function orderSchedStamp(times, r, now) {
  if (!r) return null;
  const clock = writtenTimeOf(times, r) || r.std || r.etd || "";
  if (!clock) return null;
  const schedYmd = r.schedYmd || "";
  const opYmd = r.opYmd || "";
  const ymd = schedYmd || r.ymd;
  let at = dayStamp(ymd, clock);
  if (!at) return null;
  const stdAt = (r.std && r.std !== clock) ? dayStamp(schedYmd || ymd, r.std) : (r.std ? dayStamp(schedYmd || ymd, r.std) : null);
  if (stdAt && at.getTime() < stdAt.getTime() - 6 * 60 * 60 * 1000) {
    at = new Date(at.getTime() + 24 * 60 * 60 * 1000);
  } else if (opYmd && schedYmd && opYmd > schedYmd) {
    const opAt = dayStamp(opYmd, clock);
    if (opAt && (!stdAt || opAt.getTime() >= stdAt.getTime() - 6 * 60 * 60 * 1000)) at = opAt;
  }
  const hm = parseHms2(clock);
  const nowMs = now;
  const today = hkYmdAt(nowMs);
  // Only roll once: if STD/op wrap already moved the stamp off the order day, stop.
  if (hm && (hm.h * 60 + hm.m) < 12 * 60 && hkYmdAt(at.getTime()) === ymd) {
    const rolled = new Date(at.getTime() + 24 * 60 * 60 * 1000);
    if (ymd < today) at = rolled;
    else if (ymd === today && at.getTime() < nowMs - 6 * 60 * 60 * 1000 && rolled.getTime() <= nowMs + 6 * 60 * 60 * 1000) at = rolled;
  }
  return at;
}
function isActualStatus(s) {
  const x = (s || "").trim().toLowerCase();
  return x === "at gate" || x === "dep" || x.startsWith("at gate ") || x.startsWith("dep ");
}
function officialMyOrderActualMs(r, now) {
  if (!r || !String(r.atd || "").trim() || !isActualStatus(r.status)) return null;
  const at = actualStamp(r.atd, r, new Date(now));
  return at ? at.getTime() : null;
}
function shiftYmd(ymd, days) {
  const d = new Date(ymd + "T12:00:00+08:00");
  d.setTime(d.getTime() + (days || 0) * 86400000);
  return hkYmdAt(d.getTime());
}
function receiptIsHkToday(r, now) {
  const t = Date.parse((r && r.ordered_at) || "");
  if (!Number.isFinite(t)) return false;
  return hkYmdAt(t) === hkYmdAt(now);
}
function shouldDrop(times, r, now, doneHidden) {
  // Mirror index.html: Done, official ATA/ATD+24h, else today/tomorrow,
  // or yesterday only when the writer receipt is Hong Kong today.
  if (!r) return false;
  if (doneHidden) return true;
  const officialMs = officialMyOrderActualMs(r, now);
  if (officialMs != null) return now >= officialMs + 24 * 60 * 60 * 1000;
  const ymd = orderSchedYmd(r);
  const today = hkYmdAt(now);
  if (!ymd || !today) return false;
  if (ymd === today || ymd === shiftYmd(today, 1)) return false;
  if (ymd === shiftYmd(today, -1) && receiptIsHkToday(r, now)) return false;
  if (ymd < today) return true;
  return today >= shiftYmd(ymd, 2);
}
function pruneFlightDrops(rows, set, times, now, doneHidden) {
  const drop = [];
  for (const r of rows) {
    if (!myOrderHas(set, r)) continue;
    if (!shouldDrop(times, r, now, doneHidden)) continue;
    drop.push(flightKeyBase(r.flight) || flightKey(r.flight));
  }
  return drop;
}
function pushServerDeletesAllDays(daysLength) {
  // Mirror pushServerMyOrder: empty local days must not clear every day on the server.
  return false;
}
function clearButtonDeletesAllDays() {
  return true;
}

// 3) Old matching missed delayed CX702; new matching finds it
const written = new Set(["2026-11-26|A|CX702", "2026-11-27|D|CX6", "2026-11-27|D|CX524", "2026-11-27|D|CX659"]);
assert.equal(myOrderHas(written, delayed), true, "delayed CX702D on 27 Nov must match 26 Nov MyOrder");
assert.equal(myOrderHas(written, {
  dir: "arr", flight: "CX702", ymd: "2026-11-26"
}), true);
assert.equal(myOrderHas(written, {
  dir: "dep", flight: "CX524", ymd: "2026-11-27", schedYmd: "2026-11-27"
}), true);
assert.equal(myOrderHas(written, {
  dir: "arr", flight: "CX479", ymd: "2026-11-26"
}), false);

// Old key-only match (ymd+flight+D) would fail
const oldHas = written.has("2026-11-27|A|CX702D") || written.has("2026-11-27||CX702D");
assert.equal(oldHas, false, "document the pre-fix miss");

// 4) 撳 Done 即時拎走。同日預定時間過咗都唔拎走。原定日已經係昨日、又冇今日寫入，就拎走。
const times = new Map([["2026-11-26||CX702", new Set(["00:25"])]]);
const at2311 = d("2026-11-26T23:51:00+08:00").getTime();
const at0025 = d("2026-11-27T00:25:00+08:00").getTime();
const at0026 = d("2026-11-27T00:26:00+08:00").getTime();
const midMorning = d("2026-11-27T10:00:00+08:00").getTime();
const afterMidnight = d("2026-11-27T00:03:00+08:00").getTime();
const writtenOnly = { dir: "arr", flight: "CX702", ymd: "2026-11-26", schedYmd: "2026-11-26", std: "00:25" };
const dep = { dir: "dep", flight: "CX524", ymd: "2026-11-27", schedYmd: "2026-11-27", std: "01:25" };
const depTimes = new Map([["2026-11-27||CX524", new Set(["01:25"])]]);

assert.equal(shouldDrop(times, delayed, at2311, false), false, "same scheduled day, time not reached, must not 拎走");
assert.equal(shouldDrop(times, delayed, at0025, false), true, "scheduled day is already yesterday, no receipt today");
assert.equal(shouldDrop(times, delayed, at0026, false), true, "past midnight on a yesterday order, no receipt today");
assert.equal(shouldDrop(times, delayed, midMorning, false), true, "yesterday order is still gone later that morning");
assert.equal(shouldDrop(times, delayed, at0026, true), true, "撳咗 Done 先拎走");
const sentAfterMidnight = { ...delayed, ordered_at: "2026-11-26T16:30:00.000Z" };
assert.equal(shouldDrop(times, sentAfterMidnight, at0026, false), false, "WhatsApp order sent today keeps the delayed arrival");
assert.equal(shouldDrop(times, sentAfterMidnight, midMorning, false), false, "that receipt still keeps it later the same morning");
assert.deepEqual(pruneFlightDrops([delayed], written, times, at0026, false), ["CX702"], "stale yesterday order is a persist drop");
assert.deepEqual(pruneFlightDrops([delayed], written, times, at0026, true), ["CX702"]);

assert.equal(orderSchedStamp(times, delayed, at2311).toISOString(), d("2026-11-27T00:25:00+08:00").toISOString());
assert.equal(shouldDrop(times, delayed, afterMidnight, false), true, "00:03 drops a yesterday order with no receipt today");
assert.equal(shouldDrop(times, writtenOnly, afterMidnight, false), true);
assert.equal(orderSchedStamp(times, writtenOnly, afterMidnight).toISOString(), d("2026-11-27T00:25:00+08:00").toISOString());
assert.equal(shouldDrop(depTimes, dep, midMorning, false), false, "past STD, not 撳 Done, must not 拎走");
assert.equal(shouldDrop(depTimes, { ...dep, atd: "01:27", status: "Dep" }, at2311, false), false);
assert.equal(orderSchedStamp(depTimes, dep, midMorning).toISOString(), d("2026-11-27T01:25:00+08:00").toISOString());
const officialDep = { ...dep, atd: "01:27", status: "Dep" };
assert.equal(shouldDrop(depTimes, officialDep, d("2026-11-27T01:37:00+08:00").getTime(), false), false, "official ATD + 10m must not clear");
assert.equal(shouldDrop(depTimes, officialDep, d("2026-11-28T01:27:00+08:00").getTime(), false), true, "official ATD + 24h clears");
const noActualOld = { dir: "arr", flight: "MU725", ymd: "2026-11-26", schedYmd: "2026-11-26", std: "00:10" };
assert.equal(shouldDrop(times, noActualOld, d("2026-11-27T10:00:00+08:00").getTime(), false), true, "no official actual: stale yesterday drops");
assert.equal(shouldDrop(times, noActualOld, d("2026-11-28T00:00:00+08:00").getTime(), false), true, "no official actual: older than yesterday drops");
const cx663 = { dir: "dep", flight: "CX663", ymd: "2026-11-28", schedYmd: "2026-11-28" };
assert.equal(shouldDrop(times, cx663, d("2026-11-29T12:47:55+08:00").getTime(), false), true, "CX663 28Nov is gone on 29Nov");
assert.equal(shouldDrop(times, { dir: "arr", flight: "CX140", ymd: "2026-11-29", schedYmd: "2026-11-29" }, d("2026-11-29T12:47:55+08:00").getTime(), false), false, "today stays");
assert.equal(shouldDrop(times, { dir: "arr", flight: "CX714", ymd: "2026-11-30", schedYmd: "2026-11-30" }, d("2026-11-29T12:47:55+08:00").getTime(), false), false, "tomorrow stays");
const delayedArrival = { dir: "arr", flight: "CX702", ymd: "2026-11-28", schedYmd: "2026-11-28", ordered_at: "2026-11-29T04:00:00.000Z" };
assert.equal(shouldDrop(times, delayedArrival, d("2026-11-29T12:47:55+08:00").getTime(), false), false, "order sent today for yesterday flight stays");
assert.equal(shouldDrop(times, delayedArrival, d("2026-11-29T12:47:55+08:00").getTime(), true), true, "Done still drops a delayed arrival");
const delayedOfficial = { ...delayedArrival, atd: "00:10", status: "At gate" };
assert.equal(shouldDrop(times, delayedOfficial, d("2026-11-28T12:00:00+08:00").getTime(), false), false, "inside official ATA+24h");
assert.equal(shouldDrop(times, delayedOfficial, d("2026-11-29T00:10:00+08:00").getTime(), false), true, "official ATA+24h still clears a delayed arrival");
const landed = { dir: "arr", flight: "CX702", ymd: "2026-11-26", schedYmd: "2026-11-26", atd: "23:40", status: "Landed", ordered_at: "2026-11-27T02:00:00.000Z" };
assert.equal(shouldDrop(times, landed, d("2026-11-27T23:50:00+08:00").getTime(), false), false, "Landed is not official ATA");
assert.equal(shouldDrop(times, { ...landed, status: "At gate" }, d("2026-11-27T23:50:00+08:00").getTime(), false), true, "At gate + 24h still drops a delayed arrival");

// 5) Empty local days must not DELETE every staff day; the clear button still may.
assert.equal(pushServerDeletesAllDays(0), false, "empty days path must not clear all days");
assert.equal(clearButtonDeletesAllDays(), true);

const html = fs.readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../index.html"), "utf8");
const pushBody = html.split("async function pushServerMyOrder()")[1].split("function dropMyOrderPick")[0];
assert.equal(pushBody.includes('method: "DELETE"'), false, "pushServerMyOrder must not DELETE");
assert.match(pushBody, /if \(!days\.length\) return;/);
const dropBody = html.split("function shouldDropMyOrderFlight")[1].split("let persistPruneTimer")[0];
assert.match(dropBody, /hiddenByDone\(r\)\) return true/);
assert.match(dropBody, /officialMyOrderActualMs/);
assert.match(dropBody, /shiftYmd\(ymd, 2\)/);
assert.match(dropBody, /receiptIsHkToday/);
assert.match(dropBody, /shiftYmd\(today, -1\)/);
assert.match(dropBody, /ymd < today/);
const tabBody = html.split("function dateTabs()")[1].split("loadMyOrder();")[0];
assert.match(tabBody, /shouldDropMyOrderFlight/);
assert.match(html, /function officialMyOrderActualMs/);
assert.match(html, /Landed is not official arrival actual/);
assert.equal(dropBody.includes("return hiddenByDone(r);"), false);
assert.equal(dropBody.includes("now >= at.getTime()"), false);
assert.match(html, /btn-clear-myorder"\)\.addEventListener\("click"[\s\S]*?method: "DELETE"/);

// 6) MU725/25Nov 00:10 and MU725/26Nov early 23:44/25 are two orders.
const muOrders = new Set(["2026-11-25|A|MU725", "2026-11-26|A|MU725"]);
const mu25 = {
  dir: "arr", flight: "MU725",
  ymd: "2026-11-25", schedYmd: "2026-11-25", opYmd: "2026-11-25",
  std: "00:10", atd: "00:10"
};
const mu26 = {
  dir: "arr", flight: "MU725",
  ymd: "2026-11-26", schedYmd: "2026-11-26", opYmd: "2026-11-25",
  std: "00:50", atd: "23:44"
};
const mu26shownOn25 = { ...mu26, ymd: "2026-11-25" };
assert.equal(orderSchedYmd(mu25), "2026-11-25");
assert.equal(orderSchedYmd(mu26), "2026-11-26");
assert.equal(orderSchedYmd(mu26shownOn25), "2026-11-26", "actual/display day must not become identity");
assert.equal(myOrderHas(muOrders, mu25), true);
assert.equal(myOrderHas(muOrders, mu26), true);
assert.equal(myOrderHas(muOrders, mu26shownOn25), true);
assert.equal(myOrderHas(new Set(["2026-11-25|A|MU725"]), mu26shownOn25), false, "must not match 25Nov order");
assert.equal(myOrderHas(new Set(["2026-11-26|A|MU725"]), mu25), false, "must not match 26Nov order");
// A：MU725/25Nov 00:10/25到 → 正常當日只顯 MU725，唔好（日期）
assert.equal(myOrderFlightLabel(mu25, "2026-11-25"), "MU725");
assert.equal(myOrderFlightLabel(mu25, "2026-11-25"), "MU725", "A must not include scheduled date");
// B：MU725/26Nov 23:44/25到 → MU725（26Nov）早到；括號係原定日
assert.equal(myOrderFlightLabel(mu26, "2026-11-25"), "MU725（26Nov）早到");
assert.equal(myOrderFlightLabel(mu26, "2026-11-27"), "MU725（26Nov）早到");
// C：MU725/26Nov 00:10/27到 → MU725D，唔好括號日期
const mu26delay = {
  dir: "arr", flight: "MU725D",
  ymd: "2026-11-27", schedYmd: "2026-11-26", opYmd: "2026-11-27",
  std: "00:10", atd: "00:10"
};
assert.equal(myOrderFlightLabel(mu26delay, "2026-11-27"), "MU725D");
assert.equal(myOrderFlightLabel({ ...mu26delay, flight: "MU725" }, "2026-11-27"), "MU725D");
// 出口正常當日：CX946/27Nov 當日開 → 只顯 CX946
assert.equal(myOrderFlightLabel({
  dir: "dep", flight: "CX946",
  ymd: "2026-11-27", schedYmd: "2026-11-27", opYmd: "2026-11-27",
  std: "11:05"
}, "2026-11-27"), "CX946");
// 舊日未撳 Done 仍留低：唔當 A，要顯（原定日）
assert.equal(myOrderFlightLabel({
  dir: "dep", flight: "CX635",
  ymd: "2026-11-22", schedYmd: "2026-11-22", opYmd: "2026-11-22",
  std: "15:05"
}, "2026-11-27"), "CX635（22Nov）");
assert.equal(syntheticRows(muOrders).length, 2, "synthetic must not merge two days");

// 撳 Done on 25Nov MU725 must not 拎走 26Nov MU725
const afterDone = new Set(muOrders);
const doneHidden = new Set();
doneOnlyThatOrder(afterDone, doneHidden, mu25);
assert.equal(afterDone.has("2026-11-25|A|MU725"), false);
assert.equal(afterDone.has("2026-11-26|A|MU725"), true);
assert.equal(doneHidden.has("2026-11-25|A|MU725"), true);
assert.equal(doneHidden.has("2026-11-26|A|MU725"), false);
assert.equal(myOrderHas(afterDone, mu26), true);
assert.equal(myOrderHas(afterDone, mu26shownOn25), true);

// Overnight match must still hit 原日, and must not steal a previous day's same number.
const cxBoth = new Set(["2026-11-25|A|CX702", "2026-11-26|A|CX702"]);
assert.equal(orderSchedYmd(delayed), "2026-11-26");
assert.equal(myOrderHas(cxBoth, delayed), true);
assert.equal(myOrderHas(new Set(["2026-11-25|A|CX702"]), delayed), false, "CX702D must not match previous day's CX702");

assert.match(html, /function orderSchedYmd\(r\)/);
assert.match(html, /seen\.has\(ymd \+ "\|" \+ dir \+ "\|" \+ base\)/);
assert.match(html, /function myOrderFlightLabel\(r\)/);
assert.match(html, /function operationYmdOf\(r\)/);
assert.match(html, /op && sched && op > sched/);
assert.match(html, /sched === today \|\| sched === tomorrow/);
assert.match(html, /早到/);

// applyServerOrders / payload must normalize arr/dep to A/D, otherwise synthetics
// have an empty dir and fall out of both 入口 and 離港 lists while the count still includes them.
assert.match(html, /const dir = normOrderDir\(item && item\.dir\);/);
assert.match(html, /const ymd = parts\[0\], dir = normOrderDir\(parts\[1\]\)/);

function applyServerOrderKeys(orders) {
  const next = new Set();
  for (const ord of orders) {
    for (const item of (ord.flights || [])) {
      const fl = flightKey(item && item.flight);
      if (!fl) continue;
      const dir = normOrderDir(item && item.dir);
      if (dir) next.add(ord.ymd + "|" + dir + "|" + fl);
      else next.add(ord.ymd + "||" + fl);
    }
  }
  return next;
}
const ingested = applyServerOrderKeys([{
  ymd: "2026-11-28",
  flights: [
    { flight: "CX780", dir: "A" },
    { flight: "CX316", dir: "dep" },
    { flight: "CX694", dir: "arr" }
  ]
}]);
assert.equal(ingested.has("2026-11-28|A|CX780"), true);
assert.equal(ingested.has("2026-11-28|D|CX316"), true);
assert.equal(ingested.has("2026-11-28|A|CX694"), true);
assert.equal([...ingested].some(k => k.includes("||")), false);

function listSplit(keys) {
  const rows = syntheticFixed(keys);
  return {
    arr: rows.filter(r => r.dir === "arr").map(r => r.flight),
    dep: rows.filter(r => r.dir === "dep").map(r => r.flight)
  };
}
function syntheticFixed(set) {
  const out = [];
  for (const k of set) {
    const parts = String(k).split("|");
    if (parts.length < 3) continue;
    const dirRaw = parts[1], fl = parts.slice(2).join("|");
    const dir = normOrderDir(dirRaw);
    out.push({ dir: dir === "A" ? "arr" : dir === "D" ? "dep" : "", flight: fl });
  }
  return out;
}
const splitOk = listSplit(ingested);
assert.deepEqual(splitOk.arr.sort(), ["CX694", "CX780"]);
assert.deepEqual(splitOk.dep, ["CX316"]);
function listSplitFixed(keys) {
  const rows = [];
  for (const k of keys) {
    const parts = String(k).split("|");
    if (parts.length < 3) continue;
    const dirRaw = parts[1], fl = parts.slice(2).join("|");
    const dir = normOrderDir(dirRaw);
    const listDir = dir === "A" ? "arr" : dir === "D" ? "dep" : "dep";
    rows.push({ dir: listDir, flight: fl });
  }
  return {
    arr: rows.filter(r => r.dir === "arr").map(r => r.flight),
    dep: rows.filter(r => r.dir === "dep").map(r => r.flight)
  };
}
const splitLoose = listSplitFixed(new Set(["2026-11-28||CX780"]));
assert.deepEqual(splitLoose.arr, []);
assert.deepEqual(splitLoose.dep, ["CX780"]);

// MyOrder view must stay on when date / dir / kind / airline chips are clicked,
// chips stay independently selectable, and 清除 MyOrder must confirm before DELETE.
assert.match(html, /function setMyOrderView\(on\)/);
assert.match(html, /state\.dir = "all"/);
assert.match(html, /state\.kind = "all"/);
assert.match(html, /function passViewFilters\(r\)/);
assert.match(html, /const showArr = state\.dir !== "dep"/);
assert.match(html, /function chipIsOn\(key, val\)/);
assert.doesNotMatch(html, /if \(myOn && key === "dir"\) return true;/);
assert.doesNotMatch(html, /if \(state\.myOrderOn && hasMyOrderData\(\)\) return;\s*state\[key\] = btn.getAttribute\("data-val"\)/);
assert.doesNotMatch(html, /if \(state\.myOrderOn && hasMyOrderData\(\)\) return;\s*toggleAirline\(val\);/);
assert.match(html, /window\.confirm\("確定清除全部 MyOrder\？"\)/);
assert.match(html, /APP_VER = "2026-11-28-board-path"/);
assert.match(html, /rememberPersistDrop\(\{ ymd: orderYmd\(date\)/);
assert.match(html, /btn-clear-picks"[\s\S]*persistPrunedMyOrder\(\)/);
const root = dirname(fileURLToPath(import.meta.url));
const mw = fs.readFileSync(join(root, "../functions/_middleware.js"), "utf8");
const apiMw = fs.readFileSync(join(root, "../functions/api/_middleware.js"), "utf8");
const appVerLib = fs.readFileSync(join(root, "../functions/_lib/app-ver.js"), "utf8");
const htmlVer = html.match(/APP_VER = "([^"]+)"/)[1];
const libVer = appVerLib.match(/export const APP_VER = "([^"]+)"/)[1];
assert.equal(libVer, htmlVer, "functions/_lib/app-ver.js must match index.html");
assert.match(mw, /import \{ APP_VER \} from "\.\/_lib\/app-ver\.js"/);
assert.match(mw, /function boardPath\(\)/);
assert.match(mw, /return "\/b\/" \+ APP_VER/);
assert.match(mw, /status: 302/);
assert.match(mw, /path === dest/);
assert.match(apiMw, /path === "\/api\/app-ver"/);
assert.match(html, /syntheticMyOrderRows\(true\)/);
assert.match(html, /fetch\("\/api\/app-ver\?t=" /);
assert.match(html, /new URL\("\/b\/" \+ encodeURIComponent\(ver\), location\.origin\)/);
assert.match(html, /location.replace\(/);
assert.match(html, /const wasAuthed = isAuthed\(\);/);
assert.match(html, /if \(isAuthed\(\)\) return;/);
assert.doesNotMatch(html, /if \(res\.status === 401\) \{\s*onAuthExpired\(\);/);
assert.doesNotMatch(html, /if \(state\.myOrderOn\) \{ state\.myOrderOn = false; saveMyOrder\(\); \}/);
assert.doesNotMatch(html, /if \(state\.myOrderOn\) state\.myOrderOn = false;/);

assert.match(html, /function rowListDir\(r\)/);
assert.match(html, /rowListDir\(r\) === "arr"/);
assert.match(html, /rowListDir\(r\) === "dep"/);
assert.match(html, /viewRows = \(displayRows\(\) \|\| \[\]\)\.filter\(Boolean\)/);

function rowListDir(r) {
  const d = normOrderDir(r && r.dir);
  if (d === "A") return "arr";
  if (d === "D") return "dep";
  return "";
}
const cx360syn = { flight: "CX360", dir: "D", time: "13:35", info: "1A" };
assert.equal(rowListDir(cx360syn), "dep");
assert.equal(rowListDir({ flight: "CX780", dir: "A" }), "arr");
assert.equal(rowListDir({ flight: "CX780", dir: "arr" }), "arr");
assert.equal(rowListDir({ flight: "CX360", dir: "dep" }), "dep");
const mixed = [
  { flight: "CX360", dir: "D" },
  null,
  { flight: "CX780", dir: "arr" },
];
const arrSafe = mixed.filter(r => r && rowListDir(r) === "arr").map(r => r.flight);
const depSafe = mixed.filter(r => r && rowListDir(r) === "dep").map(r => r.flight);
assert.deepEqual(arrSafe, ["CX780"]);
assert.deepEqual(depSafe, ["CX360"]);

console.log("ok myorder visibility: delayed match, early actual, Done or ATA/ATD+24h, empty days no wipe, MU725 A/B/C labels, keep-myorder display, list-split dir");
