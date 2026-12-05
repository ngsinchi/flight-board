import assert from "node:assert/strict";
import { applyDayDelay, mergeRows, dropUnsupportedDayDelays } from "../functions/_lib/flight-times.js";

function fvDepToday() {
  return {
    src: "FV", date: "today", dir: "dep", flight: "LD8073",
    ymd: "2026-11-21", schedYmd: "2026-11-21", opYmd: "",
    std: "23:40", etd: "05:00", atd: "05:12", st: "X4", status: "Dep"
  };
}
function fvArrEstimateToday() {
  return {
    src: "FV", date: "today", dir: "arr", flight: "LD8074",
    ymd: "2026-11-21", schedYmd: "2026-11-21", opYmd: "",
    std: "20:35", etd: "02:00", atd: "", st: "", status: "Est at"
  };
}
function officialYesterdayDelay() {
  return {
    src: "HKIA", date: "2026-11-20", dir: "dep", flight: "LD8073",
    ymd: "2026-11-20", schedYmd: "2026-11-20", opYmd: "2026-11-21",
    std: "23:40", etd: "", atd: "05:12", st: "", status: "Dep"
  };
}
function officialTonightEstimate() {
  return {
    src: "HKIA", date: "today", dir: "arr", flight: "LD8074",
    ymd: "2026-11-21", schedYmd: "2026-11-21", opYmd: "2026-11-22",
    std: "20:35", etd: "02:00", atd: "", st: "", status: "Est at"
  };
}
function officialTomorrowRegular() {
  return {
    src: "HKIA", date: "tomorrow", dir: "dep", flight: "LD8073",
    ymd: "2026-11-22", schedYmd: "2026-11-22", opYmd: "",
    std: "23:40", etd: "", atd: "", st: "", status: ""
  };
}

// 1) FV already-operated early actuals are yesterday's delay, not tomorrow's D
const operated = applyDayDelay(fvDepToday());
assert.equal(operated.dayDelay, true);
assert.equal(operated.flight, "LD8073D");
assert.equal(operated.schedYmd, "2026-11-20");
assert.equal(operated.ymd, "2026-11-21");
assert.equal(operated.opYmd, "2026-11-21");

// 2) FV estimate still shifts to tomorrow (genuine day delay)
const estimate = applyDayDelay(fvArrEstimateToday());
assert.equal(estimate.dayDelay, true);
assert.equal(estimate.flight, "LD8074D");
assert.equal(estimate.schedYmd, "2026-11-21");
assert.equal(estimate.ymd, "2026-11-22");
assert.equal(estimate.opYmd, "2026-11-22");

// 3) Official status date is unchanged
const official = applyDayDelay(officialYesterdayDelay());
assert.equal(official.flight, "LD8073D");
assert.equal(official.schedYmd, "2026-11-20");
assert.equal(official.ymd, "2026-11-21");

const officialEst = applyDayDelay(officialTonightEstimate());
assert.equal(officialEst.flight, "LD8074D");
assert.equal(officialEst.ymd, "2026-11-22");

// 4) Full merge: no false tomorrow LD8073D; keep genuine today D, tomorrow regular, and LD8074D
const fvTomorrowRegular = {
  src: "FV", date: "tomorrow", dir: "dep", flight: "LD8073",
  ymd: "2026-11-22", schedYmd: "2026-11-22", opYmd: "",
  std: "23:40", etd: "", atd: "", st: "", status: ""
};
const merged = mergeRows(
  [fvDepToday(), fvArrEstimateToday(), fvTomorrowRegular],
  [officialYesterdayDelay(), officialTonightEstimate(), officialTomorrowRegular()]
);

const keys = merged.map(r => [r.ymd, r.dir, r.flight].join("|")).sort();
assert.equal(merged.some(r => r.flight === "LD8073D" && r.ymd === "2026-11-22"), false, "must not invent tomorrow LD8073D");
assert.ok(merged.some(r => r.flight === "LD8073D" && r.ymd === "2026-11-21"), "keep genuine today LD8073D");
assert.ok(merged.some(r => r.flight === "LD8073" && r.ymd === "2026-11-22" && !r.dayDelay), "keep tomorrow regular LD8073");
assert.ok(merged.some(r => r.flight === "LD8074D" && r.ymd === "2026-11-22"), "keep genuine LD8074D");

// 5) If official is missing entirely, do not drop FV-only delays
const fvOnly = dropUnsupportedDayDelays([estimate], []);
assert.equal(fvOnly.length, 1);

// 6) Official knows the flight but not this delay window → drop
const falseTomorrowD = {
  src: "FV", date: "tomorrow", dir: "dep", flight: "LD8073D",
  ymd: "2026-11-22", schedYmd: "2026-11-21", opYmd: "2026-11-22",
  std: "23:40", etd: "05:00", atd: "05:12", st: "X4", status: "Dep", dayDelay: true
};
const cleaned = dropUnsupportedDayDelays(
  [falseTomorrowD, officialTomorrowRegular()],
  [officialYesterdayDelay(), officialTomorrowRegular()]
);
assert.equal(cleaned.some(r => r.flight === "LD8073D"), false);
assert.ok(cleaned.some(r => r.flight === "LD8073"));

console.log("ok day-delay stale actuals do not invent next-day D leftovers");
console.log("merged keys:", keys);
