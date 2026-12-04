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

// No official actual: keep today and tomorrow. A yesterday order with no receipt today is stale.
{
  assert.equal(shouldExpireMyOrderFlight({ ymd: yday, flight: "CX2074D", dir: "A" }, null, morning, today), true);
  assert.equal(shouldExpireMyOrderFlight({ ymd: older, flight: "MU725", dir: "A" }, null, morning, today), true);
  assert.equal(shouldExpireMyOrderFlight({ ymd: "2026-11-25", flight: "CX505", dir: "A" }, null, morning, today), true);
}

// 2026-11-29 12:47 HKT: CX663 / 28Nov with no new order today is gone. Today and tomorrow stay.
{
  const noon29 = Date.parse("2026-11-29T12:47:55+08:00");
  assert.equal(shouldExpireMyOrderFlight({ ymd: "2026-11-28", flight: "CX663", dir: "D" }, null, noon29, "2026-11-29"), true);
  assert.equal(shouldExpireMyOrderFlight({ ymd: "2026-11-29", flight: "CX140", dir: "A" }, null, noon29, "2026-11-29"), false);
  assert.equal(shouldExpireMyOrderFlight({ ymd: "2026-11-30", flight: "CX714", dir: "A" }, null, noon29, "2026-11-29"), false);
}

// WhatsApp order received today for a yesterday delayed arrival stays. An older receipt does not.
{
  const noon29 = Date.parse("2026-11-29T12:47:55+08:00");
  const fresh = { ymd: "2026-11-28", flight: "CX702", dir: "A", ordered_at: "2026-11-29T04:00:00.000Z" };
  assert.equal(shouldExpireMyOrderFlight(fresh, null, noon29, "2026-11-29"), false);
  const lateYesterday = { ...fresh, ordered_at: "2026-11-28T15:59:00.000Z" };
  assert.equal(shouldExpireMyOrderFlight(lateYesterday, null, noon29, "2026-11-29"), true);
  const olderFresh = { ymd: "2026-11-27", flight: "MU725", dir: "A", ordered_at: "2026-11-29T04:00:00.000Z" };
  assert.equal(shouldExpireMyOrderFlight(olderFresh, null, noon29, "2026-11-29"), true, "receipt today does not keep a flight older than yesterday");
}

// 22:00–23:59 arrivals written yesterday stay after midnight until Done.
// Done itself deletes the flight (see prune-scope); expiry must not drop them.
{
  const justAfter = justAfterMidnight;
  const daysLater = Date.parse("2026-12-05T08:00:00+08:00");
  const writtenLastNight = "2026-11-27T15:03:11.000Z"; // 23:03 HKT
  for (const time of ["22:00", "23:37", "23:59", "2337"]) {
    const rec = { ymd: yday, flight: "CX2048", dir: "A", time, ordered_at: writtenLastNight };
    assert.equal(shouldExpireMyOrderFlight(rec, null, justAfter, today), false, time + " stays just after midnight");
    assert.equal(shouldExpireMyOrderFlight(rec, null, morning, today), false, time + " stays in the morning");
    assert.equal(shouldExpireMyOrderFlight(rec, null, daysLater, "2026-12-05"), false, time + " stays until Done");
  }
  const arrDir = { ymd: yday, flight: "CX2048", dir: "arr", time: "23:37", ordered_at: writtenLastNight };
  assert.equal(shouldExpireMyOrderFlight(arrDir, null, morning, today), false, "dir arr is an arrival");
  const edgeBefore = { ymd: yday, flight: "CX100", dir: "A", time: "21:59", ordered_at: writtenLastNight };
  assert.equal(shouldExpireMyOrderFlight(edgeBefore, null, morning, today), true, "21:59 is outside the window");
  const depLate = { ymd: yday, flight: "CX251", dir: "D", time: "23:37", ordered_at: writtenLastNight };
  assert.equal(shouldExpireMyOrderFlight(depLate, null, morning, today), true, "a late departure is not the arrival window");
}

// Same-day official ATA in 22:00–23:59 keeps an earlier STA past ATA+24h.
// A next-day ATA on the same flight number does not.
{
  const staEarly = { ymd: yday, flight: "CX419", dir: "A", time: "21:10" };
  const sameDay = { ata: "22:05", feedYmd: yday };
  const after24h = officialActualMs(yday, "22:05") + EXPIRE_AFTER_MS;
  assert.equal(shouldExpireMyOrderFlight(staEarly, sameDay, morning, today), false);
  assert.equal(shouldExpireMyOrderFlight(staEarly, sameDay, after24h, "2026-11-29"), false, "late ATA stays until Done");
  const ataOnly = { ymd: yday, flight: "CX419", dir: "A", time: "" };
  assert.equal(shouldExpireMyOrderFlight(ataOnly, sameDay, after24h, "2026-11-29"), false);
  const otherOccurrence = { ata: "23:10", feedYmd: today };
  const daytime = { ymd: yday, flight: "CX100", dir: "A", time: "18:00" };
  const afterOther = officialActualMs(today, "23:10") + EXPIRE_AFTER_MS;
  assert.equal(
    shouldExpireMyOrderFlight(daytime, otherOccurrence, afterOther, "2026-11-30"),
    true,
    "tomorrow's late ATA is a different flight"
  );
}

// 00:13 is outside the board window, including when the order ymd was remapped onto yesterday.
{
  const cx507 = {
    ymd: yday, flight: "CX507", dir: "A", time: "00:13",
    ordered_at: "2026-11-27T15:07:31.000Z",
  };
  assert.equal(shouldExpireMyOrderFlight(cx507, null, justAfterMidnight, today), true);
  assert.equal(shouldExpireMyOrderFlight(cx507, null, morning, today), true);
}

// Do not guess from MyOrder `time` (often STA/STD). Official ATA/ATD+24h still wins over a fresh receipt.
{
  const rec = { ymd: yday, flight: "CX251", dir: "D", time: "23:00" };
  assert.equal(shouldExpireMyOrderFlight(rec, null, morning, today), true, "time is not a receipt");
  const official = { ata: "23:45", feedYmd: yday };
  assert.equal(shouldExpireMyOrderFlight(rec, official, morning, today), false, "still inside 24h of official ATD, ignore MyOrder time");
  const freshButLanded = {
    ymd: yday, flight: "CX702", dir: "A", ordered_at: "2026-11-28T02:00:00.000Z",
  };
  const landedOfficial = { ata: "00:10", feedYmd: yday };
  const after24h = officialActualMs(yday, "00:10") + EXPIRE_AFTER_MS;
  assert.equal(shouldExpireMyOrderFlight(freshButLanded, landedOfficial, after24h, "2026-11-29"), true, "official ATA/ATD+24h still drops a delayed arrival");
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
  // STA outside 22:00–23:59, so official ATA+24h still expires this delay.
  const flights = [{ flight: "CX702", dir: "A", time: "21:30" }];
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
