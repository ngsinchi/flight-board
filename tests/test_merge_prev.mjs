import assert from "node:assert/strict";
import { mergePrev } from "../functions/_lib/flight-times.js";

const fresh = [
  { key: "CX100D", flight: "CX100D", dir: "D", eta: "08:15", ata: "", bay: "N1" },
  { key: "LD327D", flight: "LD327D", dir: "D", eta: "03:20", ata: "", bay: "X7" }
];
const prev = [
  { key: "CX3820D", flight: "CX3820D", dir: "D", eta: "08:15", ata: "", bay: "L434" },
  { key: "CX100D", flight: "CX100D", dir: "D", eta: "07:00", ata: "", bay: "" },
  { key: "LD327D", flight: "LD327D", dir: "D", eta: "", ata: "", bay: "X7" }
];

const out = mergePrev(fresh, prev);
assert.equal(out.some(r => r.key === "CX3820D"), false, "stale prev-only key must drop");
assert.equal(out.length, 2);
const cx = out.find(r => r.key === "CX100D");
assert.equal(cx.eta, "08:15", "fresh eta wins");
assert.equal(cx.bay, "N1");
const ld = out.find(r => r.key === "LD327D");
assert.equal(ld.bay, "X7", "prev bay fills blank fresh");
assert.equal(ld.eta, "03:20");

const emptyPrev = mergePrev(fresh, []);
assert.equal(emptyPrev.length, 2);
const emptyFresh = mergePrev([], prev);
assert.equal(emptyFresh.length, 0, "no fresh => no leftovers");

console.log("ok mergePrev drops stale leftovers and keeps genuine fresh day-delays");
