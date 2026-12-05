import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTimesCsv,
  excelFeedDates,
  excelFvGap,
  excelNextDayOpen,
  excelRequestPlan,
  hkYmd,
  mergePrev,
  parseCsv
} from "../functions/_lib/flight-times.js";
import { excelCacheHeaders, excelCacheUsable } from "../functions/api/excel.js";

const TODAY = "2026-11-29";
const TOMORROW = "2026-11-30";
const DAY_AFTER = "2026-12-01";

function at(hms, day = TODAY) {
  return new Date(day + "T" + hms + "+08:00");
}

function duty(ymd, flight, extra) {
  return Object.assign({
    date: ymd,
    dir: "dep",
    al: "CX",
    flight,
    t: "J",
    ymd,
    schedYmd: ymd,
    opYmd: "",
    std: "12:00",
    etd: "12:05",
    atd: "",
    st: "N12",
    status: "Est at",
    src: "HKIA"
  }, extra);
}

function rowsByYmd(csv) {
  const out = new Map();
  for (const row of parseCsv(csv)) {
    if (!out.has(row.ymd)) out.set(row.ymd, []);
    out.get(row.ymd).push(row);
  }
  return out;
}

function loader(calls) {
  const all = [
    duty(TODAY, "CX100", { etd: "10:00", st: "A1" }),
    duty(TOMORROW, "CX100", { etd: "11:00", st: "B2" }),
    duty(DAY_AFTER, "CX300", { etd: "09:00", st: "C3" }),
    duty(TODAY, "CX200", { schedYmd: "2026-11-28", etd: "15:00", st: "D4" }),
    duty(TOMORROW, "CX400", { schedYmd: TODAY, etd: "16:00", st: "E5" })
  ];
  return {
    loadFv(filters) {
      calls.push(["fv", filters.slice()]);
      return all;
    },
    loadHkia(dates) {
      calls.push(["hkia", dates.slice()]);
      return all;
    }
  };
}

test("HKT calendar dates at the control-sheet boundaries", () => {
  assert.equal(hkYmd(0, at("21:59:59")), TODAY);
  assert.equal(hkYmd(1, at("21:59:59")), TOMORROW);
  assert.equal(hkYmd(0, at("22:00:00")), TODAY);
  assert.equal(hkYmd(1, at("22:00:00")), TOMORROW);
  assert.equal(hkYmd(0, at("23:59:59")), TODAY);
  assert.equal(hkYmd(1, at("23:59:59")), TOMORROW);
  assert.equal(hkYmd(0, at("00:00:00", TOMORROW)), TOMORROW);
  assert.equal(hkYmd(1, at("00:00:00", TOMORROW)), DAY_AFTER);
  assert.equal(excelNextDayOpen(at("21:59:59")), false);
  assert.equal(excelNextDayOpen(at("22:00:00")), true);
  assert.equal(excelNextDayOpen(at("23:59:59")), true);
  assert.equal(excelNextDayOpen(at("00:00:00", TOMORROW)), false);
});

test("default feed dates follow 21:59, 22:00, 23:59, and 00:00 HKT", () => {
  assert.deepEqual(excelFeedDates(at("21:59:59"), ""), [TODAY]);
  assert.deepEqual(excelFeedDates(at("22:00:00"), ""), [TODAY, TOMORROW]);
  assert.deepEqual(excelFeedDates(at("23:59:59"), ""), [TODAY, TOMORROW]);
  assert.deepEqual(excelFeedDates(at("00:00:00", TOMORROW), ""), [TOMORROW]);

  const before = excelRequestPlan(new URL("https://hkg-flight-board-55m.pages.dev/api/excel"), at("21:59:59"));
  assert.equal(before.explicit, false);
  assert.deepEqual(before.dates, [TODAY]);
  assert.equal(before.cacheKey, TODAY);

  const open = excelRequestPlan(new URL("https://hkg-flight-board-55m.pages.dev/api/excel"), at("22:00:00"));
  assert.deepEqual(open.dates, [TODAY, TOMORROW]);
  assert.equal(open.cacheKey, TODAY + "+" + TOMORROW);

  const late = excelRequestPlan(new URL("https://hkg-flight-board-55m.pages.dev/api/excel"), at("23:59:59"));
  assert.deepEqual(late.dates, [TODAY, TOMORROW]);

  const midnight = excelRequestPlan(new URL("https://hkg-flight-board-55m.pages.dev/api/excel"), at("00:00:00", TOMORROW));
  assert.deepEqual(midnight.dates, [TOMORROW]);
  assert.equal(midnight.cacheKey, TOMORROW);
});

test("explicit date query does not change the default list", () => {
  const base = "https://hkg-flight-board-55m.pages.dev/api/excel";
  const earlyTomorrow = excelRequestPlan(new URL(base + "?ymd=" + TOMORROW), at("21:59:59"));
  assert.deepEqual(earlyTomorrow.dates, [TOMORROW]);
  assert.equal(earlyTomorrow.explicit, true);
  assert.deepEqual(excelFeedDates(at("21:59:59"), ""), [TODAY]);

  const named = excelRequestPlan(new URL(base + "?for=tomorrow"), at("21:59:59"));
  assert.deepEqual(named.dates, [TOMORROW]);
  const byDate = excelRequestPlan(new URL(base + "?date=today"), at("22:00:00"));
  assert.deepEqual(byDate.dates, [TODAY]);
  const ymdWins = excelRequestPlan(new URL(base + "?date=" + TOMORROW + "&ymd=today"), at("22:00:00"));
  assert.deepEqual(ymdWins.dates, [TODAY]);
  const day = excelRequestPlan(new URL(base + "?day=" + DAY_AFTER), at("22:00:00"));
  assert.deepEqual(day.dates, [DAY_AFTER]);
  const target = excelRequestPlan(new URL(base + "?target=tomorrow"), at("23:59:59"));
  assert.deepEqual(target.dates, [TOMORROW]);

  assert.equal(excelRequestPlan(new URL(base + "?ymd=2026-11-31"), at("22:00:00")).error, "bad date");
  assert.equal(excelRequestPlan(new URL(base + "?date=30/11/2026"), at("22:00:00")).error, "bad date");
  assert.equal(excelFvGap([DAY_AFTER], at("22:00:00")).includes("HTTP 500"), true);
  assert.equal(excelFvGap([DAY_AFTER], at("22:00:00")).includes(DAY_AFTER), true);
  assert.equal(excelFvGap([TODAY, TOMORROW], at("22:00:00")), "");
  assert.deepEqual(excelCacheHeaders({ dates: [DAY_AFTER] }, at("22:00:00"))["X-Excel-Dates"], DAY_AFTER);
  assert.equal(excelCacheHeaders({ dates: [DAY_AFTER] }, at("22:00:00"))["X-Excel-Source-Gap"].includes("HKIA only"), true);
  assert.equal("X-Excel-Source-Gap" in excelCacheHeaders({ dates: [TODAY, TOMORROW] }, at("22:00:00")), false);
});

test("boundary CSV keeps today's rows and stamps tomorrow only when it is in the feed", async () => {
  const cases = [
    ["21:59:59", at("21:59:59"), [TODAY], ["today"], [TODAY]],
    ["22:00:00", at("22:00:00"), [TODAY, TOMORROW], ["today", "tomorrow"], [TODAY, TOMORROW]],
    ["23:59:59", at("23:59:59"), [TODAY, TOMORROW], ["today", "tomorrow"], [TODAY, TOMORROW]],
    ["00:00:00", at("00:00:00", TOMORROW), [TOMORROW], ["today"], [TOMORROW]]
  ];
  for (const [label, now, want, fv, hkia] of cases) {
    const calls = [];
    const src = loader(calls);
    const csv = await buildTimesCsv("", { now, loadFv: src.loadFv, loadHkia: src.loadHkia });
    const by = rowsByYmd(csv);
    assert.deepEqual([...by.keys()].sort(), want.slice().sort(), label);
    assert.deepEqual(calls[0], ["fv", fv], label);
    assert.deepEqual(calls[1], ["hkia", hkia], label);
    const header = csv.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0];
    assert.equal(header, "key,flight,dir,eta,ata,bay,ymd", label);
    const nov29 = by.get(TODAY) || [];
    const nov30 = by.get(TOMORROW) || [];
    if (want.includes(TODAY)) {
      const cx100 = nov29.find(r => r.flight === "CX100");
      assert.ok(cx100, label);
      assert.equal(cx100.ymd, TODAY, label);
      assert.equal(cx100.key, "CX100D", label);
      assert.equal(cx100.eta, "10:00", label);
      assert.equal(cx100.bay, "A1", label);
      assert.equal(nov29.some(r => r.flight === "CX200" && r.eta === "15:00"), true, label);
    }
    if (want.includes(TOMORROW)) {
      const cx100 = nov30.find(r => r.flight === "CX100");
      assert.ok(cx100, label);
      assert.equal(cx100.ymd, TOMORROW, label);
      assert.equal(cx100.key, "CX100D", label);
      assert.equal(cx100.eta, "11:00", label);
      assert.equal(cx100.bay, "B2", label);
      const moved = nov30.find(r => r.flight === "CX400");
      assert.ok(moved, label);
      assert.equal(moved.ymd, TOMORROW, label);
      assert.equal(moved.eta, "16:00", label);
    }
    if (!want.includes(TOMORROW)) assert.equal(csv.includes(TOMORROW), false, label);
    if (!want.includes(TODAY)) assert.equal(csv.includes(TODAY), false, label);
    assert.equal(csv.includes(DAY_AFTER), false, label);
  }
});

test("explicit tomorrow before 22:00 is available and is not stamped as today", async () => {
  const calls = [];
  const src = loader(calls);
  const now = at("21:59:59");
  const csv = await buildTimesCsv("", { now, ymd: TOMORROW, loadFv: src.loadFv, loadHkia: src.loadHkia });
  const by = rowsByYmd(csv);
  assert.deepEqual([...by.keys()], [TOMORROW]);
  assert.equal(by.get(TOMORROW).some(r => r.flight === "CX100" && r.eta === "11:00" && r.bay === "B2"), true);
  assert.equal(csv.includes(TODAY), false);
  assert.deepEqual(calls[0], ["fv", ["tomorrow"]]);
  assert.deepEqual(calls[1], ["hkia", [TOMORROW]]);

  const todayOnly = await buildTimesCsv("", {
    now: at("22:00:00"),
    ymd: "today",
    loadFv: src.loadFv,
    loadHkia: src.loadHkia
  });
  assert.deepEqual([...rowsByYmd(todayOnly).keys()], [TODAY]);
  assert.equal(todayOnly.includes(TOMORROW), false);
});

test("a calendar date FV cannot serve is HKIA-only and keeps its own ymd", async () => {
  const calls = [];
  const src = loader(calls);
  const now = at("22:00:00");
  const csv = await buildTimesCsv("", { now, dates: [DAY_AFTER], loadFv: src.loadFv, loadHkia: src.loadHkia });
  const rows = parseCsv(csv);
  assert.equal(calls.some(c => c[0] === "fv"), false);
  assert.deepEqual(calls[0], ["hkia", [DAY_AFTER]]);
  assert.deepEqual(rows.map(r => r.flight), ["CX300"]);
  assert.equal(rows[0].ymd, DAY_AFTER);
  assert.equal(rows[0].eta, "09:00");
  await assert.rejects(() => buildTimesCsv("", { now, ymd: "2026-02-31", loadFv: src.loadFv, loadHkia: src.loadHkia }), /bad date/);
});

test("previous cache fills blanks for one day and does not copy them onto the other day", () => {
  const fresh = [
    { key: "CX100D", flight: "CX100", dir: "D", eta: "", ata: "", bay: "", ymd: TODAY },
    { key: "CX100D", flight: "CX100", dir: "D", eta: "", ata: "", bay: "", ymd: TOMORROW },
    { key: "CX200D", flight: "CX200", dir: "D", eta: "", ata: "", bay: "N1", ymd: TODAY }
  ];
  const prev = parseCsv("\uFEFFkey,flight,dir,eta,ata,bay\nCX100D,CX100,D,10:11,10:12,Z9\nCX200D,CX200,D,15:00,,\nCX999D,CX999,D,01:00,,OLD\n");
  const merged = mergePrev(fresh, prev);
  const todayCx = merged.find(r => r.key === "CX100D" && r.ymd === TODAY);
  const tomorrowCx = merged.find(r => r.key === "CX100D" && r.ymd === TOMORROW);
  assert.equal(todayCx.eta, "");
  assert.equal(todayCx.bay, "");
  assert.equal(tomorrowCx.eta, "");
  assert.equal(tomorrowCx.bay, "");
  const cx200 = merged.find(r => r.key === "CX200D");
  assert.equal(cx200.eta, "15:00");
  assert.equal(cx200.bay, "N1");
  assert.equal(cx200.ymd, TODAY);
  assert.equal(merged.some(r => r.flight === "CX999"), false);

  const withYmd = mergePrev(
    [{ key: "CX100D", flight: "CX100", dir: "D", eta: "", ata: "10:40", bay: "", ymd: TODAY }],
    [{ key: "CX100D", flight: "CX100", dir: "D", eta: "10:05", ata: "", bay: "A1", ymd: TODAY }]
  );
  assert.equal(withYmd[0].eta, "10:05");
  assert.equal(withYmd[0].ata, "10:40");
  assert.equal(withYmd[0].bay, "A1");
  assert.equal(withYmd[0].ymd, TODAY);
});

test("cached CSV without a ymd column is rebuilt", () => {
  assert.equal(excelCacheUsable("\uFEFFkey,flight,dir,eta,ata,bay\nCX100D,CX100,D,,,\n"), false);
  assert.equal(excelCacheUsable("\uFEFFkey,flight,dir,eta,ata,bay,ymd\nCX100D,CX100,D,,,,2026-11-29\n"), true);
});
