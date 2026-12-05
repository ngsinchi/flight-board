import assert from "node:assert/strict";
import {
  flightIsLockedByJobs,
  jobLockActive,
  staleLockJobsToSupersede,
  ESCORT_LOCK_STALE_MS
} from "../functions/api/done.js";

const today = "2026-12-02";
const rec = { flight: "CX134", dir: "arr", ymd: today };
const rec2 = { flight: "CX922", dir: "arr", ymd: today };
const now = Date.parse("2026-12-02T08:20:00.000Z");

const sent = {
  id: "job-sent",
  status: "sent",
  action: "go_vcc",
  flights: JSON.stringify([rec, rec2]),
  created_at: "2026-12-02T07:00:00.000Z",
  updated_at: "2026-12-02T07:00:00.000Z"
};
const stalePending = {
  id: "job-stale",
  status: "pending",
  action: "go_vcc",
  flights: JSON.stringify([rec, rec2]),
  created_at: "2026-12-02T07:00:00.000Z",
  updated_at: "2026-12-02T07:00:00.000Z"
};
const freshPending = {
  id: "job-fresh",
  status: "pending",
  action: "go_vcc",
  flights: JSON.stringify([rec, rec2]),
  created_at: new Date(now - 60 * 1000).toISOString(),
  updated_at: new Date(now - 60 * 1000).toISOString()
};
const failed = {
  id: "job-err",
  status: "error",
  action: "go_vcc",
  flights: JSON.stringify([rec, rec2]),
  created_at: "2026-12-02T07:00:00.000Z",
  updated_at: "2026-12-02T07:00:00.000Z"
};

assert.equal(ESCORT_LOCK_STALE_MS, 3 * 60 * 1000);
assert.equal(jobLockActive(sent, now), true);
assert.equal(jobLockActive(stalePending, now), false, "pending older than 3 minutes is not an active lock");
assert.equal(jobLockActive(freshPending, now), true);
assert.equal(jobLockActive(failed, now), false);

assert.equal(flightIsLockedByJobs([sent], rec, "go_vcc", now), true, "sent GO VCC stays locked");
assert.equal(flightIsLockedByJobs([stalePending], rec, "go_vcc", now), false, "stale pending must not 409 a retry");
assert.equal(flightIsLockedByJobs([stalePending], rec2, "go_vcc", now), false);
assert.equal(flightIsLockedByJobs([freshPending], rec, "go_vcc", now), true, "fresh pending still locks");
assert.equal(flightIsLockedByJobs([failed], rec, "go_vcc", now), false);

// Arrival DONE is never blocked by this lock helper at the POST layer
// (onRequestPost skips the check). A sent done job must not be superseded as go_vcc.
assert.deepEqual(staleLockJobsToSupersede([stalePending], [rec, rec2], "go_vcc", now), ["job-stale"]);
assert.deepEqual(staleLockJobsToSupersede([freshPending], [rec, rec2], "go_vcc", now), []);
assert.deepEqual(staleLockJobsToSupersede([sent], [rec, rec2], "go_vcc", now), []);
assert.deepEqual(staleLockJobsToSupersede([stalePending], [rec, rec2], "done", now), []);

console.log("ok - stale pending GO VCC does not lock; sent still locks; arrival DONE not superseded");
