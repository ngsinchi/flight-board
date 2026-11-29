import assert from "node:assert/strict";
import { mergeFlights, keepExistingInfo } from "../functions/api/myorder.js";

const prev = [
  { flight: "CX710", dir: "A", time: "10:58", info: "AKE49544CX" },
  { flight: "CX622", dir: "A", time: "11:06", info: "AKE49462CX" },
  { flight: "CX506", dir: "D", time: "11:15", info: "1A" },
];

// Writer merge of an UPDATE / later message that repeats flights without Loading
// must not blank existing info.
const incomingNoInfo = [
  { flight: "CX710", dir: "A", time: "10:58" },
  { flight: "CX622", dir: "A", time: "11:06" },
  { flight: "CX506", dir: "D", time: "11:15", info: "1A" },
  { flight: "CX752", dir: "A", time: "11:15" },
];

const merged = mergeFlights(prev, incomingNoInfo);
const kept = keepExistingInfo(prev, merged);
const by = Object.fromEntries(kept.map((f) => [f.flight, f]));
assert.equal(by.CX710.info, "AKE49544CX", "merge+keep must hold CX710 Loading");
assert.equal(by.CX622.info, "AKE49462CX", "merge+keep must hold CX622 Loading");
assert.equal(by.CX506.info, "1A");
assert.equal(by.CX752.info || "", "", "new flight without info stays empty");

// Explicit Loading change (4A > 3A) still wins.
const changed = keepExistingInfo(prev, mergeFlights(prev, [
  { flight: "CX506", info: "3A" },
]));
const cx506 = changed.find((f) => f.flight === "CX506");
assert.equal(cx506.info, "3A", "explicit info change must apply");
assert.equal(cx506.time, "11:15", "time stays when info-only change has no time");

// Full replace list without info (writer UPDATE without merge) also keeps Loading.
const replaced = keepExistingInfo(prev, incomingNoInfo);
assert.equal(replaced.find((f) => f.flight === "CX710").info, "AKE49544CX");
assert.equal(replaced.find((f) => f.flight === "CX622").info, "AKE49462CX");
assert.ok(!replaced.find((f) => f.flight === "CX739"), "flights omitted from the new list stay dropped");

console.log("ok keepExistingInfo holds Loading until a new value is given");
