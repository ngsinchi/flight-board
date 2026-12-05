import assert from "node:assert/strict";
import {
  ESCORT_JOB_RETENTION_DAYS,
  escortJobCutoffIso,
  pruneOldEscortJobs,
} from "../functions/api/done.js";

assert.equal(ESCORT_JOB_RETENTION_DAYS, 60);

const now = Date.parse("2026-11-18T05:21:00.000Z");
const cutoff = escortJobCutoffIso(now);
assert.equal(cutoff, "2026-09-19T05:21:00.000Z");

const keep = Date.parse(cutoff);
assert.equal(now - keep, 60 * 24 * 60 * 60 * 1000);

let sql = "";
let binds = [];
const db = {
  prepare(s) {
    sql = s;
    return {
      bind(...args) {
        binds = args;
        return { run: async () => ({ meta: { changes: 0 } }) };
      },
    };
  },
};
await pruneOldEscortJobs(db, now);
assert.match(sql, /DELETE FROM escort_done_jobs/);
assert.equal(binds[0], cutoff);
assert.equal(binds[1], cutoff);

console.log("ok escort jobs kept 60 days");
