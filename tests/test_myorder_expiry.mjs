import assert from "node:assert/strict";
import {
  buildOfficialActualIndex,
  lookupOfficialActual,
  shouldExpireMyOrderFlight,
  pruneExpiredFlights,
  shouldDeleteEmptyOrderRow,
  officialActualMs,
  shiftYmd,
  EXPIRE_AFTER_MS,
} from "../functions/_lib/myorder-expiry.js";

const today = "2026-11-28";
const yday = "2026-11-27";
const older = "2026-11-26";
const morning = Date.parse("2026-11-28T06:45:00+08:00");
const justAfterMidnight = Date.parse("2026-11-28T00:05:00+08:00");

function idx(rowsByYmd) {
  return buildOfficialActualIndex(
    Object.entries(rowsByYmd).map(([ymd, rows]) => ({ ymd, rows }))
  );
}

// Official 23:50 actual is not cleared 10 minutes later (not midnight of next day).
{
  const official = { ata: "23:50", feedYmd: yday };
  assert.equal(shouldExpireMyOrderFlight({ ymd: yday, flight: "CX524", dir: "D" }, official, justAfterMidnight, today), false);
  const expireAt = officialActualMs(yday, "23:50") + EXPIRE_AFTER_MS;
  assert.equal(shouldExpireMyOrderFlight({ ymd: yday, flight: "CX524", dir: "D" }, official, expireAt - 1, today), false);
  assert.equal(shouldExpireMyOrderFlight({ ymd: yday, flight: "CX524", dir: "D" }, official, expireAt, today), true);
}

// Today / tomorrow stay unless official actual + 24h has passed.
{
  const noOfficial = null;
  assert.equal(shouldExpireMyOrderFlight({ ymd: today, flight: "CX140", dir: "A" }, noOfficial, morning, today), false);
  assert.equal(shouldExpireMyOrderFlight({ ymd: "2026-11-29", flight: "CX714", dir: "A" }, noOfficial, morning, today), false);
  const official = { ata: "06:03", feedYmd: today };
  assert.equal(shouldExpireMyOrderFlight({ ymd: today, flight: "CX714", dir: "A" }, official, morning, today), false);
  const later = officialActualMs(today, "06:03") + EXPIRE_AFTER_MS;
  assert.equal(shouldExpireMyOrderFlight({ ymd: today, flight: "CX714", dir: "A" }, official, later, "2026-11-29"), true);
}

// No official actual: clear only when HK today >= ymd+2 (yesterday leftovers stay).
{
  assert.equal(shouldExpireMyOrderFlight({ ymd: yday, flight: "CX2074D", dir: "A" }, null, morning, today), false);
  assert.equal(shouldExpireMyOrderFlight({ ymd: older, flight: "MU725", dir: "A" }, null, morning, today), true);
  assert.equal(shouldExpireMyOrderFlight({ ymd: "2026-11-25", flight: "CX505", dir: "A" }, null, morning, today), true);
}

// Do not guess from MyOrder `time` (often STA/STD).
{
  const rec = { ymd: yday, flight: "CX251", dir: "D", time: "23:00" };
  assert.equal(shouldExpireMyOrderFlight(rec, null, morning, today), false);
  const official = { ata: "23:45", feedYmd: yday };
  assert.equal(shouldExpireMyOrderFlight(rec, official, morning, today), false, "still inside 24h of official ATD, ignore MyOrder time");
}

// Delayed overnight: official actual lives on ymd+1 as flight+D.
{
  const officialIndex = idx({
    [today]: [{ flight: "CX702D", dir: "A", ata: "00:24", eta: "00:10" }],
    [yday]: [{ flight: "CX702", dir: "A", ata: "", eta: "23:00" }],
  });
  const hit = lookupOfficialActual(officialIndex, "CX702", yday, "A");
  assert.ok(hit);
  assert.equal(hit.ata, "00:24");
  assert.equal(hit.feedYmd, today);
  const expireAt = officialActualMs(today, "00:24") + EXPIRE_AFTER_MS;
  const flights = [{ flight: "CX702", dir: "A", time: "23:00" }];
  assert.deepEqual(pruneExpiredFlights(flights, yday, officialIndex, expireAt - 1, today), flights);
  assert.deepEqual(pruneExpiredFlights(flights, yday, officialIndex, expireAt, "2026-11-29"), []);
}

// excel ata is official; eta/STA-only rows are not official actuals.
{
  const officialIndex = idx({
    [today]: [{ flight: "CX140", dir: "A", ata: "", eta: "07:49" }],
  });
  assert.equal(lookupOfficialActual(officialIndex, "CX140", today, "A"), null);
  assert.deepEqual(
    pruneExpiredFlights([{ flight: "CX140", dir: "A", time: "07:49" }], today, officialIndex, morning, today),
    [{ flight: "CX140", dir: "A", time: "07:49" }]
  );
}

// Ambiguous A/D with no stored dir: do not guess; fall back to ymd+2.
{
  const officialIndex = idx({
    [older]: [
      { flight: "CX418", dir: "A", ata: "14:01" },
      { flight: "CX418", dir: "D", ata: "16:10" },
    ],
  });
  assert.equal(lookupOfficialActual(officialIndex, "CX418", older, ""), null);
  assert.equal(shouldExpireMyOrderFlight({ ymd: older, flight: "CX418" }, null, morning, today), true);
}

// Single-dir match without stored dir is ok.
{
  const officialIndex = idx({
    [yday]: [{ flight: "CX702", dir: "A", ata: "23:04" }],
  });
  const hit = lookupOfficialActual(officialIndex, "CX702", yday, "");
  assert.ok(hit);
  assert.equal(hit.ata, "23:04");
}

// Empty leftover rows: delete old empty, keep today and rows with misc/flights.
{
  assert.equal(shouldDeleteEmptyOrderRow(older, [], [], today), true);
  assert.equal(shouldDeleteEmptyOrderRow(yday, [], [], today), true);
  assert.equal(shouldDeleteEmptyOrderRow(today, [], [], today), false);
  assert.equal(shouldDeleteEmptyOrderRow("2026-11-29", [], [], today), false);
  assert.equal(shouldDeleteEmptyOrderRow(older, [{ flight: "CX1", dir: "A" }], [], today), false);
  assert.equal(shouldDeleteEmptyOrderRow(older, [], [{ text: "2F MEAL", at: "2026-11-28T00:00:00.000Z" }], today), false);
}

// Yesterday's same flight number must not expire today's MyOrder.
{
  const officialIndex = idx({
    [yday]: [
      { flight: "CX752", dir: "A", ata: "10:57" },
      { flight: "CX710", dir: "A", ata: "11:23" },
    ],
    [today]: [
      { flight: "CX752", dir: "A", ata: "11:14" },
      { flight: "CX710", dir: "A", ata: "" },
      { flight: "CX360", dir: "D", ata: "" },
    ],
  });
  const afterYday = Date.parse("2026-11-28T11:30:00+08:00");
  const kept = [
    { flight: "CX752", dir: "A", time: "10:52" },
    { flight: "CX710", dir: "A", time: "11:23" },
    { flight: "CX360", dir: "D", time: "13:35" },
  ];
  assert.equal((lookupOfficialActual(officialIndex, "CX752", today, "A") || {}).feedYmd, today);
  assert.equal(lookupOfficialActual(officialIndex, "CX710", today, "A"), null);
  assert.equal(lookupOfficialActual(officialIndex, "CX360", today, "D"), null);
  assert.deepEqual(pruneExpiredFlights(kept, today, officialIndex, afterYday, today), kept);
}

assert.equal(shiftYmd(yday, 2), "2026-11-29");
console.log("test_myorder_expiry ok");
