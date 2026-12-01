const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const BoardPicks = require(path.join(root, "board-picks.js"));
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function flight(name, extra) {
  return Object.assign({ flight: name, ymd: "2026-12-01", dir: "arr", reg: "QY", stand: "1" }, extra || {});
}
function row(key, extra) {
  const parts = key.split("|");
  return Object.assign({
    key: key,
    dir: parts[1] || "arr",
    hidden: false,
    inScope: true,
    visible: true,
    flight: flight(parts.slice(2).join("|"), { dir: parts[1] || "arr", ymd: parts[0] })
  }, extra || {});
}
function names(flights) {
  return JSON.parse(JSON.stringify((flights || []).map(f => f.flight)));
}

test("hidden pick is dropped and a still-visible flight is what gets sent", () => {
  const cx = row("2026-12-01|arr|CX702");
  const lh = row("2026-12-01|arr|LH796", { hidden: true, visible: false });
  const rows = [lh, cx];
  const selected = ["2026-12-01|arr|LH796", "2026-12-01|arr|CX702"];
  // Payload filter holds even before the set is rewritten.
  assert.deepEqual(names(BoardPicks.escortFlights(rows, selected, "arr")), ["CX702"]);
  assert.equal(BoardPicks.visiblePickCount(rows, selected), 1);

  const next = BoardPicks.reconcilePicks(selected, rows, { keyInScope: () => true });
  assert.deepEqual(next.dropped, ["2026-12-01|arr|LH796"]);
  assert.deepEqual(next.keys, ["2026-12-01|arr|CX702"]);
  assert.deepEqual(names(BoardPicks.escortFlights(rows, next.keys, "arr")), ["CX702"]);
  assert.equal(BoardPicks.visiblePickCount(rows, next.keys), 1);

  const again = BoardPicks.reconcilePicks(next.keys, rows, { keyInScope: () => true });
  assert.deepEqual(again.dropped, []);
  assert.deepEqual(again.keys, ["2026-12-01|arr|CX702"]);
});

test("done-hide, other date, and other direction leave the selection", () => {
  const rows = [
    row("2026-12-01|arr|CX702"),
    row("2026-12-01|arr|CX888", { hidden: true, doneHidden: true, visible: false }),
    row("2026-12-02|arr|CX880", { inScope: false, visible: false }),
    row("2026-12-01|dep|CX401", { inScope: false, visible: false })
  ];
  const selected = rows.map(r => r.key).concat(["2026-12-01|arr|LH1"]);
  const scope = k => k.startsWith("2026-12-01|arr|");
  const next = BoardPicks.reconcilePicks(selected, rows, {
    keyInScope: scope,
    isDoneHidden: k => k.endsWith("|CX888") || k.endsWith("|LH1")
  });
  assert.deepEqual(next.keys, ["2026-12-01|arr|CX702"]);
  assert.deepEqual(names(BoardPicks.escortFlights(rows, selected, "arr")), ["CX702"]);
  assert.deepEqual(names(BoardPicks.escortFlights(rows, selected, "dep")), []);
  assert.equal(BoardPicks.visiblePickCount(rows, next.keys), 1);
});

test("search or airline filter skips send and counts without erasing the tick", () => {
  const rows = [
    row("2026-12-01|arr|CX702"),
    row("2026-12-01|arr|LH796", { visible: false })
  ];
  const selected = ["2026-12-01|arr|LH796", "2026-12-01|arr|CX702"];
  const next = BoardPicks.reconcilePicks(selected, rows, { keyInScope: () => true });
  assert.deepEqual(next.keys, selected);
  assert.equal(BoardPicks.visiblePickCount(rows, next.keys), 1);
  assert.deepEqual(names(BoardPicks.escortFlights(rows, next.keys, "arr")), ["CX702"]);
});

test("a pick with no row yet is kept only while it is still on this date and direction", () => {
  const kept = BoardPicks.reconcilePicks(["2026-12-01|arr|CX702"], [], { keyInScope: () => true });
  assert.deepEqual(kept.keys, ["2026-12-01|arr|CX702"]);
  assert.deepEqual(BoardPicks.escortFlights([], kept.keys, "arr"), []);

  const dropped = BoardPicks.reconcilePicks(["2026-12-02|arr|CX880"], [], {
    keyInScope: () => false
  });
  assert.deepEqual(dropped.keys, []);
  assert.deepEqual(dropped.dropped, ["2026-12-02|arr|CX880"]);
});

test("departure hide flag is left out of the departure send", () => {
  const rows = [
    row("2026-12-01|dep|CX500"),
    row("2026-12-01|dep|CX3842", { hidden: true, visible: false })
  ];
  const selected = rows.map(r => r.key);
  const next = BoardPicks.reconcilePicks(selected, rows, { keyInScope: () => true });
  assert.deepEqual(next.keys, ["2026-12-01|dep|CX500"]);
  assert.deepEqual(names(BoardPicks.escortFlights(rows, selected, "dep")), ["CX500"]);
});

function inlineScripts() {
  return [...html.matchAll(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
}

function makeEl() {
  const classes = new Set();
  const el = {
    hidden: false,
    disabled: false,
    style: {},
    dataset: {},
    value: "",
    checked: false,
    selectedIndex: -1,
    className: "",
    id: "",
    innerHTML: "",
    _text: "",
    classList: {
      add(...xs) { xs.forEach(x => classes.add(x)); },
      remove(...xs) { xs.forEach(x => classes.delete(x)); },
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : !!force;
        if (on) classes.add(name);
        else classes.delete(name);
      },
      contains(name) { return classes.has(name); }
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    setAttribute() {},
    getAttribute() { return null; },
    appendChild() {},
    focus() {},
    reset() {},
    click() {}
  };
  Object.defineProperty(el, "textContent", {
    get() { return el._text; },
    set(v) { el._text = v == null ? "" : String(v); }
  });
  return el;
}

function jsonResponse(data, status) {
  const code = status || 200;
  return {
    ok: code >= 200 && code < 300,
    status: code,
    json: async () => data
  };
}

async function bootBoard(seed, clock) {
  const store = new Map();
  const posts = [];
  const timers = new Set();
  const intervals = new Set();
  const ids = new Map();
  if (seed) {
    store.set("hkg_fb_filters", JSON.stringify(seed.filters));
    store.set("hkg-flight-board-picks", JSON.stringify(seed.picks));
    store.set("hkg_fb_done_hidden", JSON.stringify(seed.doneHidden || []));
    if (seed.rows) {
      store.set("hkg_fb_rows_v5", JSON.stringify({
        today: seed.cacheToday,
        lastOk: "test",
        rows: seed.rows
      }));
    }
    if (seed.myOrder) store.set("hkg_fb_myorder", JSON.stringify(seed.myOrder));
  }
  const document = {
    readyState: "complete",
    visibilityState: "visible",
    head: makeEl(),
    body: makeEl(),
    getElementById(id) {
      if (!ids.has(id)) ids.set(id, makeEl());
      return ids.get(id);
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    elementFromPoint() { return null; },
    addEventListener() {},
    createElement() { return makeEl(); }
  };
  const sandbox = {
    console,
    document,
    localStorage: {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(String(k), String(v)); },
      removeItem(k) { store.delete(k); }
    },
    location: {
      hostname: "board.test",
      protocol: "https:",
      search: "",
      hash: "",
      replace() {}
    },
    navigator: { onLine: true },
    fetch: async (url, opts) => {
      const u = String(url);
      const method = (opts && opts.method) || "GET";
      let body = null;
      if (opts && opts.body) {
        try { body = JSON.parse(opts.body); } catch (e) { body = null; }
      }
      if (method === "POST" && u.indexOf("/api/done") >= 0) {
        posts.push(body);
        return jsonResponse({ id: "job-" + posts.length, flights: (body && body.flights) || [] });
      }
      if (u.indexOf("/api/done") >= 0) return jsonResponse({ status: "sent", flights: [] });
      if (u.indexOf("/api/auth/me") >= 0) return jsonResponse({}, 401);
      return jsonResponse({ ok: true });
    },
    setTimeout(fn, ms, ...args) {
      const id = setTimeout(fn, ms, ...args);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval(fn, ms, ...args) {
      const id = setInterval(fn, ms, ...args);
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
      clearInterval(id);
    },
    boardClock: clock ? (() => clock.now) : undefined,
    requestAnimationFrame(fn) { if (typeof fn === "function") fn(); return 0; },
    innerWidth: 1200,
    innerHeight: 800,
    scrollX: 0,
    scrollY: 0,
    pageXOffset: 0,
    pageYOffset: 0,
    scrollTo() {},
    scrollBy() {},
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    URL: global.URL,
    Blob: global.Blob
  };
  sandbox.window = sandbox;
  sandbox.URL.createObjectURL = sandbox.URL.createObjectURL || function () { return "blob:test"; };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "board-picks.js"), "utf8"), sandbox, { filename: "board-picks.js" });
  inlineScripts().forEach((code, i) => {
    vm.runInContext(code, sandbox, { filename: "index-script-" + i + ".js" });
  });
  await new Promise(r => setTimeout(r, 20));
  return {
    hkYmd: sandbox.hkYmd,
    isHidden: sandbox.isHidden,
    pass: sandbox.pass,
    render: sandbox.render,
    restoreRowCache: sandbox.restoreRowCache,
    onEscortAction: sandbox.onEscortAction,
    selectedDirFlights: sandbox.selectedDirFlights,
    visiblePickCount: sandbox.visiblePickCount,
    loadFilters: sandbox.loadFilters,
    selectedBoardYmd: sandbox.selectedBoardYmd,
    dateTabs: sandbox.dateTabs,
    hkNow: sandbox.hkNow,
    applyDayDelay: sandbox.applyDayDelay,
    shouldDropMyOrderFlight: sandbox.shouldDropMyOrderFlight,
    pruneExpiredMyOrder: sandbox.pruneExpiredMyOrder,
    pruneDutyCache: sandbox.pruneDutyCache,
    myOrderHas: sandbox.myOrderHas,
    keepActuals: sandbox.keepActuals,
    rememberDoneFlights: sandbox.rememberDoneFlights,
    posts,
    store,
    el(id) { return ids.get(id); },
    dispose() {
      for (const id of timers) clearTimeout(id);
      for (const id of intervals) clearInterval(id);
    }
  };
}

function boardRow(extra) {
  return Object.assign({
    date: "today",
    dir: "arr",
    al: "CX",
    flight: "CX1",
    t: "J",
    type: "333",
    route: "HKG",
    std: "12:00",
    etd: "",
    atd: "",
    st: "1",
    reg: "B-KQY",
    status: "",
    src: "HKIA",
    br: "",
    ha: ""
  }, extra);
}

test("board script is wired to the pick rules", () => {
  assert.match(html, /<script src="board-picks\.js"><\/script>/);
  assert.match(html, /function reconcileSelection\(\)/);
  assert.match(html, /BoardPicks\.reconcilePicks/);
  assert.match(html, /BoardPicks\.escortFlights/);
  assert.match(html, /BoardPicks\.visiblePickKeys/);
});

test("2026-12-01 board: hidden LH796 is not sent with visible CX702", async () => {
  const probe = await bootBoard(null);
  const today = probe.hkYmd(0);
  const tomorrow = probe.hkYmd(1);
  probe.dispose();

  const lh = boardRow({
    flight: "LH796",
    al: "LH",
    ymd: today,
    atd: "16:42",
    opYmd: "2020-01-01",
    status: "At gate",
    reg: "D-ABYK",
    st: "D5"
  });
  const cx = boardRow({ flight: "CX702", al: "CX", ymd: today, std: "23:40", st: "1", reg: "B-KQY" });
  const later = boardRow({ flight: "CX880", al: "CX", ymd: tomorrow, date: "tomorrow", std: "09:00" });
  const dep = boardRow({ flight: "CX401", al: "CX", dir: "dep", ymd: today, std: "10:00" });
  const doneRow = boardRow({ flight: "CX888", al: "CX", ymd: today, std: "11:00" });
  const picks = [
    today + "|arr|LH796",
    today + "|arr|CX702",
    tomorrow + "|arr|CX880",
    today + "|dep|CX401",
    today + "|arr|CX888",
    today + "|arr|LH1"
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: "today", dir: "arr", al: "all", kind: "pax" },
    picks,
    doneHidden: [today + "|arr|CX888", today + "|arr|LH1"],
    rows: [lh, cx, later, dep, doneRow]
  });
  try {
    assert.equal(board.hkYmd(0), today);
    assert.equal(board.isHidden(lh), true, "LH796 ATA is old enough to hide");
    assert.equal(board.isHidden(cx), false);
    assert.equal(board.isHidden(doneRow), true);
    assert.equal(board.pass(cx), true);
    assert.equal(board.pass(lh), false);
    assert.equal(board.pass(later), false);
    assert.equal(board.pass(dep), false);

    board.restoreRowCache();
    assert.deepEqual(JSON.parse(board.store.get("hkg-flight-board-picks")), picks);

    const preview = names(board.selectedDirFlights("arr"));
    assert.deepEqual(preview, ["CX702"]);
    assert.equal(board.visiblePickCount(), 1);

    // NO SUP shares the signed lock, so it is not sent again after SIGNED.
    // SBY, SIGNED, and GO VCC each post. All of them use selectedDirFlights.
    for (const action of ["sby", "signed", "go_vcc"]) {
      await board.onEscortAction(action, "arr");
    }
    assert.deepEqual(board.posts.map(p => p.action), ["sby", "signed", "go_vcc"]);
    for (const post of board.posts) {
      assert.deepEqual(names(post.flights), ["CX702"]);
      assert.equal(post.flights[0].ymd, today);
      assert.equal(post.flights[0].dir, "arr");
      assert.equal(post.flights[0].reg, "QY");
      assert.equal(post.flights[0].stand, "1");
      assert.equal(names(post.flights).indexOf("LH796"), -1);
    }
    assert.deepEqual(JSON.parse(board.store.get("hkg-flight-board-picks")), [today + "|arr|CX702"]);
    assert.match(board.el("status").textContent, /已選 1 班/);
    assert.equal(board.el("btn-clear-picks").textContent, "清除已選 (1)");
    assert.equal(board.el("btn-save-myorder").textContent, "存為 MyOrder (1)");
    assert.equal(board.el("c-arr").textContent, "（1）");
  } finally {
    board.dispose();
  }
});

test("departure board drops an ATD-hidden flight and an arrival pick", async () => {
  const probe = await bootBoard(null);
  const today = probe.hkYmd(0);
  probe.dispose();

  const visible = boardRow({
    flight: "CX500",
    dir: "dep",
    ymd: today,
    std: "18:00",
    st: "12",
    reg: "B-LQD"
  });
  const hidden = boardRow({
    flight: "CX3842",
    dir: "dep",
    ymd: today,
    std: "14:00",
    atd: "14:43",
    opYmd: "2020-01-01",
    status: "Dep",
    reg: "B-LXY"
  });
  const arrival = boardRow({ flight: "CX702", dir: "arr", ymd: today, std: "23:40" });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: "today", dir: "dep", al: "all", kind: "pax" },
    picks: [today + "|dep|CX500", today + "|dep|CX3842", today + "|arr|CX702"],
    rows: [visible, hidden, arrival]
  });
  try {
    assert.equal(board.isHidden(hidden), true);
    assert.equal(board.isHidden(visible), false);
    board.restoreRowCache();
    board.render();
    assert.deepEqual(JSON.parse(board.store.get("hkg-flight-board-picks")), [today + "|dep|CX500"]);
    assert.deepEqual(names(board.selectedDirFlights("dep")), ["CX500"]);
    assert.deepEqual(names(board.selectedDirFlights("arr")), []);
    assert.equal(board.visiblePickCount(), 1);
    assert.match(board.el("status").textContent, /已選 1 班/);
    assert.equal(board.el("btn-clear-picks").textContent, "清除已選 (1)");
    await board.onEscortAction("go", "dep");
    await board.onEscortAction("done", "dep");
    assert.equal(board.posts.length, 2);
    assert.deepEqual(board.posts.map(p => p.action), ["go", "done"]);
    for (const post of board.posts) assert.deepEqual(names(post.flights), ["CX500"]);
  } finally {
    board.dispose();
  }
});

test("selecting tomorrow stays on that calendar day after midnight", async () => {
  const clock = { now: new Date("2026-12-01T22:00:00+08:00") };
  const board = await bootBoard({
    filters: { date: "today", dir: "arr", al: "all", kind: "pax" }
  }, clock);
  try {
    const dec1 = board.hkYmd(0);
    const dec2 = board.hkYmd(1);
    assert.equal(dec1, "2026-12-01");
    assert.equal(dec2, "2026-12-02");
    const tabs = JSON.parse(JSON.stringify(board.dateTabs().map(tab => tab[0])));
    assert.deepEqual(tabs, [dec1, dec2]);
    assert.equal(tabs.indexOf("tomorrow"), -1);
    board.store.set("hkg_fb_filters", JSON.stringify({
      date: dec2, dir: "arr", al: "all", kind: "pax"
    }));
    board.loadFilters();
    assert.equal(board.selectedBoardYmd(), dec2);
    clock.now = new Date("2026-12-02T00:01:00+08:00");
    board.loadFilters();
    assert.equal(board.hkYmd(0), dec2);
    assert.equal(board.hkYmd(1), "2026-12-03");
    assert.equal(board.selectedBoardYmd(), dec2);
  } finally {
    board.dispose();
  }
});

test("early-arrival MU725 stays on its scheduled day", async () => {
  const clock = { now: new Date("2026-12-02T00:01:00+08:00") };
  const board = await bootBoard(null, clock);
  try {
    assert.equal(board.hkYmd(0), "2026-12-02");
    const kept = JSON.parse(JSON.stringify(board.applyDayDelay({
      flight: "MU725",
      dir: "arr",
      al: "MU",
      t: "J",
      ymd: "2026-12-02",
      schedYmd: "2026-12-02",
      opYmd: "2026-12-01",
      date: "2026-12-02",
      std: "00:15",
      etd: "",
      atd: "23:59",
      st: "N142",
      status: "At gate",
      src: "HKIA",
      route: "PVG"
    })));
    assert.equal(kept.ymd, "2026-12-02");
    assert.equal(kept.schedYmd, "2026-12-02");
    assert.equal(kept.flight, "MU725");
    assert.equal(kept.atd, "23:59");
    assert.equal(kept.st, "N142");
    assert.equal(kept.dayDelay || false, false);
    assert.equal(board.isHidden(kept), false);
  } finally {
    board.dispose();
  }
});

test("yesterday CX419 MyOrder survives midnight without a new receipt", async () => {
  const clock = { now: new Date("2026-12-02T00:21:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const yday = probe.hkYmd(-1);
  probe.dispose();
  assert.equal(today, "2026-12-02");
  assert.equal(yday, "2026-12-01");
  const arrived = boardRow({
    flight: "CX419",
    dir: "arr",
    al: "CX",
    ymd: yday,
    schedYmd: yday,
    std: "22:40",
    atd: "23:52",
    st: "N36",
    status: "At gate",
    src: "HKIA",
    route: "ICN"
  });
  const stub = boardRow({
    flight: "CX419",
    dir: "arr",
    al: "CX",
    ymd: today,
    schedYmd: today,
    std: "22:40",
    atd: "",
    etd: "",
    st: "",
    status: "",
    src: "HKIA",
    route: "ICN"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: yday, dir: "arr", al: "all", kind: "pax" },
    myOrder: {
      flights: [yday + "|A|CX419"],
      times: {},
      infos: {},
      misc: {},
      on: false
    },
    rows: [arrived, stub]
  }, clock);
  try {
    board.restoreRowCache();
    const now = board.hkNow().getTime();
    assert.equal(board.isHidden(arrived), false);
    assert.equal(board.shouldDropMyOrderFlight(arrived, now), false);
    assert.equal(board.shouldDropMyOrderFlight(stub, now), false);
    assert.equal(board.pruneExpiredMyOrder(), false);
    assert.equal(board.myOrderHas(arrived), true);
    assert.equal(board.myOrderHas(stub), false);
    assert.equal(board.pass(arrived), true);
    assert.equal(board.pass(stub), false);
    const kept = JSON.parse(JSON.stringify(board.pruneDutyCache([arrived, stub])));
    assert.deepEqual(kept.map(r => r.ymd + "|" + (r.atd || "")), [yday + "|23:52", today + "|"]);
    const merged = JSON.parse(JSON.stringify(board.keepActuals([arrived], [stub], true)));
    const still = merged.find(r => r.ymd === yday && r.flight === "CX419");
    assert.ok(still);
    assert.equal(still.atd, "23:52");
    assert.equal(still.st, "N36");
    const later = now + 48 * 60 * 60 * 1000;
    assert.equal(board.shouldDropMyOrderFlight(arrived, later), false);
    const staEdge = Object.assign({}, arrived, { std: "22:00", atd: "" });
    assert.equal(board.shouldDropMyOrderFlight(staEdge, later), false);
    const ataOnly = Object.assign({}, arrived, { std: "21:10", atd: "22:05" });
    assert.equal(board.shouldDropMyOrderFlight(ataOnly, later), false);
    const daytime = Object.assign({}, arrived, {
      flight: "CX100", std: "18:00", atd: "18:20", opYmd: "2026-11-30"
    });
    assert.equal(board.shouldDropMyOrderFlight(daytime, now), true);
    board.rememberDoneFlights([{ ymd: yday, dir: "arr", flight: "CX419" }]);
    assert.equal(board.myOrderHas(arrived), false);
    assert.equal(board.shouldDropMyOrderFlight(arrived, now), true);
  } finally {
    board.dispose();
  }
});

test("clearing yesterday rows does not drop a 22:00–23:59 CX419 order", async () => {
  const clock = { now: new Date("2026-12-02T00:21:00+08:00") };
  const yday = "2026-12-01";
  const today = "2026-12-02";
  const stub = boardRow({
    flight: "CX419",
    dir: "arr",
    al: "CX",
    ymd: today,
    schedYmd: today,
    std: "22:40",
    atd: "",
    status: "",
    src: "HKIA",
    route: "ICN"
  });
  const arrived = boardRow({
    flight: "CX419",
    dir: "arr",
    al: "CX",
    ymd: yday,
    schedYmd: yday,
    std: "22:40",
    atd: "23:52",
    st: "N36",
    status: "At gate",
    src: "HKIA",
    route: "ICN"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "arr", al: "all", kind: "pax" },
    myOrder: {
      flights: [yday + "|A|CX419"],
      times: { [yday + "||CX419"]: ["22:40"] },
      infos: {},
      misc: {},
      on: true
    },
    rows: [stub]
  }, clock);
  try {
    board.restoreRowCache();
    assert.equal(board.pruneExpiredMyOrder(), false);
    assert.equal(board.myOrderHas(arrived), true);
    assert.equal(board.myOrderHas(stub), false);
    assert.equal(board.pass(stub), false);
  } finally {
    board.dispose();
  }
});
