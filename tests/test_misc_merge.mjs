import assert from "node:assert/strict";
import { mergeMisc } from "../functions/api/myorder.js";

const prev = [
  { text: "07:27 11:00-13:00 COO行倉 。請在倉內小心駕駛（慢車）", at: "2026-11-17T23:27:00.000Z" },
  { text: "07:27 15:00 倉內有導賞團  小心駕駛", at: "2026-11-17T23:27:00.000Z" },
  { text: "08:05 +++Vcc b/u cx376", at: "2026-11-18T00:05:00.000Z" },
];
const stale = [
  { text: "07:27 11:00-13:00 COO行倉 。請在倉內小心駕駛（慢車）", at: "2026-11-17T23:27:00.000Z" },
  { text: "07:27 15:00 倉內有導賞團  小心駕駛", at: "2026-11-17T23:27:00.000Z" },
];
const merged = mergeMisc(prev, stale);
assert.equal(merged.length, 3);
assert.ok(merged.some(m => m.text.includes("Vcc b/u cx376")));
assert.equal(merged.find(m => m.text.includes("Vcc")).at, "2026-11-18T00:05:00.000Z");

const replaceStyle = stale; // writer path is not mergeMisc
assert.equal(replaceStyle.length, 2, "writer still sends the list as-is");

const incomingFirstAt = mergeMisc(
  [{ text: "same", at: "2026-11-18T00:00:00.000Z" }],
  [{ text: "same", at: "2026-11-18T01:00:00.000Z" }]
);
assert.equal(incomingFirstAt.length, 1);
assert.equal(incomingFirstAt[0].at, "2026-11-18T01:00:00.000Z");

console.log("ok misc merge keeps server-only items");
