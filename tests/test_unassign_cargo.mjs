import assert from "node:assert/strict";
import { unassignOverlappingFlights } from "../functions/api/myorder.js";

const prev3141 = [
  { flight: "CX705", dir: "D", info: "1A" },
  { flight: "CX316", dir: "D", info: "EXP DIP" },
  { flight: "CX694", dir: "A", info: "AK40990CX" },
];

// Same flight, different cargo: keep EXP DIP when 3A/VAL is assigned to someone else.
const afterVal = unassignOverlappingFlights(prev3141, [
  { flight: "CX316", time: "08:55", dir: "D", info: "3A" },
]);
assert.deepEqual(
  afterVal.map((f) => f.flight + "|" + (f.info || "")),
  ["CX705|1A", "CX316|EXP DIP", "CX694|AK40990CX"]
);

// Same flight and same cargo type: that line is taken off the other staff.
const afterSameDip = unassignOverlappingFlights(prev3141, [
  { flight: "CX316", dir: "D", info: "exp dip" },
]);
assert.deepEqual(
  afterSameDip.map((f) => f.flight + "|" + (f.info || "")),
  ["CX705|1A", "CX694|AK40990CX"]
);

// A later assignment of another flight still only removes that same flight+info.
const after705 = unassignOverlappingFlights(prev3141, [
  { flight: "CX705", dir: "D", info: "1A" },
]);
assert.deepEqual(
  after705.map((f) => f.flight + "|" + (f.info || "")),
  ["CX316|EXP DIP", "CX694|AK40990CX"]
);

// Same flight, both without info: treat as the same assignment and unassign.
const bare = unassignOverlappingFlights(
  [{ flight: "CX316" }, { flight: "CX140", info: "AKE43285CX" }],
  [{ flight: "CX316" }]
);
assert.deepEqual(bare.map((f) => f.flight), ["CX140"]);

// Bare CX316 must not take a typed cargo line off the other staff.
const bareVsDip = unassignOverlappingFlights(
  [{ flight: "CX316", info: "EXP DIP" }],
  [{ flight: "CX316" }]
);
assert.deepEqual(bareVsDip.map((f) => f.info), ["EXP DIP"]);

console.log("ok unassign keeps different cargo types on the same flight");
