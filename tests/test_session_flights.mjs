import { resolveSessionFlights, mergeFlights, dropFlightsFromList } from "../functions/api/myorder.js";
import assert from "node:assert/strict";

const prev = [
  { flight: "CX791", dir: "D", time: "12:50", info: "1A" },
  { flight: "CX418", dir: "D", time: "14:00", info: "1A" },
  { flight: "CX420", dir: "D", time: "14:05", info: "1A" },
  { flight: "CX919", dir: "D", time: "14:20", info: "1A" },
];

function keys(list) {
  return list.map((f) => f.flight);
}

// Stale local cache (CX739) must not replace a richer server list.
assert.deepEqual(
  keys(resolveSessionFlights(prev, [{ flight: "CX739", dir: "D" }])),
  ["CX791", "CX418", "CX420", "CX919"]
);

// Subset must not prune unfinished flights (stale tab).
assert.deepEqual(
  keys(resolveSessionFlights(prev, [{ flight: "CX791", dir: "D", time: "12:50", info: "1A" }])),
  ["CX791", "CX418", "CX420", "CX919"]
);

// Adding a flight (superset) is allowed.
const added = resolveSessionFlights(prev, [...prev, { flight: "CX100", dir: "A" }]);
assert.deepEqual(keys(added), ["CX791", "CX418", "CX420", "CX919", "CX100"]);

// Empty local cache must not clear the server list.
assert.deepEqual(keys(resolveSessionFlights(prev, [])), ["CX791", "CX418", "CX420", "CX919"]);

// No previous rows: accept incoming.
assert.deepEqual(keys(resolveSessionFlights([], [{ flight: "CX739", dir: "D" }])), ["CX739"]);

// Equal set may update info/time.
const updated = resolveSessionFlights(prev, [
  { flight: "CX791", dir: "D", time: "12:55", info: "3A" },
  { flight: "CX418", dir: "D", time: "14:00", info: "1A" },
  { flight: "CX420", dir: "D", time: "14:05", info: "1A" },
  { flight: "CX919", dir: "D", time: "14:20", info: "1A" },
]);
assert.equal(updated[0].info, "3A");
assert.equal(updated[0].time, "12:55");

// Writer merge keeps server flights and adds the incoming one.
const merged = mergeFlights(prev, [{ flight: "CX360", time: "13:35", dir: "D", info: "1A" }]);
assert.deepEqual(keys(merged), ["CX791", "CX360", "CX418", "CX420", "CX919"]);

// "4A > 3A" with no time keeps the previous time/dir.
const infoChanged = mergeFlights(
  [{ flight: "CX316", time: "08:55", dir: "D", info: "4A" }],
  [{ flight: "CX316", info: "3A" }]
);
assert.equal(infoChanged[0].time, "08:55");
assert.equal(infoChanged[0].dir, "D");
assert.equal(infoChanged[0].info, "3A");

// Drop removes only the named flights.
assert.deepEqual(
  keys(dropFlightsFromList(merged, [{ flight: "CX791" }])),
  ["CX360", "CX418", "CX420", "CX919"]
);

// Same flight number on another day must not drop today's row.
const today360 = [{ flight: "CX360", dir: "D", time: "13:35", info: "1A" }];
assert.deepEqual(
  keys(dropFlightsFromList(today360, [{ flight: "CX360", dir: "dep", ymd: "2026-11-25" }], "2026-11-28")),
  ["CX360"]
);
// Same-day drop still removes it.
assert.deepEqual(
  keys(dropFlightsFromList(today360, [{ flight: "CX360", dir: "dep", ymd: "2026-11-28" }], "2026-11-28")),
  []
);
// Drop with no date still applies to the targeted row.
assert.deepEqual(
  keys(dropFlightsFromList(today360, [{ flight: "CX360" }], "2026-11-28")),
  []
);

// Session empty list must not clear existing flights.
assert.deepEqual(keys(resolveSessionFlights(today360, [])), ["CX360"]);

console.log("ok");

// Non-empty subset must not drop the missing flight (stale replace).
const two = [
  { flight: "CX360", dir: "D", time: "13:35", info: "1A" },
  { flight: "CX780", dir: "A", time: "13:38" },
];
assert.deepEqual(keys(resolveSessionFlights(two, [{ flight: "CX360", dir: "D" }])), ["CX360", "CX780"]);
assert.deepEqual(
  keys(dropFlightsFromList(resolveSessionFlights(two, [{ flight: "CX360", dir: "D" }]), [{ flight: "CX780", ymd: "2026-11-28" }], "2026-11-28")),
  ["CX360"]
);
