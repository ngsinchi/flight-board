#!/usr/bin/env node
import assert from "node:assert/strict";
import { nameHeader, buildText, clickTimeHkt } from "../functions/api/done.js";

const T1140 = Date.parse("2026-11-19T03:40:00.000Z");
const T0005 = Date.parse("2026-11-18T16:05:00.000Z");

assert.equal(clickTimeHkt(T1140), "11:40");
assert.equal(clickTimeHkt(T0005), "00:05");
assert.equal(nameHeader("C.Ling", T1140), "*_C.Ling_*：11:40");

assert.equal(
  buildText([{ flight: "CX752", stand: "S23" }], "C.Ling", "sby", T1140),
  "*_C.Ling_*：11:40\nSBY CX752 S23"
);
assert.equal(
  buildText([{ flight: "CX752" }], "C.Ling", "signed", T1140),
  "*_C.Ling_*：11:40\nCX752 Signed"
);
assert.equal(
  buildText([{ flight: "CX791" }], "Tsang", "go", Date.parse("2026-11-19T03:57:00.000Z")),
  "*_Tsang_*：11:57\nCX791 GO"
);
assert.equal(
  buildText([{ flight: "CX715" }], "David", "go_vcc", T1140),
  "*_David_*：11:40\nCX715 GO VCC"
);
assert.equal(
  buildText([{ flight: "CX715" }, { flight: "CX411" }], "David", "no_sup", T1140),
  "*_David_*：11:40\nCX715\nCX411\nNo Sup and all correct"
);
assert.equal(
  buildText(
    [{ flight: "CX715", dir: "dep", reg: "AB" }, { flight: "CX589", dir: "arr" }],
    "David",
    "done",
    T1140
  ),
  "*_David_*：11:40\nCX715 AB\nCX589 DONE"
);

console.log("ok - done text templates");
