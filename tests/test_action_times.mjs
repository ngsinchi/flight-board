import assert from "node:assert/strict";
import { attachActionTimes, flightKey, timeFromJob, collectActionTimes } from "../functions/_lib/action-times.js";

assert.equal(flightKey("CX006D"), "CX6D");
assert.equal(flightKey("CX6D"), "CX6D");
assert.equal(timeFromJob("*_JIMMY_*：07:15\nSBY CX006 N23", "2026-11-23T01:00:00.000Z"), "07:15");

const times = "\uFEFFkey,flight,dir,eta,ata,bay\nCX6A,CX6,A,06:00,06:10,S25\nCX100D,CX100,D,08:15,,N1\n";
const jobs = [
  { status: "sent", action: "sby", body: "*_ANN_*：05:40\nSBY CX006 S25", flights: JSON.stringify([{ flight: "CX006", dir: "arr", ymd: "2026-11-23" }]), created_at: "2026-11-22T21:40:00.000Z", updated_at: "2026-11-22T21:41:00.000Z" },
  { status: "sent", action: "signed", body: "*_ANN_*：06:20\nCX006 Signed", flights: [{ flight: "CX6", dir: "arr", ymd: "2026-11-23" }], created_at: "2026-11-22T22:20:00.000Z", updated_at: "2026-11-22T22:21:00.000Z" },
  { status: "pending", action: "go_vcc", body: "*_ANN_*：06:30\nCX006 GO VCC", flights: [{ flight: "CX6", dir: "arr", ymd: "2026-11-23" }], created_at: "2026-11-22T22:30:00.000Z", updated_at: "2026-11-22T22:30:00.000Z" },
  { status: "sent", action: "go", body: "*_BOB_*：07:50\nCX100 GO", flights: [{ flight: "CX100", dir: "dep", ymd: "2026-11-23" }], created_at: "2026-11-22T23:50:00.000Z", updated_at: "2026-11-22T23:51:00.000Z" },
  { status: "sent", action: "done", body: "*_BOB_*：08:10\nCX100 AB", flights: [{ flight: "CX100", dir: "dep", ymd: "2026-11-23" }], created_at: "2026-11-23T00:10:00.000Z", updated_at: "2026-11-23T00:11:00.000Z" },
  { status: "sent", action: "ev_key", body: "*_BOB_*：09:00", flights: [{ flight: "CX100", dir: "dep", ymd: "2026-11-23" }], created_at: "2026-11-23T01:00:00.000Z", updated_at: "2026-11-23T01:00:00.000Z" }
];
const csv = attachActionTimes(times, jobs, "2026-11-23");
assert.match(csv, /^(\uFEFF)?key,flight,dir,eta,ata,bay,plan_bay,ymd,sby,signed_or_no_sup,go_vcc,go,done/m);
assert.match(csv, /CX6A,CX6,A,06:00,06:10,S25,,2026-11-23,05:40,06:20,,,/);
assert.match(csv, /CX100D,CX100,D,08:15,,N1,,2026-11-23,,,,07:50,08:10/);
assert.doesNotMatch(csv, /09:00/); // ev_key skipped
assert.doesNotMatch(csv, /06:30/); // pending not exported

// error job still attaches: press happened even if WhatsApp send failed
// empty body falls back to created_at (07:41 HKT from 2026-11-27T23:41:21.058Z)
const timesErr = "\uFEFFkey,flight,dir,eta,ata,bay\nCX156A,CX156,A,07:00,07:24,S25\nCX252A,CX252,A,07:10,07:28,S27\n";
const csvErr = attachActionTimes(timesErr, [
  { status: "error", action: "signed", body: "", flights: [{ flight: "CX156", dir: "arr", ymd: "2026-11-28" }], created_at: "2026-11-27T23:41:21.058Z", updated_at: "2026-11-27T23:45:00.000Z" },
  { status: "sent", action: "go_vcc", body: "*_C.LING_*：08:08\nCX156 GO VCC", flights: [{ flight: "CX156", dir: "arr", ymd: "2026-11-28" }], created_at: "2026-11-28T00:08:00.000Z", updated_at: "2026-11-28T00:08:10.000Z" },
  { status: "error", action: "signed", body: "*_C.LING_*：08:00\nCX252 Signed", flights: [{ flight: "CX252", dir: "arr", ymd: "2026-11-28" }], created_at: "2026-11-28T00:00:49.876Z", updated_at: "2026-11-28T00:01:10.000Z" },
  { status: "sent", action: "go_vcc", body: "*_C.LING_*：08:08\nCX252 GO VCC", flights: [{ flight: "CX252", dir: "arr", ymd: "2026-11-28" }], created_at: "2026-11-28T00:08:00.000Z", updated_at: "2026-11-28T00:08:10.000Z" }
], "2026-11-28");
assert.match(csvErr, /CX156A,CX156,A,07:00,07:24,S25,,2026-11-28,,07:41,08:08,,/);
assert.match(csvErr, /CX252A,CX252,A,07:10,07:28,S27,,2026-11-28,,08:00,08:08,,/);

// later no_sup replaces earlier signed on the same lock column
const csv2 = attachActionTimes(times, jobs.concat([
  { status: "sent", action: "no_sup", body: "*_ANN_*：06:35\nCX006\nNo Sup and all correct", flights: [{ flight: "CX006", dir: "arr", ymd: "2026-11-23" }], created_at: "2026-11-22T22:35:00.000Z", updated_at: "2026-11-22T22:36:00.000Z" }
]), "2026-11-23");
assert.match(csv2, /CX6A,CX6,A,06:00,06:10,S25,,2026-11-23,05:40,06:35,,,/);

// F/G values from the times feed must not be overwritten
assert.match(csv, /06:00,06:10,S25/);
// LD plan overlay stand goes to plan_bay and must not overwrite official bay
const csv3 = attachActionTimes(times, jobs, "2026-11-23", [
  { flight: "CX006", dir: "arr", st: "X7" },
  { flight: "LD327", dir: "dep", st: "X8" }
]);
assert.match(csv3, /CX6A,CX6,A,06:00,06:10,S25,X7,2026-11-23,05:40,06:20,,,/);
assert.match(csv3, /LD327D,LD327,D,,,,X8,2026-11-23,,,,,/);
assert.match(csv3, /06:00,06:10,S25,X7/);

// Official today row keeps today's ymd even if an older action is attached
const csv4 = attachActionTimes(
  "\uFEFFkey,flight,dir,eta,ata,bay\nCX840D,CX840,D,,,,\n",
  [{ status: "sent", action: "go", body: "*_BOB_*：15:42\nCX840 GO", flights: [{ flight: "CX840", dir: "dep", ymd: "2026-11-21" }], created_at: "2026-11-21T07:42:00.000Z", updated_at: "2026-11-21T07:42:00.000Z" }],
  "2026-11-24"
);
assert.match(csv4, /CX840D,CX840,D,,,,,2026-11-24,,,,15:42,/);
assert.doesNotMatch(csv4, /2026-11-21/);

console.log("ok action times attach, leading-zero keys, sent-or-error, pending excluded, F/G preserved, plan_bay");

// Mixed today+tomorrow official feed: keep each row's ymd and do not copy
// today's plan_bay or actions onto tomorrow's same flight number.
const mixedTimes = "\uFEFFkey,flight,dir,eta,ata,bay,ymd\nCX6A,CX6,A,06:00,06:10,S25,2026-11-29\nCX6A,CX6,A,06:05,,N10,2026-11-30\n";
const mixedCsv = attachActionTimes(
  mixedTimes,
  [
    { status: "sent", action: "go", body: "*_ANN_*：07:00\nCX006 GO", flights: [{ flight: "CX6", dir: "arr", ymd: "2026-11-29" }], created_at: "2026-11-29T00:00:00.000Z", updated_at: "2026-11-29T00:00:00.000Z" },
    { status: "sent", action: "go", body: "*_ANN_*：07:10\nCX006 GO", flights: [{ flight: "CX6", dir: "arr", ymd: "2026-11-30" }], created_at: "2026-11-29T16:00:00.000Z", updated_at: "2026-11-29T16:00:00.000Z" }
  ],
  "2026-11-29",
  [
    { flight: "CX6", dir: "arr", st: "X7", ymd: "2026-11-29" },
    { flight: "CX6", dir: "arr", st: "X9", ymd: "2026-11-30" }
  ],
  ["2026-11-29", "2026-11-30"]
);
assert.match(mixedCsv, /CX6A,CX6,A,06:00,06:10,S25,X7,2026-11-29,,,,07:00,/);
assert.match(mixedCsv, /CX6A,CX6,A,06:05,,N10,X9,2026-11-30,,,,07:10,/);
assert.doesNotMatch(mixedCsv, /S25,X9/);
assert.doesNotMatch(mixedCsv, /N10,X7/);
assert.doesNotMatch(mixedCsv, /2026-11-30,,,,07:00/);
assert.doesNotMatch(mixedCsv, /2026-11-29,,,,07:10/);

console.log("ok mixed-day ymd and plan_bay stay on their own day");
