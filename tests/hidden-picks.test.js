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

function makeEl(init) {
  const classes = new Set();
  const attributes = Object.assign({}, (init && init.attrs) || {});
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
    _listeners: {},
    addEventListener(type, fn) {
      const k = String(type || "");
      if (!el._listeners[k]) el._listeners[k] = [];
      el._listeners[k].push(fn);
    },
    removeEventListener(type, fn) {
      const k = String(type || "");
      el._listeners[k] = (el._listeners[k] || []).filter(f => f !== fn);
    },
    dispatchEvent(ev) {
      if (!ev) return true;
      if (ev.target == null) ev.target = el;
      ev.currentTarget = el;
      (el._listeners[ev.type] || []).slice().forEach(fn => fn(ev));
      return true;
    },
    contains(node) { return node === el; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    setAttribute(k, v) { attributes[String(k)] = v == null ? "" : String(v); },
    removeAttribute(k) { delete attributes[String(k)]; },
    getAttribute(k) {
      if (!Object.prototype.hasOwnProperty.call(attributes, k)) return null;
      return String(attributes[k]);
    },
    appendChild() {},
    focus() {},
    reset() {},
    click() { el.dispatchEvent({ type: "click", button: 0, target: el, detail: 1 }); }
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

const htmlHiddenIds = new Set();
for (const tag of html.matchAll(/<([a-zA-Z][\w:-]*)([^>]*?)>/g)) {
  const attrs = tag[2];
  const idm = attrs.match(/\bid\s*=\s*["']([^"']+)["']/);
  if (!idm) continue;
  // Match the boolean HTML hidden attribute, not a class name that contains "hidden".
  if (/(?:^|\s)hidden(?=\s|\/|>|$)/.test(attrs)) htmlHiddenIds.add(idm[1]);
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
  const escortButtons = [];
  function makeEscortBtn(act, dir) {
    const el = makeEl({ attrs: { "data-escort-act": act, "data-dir": dir } });
    escortButtons.push(el);
    return el;
  }
  makeEscortBtn("go", "dep");
  makeEscortBtn("done", "dep");
  ["sby", "signed", "no_sup", "go_vcc", "done"].forEach(act => makeEscortBtn(act, "arr"));
  const document = {
    readyState: "complete",
    visibilityState: "visible",
    head: makeEl(),
    body: makeEl(),
    getElementById(id) {
      if (!ids.has(id)) {
        const el = makeEl();
        el.id = String(id || "");
        el.hidden = htmlHiddenIds.has(String(id || ""));
        ids.set(id, el);
      }
      return ids.get(id);
    },
    querySelectorAll(sel) {
      if (sel === "[data-escort-act]") return escortButtons.slice();
      return [];
    },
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
      if (u.indexOf("/api/auth/login") >= 0) {
        const delay = seed && seed.loginDelayMs;
        if (delay) await new Promise(res => setTimeout(res, delay));
        if (seed && seed.loginHang) await new Promise(() => {});
        const user = seed && seed.loginUser;
        if (!user) return jsonResponse({ error: "職員編號或密碼不正確" }, 401);
        return jsonResponse({ ok: true, user });
      }
      if (u.indexOf("/api/board-snapshot") >= 0) {
        const delay = seed && seed.snapshotDelayMs;
        if (delay) await new Promise(res => setTimeout(res, delay));
        if (seed && seed.snapshotHang) await new Promise(() => {});
        const rows = (seed && seed.snapshotRows) || [];
        return jsonResponse({ ok: true, at: Date.now(), rows, source: "cache", stale: false });
      }
      if (seed && seed.hangLive && (/\/api\/hkia-batch/.test(u) || /\/api\/fv/.test(u) || /\/api\/hkia(?:\?|$)/.test(u))) {
        await new Promise(() => {});
      }
      if (seed && seed.hangLogout && (u.indexOf("/api/auth/logout") >= 0 || u.indexOf("/api/evkey") >= 0)) {
        await new Promise(() => {});
      }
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
    Blob: global.Blob,
    AbortController: global.AbortController
  };
  sandbox.window = sandbox;
  sandbox.URL.createObjectURL = sandbox.URL.createObjectURL || function () { return "blob:test"; };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "board-picks.js"), "utf8"), sandbox, { filename: "board-picks.js" });
  inlineScripts().forEach((code, i) => {
    vm.runInContext(code, sandbox, { filename: "index-script-" + i + ".js" });
  });
  await new Promise(r => setTimeout(r, 20));
  const read = name => {
    try { return vm.runInContext(name, sandbox); } catch (e) { return sandbox[name]; }
  };
  return {
    hkYmd: sandbox.hkYmd,
    isHidden: sandbox.isHidden,
    pass: sandbox.pass,
    render: sandbox.render,
    restoreRowCache: sandbox.restoreRowCache,
    startBoard: sandbox.startBoard,
    applyBoardSnapshot: sandbox.applyBoardSnapshot,
    pullBoardSnapshot: sandbox.pullBoardSnapshot,
    onEscortAction: sandbox.onEscortAction,
    selectedDirFlights: sandbox.selectedDirFlights,
    unlockedDirFlights: sandbox.unlockedDirFlights,
    nextEscortAction: sandbox.nextEscortAction,
    escortReadyFlights: sandbox.escortReadyFlights,
    topBulkFlights: sandbox.topBulkFlights,
    primeEscortStage: sandbox.primeEscortStage,
    nextEscortLabel: sandbox.nextEscortLabel,
    isBulkEscortAction: sandbox.isBulkEscortAction,
    escortActivateAllowed: sandbox.escortActivateAllowed,
    armEscortGuard: sandbox.armEscortGuard,
    syncEscortButtons: sandbox.syncEscortButtons,
    visiblePickCount: sandbox.visiblePickCount,
    addablePickKeys: sandbox.addablePickKeys,
    escortButton(act, dir) {
      return escortButtons.find(el => el.getAttribute("data-escort-act") === act && el.getAttribute("data-dir") === dir) || null;
    },
    selected: read("selected"),
    myOrder: read("myOrder"),
    ROWS: read("ROWS"),
    getRows: () => read("ROWS"),
    state: read("state"),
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
    run(code) { return vm.runInContext(code, sandbox); },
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
  assert.match(html, /<script src="\/board-picks\.js(?:\?v=\d+)?"><\/script>/);
  assert.match(html, /function reconcileSelection\(\)/);
  assert.match(html, /function boardPicksApi\(\)/);
  assert.match(html, /api\.reconcilePicks/);
  assert.match(html, /api\.escortFlights/);
  assert.match(html, /api\.visiblePickKeys/);
});

test("2026-12-01 board: hidden LH796 is not sent with visible CX702", async () => {
  // Same scheduled day as the ATA, late enough that ATA+90 has passed.
  // An opYmd before the scheduled day is the previous duty and must not hide.
  const clock = { now: new Date("2026-12-03T19:30:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tomorrow = probe.hkYmd(1);
  probe.dispose();
  if (today !== "2026-12-03") throw new Error("expected frozen today 2026-12-03, got " + today);

  const lh = boardRow({
    flight: "LH796",
    al: "LH",
    ymd: today,
    schedYmd: today,
    atd: "16:42",
    opYmd: today,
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
  }, clock);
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
  const clock = { now: new Date("2026-12-03T19:30:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  if (today !== "2026-12-03") throw new Error("expected frozen today 2026-12-03, got " + today);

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
    schedYmd: today,
    std: "14:00",
    atd: "14:43",
    opYmd: today,
    status: "Dep",
    reg: "B-LXY"
  });
  const arrival = boardRow({ flight: "CX702", dir: "arr", ymd: today, std: "23:40" });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: "today", dir: "dep", al: "all", kind: "pax" },
    picks: [today + "|dep|CX500", today + "|dep|CX3842", today + "|arr|CX702"],
    rows: [visible, hidden, arrival]
  }, clock);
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

test("old tomorrow tab becomes today after midnight instead of sliding", async () => {
  const clock = { now: new Date("2026-12-02T00:01:00+08:00") };
  const board = await bootBoard({
    filters: { date: "tomorrow", dir: "arr", al: "all", kind: "pax" }
  }, clock);
  try {
    assert.equal(board.hkYmd(0), "2026-12-02");
    assert.equal(board.hkYmd(1), "2026-12-03");
    assert.equal(board.selectedBoardYmd(), "2026-12-02");
    const saved = JSON.parse(board.store.get("hkg_fb_filters"));
    assert.equal(saved.date, "2026-12-02");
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

test("two consecutive early-arrival MU725s stay on their own scheduled days", async () => {
  // 4 Dec 23:55 HKT: MU725/04Dec already arrived early at 23:53/03Dec,
  // and MU725/05Dec has just arrived early at 23:50/04Dec.
  const clock = { now: new Date("2026-12-04T23:55:00+08:00") };
  const mu4 = boardRow({
    flight: "MU725",
    dir: "arr",
    al: "MU",
    t: "J",
    ymd: "2026-12-04",
    schedYmd: "2026-12-04",
    date: "2026-12-04",
    opYmd: "2026-12-03",
    std: "00:15",
    etd: "23:46",
    atd: "23:53",
    st: "N145",
    status: "At gate",
    src: "HKIA",
    route: "PVG"
  });
  const mu5 = boardRow({
    flight: "MU725",
    dir: "arr",
    al: "MU",
    t: "J",
    ymd: "2026-12-05",
    schedYmd: "2026-12-05",
    date: "2026-12-05",
    opYmd: "2026-12-04",
    std: "00:15",
    etd: "23:40",
    atd: "23:50",
    st: "N146",
    status: "At gate",
    src: "HKIA",
    route: "PVG"
  });
  // A 5 Dec row that arrives with only a clock (no opYmd) must still stay
  // on 5 Dec rather than being treated as a delayed 4 Dec flight.
  const mu5Bare = boardRow({
    flight: "MU725",
    dir: "arr",
    al: "MU",
    t: "J",
    ymd: "2026-12-05",
    schedYmd: "2026-12-05",
    date: "2026-12-05",
    opYmd: "",
    std: "00:15",
    etd: "23:40",
    atd: "23:50",
    st: "N146",
    status: "At gate",
    src: "HKIA",
    route: "PVG"
  });
  const board = await bootBoard({
    cacheToday: "2026-12-04",
    filters: {
      dates: ["2026-12-04", "2026-12-05"],
      showArr: true,
      showDep: false,
      showPax: true,
      showCargo: false,
      al: "MU"
    },
    myOrder: {
      flights: ["2026-12-04|A|MU725", "2026-12-05|A|MU725"],
      times: { "2026-12-04||MU725": ["00:15"], "2026-12-05||MU725": ["00:15"] },
      infos: {},
      misc: {},
      on: false
    },
    rows: [mu4, mu5]
  }, clock);
  try {
    board.restoreRowCache();
    const kept4 = JSON.parse(JSON.stringify(board.applyDayDelay(Object.assign({}, mu4))));
    const kept5 = JSON.parse(JSON.stringify(board.applyDayDelay(Object.assign({}, mu5))));
    const keptBare = JSON.parse(JSON.stringify(board.applyDayDelay(Object.assign({}, mu5Bare))));
    assert.equal(kept4.ymd, "2026-12-04");
    assert.equal(kept4.schedYmd, "2026-12-04");
    assert.equal(kept4.flight, "MU725");
    assert.equal(kept4.atd, "23:53");
    assert.equal(kept4.st, "N145");
    assert.equal(kept4.dayDelay || false, false);
    assert.equal(kept5.ymd, "2026-12-05");
    assert.equal(kept5.schedYmd, "2026-12-05");
    assert.equal(kept5.flight, "MU725");
    assert.equal(kept5.atd, "23:50");
    assert.equal(kept5.st, "N146");
    assert.equal(kept5.dayDelay || false, false);
    assert.equal(keptBare.ymd, "2026-12-05", "5 Dec early arrival without opYmd stays on 5 Dec");
    assert.equal(keptBare.flight, "MU725");
    assert.equal(keptBare.dayDelay || false, false);
    assert.equal(keptBare.atd, "23:50");

    const dump = code => board.run("JSON.parse(JSON.stringify(" + code + "))");
    const merged = dump("mergeRows(" + JSON.stringify([mu4]) + ", " + JSON.stringify([mu5]) + ")");
    assert.equal(merged.length, 2, "mergeRows must keep both duties");
    const byDay = Object.fromEntries(merged.map(r => [r.schedYmd || r.ymd, r]));
    assert.equal(byDay["2026-12-04"].atd, "23:53");
    assert.equal(byDay["2026-12-04"].st, "N145");
    assert.equal(byDay["2026-12-05"].atd, "23:50");
    assert.equal(byDay["2026-12-05"].st, "N146");

    const kept = dump("keepActuals(" + JSON.stringify([mu4]) + ", " + JSON.stringify([mu4, mu5]) + ", true)");
    assert.equal(kept.length, 2);
    const keptDays = Object.fromEntries(kept.map(r => [r.schedYmd || r.ymd, r]));
    assert.equal(keptDays["2026-12-04"].atd, "23:53");
    assert.equal(keptDays["2026-12-05"].atd, "23:50");

    const filled = dump("fillMissingActuals(" + JSON.stringify([mu4, Object.assign({}, mu5, { atd: "", st: "" })]) + ")");
    const filled5 = filled.find(r => r.ymd === "2026-12-05");
    assert.ok(filled5);
    assert.notEqual(filled5.atd, "23:53", "4 Dec ATA must not attach to the 5 Dec flight number");
    assert.notEqual(filled5.st, "N145", "4 Dec stand must not attach to the 5 Dec flight number");

    assert.equal(board.isHidden(mu4), false, "early 4 Dec arrival stays on its scheduled day");
    assert.equal(board.isHidden(mu5), false, "just-arrived 5 Dec early arrival is visible");
    assert.equal(board.run("isEarlyArrival(" + JSON.stringify(mu4) + ")"), true);
    assert.equal(board.run("isEarlyArrival(" + JSON.stringify(mu5) + ")"), true);
    assert.equal(board.run("isLateEveningArrival(" + JSON.stringify(mu4) + ")"), true);
    assert.equal(board.run("isLateEveningArrival(" + JSON.stringify(mu5) + ")"), true);
    const now = board.hkNow().getTime();
    assert.equal(board.shouldDropMyOrderFlight(mu4, now), false, "22:00-23:59 ATA stays until Done");
    assert.equal(board.shouldDropMyOrderFlight(mu5, now), false);

    board.run("syncDateStateFromDates(['2026-12-04','2026-12-05']); state.showArr = true; state.showDep = false; state.showPax = true; state.showCargo = false; setAirline('MU'); setMyOrderView(false); lastFilterSig = '';");
    assert.equal(board.pass(mu4), true);
    assert.equal(board.pass(mu5), true);
    assert.equal(board.run("flightCellText(" + JSON.stringify(mu4) + ")"), "MU725（4Dec）早到");
    assert.equal(board.run("flightCellText(" + JSON.stringify(mu5) + ")"), "MU725（5Dec）早到");

    board.run("setMyOrderView(true); lastFilterSig = '';");
    assert.equal(board.run("flightCellText(" + JSON.stringify(mu4) + ")"), "MU725（4Dec）早到");
    assert.equal(board.run("flightCellText(" + JSON.stringify(mu5) + ")"), "MU725（5Dec）早到");
    assert.equal(board.myOrderHas(mu4), true);
    assert.equal(board.myOrderHas(mu5), true);
    assert.equal(board.pass(mu4), true);
    assert.equal(board.pass(mu5), true);

    board.run("setMyOrderView(false); syncDateStateFromDates(['2026-12-04']); lastFilterSig = '';");
    assert.equal(board.pass(mu4), true);
    assert.equal(board.pass(mu5), false, "5 Dec early arrival is only under the 5Dec chip");

    board.run("syncDateStateFromDates(['2026-12-05']); lastFilterSig = '';");
    assert.equal(board.pass(mu4), false, "4 Dec early arrival is only under the 4Dec chip");
    assert.equal(board.pass(mu5), true);
  } finally {
    board.dispose();
  }

  // After midnight on 5 Dec, the 4Dec chip drops unless MyOrder still needs it.
  const morning = { now: new Date("2026-12-05T09:38:00+08:00") };
  const later = await bootBoard({
    cacheToday: "2026-12-05",
    filters: {
      dates: ["2026-12-05", "2026-12-06"],
      showArr: true,
      showDep: false,
      showPax: true,
      showCargo: false,
      al: "MU"
    },
    rows: [mu4, mu5]
  }, morning);
  try {
    later.restoreRowCache();
    const tabs = later.dateTabs().map(t => t[0]).join(",");
    assert.equal(tabs, "2026-12-05,2026-12-06", "no leftover 4Dec chip without a MyOrder hold");
    later.run("syncDateStateFromDates(['2026-12-05','2026-12-06']); state.showArr = true; state.showDep = false; state.showPax = true; state.showCargo = false; setAirline('MU'); setMyOrderView(false); lastFilterSig = '';");
    assert.equal(later.pass(mu4), false, "4 Dec early arrival does not appear under 5Dec/6Dec");
    assert.equal(later.pass(mu5), true);
    assert.equal(later.isHidden(mu5), false);
    assert.equal(later.run("flightCellText(" + JSON.stringify(mu5) + ")"), "MU725（5Dec）早到");
  } finally {
    later.dispose();
  }
});

test("only staff 1000741 hides the top-left board title", async () => {
  assert.match(html, /<h1 id="board-title">專用航班板<\/h1>/);
  assert.match(html, /<form class="auth-card" id="login-form"[\s\S]*?<h1>專用航班板<\/h1>/);
  assert.match(html, /const HIDE_BOARD_TITLE_STAFF_ID = "1000741"/);
  const board = await bootBoard(null, { now: new Date("2026-12-04T09:38:54+08:00") });
  try {
    assert.equal(board.el("board-title").hidden, false, "title starts visible");
    board.run("showLoggedIn({ staff_id: '1000741', is_admin: true })");
    assert.equal(board.el("board-title").hidden, true, "staff 1000741 must hide 專用航班板");
    board.run("showLoggedIn({ staff_id: '1001941', is_admin: false })");
    assert.equal(board.el("board-title").hidden, false, "other staff keep the title");
    board.run("showLoggedIn({ staff_id: '1000431', is_admin: false })");
    assert.equal(board.el("board-title").hidden, false);
    board.run("showLoggedIn({ staff_id: '1000741', is_admin: true })");
    assert.equal(board.el("board-title").hidden, true);
    board.run("showLogin('')");
    assert.equal(board.el("board-title").hidden, false, "logout must restore the title for the next staff");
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

test("清除已選 is shown for selected flights and click clears them", async () => {
  const probe = await bootBoard(null);
  const today = probe.hkYmd(0);
  probe.dispose();
  const cx = boardRow({ flight: "CX702", al: "CX", ymd: today, std: "23:40", st: "1", reg: "B-KQY" });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "arr", al: "all", kind: "pax" },
    picks: [today + "|arr|CX702"],
    rows: [cx]
  });
  try {
    board.restoreRowCache();
    board.render();
    const btn = board.el("btn-clear-picks");
    assert.equal(btn.hidden, false);
    assert.equal(btn.textContent, "清除已選 (1)");
    assert.equal(board.el("btn-save-myorder").hidden, false);
    assert.match(board.el("status").textContent, /已選 1 班/);
    assert.match(
      fs.readFileSync(path.join(root, "index.html"), "utf8"),
      /function syncPickChrome\(\) \{\s*const n = selected\.size;/
    );
  } finally {
    board.dispose();
  }
});

test("board script saves MyOrder from addable ticks, not only visible rows", () => {
  assert.match(html, /function completeViewLists\(/);
  assert.match(html, /function addablePickKeys\(\)/);
  assert.match(html, /const keys = addablePickKeys\(\);/);
  assert.match(html, /if \(secArr\) secArr\.style\.display = showArr \? "" : "none";/);
  assert.match(html, /if \(secDep\) secDep\.style\.display = showDep \? "" : "none";/);
});

test("MyOrder view with a date-mismatched order still shows today's flights so staff can add", async () => {
  const probe0 = await bootBoard(null);
  const today = probe0.hkYmd(0);
  const yest = probe0.hkYmd(-1);
  probe0.dispose();
  const cxToday = boardRow({ flight: "CX316", al: "CX", ymd: today, dir: "arr", std: "08:00" });
  const depToday = boardRow({ flight: "CX401", al: "CX", ymd: today, dir: "dep", std: "09:00" });
  const oldOrder = boardRow({ flight: "CX099", al: "CX", ymd: yest, dir: "arr", std: "22:00" });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    picks: [today + "|arr|CX316", today + "|dep|CX401"],
    rows: [cxToday, depToday, oldOrder],
    myOrder: { flights: [yest + "|A|CX099"], on: true }
  });
  try {
    board.restoreRowCache();
    board.render();
    assert.equal(board.state.myOrderOn, true);
    assert.equal(board.el("sec-arr").style.display, "");
    // MyOrder only has arrivals: do not paint the empty departure card.
    assert.equal(board.el("sec-dep").style.display, "none");
    const arrHtml = board.el("box-arr").innerHTML || "";
    const depHtml = board.el("box-dep").innerHTML || "";
    assert.match(arrHtml, /CX99/);
    assert.doesNotMatch(arrHtml, /呢個篩選暫時無航班/);
    assert.doesNotMatch(arrHtml + depHtml, /CX316/);
    assert.doesNotMatch(arrHtml + depHtml, /CX401/);
    const keys = board.addablePickKeys();
    assert.ok(keys.includes(today + "|arr|CX316"));
    assert.ok(keys.includes(today + "|dep|CX401"));
    assert.equal(board.el("btn-clear-picks").hidden, false);
    assert.equal(board.el("btn-save-myorder").hidden, false);
  } finally {
    board.dispose();
  }
});

test("board script enriches MyOrder stubs from live rows", () => {
  assert.match(html, /function liveRowForOrder\(/);
  assert.match(html, /function enrichMyOrderRow\(/);
  assert.match(html, /out.push\(enrichMyOrderRow\(\{/);
});

test("MyOrder departure list shows live stand, type, route and reg, not empty dashes", async () => {
  const probe0 = await bootBoard(null);
  const today = probe0.hkYmd(0);
  probe0.dispose();
  const live = boardRow({
    flight: "CX691",
    al: "CX",
    ymd: today,
    schedYmd: today,
    date: today,
    dir: "dep",
    std: "07:50",
    st: "N23",
    type: "333",
    route: "NRT",
    reg: "B-HLJ",
    status: "On Time",
    src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [live],
    myOrder: {
      flights: [today + "|D|CX691"],
      on: true,
      times: { [today + "||CX691"]: ["07:50"] },
      infos: { [today + "||CX691"]: "1A" }
    }
  });
  try {
    board.restoreRowCache();
    board.render();
    const depHtml = board.el("box-dep").innerHTML || "";
    assert.match(depHtml, /CX691/);
    assert.match(depHtml, /N23/);
    assert.doesNotMatch(depHtml, /333/, "aircraft type is no longer displayed");
    assert.match(depHtml, /NRT/);
    assert.match(depHtml, /B-HLJ/);
    assert.match(depHtml, /On Time/);
    assert.match(depHtml, /1A/);
  } finally {
    board.dispose();
  }
});

test("MyOrder still picks up live fields when scheduled date and duty date differ", async () => {
  const probe0 = await bootBoard(null);
  const today = probe0.hkYmd(0);
  const yest = probe0.hkYmd(-1);
  probe0.dispose();
  const live = boardRow({
    flight: "CX488",
    al: "CX",
    ymd: today,
    schedYmd: yest,
    date: today,
    dir: "dep",
    std: "08:00",
    st: "S27",
    type: "359",
    route: "ICN",
    reg: "B-LXA",
    status: "",
    src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [live],
    myOrder: {
      flights: [today + "|D|CX488"],
      on: true,
      times: { [today + "||CX488"]: ["08:00"] }
    }
  });
  try {
    board.restoreRowCache();
    board.render();
    const depHtml = board.el("box-dep").innerHTML || "";
    assert.match(depHtml, /CX488/);
    assert.match(depHtml, /S27/);
    assert.doesNotMatch(depHtml, /359/, "aircraft type is no longer displayed");
    assert.match(depHtml, /ICN/);
    assert.match(depHtml, /B-LXA/);
  } finally {
    board.dispose();
  }
});

test("MyOrder view lists only order flights, not the whole board", async () => {
  const probe0 = await bootBoard(null);
  const today = probe0.hkYmd(0);
  probe0.dispose();
  const mine = boardRow({
    flight: "CX691", al: "CX", ymd: today, schedYmd: today, date: today,
    dir: "dep", std: "07:50", st: "W71", type: "333", route: "NRT", reg: "B-HLJ", src: "FV"
  });
  const other = boardRow({
    flight: "CX334", al: "CX", ymd: today, schedYmd: today, date: today,
    dir: "dep", std: "07:20", st: "N62", type: "333", route: "TPE", src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [mine, other],
    myOrder: {
      flights: [today + "|D|CX691"],
      on: true,
      times: { [today + "||CX691"]: ["07:50"] },
      infos: { [today + "||CX691"]: "1A" }
    }
  });
  try {
    board.restoreRowCache();
    board.render();
    const depHtml = board.el("box-dep").innerHTML || "";
    assert.match(depHtml, /CX691/);
    assert.match(depHtml, /W71/);
    assert.doesNotMatch(depHtml, /CX334/);
    assert.doesNotMatch(depHtml, /N62/);
  } finally {
    board.dispose();
  }
});

test("board script skips a same-table redraw and coalesces paint", () => {
  assert.match(html, /function listFingerprint\(/);
  assert.match(html, /function rowFingerprint\(/);
  assert.match(html, /let lastTableFp = ""/);
  assert.match(html, /const PAINT_MS = 80/);
  assert.match(html, /const USABLE_MS = 1000/);
  assert.match(html, /paintTimer = setTimeout\([\s\S]*?, delay\);/);
  assert.match(html, /function scheduleSaveRowCache\(/);
  assert.match(html, /function shouldDeferIncompletePaint\(/);
  assert.match(html, /function patchTableBox\(/);
  assert.match(html, /function writeTableBox\(/);
  assert.match(html, /function tableKeysMatch\(/);
  // content-visibility:auto on tbody tr was removed: it breaks iPhone tap targets
  // so a second flight could not be ticked after the first.
  assert.match(html, /overscroll-behavior:\s*contain/);
  assert.match(html, /\.table-wrap[\s\S]*-webkit-overflow-scrolling:\s*touch/);
  assert.doesNotMatch(html, /html, body \{[^}]*touch-action:\s*pan-y/);
  assert.match(html, /<script src="\/board-picks\.js(?:\?v=\d+)?"><\/script>/);
});

test("unchanged render skips rewriting the table, a stand change still shows", async () => {
  const probe0 = await bootBoard(null);
  const today = probe0.hkYmd(0);
  probe0.dispose();
  const live = boardRow({
    flight: "CX691", al: "CX", ymd: today, schedYmd: today, date: today,
    dir: "dep", std: "07:50", st: "W71", type: "333", route: "NRT", src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [live]
  });
  try {
    board.restoreRowCache();
    board.render();
    const html1 = board.el("box-dep").innerHTML || "";
    assert.match(html1, /CX691/);
    assert.match(html1, /W71/);
    board.el("box-dep").innerHTML = html1 + "<!--keep-->";
    board.render();
    assert.match(board.el("box-dep").innerHTML || "", /keep/);
    const rows = (board.getRows && board.getRows()) || board.ROWS || [];
    const hit = rows.find(r => r && String(r.flight || "").indexOf("CX691") >= 0);
    assert.ok(hit);
    hit.st = "N23";
    board.render();
    const html3 = board.el("box-dep").innerHTML || "";
    assert.match(html3, /N23/);
    assert.doesNotMatch(html3, /keep/);
  } finally {
    board.dispose();
  }
});

test("row fingerprints change with stand, not with tick, tableKeysMatch stays order-sensitive", async () => {
  const probe0 = await bootBoard(null);
  const today = probe0.hkYmd(0);
  probe0.dispose();
  const live = boardRow({
    flight: "CX691", al: "CX", ymd: today, schedYmd: today, date: today,
    dir: "dep", std: "07:50", st: "W71", type: "333", route: "NRT", src: "FV"
  });
  const other = boardRow({
    flight: "CX99", al: "CX", ymd: today, schedYmd: today, date: today,
    dir: "dep", std: "08:00", st: "N23", type: "333", route: "TPE", src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [live, other]
  });
  try {
    board.restoreRowCache();
    const rows = board.getRows();
    const a = board.run("rowFingerprint(ROWS[0])");
    const listA = board.run("listFingerprint(ROWS)");
    const again = board.run("rowFingerprint(ROWS[0])");
    assert.equal(again, a);
    assert.equal(board.run("listFingerprint(ROWS)"), listA);
    const k0 = board.run("rowKey(ROWS[0])");
    const k1 = board.run("rowKey(ROWS[1])");
    assert.equal(board.run("tableKeysMatch([" + JSON.stringify(k0) + "," + JSON.stringify(k1) + "], ROWS)"), true);
    assert.equal(board.run("tableKeysMatch([" + JSON.stringify(k1) + "," + JSON.stringify(k0) + "], ROWS)"), false);
    assert.equal(board.run("tableKeysMatch([" + JSON.stringify(k0) + "], ROWS)"), false);
    const cells = board.run("rowCellsHtml(ROWS[0], 'dep', false)");
    assert.match(cells, /CX691/);
    assert.match(cells, /W71/);
    assert.doesNotMatch(cells, /<tr[\s\S]*<tr/);
    board.run("ROWS[0].st = 'N23'");
    const b = board.run("rowFingerprint(ROWS[0])");
    assert.notEqual(b, a);
    assert.notEqual(board.run("listFingerprint(ROWS)"), listA);
    const cells2 = board.run("rowCellsHtml(ROWS[0], 'dep', false)");
    assert.match(cells2, /N23/);
    assert.doesNotMatch(cells2, /W71/);
    board.run("selected.add(rowKey(ROWS[0]))");
    const c = board.run("rowFingerprint(ROWS[0])");
    assert.equal(c, b, "ticking a flight must not change the row fingerprint");
  } finally {
    board.dispose();
  }
});

test("incomplete first paints wait when a board is already on screen", async () => {
  const board = await bootBoard(null);
  try {
    assert.equal(board.run("shouldDeferIncompletePaint(false, 0)"), false);
    assert.equal(board.run("shouldDeferIncompletePaint(false, 12)"), true);
    assert.equal(board.run("shouldDeferIncompletePaint(true, 12)"), false);
    assert.equal(board.run("shouldDeferIncompletePaint(true, 0)"), false);
    board.run("ROWS = [{ flight: 'CX1', dir: 'dep' }]; fvCache = { at: 1, rows: ROWS, complete: false }; paintArgs = null; paintTimer = 0;");
    board.run("paint([{ flight: 'CX2' }], [], {})");
    assert.equal(board.run("!!paintArgs"), true);
    assert.notEqual(board.run("paintTimer || 0"), 0, "incomplete refresh must still schedule a 1s usable paint");
    assert.equal(board.run("USABLE_MS"), 1000);
    const t1 = board.run("paintTimer");
    board.run("paint([{ flight: 'CX3' }], [], {})");
    assert.equal(board.run("paintTimer"), t1, "further incomplete chunks must not reset the 1s deadline");
    board.run("fvCache.complete = true;");
    board.run("paint([{ flight: 'CX2' }], [], {})");
    assert.notEqual(board.run("paintTimer || 0"), 0);
    assert.notEqual(board.run("paintTimer"), t1, "complete data must not wait out the 1s deadline");
    board.run("if (paintTimer) clearTimeout(paintTimer); paintTimer = 0; paintArgs = null;");
  } finally {
    board.dispose();
  }
});

test("MyOrder departure GO stays enabled for selected visible flights, including date/key mismatch and dir=all", async () => {
  const clock = { now: new Date("2026-12-02T06:55:40+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const yest = probe.hkYmd(-1);
  probe.dispose();
  assert.equal(today, "2026-12-02");
  assert.equal(yest, "2026-12-01");

  const dep = (flight, extra) => boardRow(Object.assign({
    flight: flight, al: "CX", dir: "dep", t: "J", std: "08:00", st: "1", reg: "B-KQY", src: "FV"
  }, extra || {}));

  // Duty date is yesterday; MyOrder / sched date is the selected day. These stay on the MyOrder list.
  const cx691 = dep("CX691", { ymd: yest, schedYmd: today, date: yest, std: "07:50", st: "W71", route: "NRT" });
  const cx488 = dep("CX488", { ymd: yest, schedYmd: today, date: yest, std: "08:05", st: "S27", route: "ICN" });
  const cx434 = dep("CX434", { ymd: yest, schedYmd: today, date: yest, std: "08:20", st: "N23", route: "PVG" });
  const cx316 = dep("CX316", { ymd: today, schedYmd: today, date: today, std: "09:00", st: "N10", route: "PEK" });
  const cx401 = dep("CX401", { ymd: today, schedYmd: today, date: today, std: "09:20", st: "N11", route: "TPE" });
  const cx99 = dep("CX99", { ymd: today, schedYmd: today, date: today, std: "09:40", st: "N12", route: "KIX" });

  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax" },
    rows: [cx691, cx488, cx434, cx316, cx401, cx99],
    myOrder: {
      flights: [
        today + "|D|CX691",
        today + "|D|CX488",
        today + "|D|CX257",
        today + "|D|CX434",
        today + "|D|CX316",
        today + "|D|CX401",
        today + "|D|CX99"
      ],
      on: true,
      times: {
        [today + "||CX691"]: ["07:50"],
        [today + "||CX488"]: ["08:05"],
        [today + "||CX257"]: ["08:10"],
        [today + "||CX434"]: ["08:20"],
        [today + "||CX316"]: ["09:00"],
        [today + "||CX401"]: ["09:20"],
        [today + "||CX99"]: ["09:40"]
      }
    }
  }, clock);

  try {
    board.restoreRowCache();
    board.render();
    assert.equal(board.state.myOrderOn, true);
    assert.equal(board.state.dir, "all");
    assert.equal(board.selectedBoardYmd(), today);
    const depHtml = board.el("box-dep").innerHTML || "";
    for (const name of ["CX691", "CX488", "CX257", "CX434", "CX316", "CX401", "CX99"]) {
      assert.match(depHtml, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    const keys = board.run(`
      (function () {
        const want = new Set(["CX691", "CX488", "CX257", "CX434"]);
        const myView = !!(state.myOrderOn && hasMyOrderData());
        const viewRows = (displayRows() || []).filter(Boolean);
        let depList = viewRows.filter(r => rowListDir(r) === "dep" && pass(r)).sort(rowSort);
        depList = completeViewLists([], depList, false, true, viewRows, myView).depList;
        const out = [];
        const seen = new Set();
        depList.forEach(r => {
          const fl = orderFlightBase(r) || flightKey(r.flight);
          if (!want.has(fl) || seen.has(fl)) return;
          seen.add(fl);
          out.push(rowKey(r));
        });
        return out;
      })()
    `);
    assert.equal(keys.length, 4, "four visible departure flights should be selectable");
    board.run("selected.clear()");
    board.run(keys.map(k => "selected.add(" + JSON.stringify(k) + ")").join(";") + "; syncEscortButtons();");
    const going = names(board.unlockedDirFlights("go", "dep"));
    assert.deepEqual(going.slice().sort(), ["CX257", "CX434", "CX488", "CX691"]);
    const go = board.escortButton("go", "dep");
    const doneBtn = board.escortButton("done", "dep");
    assert.equal(!!(go && go.disabled), false, "departure GO must stay enabled");
    assert.equal(!!(doneBtn && doneBtn.disabled), true, "top departure DONE is no longer a bulk control");
    assert.equal(board.addablePickKeys().length, 4);
    assert.match(html, /#sec-dep \.sec-actions \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    assert.match(html, /<section id="sec-dep">[\s\S]*data-escort-act="go" data-dir="dep"/);
  } finally {
    board.dispose();
  }
});

test("on-screen MyOrder picks stay selected when duty date and keyInScope disagree", () => {
  const rows = [
    row("2026-12-01|dep|CX691", { inScope: true, visible: true, flight: flight("CX691", { dir: "dep", ymd: "2026-12-02", reg: "" }) }),
    row("2026-12-01|dep|CX488", { inScope: true, visible: true, flight: flight("CX488", { dir: "dep", ymd: "2026-12-02", reg: "" }) })
  ];
  const selected = ["2026-12-01|dep|CX691", "2026-12-01|dep|CX488"];
  const next = BoardPicks.reconcilePicks(selected, rows, {
    keyInScope: () => false
  });
  assert.deepEqual(next.keys, selected);
  assert.deepEqual(next.dropped, []);
  assert.deepEqual(names(BoardPicks.escortFlights(rows, next.keys, "dep")).sort(), ["CX488", "CX691"]);
});


async function confirmEscortKeep(board, flights) {
  const card = board.el("escort-confirm-card");
  if (!card || card.hidden) return;
  if (flights) board.run("setEscortConfirmFlights(" + JSON.stringify(flights) + ")");
  await board.run("submitEscortConfirm()");
}

test("two selected visible MyOrder departures keep GO after render, and DONE with blank REG prompts then sends", async () => {
  const clock = { now: new Date("2026-12-02T07:12:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const yest = probe.hkYmd(-1);
  probe.dispose();
  assert.equal(today, "2026-12-02");
  assert.equal(yest, "2026-12-01");

  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:00", st: "1", reg: "", src: "FV"
  }, extra || {}));

  const cx691 = dep("CX691", { ymd: yest, schedYmd: today, date: yest, std: "07:50", st: "W71", route: "NRT", status: "Bo" });
  const cx488 = dep("CX488", { ymd: yest, schedYmd: today, date: yest, std: "08:05", st: "S27", route: "ICN", status: "Bo" });

  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax" },
    rows: [cx691, cx488],
    myOrder: {
      flights: [today + "|D|CX691", today + "|D|CX488"],
      on: true,
      times: {
        [today + "||CX691"]: ["07:50"],
        [today + "||CX488"]: ["08:05"]
      }
    }
  }, clock);

  try {
    board.restoreRowCache();
    board.render();
    const keys = board.run(`
      (function () {
        return listedViewRows().filter(r => rowListDir(r) === "dep").map(r => rowKey(r));
      })()
    `);
    assert.equal(keys.length, 2, "both MyOrder departures should be on screen");
    board.run("selected.clear()");
    board.run(keys.map(k => "selected.add(" + JSON.stringify(k) + ")").join(";") + "; savePicks(); render(); syncEscortButtons();");
    assert.equal(board.run("selected.size"), 2, "render/reconcile must not drop on-screen MyOrder picks");
    assert.match(board.el("status").textContent, /已選 2 班/);
    const going = names(board.unlockedDirFlights("go", "dep")).slice().sort();
    assert.deepEqual(going, ["CX488", "CX691"]);
    const go = board.escortButton("go", "dep");
    const doneBtn = board.escortButton("done", "dep");
    assert.equal(!!(go && go.disabled), false, "GO must stay enabled after render");
    assert.equal(!!(doneBtn && doneBtn.disabled), true, "top departure DONE is not a bulk control");
    assert.equal(board.run("(selectedDirFlights('dep') || []).every(f => !f.reg)"), true);

    board.posts.length = 0;
    await board.onEscortAction("go", "dep");
    await confirmEscortKeep(board);
    assert.equal(board.posts.length, 1, "GO must send without REG");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX488", "CX691"]);

    board.posts.length = 0;
    const oneDone = board.run("escortReadyFlights('done','dep', selectedDirFlights('dep'))");
    await board.onEscortAction("done", "dep", oneDone.length > 1 ? [oneDone[0]] : oneDone);
    assert.equal(board.posts.length, 0, "DONE with blank REG must not send yet");
    assert.equal(board.el("done-reg-card").hidden, false, "REG fill modal should open");
    assert.match(board.el("done-reg-title").textContent, /機身編號/);

    board.run(`
      escortFillPending = escortFillPending.map(function (f, i) {
        return Object.assign({}, f, { reg: i ? "QY" : "ID" });
      });
    `);
    await board.run(`submitEscortSend("done", escortFillPending)`);
    assert.equal(board.posts.length, 1, "DONE must send after REG is filled");
    assert.equal(board.posts[0].action, "done");
    assert.equal(board.posts[0].flights.length, 1, "per-row DONE sends one flight");
    assert.ok(["CX488", "CX691"].includes(board.posts[0].flights[0].flight));
    assert.equal(board.posts[0].flights[0].reg, "ID");
  } finally {
    board.dispose();
  }
});

test("stale pending or error escort jobs do not permanently disable GO", async () => {
  const clock = { now: new Date("2026-12-02T07:12:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const row1 = boardRow({
    flight: "CX691", al: "CX", dir: "dep", ymd: today, schedYmd: today,
    std: "07:50", st: "W71", reg: "", src: "FV", status: "Bo"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax" },
    picks: [today + "|dep|CX691"],
    rows: [row1]
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    const flight = { flight: "CX691", dir: "dep", ymd: today };
    board.run("applyEscortLocksFromJobs(" + JSON.stringify([
      { status: "error", action: "go", flights: [flight], updated_at: "2026-12-02T00:00:00.000Z" },
      { status: "pending", action: "go", flights: [flight], created_at: "2026-12-01T22:00:00.000Z", updated_at: "2026-12-01T22:00:00.000Z" }
    ]) + "); syncEscortButtons();");
    const going = names(board.unlockedDirFlights("go", "dep"));
    assert.deepEqual(going, ["CX691"]);
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").disabled), false);
  } finally {
    board.dispose();
  }
});

test("07:26 MyOrder departures: three selected visible flights enable GO after render without REG", async () => {
  const clock = { now: new Date("2026-12-02T07:26:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  assert.equal(today, "2026-12-02");

  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "", reg: "", status: "", src: "FV"
  }, extra || {}));

  const rows = [
    dep("CX434", { std: "08:15", st: "N12", type: "BIN", ymd: today, schedYmd: today }),
    dep("CX741", { std: "08:50", st: "N36", type: "1A", ymd: today, schedYmd: today }),
    dep("CX316", { std: "08:55", st: "S1", type: "3A", ymd: today, schedYmd: today }),
    dep("CX452", { std: "08:55", st: "S29", type: "1A", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: {
      flights: [today + "|D|CX434", today + "|D|CX741", today + "|D|CX316", today + "|D|CX452"],
      on: true,
      times: {
        [today + "||CX434"]: ["08:15"],
        [today + "||CX741"]: ["08:50"],
        [today + "||CX316"]: ["08:55"],
        [today + "||CX452"]: ["08:55"]
      }
    }
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    const listed = JSON.parse(JSON.stringify(board.run(`listedViewRows().filter(r => rowListDir(r) === "dep").map(r => orderFlightBase(r) || flightKey(r.flight))`))).sort();
    assert.deepEqual(listed, ["CX316", "CX434", "CX452", "CX741"]);
    board.run("selected.clear()");
    board.run(`
      listedViewRows().forEach(r => {
        const fl = orderFlightBase(r) || flightKey(r.flight);
        if (fl === "CX741" || fl === "CX316" || fl === "CX452") selected.add(rowKey(r));
      });
      savePicks();
      render();
      syncEscortButtons();
    `);
    assert.equal(board.run("selected.size"), 3);
    assert.match(board.el("status").textContent, /已選 3 班/);
    assert.deepEqual(names(board.unlockedDirFlights("go", "dep")).slice().sort(), ["CX316", "CX452", "CX741"]);
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").disabled), false, "GO must be enabled in the 07:26 on-screen state");
    assert.equal(!!(board.escortButton("done", "dep") && board.escortButton("done", "dep").disabled), true, "top departure DONE is not a bulk control");
    assert.equal(board.run("(selectedDirFlights('dep') || []).every(f => !f.reg)"), true);
  } finally {
    board.dispose();
  }
});

test("at-gate MyOrder arrivals can press GO VCC even when main-board isHidden is true", async () => {
  const clock = { now: new Date("2026-12-02T07:26:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const arr = boardRow({
    flight: "CX843", al: "CX", dir: "arr", ymd: today, schedYmd: today,
    std: "04:30", etd: "04:40", atd: "", st: "S23", reg: "", status: "At gate", src: "FV"
  });
  const arr2 = boardRow({
    flight: "CX790", al: "CX", dir: "arr", ymd: today, schedYmd: today,
    std: "05:10", etd: "05:20", atd: "", st: "S11", reg: "", status: "At gate", src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [arr, arr2],
    myOrder: {
      flights: [today + "|A|CX843", today + "|A|CX790"],
      on: true
    }
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    assert.equal(board.isHidden(arr), true, "scheduled time is old enough that main board would hide At gate");
    const listed = JSON.parse(JSON.stringify(board.run(`listedViewRows().filter(r => rowListDir(r) === "arr").map(r => orderFlightBase(r) || flightKey(r.flight))`))).sort();
    assert.deepEqual(listed, ["CX790", "CX843"]);
    board.run("selected.clear()");
    board.run(`
      listedViewRows().forEach(r => selected.add(rowKey(r)));
      savePicks();
      render();
      syncEscortButtons();
    `);
    assert.deepEqual(names(board.unlockedDirFlights("go_vcc", "arr")).slice().sort(), ["CX790", "CX843"]);
    assert.equal(!!(board.escortButton("go_vcc", "arr") && board.escortButton("go_vcc", "arr").disabled), true, "GO VCC is blocked until SBY then SIGNED/NO SUP");
    board.run("primeEscortStage('go_vcc', 'arr'); syncEscortButtons();");
    assert.equal(!!(board.escortButton("go_vcc", "arr") && board.escortButton("go_vcc", "arr").disabled), false);
    board.posts.length = 0;
    await board.onEscortAction("go_vcc", "arr");
    await confirmEscortKeep(board);
    assert.equal(board.posts.length, 1);
    assert.equal(board.posts[0].action, "go_vcc");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX790", "CX843"]);
  } finally {
    board.dispose();
  }
});

test("ticking extra departure flights then 更新 MyOrder keeps the new flights on the list", async () => {
  const clock = { now: new Date("2026-12-02T07:26:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const yest = probe.hkYmd(-1);
  probe.dispose();
  const existing = boardRow({
    flight: "CX178", al: "CX", dir: "arr", ymd: today, schedYmd: today, std: "07:00", st: "S4", status: "At gate", src: "FV"
  });
  const depA = boardRow({
    flight: "CX434", al: "CX", dir: "dep", ymd: yest, schedYmd: today, date: yest, std: "08:15", st: "N12", reg: "", src: "FV"
  });
  const depB = boardRow({
    flight: "CX452", al: "CX", dir: "dep", ymd: yest, schedYmd: today, date: yest, std: "08:55", st: "S29", reg: "", src: "FV"
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [existing, depA, depB],
    myOrder: {
      flights: [today + "|A|CX178"],
      on: false
    }
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    board.run("state.myOrderOn = false; render();");
    board.run("selected.clear()");
    board.run(`
      selected.clear();
      (displayRows() || []).concat(listedViewRows()).forEach(r => {
        const fl = orderFlightBase(r) || flightKey(r.flight);
        if (fl === "CX434" || fl === "CX452") selected.add(rowKey(r));
      });
      savePicks();
      reconcileSelection();
      const keys = addablePickKeys();
      setMyOrderFromPicks(keys);
      setMyOrderView(hasMyOrderData());
      saveMyOrder();
      render();
    `);
    const mine = board.run(`[...myOrder].slice().sort()`);
    assert.ok(mine.some(k => String(k).indexOf("CX434") >= 0), "CX434 must be stored in MyOrder");
    assert.ok(mine.some(k => String(k).indexOf("CX452") >= 0), "CX452 must be stored in MyOrder");
    assert.ok(mine.some(k => String(k).indexOf("CX178") >= 0), "existing arrival order must stay");
    const deps = JSON.parse(JSON.stringify(board.run(`
      state.myOrderOn = true;
      render();
      listedViewRows().filter(r => rowListDir(r) === "dep").map(r => orderFlightBase(r) || flightKey(r.flight)).sort()
    `)));
    assert.deepEqual(deps, ["CX434", "CX452"]);
  } finally {
    board.dispose();
  }
});

test("board polls app-ver on light ticks and visibility so a stale tab can jump to the new board", () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /async function lightTick\(\)[\s\S]*ensureFreshApp\(\)/);
  assert.match(html, /function maybeRefresh\(\)[\s\S]*ensureFreshApp\(\)/);
});

test("snapshot-mode departure GO with empty REG posts a job for four selected flights", async () => {
  const clock = { now: new Date("2026-12-02T07:41:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  assert.equal(today, "2026-12-02");
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    dep("CX723", { std: "08:30", st: "N9" }),
    dep("CX767", { std: "08:40", st: "W46" }),
    dep("CX830", { std: "09:30", st: "S41", type: "3A" }),
    dep("CX450", { std: "10:00", st: "S105" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: {
      flights: rows.map(r => today + "|D|" + r.flight),
      on: true
    }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 07:20:02'; render();");
    assert.match(board.el("status").textContent, /快照模式/);
    assert.match(board.el("status").textContent, /07:20:02/);
    board.run("selected.clear()");
    board.run(`
      listedViewRows().forEach(r => {
        const fl = orderFlightBase(r) || flightKey(r.flight);
        if (["CX526","CX705","CX723","CX767"].indexOf(fl) >= 0) selected.add(rowKey(r));
      });
      savePicks(); render(); syncEscortButtons();
    `);
    assert.match(board.el("status").textContent, /已選 4 班/);
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").disabled), false);
    assert.equal(!!(board.escortButton("done", "dep") && board.escortButton("done", "dep").disabled), true, "top departure DONE is not a bulk control");
    assert.equal(board.run("(selectedDirFlights('dep') || []).every(f => !f.reg)"), true);
    board.posts.length = 0;
    await board.onEscortAction("go", "dep");
    await confirmEscortKeep(board);
    assert.equal(board.posts.length, 1, "snapshot GO must POST /api/done");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(JSON.parse(JSON.stringify(board.posts[0].flights.map(f => f.flight))).sort(), ["CX526", "CX705", "CX723", "CX767"]);
    assert.match(board.el("done-toast").textContent, /交出去|Escort|覆去/);
  } finally {
    board.dispose();
  }
});

test("all escort buttons POST a job in snapshot mode", async () => {
  const clock = { now: new Date("2026-12-02T07:41:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = boardRow({ flight: "CX526", al: "CX", dir: "dep", ymd: today, schedYmd: today, std: "08:15", st: "N7", reg: "B-KQY", status: "", src: "FV" });
  const arr = boardRow({ flight: "CX178", al: "CX", dir: "arr", ymd: today, schedYmd: today, std: "07:00", st: "S4", reg: "", status: "At gate", src: "FV" });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [dep, arr],
    myOrder: { flights: [today + "|D|CX526", today + "|A|CX178"], on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 07:20:02'; render();");
    board.run(`
      selected.clear();
      listedViewRows().forEach(r => selected.add(rowKey(r)));
      savePicks(); render(); syncEscortButtons();
    `);
    const cases = [
      ["go", "dep"],
      ["done", "dep"],
      ["sby", "arr"],
      ["signed", "arr"],
      ["no_sup", "arr"],
      ["go_vcc", "arr"],
      ["done", "arr"]
    ];
    for (const [action, dir] of cases) {
      board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false; escortLocks.clear(); primeEscortStage(" + JSON.stringify(action) + ", " + JSON.stringify(dir) + "); syncEscortButtons();");
      board.posts.length = 0;
      const btn = board.escortButton(action, dir);
      const bulk = board.run("isBulkEscortAction(" + JSON.stringify(action) + ", " + JSON.stringify(dir) + ")");
      if (bulk) assert.equal(!!(btn && btn.disabled), false, action + " " + dir + " top bulk must be enabled");
      else assert.equal(!!(btn && btn.disabled), true, action + " " + dir + " is per-row, top control stays off");
      await board.onEscortAction(action, dir);
      assert.equal(board.posts.length, 1, action + " " + dir + " must POST when that step is ready");
      assert.equal(board.posts[0].action, action);
    }
  } finally {
    board.dispose();
  }
});

test("a hung escort POST times out, re-enables buttons, and shows a toast", async () => {
  const clock = { now: new Date("2026-12-02T07:41:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = boardRow({ flight: "CX526", al: "CX", dir: "dep", ymd: today, schedYmd: today, std: "08:15", st: "N7", reg: "", src: "FV" });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows: [dep],
    picks: [today + "|dep|CX526"]
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; render(); syncEscortButtons();");
    board.run(`
      escortFetchTimeoutMs = 40;
      fetch = async function (url, opts) {
        return new Promise(function (resolve, reject) {
          const fail = function () {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          };
          if (opts && opts.signal) {
            if (opts.signal.aborted) { fail(); return; }
            opts.signal.addEventListener("abort", fail);
          }
        });
      };
    `);
    board.posts.length = 0;
    await board.onEscortAction("go", "dep");
    assert.equal(board.posts.length, 0);
    assert.equal(board.run("doneSending"), false);
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").disabled), false);
    assert.match(board.el("done-toast").textContent, /逾時|再試|失敗/);
  } finally {
    board.dispose();
  }
});

test("escort toast stays clear of the iPhone home bar and a busy GO tap is not silent", () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /#done-toast \{[^}]*safe-area-inset-bottom/);
  assert.match(html, /if \(doneSending\) \{/);
  assert.match(html, /正在發出，請等陣/);
  assert.match(html, /escortFetchTimeoutMs/);
});

test("actualStamp and escort GO accept a millisecond now without crashing", async () => {
  const clock = { now: new Date("2026-12-02T07:41:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rolled = dep("CX001", { std: "00:10", atd: "08:00", status: "Dep", st: "N1" });
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    dep("CX723", { std: "08:30", st: "N9" }),
    dep("CX767", { std: "08:40", st: "W46" }),
    rolled,
    dep("CX830", { std: "09:30", st: "S41", type: "3A" }),
    dep("CX450", { std: "10:00", st: "S105" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: {
      flights: ["CX526", "CX705", "CX723", "CX767"].map(fl => today + "|D|" + fl),
      on: true
    }
  }, clock);
  try {
    const nowMs = clock.now.getTime();
    const at = board.run("actualStamp('08:00', " + JSON.stringify(rolled) + ", " + nowMs + ")");
    assert.ok(at && typeof at.getTime === "function" && !Number.isNaN(at.getTime()), "actualStamp must return a Date when now is a millisecond number");
    assert.doesNotThrow(() => board.shouldDropMyOrderFlight(rolled, nowMs));
    assert.doesNotThrow(() => board.run("officialMyOrderActualMs(" + JSON.stringify(rolled) + ", " + nowMs + ")"));
    assert.doesNotThrow(() => board.run("isFvFeedStale('05:00', " + nowMs + ")"));
    assert.doesNotThrow(() => board.run("fvClockToDate('05:00', " + nowMs + ")"));
    const fv = board.run("fvClockToDate('05:00', " + nowMs + ")");
    assert.ok(fv && typeof fv.getTime === "function");

    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 07:20:02'; render();");
    assert.match(board.el("status").textContent, /快照模式/);
    board.run("selected.clear()");
    board.run(`
      listedViewRows().forEach(r => {
        const fl = orderFlightBase(r) || flightKey(r.flight);
        if (["CX526","CX705","CX723","CX767"].indexOf(fl) >= 0) selected.add(rowKey(r));
      });
      savePicks(); render(); syncEscortButtons();
    `);
    assert.match(board.el("status").textContent, /已選 4 班/);
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").disabled), false);
    board.posts.length = 0;
    await board.onEscortAction("go", "dep");
    await confirmEscortKeep(board);
    assert.equal(board.posts.length, 1, "GO must POST even when other rows have numeric-now actualStamp");
    assert.doesNotMatch(String(board.el("done-toast").textContent || ""), /getTime is not a function/);
  } finally {
    board.dispose();
  }
});

test("top GO posts all selected departures without a confirm window", async () => {
  const clock = { now: new Date("2026-12-02T07:54:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    dep("CX723", { std: "08:30", st: "N9" }),
    dep("CX767", { std: "08:40", st: "W46" }),
    dep("CX830", { std: "09:30", st: "S41", type: "3A" }),
    dep("CX450", { std: "10:00", st: "S105" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: { flights: rows.map(r => today + "|D|" + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 07:49:01'; render();");
    board.run("selected.clear()");
    board.run(`
      listedViewRows().forEach(r => selected.add(rowKey(r)));
      savePicks(); render(); syncEscortButtons();
    `);
    assert.match(board.el("status").textContent, /已選 6 班/);
    assert.deepEqual(names(board.unlockedDirFlights("go", "dep")).slice().sort(), ["CX450", "CX526", "CX705", "CX723", "CX767", "CX830"]);
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").disabled), false);

    board.posts.length = 0;
    board.run("hideEscortConfirmCard(); closeModal(); escortConfirmAction = ''; escortConfirmFlights = [];");
    await board.onEscortAction("go", "dep");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "top GO must not open a confirm window");
    assert.equal(board.run("escortConfirmFlights.length"), 0, "GO must not fill the confirm list");
    assert.equal(board.posts.length, 1, "GO with 6 already-ticked flights must POST immediately");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX450", "CX526", "CX705", "CX723", "CX767", "CX830"]);
    assert.equal(board.run("selected.size"), 6, "board ticks stay so later DONE can still use the rest");
    assert.doesNotMatch(String(board.el("done-toast").textContent || ""), /getTime is not a function/);

    // To send only one flight, un-tick the others on the board first.
    board.posts.length = 0;
    board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false; escortLocks.clear();");
    board.run(`
      selected.clear();
      listedViewRows().forEach(r => {
        if ((orderFlightBase(r) || flightKey(r.flight)) === "CX526") selected.add(rowKey(r));
      });
      savePicks(); syncEscortButtons();
    `);
    board.run("hideEscortConfirmCard(); closeModal();");
    await board.onEscortAction("go", "dep");
    assert.equal(!!board.el("escort-confirm-card").hidden, true);
    assert.equal(board.run("escortConfirmFlights.length"), 0);
    assert.equal(board.posts.length, 1, "GO of a single remaining tick must POST that flight only");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights), ["CX526"]);

    // Departure DONE is per-row: no bulk picker. REG fill still required.
    board.posts.length = 0;
    board.run("primeEscortStage('done','dep'); syncEscortButtons();");
    const one526 = board.run("escortReadyFlights('done','dep', selectedDirFlights('dep')).filter(f => flightKey(f.flight)==='CX526')");
    await board.onEscortAction("done", "dep", one526);
    assert.equal(board.posts.length, 0, "DONE still waits for REG");
    assert.equal(board.el("escort-confirm-card").hidden, true, "top/bulk DONE picker is gone");
    assert.equal(board.el("done-reg-card").hidden, false);
    const pendingDone = JSON.parse(JSON.stringify(board.run("escortFillPending.map(f => f.flight)")));
    assert.deepEqual(pendingDone, ["CX526"]);
  } finally {
    board.dispose();
  }
});

test("confirm picker can keep one flight for every dep and arr escort button", async () => {
  const clock = { now: new Date("2026-12-02T08:00:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "ID", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const arr = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "arr", t: "J", std: "07:00", st: "S4", type: "1A",
    reg: "QY", status: "At gate", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    dep("CX723", { std: "08:30", st: "N9" }),
    dep("CX767", { std: "08:40", st: "W46" }),
    dep("CX830", { std: "09:30", st: "S41", type: "3A" }),
    dep("CX450", { std: "10:00", st: "S105" }),
    arr("CX178", { std: "07:00", st: "S4" }),
    arr("CX843", { std: "07:10", st: "S23" }),
    arr("CX790", { std: "07:20", st: "S11" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: {
      flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight),
      on: true
    }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 07:49:01'; render();");
    board.run(`
      selected.clear();
      listedViewRows().forEach(r => selected.add(rowKey(r)));
      savePicks(); render(); syncEscortButtons();
    `);
    assert.equal(board.run("selectedDirFlights('dep').length"), 6);
    assert.equal(board.run("selectedDirFlights('arr').length"), 3);
    const cases = [
      ["go", "dep", "CX526"],
      ["sby", "arr", "CX178"],
      ["signed", "arr", "CX178"],
      ["no_sup", "arr", "CX843"],
      ["go_vcc", "arr", "CX178"],
      ["done", "dep", "CX526"],
      ["done", "arr", "CX790"]
    ];
    for (const [action, dir, keep] of cases) {
      board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false; escortLocks.clear(); hideEscortConfirmCard(); closeModal(); primeEscortStage(" + JSON.stringify(action) + ", " + JSON.stringify(dir) + "); syncEscortButtons();");
      board.posts.length = 0;
      const btn = board.escortButton(action, dir);
      const bulk = board.run("isBulkEscortAction(" + JSON.stringify(action) + ", " + JSON.stringify(dir) + ")");
      if (bulk && (action === "go" || action === "go_vcc" || (action === "done" && dir === "arr"))) {
        assert.equal(!!(btn && btn.disabled), false, action + " " + dir + " top bulk must be enabled");
        await board.onEscortAction(action, dir);
        assert.equal(!!board.el("escort-confirm-card").hidden, true, action + " must not open the confirm picker");
        assert.equal(board.posts.length, 1, action + " must POST all currently ticked ready flights");
        assert.equal(board.posts[0].action, action);
        const got = JSON.parse(JSON.stringify(board.posts[0].flights.map(f => f.flight))).sort();
        if (dir === "dep") assert.deepEqual(got, ["CX450", "CX526", "CX705", "CX723", "CX767", "CX830"]);
        else assert.deepEqual(got, ["CX178", "CX790", "CX843"]);
      } else if (bulk) {
        assert.fail("unexpected confirm-required bulk action " + action + " " + dir);
      } else {
        assert.equal(!!(btn && btn.disabled), true, action + " " + dir + " is per-row, no top bulk");
        const one = board.run("escortReadyFlights(" + JSON.stringify(action) + ", " + JSON.stringify(dir) + ", selectedDirFlights(" + JSON.stringify(dir) + ")).filter(f => flightKey(f.flight)===" + JSON.stringify(keep) + ")");
        await board.onEscortAction(action, dir, one);
        assert.equal(board.el("escort-confirm-card").hidden, true, action + " " + dir + " must not open a bulk picker");
        assert.equal(board.posts.length, 1, action + " " + dir + " must POST the kept flight");
        assert.equal(board.posts[0].action, action);
        assert.deepEqual(JSON.parse(JSON.stringify(board.posts[0].flights.map(f => f.flight))), [keep]);
      }
      // Board ticks stay after a subset send. DONE may later hide the sent flight
      // once the job is marked sent; other selected flights must remain.
      if (action !== "done") {
        assert.equal(board.run("selectedDirFlights('dep').length"), 6, action + " must not clear dep ticks");
        assert.equal(board.run("selectedDirFlights('arr').length"), 3, action + " must not clear arr ticks");
      }
    }
  } finally {
    board.dispose();
  }
});

test("logout stays tappable and GO confirm respects a live single-flight designation", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  assert.match(css, /#modal-mask[^{]*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /#modal-mask\.open[^{]*\{[^}]*pointer-events:\s*auto/);
  assert.match(css, /#user-bar button[^{]*\{[^}]*min-height:\s*44px/);
  assert.match(css, /#user-bar[^{]*\{[^}]*z-index:\s*[2-9][0-9]/);
  assert.match(css, /#status \{\s*grid-column:\s*1 \/ -1/);
  assert.match(html, /只要呢班/);

  const clock = { now: new Date("2026-12-02T08:05:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const arr = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "arr", t: "J", std: "07:00", st: "S4", type: "1A",
    reg: "QY", status: "At gate", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    dep("CX723", { std: "08:30", st: "N9" }),
    dep("CX767", { std: "08:40", st: "W46" }),
    dep("CX830", { std: "09:30", st: "S41", type: "3A" }),
    dep("CX450", { std: "10:00", st: "S105" }),
    arr("CX178", { std: "07:00", st: "S4" }),
    arr("CX843", { std: "07:10", st: "S23" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: { flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 07:49:01'; render();");
    board.run(`
      selected.clear();
      listedViewRows().forEach(r => selected.add(rowKey(r)));
      savePicks(); render(); syncEscortButtons();
    `);

    // Top GO posts every ticked departure and must not open a confirm window.
    board.posts.length = 0;
    board.run("hideEscortConfirmCard(); closeModal(); escortConfirmAction = ''; escortConfirmFlights = []; syncModalMask();");
    await board.onEscortAction("go", "dep");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "GO must not open a confirm window");
    assert.equal(board.run("escortConfirmFlights.length"), 0);
    assert.equal(board.el("modal-mask").classList.contains("open"), false);
    assert.equal(board.posts.length, 1);
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX450", "CX526", "CX705", "CX723", "CX767", "CX830"]);

    // Top GO VCC posts every ticked arrival and must not open a confirm window.
    board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false; escortLocks.clear(); primeEscortStage('go_vcc', 'arr'); syncEscortButtons();");
    board.posts.length = 0;
    board.run("hideEscortConfirmCard(); closeModal(); escortConfirmAction = ''; escortConfirmFlights = []; syncModalMask();");
    await board.onEscortAction("go_vcc", "arr");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "GO VCC must not open a confirm window");
    assert.equal(board.run("escortConfirmFlights.length"), 0);
    assert.equal(board.el("modal-mask").classList.contains("open"), false);
    assert.equal(board.posts.length, 1);
    assert.equal(board.posts[0].action, "go_vcc");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX178", "CX843"]);

    // Stuck overlay must not keep covering 登出 after a remaining confirm card is hidden.
    board.run("openEscortConfirmModal('go_vcc', 'arr', selectedDirFlights('arr'))");
    assert.equal(board.el("escort-confirm-card").hidden, false);
    assert.equal(board.el("modal-mask").classList.contains("open"), true);
    board.run("hideEscortConfirmCard()");
    assert.equal(board.el("escort-confirm-card").hidden, true);
    board.run("syncModalMask()");
    assert.equal(board.el("modal-mask").classList.contains("open"), false, "mask must not keep blocking logout when no card is open");
  } finally {
    board.dispose();
  }
});

test("DONE removes the flight immediately and a second flight can still be picked", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  assert.match(html, /function togglePickKey\(/);
  assert.match(html, /box\.addEventListener\("click", onPickClick\)|addEventListener\("click", onPickClick\)/);
  assert.doesNotMatch(css, /tbody tr \{[^}]*content-visibility:\s*auto/);
  assert.match(css, /td\.pick[^}]*min-(?:width|height):\s*44px|input\.pick-box[^}]*min-(?:width|height):\s*2[2-9]px|#box-dep|#box-arr/);
  assert.match(css, /input\.pick-box[^{]*\{[^}]*min-width:\s*(22|24|28|32|44)px|td\.pick[^{]*\{[^}]*min-width:\s*44px/);

  const clock = { now: new Date("2026-12-02T08:10:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "ID", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const arr = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "arr", t: "J", std: "07:00", st: "S4", type: "1A",
    reg: "QY", status: "At gate", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    arr("CX178", { std: "07:00", st: "S4" }),
    arr("CX843", { std: "07:10", st: "S23" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: { flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 08:05:01'; render();");
    const keyOf = fl => board.run("listedViewRows().filter(r => (orderFlightBase(r)||flightKey(r.flight)) === " + JSON.stringify(fl) + ").map(r => rowKey(r))[0]");
    const k526 = keyOf("CX526");
    const k705 = keyOf("CX705");
    const k178 = keyOf("CX178");
    const k843 = keyOf("CX843");
    assert.ok(k526 && k705 && k178 && k843);

    board.run("selected.clear()");
    board.run("togglePickKey(" + JSON.stringify(k526) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k526) + ")"), true);
    board.run("togglePickKey(" + JSON.stringify(k705) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k526) + ")"), true, "first dep tick must stay");
    assert.equal(board.run("selected.has(" + JSON.stringify(k705) + ")"), true, "second dep tick must be accepted");
    board.run("togglePickKey(" + JSON.stringify(k178) + ", true)");
    board.run("togglePickKey(" + JSON.stringify(k843) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k178) + ")"), true);
    assert.equal(board.run("selected.has(" + JSON.stringify(k843) + ")"), true, "second arr tick must be accepted");
    assert.equal(board.run("selected.has(" + JSON.stringify(k526) + ")"), false, "picking arrivals must drop departure ticks");
    assert.equal(board.run("selected.has(" + JSON.stringify(k705) + ")"), false);
    assert.equal(board.run("selected.size"), 2);

    board.run("waitDoneJob = async function () { return { status: 'pending' }; }");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k526) + ", true); primeEscortStage('done','dep'); syncEscortButtons();");
    board.posts.length = 0;
    const oneDep = board.run("escortReadyFlights('done','dep', selectedDirFlights('dep'))");
    await board.onEscortAction("done", "dep", oneDep);
    assert.equal(board.posts.length, 1, "single-flight DONE should POST");
    const listedDep = JSON.parse(JSON.stringify(board.run("listedViewRows().filter(r => rowListDir(r)==='dep').map(r => orderFlightBase(r)||flightKey(r.flight))"))).sort();
    assert.equal(listedDep.indexOf("CX526"), -1, "DONE dep flight must leave the list immediately, even if Escort is pending");
    assert.deepEqual(listedDep, ["CX705"]);

    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k178) + ", true); primeEscortStage('done','arr'); syncEscortButtons();");
    board.posts.length = 0;
    await board.onEscortAction("done", "arr");
    assert.equal(board.posts.length, 1);
    const listedArr = JSON.parse(JSON.stringify(board.run("listedViewRows().filter(r => rowListDir(r)==='arr').map(r => orderFlightBase(r)||flightKey(r.flight))"))).sort();
    assert.equal(listedArr.indexOf("CX178"), -1, "DONE arr flight must leave the list immediately, even if Escort is pending");
    assert.deepEqual(listedArr, ["CX843"]);
  } finally {
    board.dispose();
  }
});

test("board and confirm-picker can untick a flight even when iPhone fires change then click", async () => {
  const clock = { now: new Date("2026-12-02T08:20:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const arr = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "arr", t: "J", std: "07:00", st: "S4", type: "1A",
    reg: "QY", status: "At gate", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX526", { std: "08:15", st: "N7" }),
    dep("CX705", { std: "08:30", st: "S27" }),
    arr("CX178", { std: "07:00", st: "S4" }),
    arr("CX843", { std: "07:10", st: "S23" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: { flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 08:16:00'; render();");
    const keyOf = fl => board.run("listedViewRows().filter(r => (orderFlightBase(r)||flightKey(r.flight)) === " + JSON.stringify(fl) + ").map(r => rowKey(r))[0]");
    const k526 = keyOf("CX526");
    const k705 = keyOf("CX705");
    const k178 = keyOf("CX178");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k526) + ", true); togglePickKey(" + JSON.stringify(k705) + ", true);");
    assert.equal(board.run("selected.size"), 2);

    // iPhone Safari: the box already flipped visually, then change + click on the cell both fire.
    board.run(`
      (function (key) {
        const inp = {
          classList: { contains: function (n) { return n === "pick-box"; } },
          checked: false,
          getAttribute: function () { return key; }
        };
        const tr = {
          querySelector: function () { return inp; },
          getAttribute: function () { return key; }
        };
        const td = {
          closest: function (sel) {
            if (!sel) return null;
            if (sel.indexOf("pick-all") >= 0 || sel.indexOf("input.pick-box,") >= 0 || sel.indexOf("a, button") >= 0 || sel.indexOf("label") >= 0) return null;
            if (sel === "tr") return tr;
            return null;
          }
        };
        onPickChange({ target: inp });
        onPickClick({ target: td, preventDefault: function () {}, stopPropagation: function () {} });
      })(${JSON.stringify(k526)})
    `);
    assert.equal(board.run("selected.has(" + JSON.stringify(k526) + ")"), false, "untick must stick; change+click must not re-select");
    assert.equal(board.run("selected.has(" + JSON.stringify(k705) + ")"), true, "other dep tick stays");

    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k178) + ", true);");
    assert.equal(board.run("selected.has(" + JSON.stringify(k178) + ")"), true);
    board.run(`
      (function (key) {
        const inp = {
          classList: { contains: function (n) { return n === "pick-box"; } },
          checked: false,
          getAttribute: function () { return key; }
        };
        const tr = {
          querySelector: function () { return inp; },
          getAttribute: function () { return key; }
        };
        const td = {
          closest: function (sel) {
            if (!sel) return null;
            if (sel.indexOf("pick-all") >= 0 || sel.indexOf("input.pick-box,") >= 0 || sel.indexOf("a, button") >= 0 || sel.indexOf("label") >= 0) return null;
            if (sel === "tr") return tr;
            return null;
          }
        };
        onPickChange({ target: inp });
        onPickClick({ target: td, preventDefault: function () {}, stopPropagation: function () {} });
      })(${JSON.stringify(k178)})
    `);
    assert.equal(board.run("selected.has(" + JSON.stringify(k178) + ")"), false, "arrival untick must stick");

    // Two ticked departures: top GO posts both immediately (no confirm window).
    // To send only one, un-tick the other on the board first.
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k526) + ", true); togglePickKey(" + JSON.stringify(k705) + ", true); syncEscortButtons();");
    assert.equal(board.run("selected.size"), 2);
    board.posts.length = 0;
    board.run("hideEscortConfirmCard(); closeModal(); escortConfirmAction = ''; escortConfirmFlights = [];");
    await board.onEscortAction("go", "dep");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "GO must not open a confirm window");
    assert.equal(board.run("escortConfirmFlights.length"), 0);
    assert.equal(board.posts.length, 1, "two ticked departures must POST together");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX526", "CX705"]);
  } finally {
    board.dispose();
  }
});


test("loadLive starts flight fetches without waiting for MyOrder and skips an unchanged paint", () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const live = html.slice(html.indexOf("async function loadLive()"), html.indexOf("async function loadHkiaLight()"));
  const hk = live.indexOf("loadHkiaRows(");
  const fv = live.indexOf("loadFvAll(");
  const auxAssign = live.indexOf("const auxP = Promise.all(");
  assert.ok(auxAssign >= 0, "MyOrder/plan/EV must run as a parallel aux promise");
  assert.ok(hk >= 0 && fv >= 0);
  assert.ok(auxAssign < hk && auxAssign < fv, "aux promise must be started, not awaited, before FV/HKIA");
  assert.equal(live.includes("await Promise.all([pullServerMyOrder()"), false, "must not block flight fetches on MyOrder");
  const light = html.slice(html.indexOf("async function loadHkiaLight()"), html.indexOf("function tick()"));
  assert.match(light, /const auxP = Promise\.all\(/);
  assert.match(light, /const rowsP = loadHkiaRows\(/);
  assert.match(html, /function paintInputSig\(/);
  assert.match(html, /if \(sig === lastPaintSig/);
  assert.match(html, /const USABLE_MS = 1000/);
  assert.match(html, /const confirmRows = escortConfirmRows\(\)/);
  assert.match(html, /escortConfirmMeta\(f, confirmRows\)/);
  assert.equal(live.includes("if (await ensureFreshApp()) return;"), false, "loadLive must not await app-ver before flight fetches");
  assert.match(live, /const verP = ensureFreshApp\(/);
  const login = html.slice(html.indexOf('document.getElementById("login-form")'), html.indexOf("document.getElementById(\"btn-logout\")"));
  const boot = html.slice(html.indexOf("async function bootAuth()"), html.indexOf("bootAuth();"));
  assert.match(login, /showLoggedIn\(data\.user\);\s*startBoard\(\)/);
  assert.doesNotMatch(login, /await pullServerMyOrder\(\);\s*startBoard\(\)/);
  assert.match(boot, /showLoggedIn\(data\.user\);\s*startBoard\(\)/);
  assert.doesNotMatch(boot, /await pullServerMyOrder\(\);\s*startBoard\(\)/);
  assert.match(html, /Paint the cached board first/);
  const toggleSrc = html.slice(html.indexOf("function togglePickKey("), html.indexOf("let lastPickGesture"));
  assert.doesNotMatch(toggleSrc, /withPinnedView/);
});


test("logout and every option control stay tappable; closed mask cannot intercept iPhone taps", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  assert.match(css, /#modal-mask:not\(\.open\)[^{]*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /#modal-mask:not\(\.open\)[^{]*\{[^}]*visibility:\s*hidden/);
  assert.match(css, /#modal-mask\.open[^{]*\{[^}]*pointer-events:\s*auto/);
  assert.match(css, /#modal-mask\.open[^{]*\{[^}]*visibility:\s*visible/);
  assert.match(css, /header \{[^}]*z-index:\s*40/);
  assert.match(css, /header \{[^}]*isolation:\s*isolate/);
  assert.match(css, /#status \{[^}]*pointer-events:\s*none/);
  assert.match(css, /safe-area-inset-right/);
  assert.match(css, /safe-area-inset-left/);
  assert.match(css, /#user-bar[^{]*\{[^}]*min-width:\s*0/);
  assert.match(css, /#user-bar button[^{]*\{[^}]*min-height:\s*44px/);
  assert.match(css, /#user-bar button[^{]*\{[^}]*touch-action:\s*manipulation/);
  assert.match(html, /mask\.inert = !open/);
  assert.match(html, /mask\.hidden = !open/);
  assert.match(html, /id="btn-logout"/);
  assert.match(html, /id="btn-clear-picks"/);
  assert.match(html, /id="btn-save-myorder"/);
  assert.doesNotMatch(html, /id="login-stay"/);
  assert.doesNotMatch(html, /保持登入/);
  assert.match(html, /關閉或清除瀏覽器後需要重新登入/);
  assert.match(html, /<body class="login(?: maintenance)?">/);
  assert.match(css, /body:not\(\.authed\) #login-gate/);
  assert.match(html, /function hasUiSession\(/);
  assert.match(html, /function setUiSession\(/);
  assert.match(html, /setUiSession\(\)/);
  const boot = html.slice(html.indexOf("async function bootAuth()"), html.indexOf("bootAuth();"));
  assert.match(boot, /if \(!hasUiSession\(\)\)/);
  assert.doesNotMatch(boot, /auth\/logout/);
  assert.match(html, /authEpoch \+= 1/);

  const clock = { now: new Date("2026-12-02T08:16:07+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const dep = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7", type: "1A",
    reg: "AB", status: "", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const arr = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "arr", t: "J", std: "07:00", st: "S4", type: "1A",
    reg: "QY", status: "At gate", src: "FV", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    dep("CX723", { std: "08:30", st: "N9" }),
    dep("CX767", { std: "08:40", st: "W46" }),
    dep("CX830", { std: "09:30", st: "S41", type: "3A" }),
    dep("CX450", { std: "10:00", st: "S105" }),
    arr("CX178", { std: "07:00", st: "S4" }),
    arr("CX843", { std: "07:10", st: "S23" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: { flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 08:16:07'; render();");
    const k723 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX723'))");
    const k767 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX767'))");
    const k830 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX830'))");
    const k450 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX450'))");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k723) + ", true); togglePickKey(" + JSON.stringify(k830) + ", true); syncEscortButtons();");
    assert.equal(board.run("selected.has(" + JSON.stringify(k723) + ")"), true);
    assert.equal(board.run("selected.has(" + JSON.stringify(k830) + ")"), true);
    assert.equal(board.run("selected.has(" + JSON.stringify(k767) + ")"), false);
    assert.equal(board.run("selected.has(" + JSON.stringify(k450) + ")"), false);

    const actions = [
      ["go", "dep"], ["done", "dep"],
      ["sby", "arr"], ["signed", "arr"], ["no_sup", "arr"], ["go_vcc", "arr"], ["done", "arr"]
    ];
    // Arrival and departure picks cannot be held at once (131). Re-select
    // the matching side inside the loop before each action.
    const k178 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX178'))");
    const k843 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX843'))");

    for (const [act, dir] of actions) {
      board.posts.length = 0;
      if (dir === "dep") {
        board.run("selected.clear(); togglePickKey(" + JSON.stringify(k723) + ", true); togglePickKey(" + JSON.stringify(k830) + ", true);");
      } else {
        board.run("selected.clear(); togglePickKey(" + JSON.stringify(k178) + ", true); togglePickKey(" + JSON.stringify(k843) + ", true);");
      }
      board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false; escortLocks.clear(); doneHidden.clear(); hideEscortConfirmCard(); closeModal(); primeEscortStage(" + JSON.stringify(act) + ", " + JSON.stringify(dir) + "); syncEscortButtons();");
      const onlyName = dir === "dep" ? "CX723" : "CX178";
      const bulk = board.run("isBulkEscortAction(" + JSON.stringify(act) + ", " + JSON.stringify(dir) + ")");
      if (bulk && (act === "go" || act === "go_vcc" || (act === "done" && dir === "arr"))) {
        await board.onEscortAction(act, dir);
        assert.equal(!!board.el("escort-confirm-card").hidden, true, act + " must not open the options picker");
        assert.equal(board.el("modal-mask").classList.contains("open"), false);
        assert.equal(board.posts.length, 1, act + " must POST the flights already ticked on the board");
        assert.equal(board.posts[0].action, act);
        if (dir === "dep") assert.deepEqual(names(board.posts[0].flights).sort(), ["CX723", "CX830"]);
        else assert.deepEqual(names(board.posts[0].flights).sort(), ["CX178", "CX843"]);
      } else if (bulk) {
        assert.fail("unexpected confirm-required bulk action " + act + " " + dir);
      } else {
        const one = board.run("escortReadyFlights(" + JSON.stringify(act) + ", " + JSON.stringify(dir) + ", selectedDirFlights(" + JSON.stringify(dir) + ")).filter(f => flightKey(f.flight)===" + JSON.stringify(onlyName) + ")");
        await board.onEscortAction(act, dir, one);
        assert.equal(board.posts.length, 1, act + " " + dir + " must send after 只要呢班");
        assert.equal(board.posts[0].action, act);
        assert.deepEqual(names(board.posts[0].flights), [onlyName]);
      }
      board.run("closeModal(); syncModalMask();");
      assert.equal(board.el("modal-mask").classList.contains("open"), false, act + " closed mask must drop .open");
      assert.equal(board.el("modal-mask").hidden, true, act + " closed mask must be hidden so it cannot eat taps");
      assert.equal(board.el("modal-mask").inert, true, act + " closed mask must be inert");
    }

    // Board ticks still toggle, 清除已選 clears, 更新 MyOrder accepts the current picks,
    // and dir chips still change the filter.
    board.run("togglePickKey(" + JSON.stringify(k767) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k767) + ")"), true, "a further board tick must work");
    const beforeClear = board.run("selected.size");
    assert.ok(beforeClear > 0);
    board.run("removeSelectedFlights(); savePicks(); render();");
    assert.equal(board.run("selected.size"), 0, "清除已選 must clear ticks");
    board.run("togglePickKey(" + JSON.stringify(k723) + ", true); setMyOrderFromPicks(addablePickKeys());");
    assert.ok(board.run("myOrder.size") > 0, "更新 MyOrder must accept the current picks");
    board.run("state.dir = 'dep'; lastFilterSig = ''; render();");
    assert.equal(board.run("state.dir"), "dep", "dir chip must still switch the board");

    board.run("document.body.classList.add('authed'); document.body.classList.remove('login');");
    board.el("user-bar").hidden = false;
    await board.run("logoutClient('')");
    assert.equal(board.run("document.body.classList.contains('login')"), true, "登出 must return to the login gate");
    assert.equal(board.el("user-bar").hidden, true);
  } finally {
    board.dispose();
  }
});

test("cold start with no local row cache paints snapshot rows within 1s", async () => {
  const probe = await bootBoard(null);
  const today = probe.hkYmd(0);
  probe.dispose();
  const snap = [
    boardRow({ flight: "CX700", al: "CX", ymd: today, std: "09:00", st: "N1", dir: "dep" }),
    boardRow({ flight: "LH796", al: "LH", ymd: today, std: "10:10", st: "D5", dir: "arr" })
  ];
  const board = await bootBoard({ snapshotRows: snap, snapshotDelayMs: 40, hangLive: true });
  try {
    assert.equal(board.getRows().length, 0, "no local cache before startBoard");
    const t0 = Date.now();
    await board.startBoard();
    const elapsed = Date.now() - t0;
    const flights = board.getRows().map(r => String(r.flight)).sort();
    assert.equal(flights.join(","), "CX700,LH796");
    assert.ok(elapsed < 1000, "cold start painted in " + elapsed + "ms");
    assert.equal(board.run("USABLE_MS"), 1000);
    assert.equal(board.run("SNAPSHOT_WAIT_MS"), 800);
  } finally {
    board.dispose();
  }
});

test("local row cache still paints immediately and does not wait for a slow snapshot", async () => {
  const probe = await bootBoard(null);
  const today = probe.hkYmd(0);
  probe.dispose();
  const cached = [boardRow({ flight: "CX101", al: "CX", ymd: today, std: "08:15", st: "N7", dir: "dep" })];
  const board = await bootBoard({
    cacheToday: today,
    rows: cached,
    snapshotRows: [boardRow({ flight: "CX999", al: "CX", ymd: today, std: "18:00", dir: "dep" })],
    snapshotDelayMs: 1200,
    hangLive: true
  });
  try {
    const t0 = Date.now();
    await board.startBoard();
    const elapsed = Date.now() - t0;
    const flights = board.getRows().map(r => String(r.flight));
    assert.equal(flights.join(","), "CX101");
    assert.ok(elapsed < 1000, "cached startBoard took " + elapsed + "ms");
  } finally {
    board.dispose();
  }
});

test("startBoard still finishes within 1s if the snapshot never arrives", async () => {
  const board = await bootBoard({ snapshotHang: true, hangLive: true });
  try {
    const t0 = Date.now();
    await board.startBoard();
    const elapsed = Date.now() - t0;
    assert.equal(board.getRows().length, 0);
    assert.ok(elapsed < 1000, "empty snapshot timeout took " + elapsed + "ms");
    assert.ok(elapsed >= 700, "should wait up to SNAPSHOT_WAIT_MS, got " + elapsed + "ms");
  } finally {
    board.dispose();
  }
});

test("togglePickKey must not pin the view or rebuild pick rows seven times", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const syncSrc = html.slice(html.indexOf("function syncEscortButtons("), html.indexOf("async function waitDoneJob("));
  assert.doesNotMatch(syncSrc, /withPinnedView/, "syncEscortButtons must not capture/restore the view on every pick");
  const fpSrc = html.slice(html.indexOf("function rowFingerprint("), html.indexOf("function listFingerprint("));
  assert.doesNotMatch(fpSrc, /selected\.has/, "row fingerprints must not include selection, or a later render rewrites the tapped row");

  const clock = { now: new Date("2026-12-02T09:30:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [];
  for (let i = 1; i <= 80; i++) {
    rows.push(boardRow({
      flight: "CX" + (100 + i), al: "CX", dir: "dep", t: "J", std: "08:15", st: "N7",
      type: "1A", reg: "ID", status: "", src: "FV", ymd: today, schedYmd: today
    }));
    rows.push(boardRow({
      flight: "LH" + (200 + i), al: "LH", dir: "arr", t: "J", std: "09:10", st: "D5",
      type: "333", reg: "AB", status: "At gate", src: "FV", ymd: today, schedYmd: today
    }));
  }
  const key = today + "|dep|CX101";
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    board.run(`
      globalThis.__pickCounts = { capture: 0, pickRows: 0, write: 0, patch: 0, render: 0 };
      const cap = captureView, cpr = currentPickRows, wr = writeTableBox, pt = patchTableBox, rn = render;
      captureView = function () { globalThis.__pickCounts.capture++; return cap.apply(this, arguments); };
      currentPickRows = function () { globalThis.__pickCounts.pickRows++; return cpr.apply(this, arguments); };
      writeTableBox = function () { globalThis.__pickCounts.write++; return wr.apply(this, arguments); };
      patchTableBox = function () { globalThis.__pickCounts.patch++; return pt.apply(this, arguments); };
      render = function () { globalThis.__pickCounts.render++; return rn.apply(this, arguments); };
    `);
    const t0 = Date.now();
    board.run("togglePickKey(" + JSON.stringify(key) + ", true)");
    const elapsed = Date.now() - t0;
    const counts = board.run("globalThis.__pickCounts");
    assert.equal(board.selected.has(key), true, "pick should apply immediately");
    assert.equal(counts.capture, 0, "must not call captureView/elementFromPoint on a single pick, got " + counts.capture);
    assert.ok(counts.pickRows <= 1, "currentPickRows should run at most once per pick, got " + counts.pickRows);
    assert.equal(counts.render, 0, "togglePickKey must not render the whole board");
    assert.equal(counts.write, 0, "togglePickKey must not rewrite a table");
    assert.equal(counts.patch, 0, "togglePickKey must not patch table rows");
    assert.ok(elapsed < 50, "single pick took " + elapsed + "ms on 160 rows");
    // A later data-less render must not treat selection as a reason to rewrite rows.
    board.run("globalThis.__pickCounts.write = 0; globalThis.__pickCounts.patch = 0; globalThis.__pickCounts.render = 0;");
    board.render();
    const after = board.run("globalThis.__pickCounts");
    assert.equal(after.write, 0, "render after a pick must not rewrite tables when only selection changed");
    assert.equal(after.patch, 0, "render after a pick must not patch rows when only selection changed");
  } finally {
    board.dispose();
  }
});

test("iPhone taps must not wait on click-only, a hanging logout, or a leftover login gate", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  assert.match(html, /function bindActivate\(/);
  assert.match(html, /function bindSegActivate\(/);
  assert.match(html, /function onPickPointerUp\(/);
  assert.match(html, /box\.addEventListener\("pointerup", onPickPointerUp(?:, \{ passive: true \})?\)/);
  assert.match(html, /bindActivate\(document\.getElementById\("btn-logout"\)/);
  assert.match(html, /bindActivate\(document\.getElementById\("btn-refresh"\)/);
  assert.match(html, /bindSegActivate\(el/);
  assert.match(css, /\.seg button[^}]*touch-action:\s*manipulation/);
  assert.match(css, /#btn-refresh[^}]*touch-action:\s*manipulation|#btn-refresh, #btn-confirm, \.myorder-acts button[\s\S]*touch-action:\s*manipulation/);
  assert.match(css, /th\.pick, td\.pick[\s\S]*touch-action:\s*manipulation/);
  assert.match(css, /\.table-wrap[\s\S]*touch-action:\s*manipulation/);
  assert.match(css, /body\.authed #login-gate[^{]*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /body\.authed #login-gate[^{]*\{[^}]*display:\s*none/);
  assert.match(html, /setLoginGateOpen\(false\)/);
  assert.match(html, /Show the login gate immediately/);
  assert.match(html, /if \(inPlace \|\| recentlyTapping\(\)\) applyTables\(\)/);

  const clock = { now: new Date("2026-12-02T09:40:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({
      flight: "CX691", al: "CX", dir: "dep", t: "J", std: "07:50", st: "N23",
      type: "333", reg: "B-KQY", status: "", src: "FV", ymd: today, schedYmd: today
    }),
    boardRow({
      flight: "MU502", al: "MU", dir: "arr", t: "J", std: "08:10", st: "S4",
      type: "333", reg: "B-1234", status: "At gate", src: "FV", ymd: today, schedYmd: today
    })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    hangLogout: true
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    const k691 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX691'))");
    // pointerup on a row must tick even if the later click is dropped
    board.run(`
      const k = ${JSON.stringify(k691)};
      const fakeInp = {
        classList: { contains(name) { return name === "pick-box"; } },
        getAttribute(name) { return name === "data-key" ? k : null; },
        closest(sel) {
          if (sel === "a, button") return null;
          if (sel === "tr") return {
            querySelector() { return fakeInp; },
            getAttribute() { return k; }
          };
          return null;
        }
      };
      onPickPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 7, target: fakeInp });
      onPickPointerUp({ button: 0, clientX: 11, clientY: 11, pointerId: 7, target: fakeInp, preventDefault() {} });
    `);
    assert.equal(board.run("selected.has(" + JSON.stringify(k691) + ")"), true, "pointerup on a row must select the flight without waiting for click");

    // A mid-gesture table rewrite must not pin/scroll the view.
    board.run(`
      globalThis.__pinN = 0;
      const pv = pinView;
      pinView = function () { globalThis.__pinN++; return pv.apply(this, arguments); };
      lastTapAt = Date.now();
      lastTableFp = "force-rewrite";
      render();
    `);
    assert.equal(board.run("globalThis.__pinN"), 0, "render during a tap must not pin/restore the view");

    // Airline chips stay delegated on the stable #f-al parent.
    const falSrc = html.slice(html.indexOf("function renderAirlineSeg("), html.indexOf("function isEarlyArrival("));
    assert.match(falSrc, /bindSegActivate\(el/);
    assert.doesNotMatch(falSrc, /querySelectorAll\("button"\)\.forEach\(btn => \{\s*btn\.addEventListener\("click"/);

    board.run("document.body.classList.add('authed'); document.body.classList.remove('login');");
    board.run("showLoggedIn({ staff_id: '1000741', is_admin: false })");
    assert.equal(board.el("login-gate").hidden, true, "login-gate must be hidden after login so it cannot eat taps");
    assert.equal(board.el("login-gate").inert, true, "login-gate must be inert after login");
    assert.equal(board.run("document.body.classList.contains('authed')"), true);
    assert.equal(board.run("document.body.classList.contains('login')"), false);

    const t0 = Date.now();
    const pending = board.run("logoutClient('')");
    const afterMs = Date.now() - t0;
    assert.equal(board.run("document.body.classList.contains('login')"), true, "登出 must show the login gate without waiting for the network");
    assert.equal(board.run("document.body.classList.contains('authed')"), false);
    assert.equal(board.el("user-bar").hidden, true);
    assert.equal(board.el("login-gate").hidden, false);
    assert.ok(afterMs < 80, "logout UI must flip immediately, took " + afterMs + "ms");
    // Do not await pending: the logout fetch is intentionally hung.
    pending.catch(() => {});
  } finally {
    board.dispose();
  }
});

test("更新中 must not disable refresh or strand after a visibility abort, and picks stay live", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const live = html.slice(html.indexOf("async function loadLive()"), html.indexOf("async function loadHkiaLight()"));
  const refresh = html.slice(html.indexOf("bindActivate(document.getElementById(\"btn-refresh\")"), html.indexOf("document.addEventListener(\"visibilitychange\""));
  assert.match(html, /const LIVE_UI_MS = 1000/);
  assert.match(html, /function showLiveUiBusy\(/);
  assert.match(html, /function requestLive\(/);
  assert.doesNotMatch(live, /btn\.disabled = true/);
  assert.doesNotMatch(refresh, /btn\.disabled = true/);
  assert.match(refresh, /requestLive\(true\)/);
  const vis = html.slice(html.indexOf("function onVisibility()"), html.indexOf("function onVisibility()") + 450);
  assert.match(vis, /releaseLiveUi\(/);
  assert.match(html, /showLiveUiBusy[\s\S]*liveUiTimer = setTimeout/);
  assert.doesNotMatch(html, /setTimeout\(\(\) => \{ if \(gen === liveGen\) release\(\); \}, 1000\)/);

  // Cached/snapshot boards may clear the label as soon as the first cached
  // chunk is applied; the button must stay enabled and ticks must work.
  const clock = { now: new Date("2026-12-02T09:56:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({
      flight: "CX691", al: "CX", dir: "dep", t: "J", std: "07:50", st: "N23",
      type: "333", reg: "B-KQY", status: "", src: "FV", ymd: today, schedYmd: today
    }),
    boardRow({
      flight: "MU502", al: "MU", dir: "arr", t: "J", std: "08:10", st: "S4",
      type: "333", reg: "B-1234", status: "At gate", src: "FV", ymd: today, schedYmd: today
    })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    hangLive: true
  }, clock);
  try {
    board.restoreRowCache();
    board.run("document.body.classList.add('authed'); document.body.classList.remove('login');");
    board.render();
    const k691 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX691'))");
    const pending = board.run("loadLive()");
    const btn = board.el("btn-refresh");
    assert.ok(btn, "refresh button must exist");
    assert.equal(btn.disabled, false, "更新中 must not disable Refresh, or bindActivate ignores the tap");
    board.run("togglePickKey(" + JSON.stringify(k691) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k691) + ")"), true, "row ticks must work while a live refresh is still in flight");

    board.run("showLiveUiBusy()");
    assert.equal(board.el("btn-refresh").textContent, "更新中");
    assert.equal(board.el("btn-refresh").disabled, false);
    board.run("document.visibilityState = 'hidden'; onVisibility();");
    assert.equal(board.el("btn-refresh").disabled, false);
    assert.equal(board.el("btn-refresh").textContent, "刷新", "hiding the tab must not leave 更新中 stranded");
    pending.catch(() => {});
  } finally {
    board.dispose();
  }

  // No local rows: live fetches hang, so the 更新中 label is the one the staff see.
  const board2 = await bootBoard({ hangLive: true }, clock);
  try {
    board2.run("document.body.classList.add('authed'); document.body.classList.remove('login');");
    const t0 = Date.now();
    const pending = board2.run("loadLive()");
    assert.equal(board2.el("btn-refresh").textContent, "更新中");
    assert.equal(board2.el("btn-refresh").disabled, false);
    await new Promise(res => setTimeout(res, board2.run("LIVE_UI_MS") + 80));
    const elapsed = Date.now() - t0;
    assert.equal(board2.el("btn-refresh").textContent, "刷新", "更新中 must clear on LIVE_UI_MS even if FV/HKIA hang");
    assert.equal(board2.el("btn-refresh").disabled, false);
    assert.ok(elapsed < 1500, "UI must yield within ~1s, took " + elapsed + "ms");
    assert.equal(board2.run("LIVE_UI_MS"), 1000);
    // A user tap must still trigger a new refresh after the label clears,
    // even if the previous fetch is hanging and liveBusy is still true.
    board2.run("requestLive(true)");
    assert.equal(board2.el("btn-refresh").textContent, "更新中");
    assert.equal(board2.el("btn-refresh").disabled, false);
    pending.catch(() => {});
  } finally {
    board2.dispose();
  }
});

test("MyOrder already-on-the-list flights stay visible regardless of dir, kind, or airline chips", async () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const passSrc = html.slice(html.indexOf("function pass(r)"), html.indexOf("function timeKey(r)"));
  assert.match(passSrc, /ignoreDir:\s*true/);
  assert.match(passSrc, /ignoreKind:\s*true/);
  assert.match(passSrc, /ignoreAirline:\s*true/);
  assert.match(passSrc, /ignoreDate:\s*true/);
  assert.match(html, /const listArr = myView \? true : \(state\.ldLoading \? false : showArr\)/);
  assert.match(html, /const listDep = myView \? true : \(state\.ldLoading \? true : showDep\)/);

  const clock = { now: new Date("2026-12-02T10:22:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const cxDepPax = boardRow({
    flight: "CX691", al: "CX", dir: "dep", t: "J", std: "07:50", st: "N23",
    type: "333", reg: "B-KQY", status: "", src: "FV", ymd: today, schedYmd: today
  });
  const muArrPax = boardRow({
    flight: "MU502", al: "MU", dir: "arr", t: "J", std: "08:10", st: "S4",
    type: "333", reg: "B-1234", status: "", src: "FV", ymd: today, schedYmd: today
  });
  const ldDepCargo = boardRow({
    flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29",
    type: "74Y", reg: "B-LDS", status: "", src: "FV", ymd: today, schedYmd: today
  });
  const ckArrCargo = boardRow({
    flight: "CK257", al: "CK", dir: "arr", t: "F", std: "05:40", st: "X11",
    type: "74Y", reg: "B-CKA", status: "", src: "FV", ymd: today, schedYmd: today
  });
  const outsider = boardRow({
    flight: "CX334", al: "CX", dir: "dep", t: "J", std: "07:20", st: "N62",
    type: "333", src: "FV", ymd: today, schedYmd: today
  });
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "arr", al: ["CX"], kind: "pax" },
    rows: [cxDepPax, muArrPax, ldDepCargo, ckArrCargo, outsider],
    myOrder: {
      flights: [
        today + "|D|CX691",
        today + "|A|MU502",
        today + "|D|LD768",
        today + "|A|CK257"
      ],
      on: true
    }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("state.dir = 'arr'; state.kind = 'pax'; state.al = ['CX']; lastFilterSig = '';");
    board.render();
    assert.equal(board.run("state.myOrderOn"), true);
    assert.equal(board.run("isCargo(ROWS.find(r => flightKey(r.flight)==='LD768'))"), true);
    assert.equal(board.run("isCargo(ROWS.find(r => flightKey(r.flight)==='CK257'))"), true);
    const html1 = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    for (const name of ["CX691", "MU502", "LD768", "CK257"]) {
      assert.match(html1, new RegExp(name), name + " must stay on MyOrder when chips are 入口／客機／CX");
    }
    assert.doesNotMatch(html1, /CX334/, "non-MyOrder flights must not be dumped into the MyOrder list");
    assert.equal(board.el("sec-arr").style.display, "", "MyOrder must still show the arrival section");
    assert.equal(board.el("sec-dep").style.display, "", "MyOrder must still show the departure section");

    board.run("state.dir = 'dep'; state.kind = 'cargo'; state.al = ['MU']; lastFilterSig = ''; render();");
    const html2 = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    for (const name of ["CX691", "MU502", "LD768", "CK257"]) {
      assert.match(html2, new RegExp(name), name + " must stay on MyOrder when chips are 離港／貨機／MU");
    }
    assert.doesNotMatch(html2, /CX334/);

    // Main board still honours the chips.
    board.run("state.myOrderOn = false; lastFilterSig = ''; state.dir = 'arr'; state.kind = 'pax'; state.al = 'all'; render();");
    assert.equal(board.el("sec-arr").style.display, "", "main board 入口 chip should show arrivals");
    assert.equal(board.el("sec-dep").style.display, "none", "main board 入口 chip should hide departures");
    const arrMain = board.el("box-arr").innerHTML || "";
    assert.match(arrMain, /MU502/, "main board 入口／客機 should still show the arrival passenger flight");
    assert.doesNotMatch(arrMain, /CK257/, "main board must still hide arrival cargo when kind is 客機");
    assert.doesNotMatch(arrMain, /CX691/);
    assert.doesNotMatch(arrMain, /LD768/);
  } finally {
    board.dispose();
  }
});


test("board 125 hides type/HA/kind columns, footer text, and uses one scrollable airline list", async () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.doesNotMatch(html, /<footer[\s>]/, "page footer element must be gone");
  assert.doesNotMatch(html, /只顯示航班號開頭/, "footer legend text must be gone");
  assert.match(html, /id="login-gate"/);
  assert.match(html, /id="btn-refresh"/);
  assert.match(html, /維護中/);
  assert.doesNotMatch(html, /<th>行李帶<\/th>/, "arrival baggage belt column is removed");
  assert.doesNotMatch(html, /<th>機型<\/th>/);
  assert.doesNotMatch(html, /<th>客／貨<\/th>/);
  assert.doesNotMatch(html, /<th>HA<\/th>/);
  const cellsSrc = html.slice(html.indexOf("function rowCellsHtml("), html.indexOf("function rowTrHtml("));
  assert.doesNotMatch(cellsSrc, /kindLabel\(/);
  assert.doesNotMatch(cellsSrc, /r\.type/);
  assert.doesNotMatch(cellsSrc, /r\.ha/);
  assert.doesNotMatch(cellsSrc, /r\.br/, "belt is no longer rendered in row cells");
  const fpSrc = html.slice(html.indexOf("function rowFingerprint("), html.indexOf("function listFingerprint("));
  assert.doesNotMatch(fpSrc, /r && r\.type/);
  assert.doesNotMatch(fpSrc, /r && r\.ha/);
  assert.doesNotMatch(fpSrc, /r && r\.cap/);
  assert.match(html, /id="f-al"/);
  assert.match(html, /class="al-picker-panel"/);
  assert.doesNotMatch(html, /class="al-scroller"/);
  assert.doesNotMatch(html, /<div class="seg" id="f-al">/);
  const falSrc = html.slice(html.indexOf("function renderAirlineSeg("), html.indexOf("function isEarlyArrival("));
  assert.match(falSrc, /\["all","全部航空公司"\]/);
  assert.match(falSrc, /AIRLINES\.map/);
  assert.doesNotMatch(falSrc, /data-val="myorder"/);
  assert.equal((html.match(/id="f-al"/g) || []).length, 1, "only one airline selector");
  assert.match(html, /id="btn-ld-loading"/);
  assert.match(html, /id="btn-al"/);
  assert.doesNotMatch(html, /placeholder="搜尋航班"/);
  assert.doesNotMatch(html, /id="q"/);
  const wrapCss = html.slice(html.indexOf(".table-wrap {"), html.indexOf(".table-wrap table"));
  assert.match(wrapCss, /overflow-x:\s*auto/);
  assert.match(wrapCss, /overflow-y:\s*hidden/, "overflow-y hidden keeps the wrap from eating vertical flings");
  assert.doesNotMatch(wrapCss, /overflow-y:\s*auto/);
  const htmlCss = html.slice(html.indexOf("\n  html {"), html.indexOf("\n  body {", html.indexOf("\n  html {")));
  assert.match(htmlCss, /overflow-x:\s*clip/);
  assert.match(htmlCss, /overflow-y:\s*auto/);
  assert.doesNotMatch(htmlCss, /overflow-x:\s*auto/);
  assert.match(html, /function pickHitFromEvent\(/);
  assert.match(html, /PICK_SLOP/);
  assert.match(html, /pointermove", onPickPointerMove/);
  // Kind filter + cargo data stay available, just not shown as a column.
  assert.match(html, /id="f-kind"/);
  assert.match(html, /function isCargo\(/);
});

test("board 125 pick ticks the checkbox immediately and ignores a row scroll as a tap", async () => {
  const clock = { now: new Date("2026-12-02T08:20:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({
      flight: "CX691", al: "CX", dir: "dep", t: "J", std: "08:10", st: "N23",
      type: "333", ha: "H1", br: "5", route: "NRT", reg: "B-HLJ", status: "",
      src: "FV", ymd: today, schedYmd: today
    })
  ];
  const board = await bootBoard({ cacheToday: today, filters: { date: today, dir: "dep", al: "all", kind: "all" }, rows }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 08:16:00'; render();");
    const depHtml = board.el("box-dep").innerHTML || "";
    assert.match(depHtml, /CX691/);
    assert.match(depHtml, /NRT/);
    assert.doesNotMatch(depHtml, />333</);
    assert.doesNotMatch(depHtml, /客機|貨機/);
    assert.doesNotMatch(depHtml, />H1</);
    assert.doesNotMatch(depHtml, /<th>機型<\/th>|<th>客／貨<\/th>|<th>HA<\/th>/);
    const k = board.run("rowKey(ROWS[0])");
    assert.equal(board.run("selected.has(" + JSON.stringify(k) + ")"), false);

    // Tapping the flight cell (not the checkbox) must not select — that is a scroll surface.
    board.run(`
      (function (key) {
        const flightTd = {
          classList: { contains: function () { return false; } },
          closest: function (sel) {
            if (sel === "a, button") return null;
            if (sel === "th.pick, td.pick") return null;
            return null;
          },
          matches: function () { return false; }
        };
        onPickPointerDown({ button: 0, clientX: 80, clientY: 20, pointerId: 3, target: flightTd });
        onPickPointerUp({ button: 0, clientX: 81, clientY: 21, pointerId: 3, target: flightTd, preventDefault() {} });
      })(${JSON.stringify(k)})
    `);
    assert.equal(board.run("selected.has(" + JSON.stringify(k) + ")"), false, "tapping the row body must not tick");

    // Pointerdown on the checkbox paints immediately; pointerup commits.
    board.run(`
      (function (key) {
        const inp = {
          classList: { contains: function (n) { return n === "pick-box"; } },
          checked: false,
          getAttribute: function () { return key; }
        };
        globalThis.__pickInp = inp;
        onPickPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 4, target: inp });
        globalThis.__previewChecked = inp.checked;
        onPickPointerUp({ button: 0, clientX: 11, clientY: 12, pointerId: 4, target: inp, preventDefault() {} });
      })(${JSON.stringify(k)})
    `);
    assert.equal(board.run("globalThis.__previewChecked"), true, "checkbox must flip on pointerdown, before the table would redraw");
    assert.equal(board.run("selected.has(" + JSON.stringify(k) + ")"), true, "short tap commits the tick");
    assert.doesNotMatch(board.run("rowCellsHtml(ROWS[0], 'dep', false)"), /333|客機|H1/);

    // A finger drag starting on the checkbox is a scroll, not a toggle.
    board.run(`
      (function (key) {
        const inp = {
          classList: { contains: function (n) { return n === "pick-box"; } },
          checked: true,
          getAttribute: function () { return key; }
        };
        globalThis.__pickInp2 = inp;
        onPickPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 5, target: inp });
        onPickPointerMove({ pointerId: 5, clientX: 10, clientY: 50 });
        globalThis.__reverted = inp.checked;
        onPickPointerUp({ button: 0, clientX: 10, clientY: 50, pointerId: 5, target: inp, preventDefault() {} });
      })(${JSON.stringify(k)})
    `);
    assert.equal(board.run("globalThis.__reverted"), true, "scroll past slop must restore the checkbox");
    assert.equal(board.run("selected.has(" + JSON.stringify(k) + ")"), true, "a scroll must not untick");

    // Type/HA/cap changes must not rewrite the row fingerprint (those columns are gone).
    const fp1 = board.run("rowFingerprint(ROWS[0])");
    board.run("ROWS[0].type = '777'; ROWS[0].ha = 'ZZ'; ROWS[0].cap = 99;");
    assert.equal(board.run("rowFingerprint(ROWS[0])"), fp1);

    board.run("renderAirlineSeg()");
    const fal = board.el("f-al").innerHTML || "";
    assert.match(fal, /全部航空公司/);
    assert.match(fal, /data-val="CX"/);
    assert.match(fal, /data-val="MU"/);
    assert.match(fal, /data-val="all"/);
    assert.doesNotMatch(fal, /data-val="myorder"/);
    assert.equal((fal.match(/data-val="CX"/g) || []).length, 1);
    assert.match(html, /id="btn-al"/);
    assert.match(html, /pointerup", onPickPointerUp, \{ passive: true \}/);
    assert.match(html, /function blurPickFocus\(/);
  } finally {
    board.dispose();
  }
});


test("board 126 startBoard opens MyOrder, dir/kind are independent toggles, and LD LOADING is today LD departures only", async () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.doesNotMatch(html, /placeholder="搜尋航班"|id="q"/);
  assert.doesNotMatch(html, /state\.q/);
  assert.match(html, /function openBoardOnMyOrder\(/);
  assert.match(html, /async function startBoard\(\) \{\s*openBoardOnMyOrder\(\);/);
  assert.match(html, /\[\["arr","入口"\],\["dep","出口"\]\]/);
  // Decision: all four dir/kind toggles off => main board lists no flights;
  // MyOrder already-on-the-list flights still show (124 ignore filters).
  assert.match(html, /if \(d === "arr" && !state\.showArr\) return false;/);
  assert.match(html, /if \(cargo && !state\.showCargo\) return false;/);

  const clock = { now: new Date("2026-12-02T10:55:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const yest = probe.hkYmd(-1);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX356", al: "CX", dir: "dep", t: "J", std: "08:10", st: "W46", status: "Gate", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX178", al: "CX", dir: "arr", t: "J", std: "10:40", st: "S4", status: "", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD681", al: "LD", dir: "arr", t: "F", std: "05:10", st: "X11", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD720", al: "LD", dir: "dep", t: "F", std: "04:00", st: "X2", src: "FV", ymd: yest, schedYmd: yest }),
    boardRow({ flight: "CK257", al: "CK", dir: "dep", t: "F", std: "05:40", st: "X7", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "MU502", al: "MU", dir: "arr", t: "J", std: "08:10", st: "S4", status: "", src: "FV", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "arr", al: "all", kind: "pax" },
    rows,
    myOrder: {
      flights: [today + "|D|CX356", today + "|A|MU502", today + "|D|LD768"],
      on: false
    }
  }, clock);
  try {
    board.restoreRowCache();
    // Saved session was on the main list (on:false). startBoard must still open MyOrder.
    assert.equal(board.run("state.myOrderOn"), false, "loadMyOrder must not reopen MyOrder just from leftover data before startBoard");
    await board.startBoard();
    assert.equal(board.run("state.myOrderOn"), true, "every board open defaults to the MyOrder page");
    assert.equal(board.run("state.ldLoading"), false);
    const myHtml = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    assert.match(myHtml, /CX356/);
    assert.match(myHtml, /MU502/);
    assert.match(myHtml, /LD768/);
    assert.doesNotMatch(myHtml, /CX178/, "non-order flights stay off the MyOrder page");
    assert.doesNotMatch(myHtml, /CK257/);

    // Default toggle state remains 入口 + 客機 (historical main-board default).
    assert.equal(board.run("state.showArr"), true);
    assert.equal(board.run("state.showDep"), false);
    assert.equal(board.run("state.showPax"), true);
    assert.equal(board.run("state.showCargo"), false);

    const names = () => board.run("listedViewRows().map(r => String(r.flight)).sort().join(',')");

    // Leave MyOrder: only 入口+客機 (MU502, CX178). Cargo / departures stay hidden.
    board.run("setMyOrderView(false); lastFilterSig = ''; render();");
    assert.equal(board.el("sec-arr").style.display, "");
    assert.equal(board.el("sec-dep").style.display, "none");
    assert.equal(names(), "CX178,MU502");

    // Both directions on: union of arrivals + departures (still 客機 only).
    board.run("state.showDep = true; lastFilterSig = ''; render();");
    assert.equal(board.el("sec-arr").style.display, "");
    assert.equal(board.el("sec-dep").style.display, "");
    assert.equal(names(), "CX178,CX356,MU502");

    // Add 貨機: cargo appears too (union).
    board.run("state.showCargo = true; lastFilterSig = ''; render();");
    assert.equal(names(), "CK257,CX178,CX356,LD681,LD768,MU502");

    // All four off: main board shows no flights. Decision documented here.
    board.run("state.showArr = false; state.showDep = false; state.showPax = false; state.showCargo = false; lastFilterSig = ''; render();");
    assert.equal(board.el("sec-arr").style.display, "none", "all-off main board hides arrivals");
    assert.equal(board.el("sec-dep").style.display, "none", "all-off main board hides departures");
    assert.equal(names(), "", "all-off main board must list no flights");

    // MyOrder still lists every already-on-the-list flight while the four toggles are off.
    board.run("setMyOrderView(true); lastFilterSig = ''; render();");
    const myOff = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    assert.match(myOff, /CX356/);
    assert.match(myOff, /MU502/);
    assert.match(myOff, /LD768/);
    assert.equal(board.el("sec-arr").style.display, "");
    assert.equal(board.el("sec-dep").style.display, "");

    // LD LOADING leaves MyOrder and shows only today's LD departures (not yesterday, not LD arrivals, not CK).
    board.run("state.ldLoading = true; setMyOrderView(false); state.date = canonicalBoardDate('today'); lastFilterSig = ''; render();");
    assert.equal(board.run("isLdLoadingView()"), true);
    assert.equal(board.el("sec-arr").style.display, "none", "LD LOADING must not list arrivals");
    assert.equal(board.el("sec-dep").style.display, "");
    assert.equal(names(), "LD768", "LD LOADING is today's LD departures only");

    // Airline picker is single-select and does not keep a second chip row.
    board.run("state.ldLoading = false; state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('CX'); lastFilterSig = ''; render();");
    board.run("renderAirlineSeg()");
    const fal = board.el("f-al").innerHTML || "";
    assert.match(fal, /全部航空公司/);
    assert.equal((fal.match(/data-val="CX"/g) || []).length, 1);
    assert.doesNotMatch(fal, /data-val="myorder"/);
    assert.equal(names(), "CX178,CX356");
  } finally {
    board.dispose();
  }
});


test("board 127 drops the belt column and gates escort steps on the row and at the top", async () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.doesNotMatch(html, /<th>行李帶<\/th>/);
  const cellsSrc = html.slice(html.indexOf("function rowCellsHtml("), html.indexOf("function rowTrHtml("));
  assert.doesNotMatch(cellsSrc, /r\.br/);
  assert.match(cellsSrc, /nextActCellHtml\(/);
  const fpSrc = html.slice(html.indexOf("function rowFingerprint("), html.indexOf("function listFingerprint("));
  assert.doesNotMatch(fpSrc, /r && r\.br/);
  assert.match(fpSrc, /escortProgressSig\(/);
  assert.match(html, /function maybeFillThenSend\(action, dir, flights\)/);
  assert.match(html, /action === "done" && dir === "dep" && \(flights \|\| \[\]\)\.some\(f => !f\.reg\)/);
  assert.match(html, /請輸入最後兩個英文字/);
  assert.doesNotMatch(html, /data-escort-act="sby"/);
  assert.doesNotMatch(html, /data-escort-act="signed"/);
  assert.doesNotMatch(html, /data-dir="dep" data-escort-bulk="1">DONE/);
  assert.match(html, /data-escort-act="go" data-dir="dep"/);
  assert.match(html, /data-escort-act="go_vcc" data-dir="arr"/);

  const clock = { now: new Date("2026-12-02T10:55:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX356", al: "CX", dir: "dep", std: "12:10", st: "W46", status: "Gate", reg: "AB", src: "FV", ymd: today, schedYmd: today, br: "5" }),
    boardRow({ flight: "CX615", al: "CX", dir: "dep", std: "12:20", st: "N7", status: "", reg: "CD", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX178", al: "CX", dir: "arr", std: "11:40", st: "S4", status: "", reg: "QY", src: "FV", ymd: today, schedYmd: today, br: "12" }),
    boardRow({ flight: "CX843", al: "CX", dir: "arr", std: "11:50", st: "S23", status: "", reg: "EF", src: "FV", ymd: today, schedYmd: today, br: "7" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax" },
    rows,
    myOrder: { flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 10:50:00'; lastFilterSig = ''; render();");
    const listed = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    assert.match(listed, /CX356/);
    assert.doesNotMatch(listed, /<th>行李帶<\/th>/);
    assert.doesNotMatch(listed, />12</);
    assert.match(listed, /next-pill next-go|[>]GO[<]/);
    assert.match(listed, /data-row-escort-act="sby"|next-sby/);

    const k356 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX356'))");
    const k615 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX615'))");
    const k178 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX178'))");
    const k843 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX843'))");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k356) + ", true); syncEscortButtons();");
    assert.equal(board.escortButton("go", "dep").textContent, "GO");
    assert.equal(!!board.escortButton("go", "dep").disabled, false);
    assert.equal(!!board.escortButton("done", "dep").disabled, true);

    board.run("togglePickKey(" + JSON.stringify(k615) + ", true); syncEscortButtons();");
    assert.equal(board.escortButton("go", "dep").textContent, "GO · 2班");

    const f356 = board.run("escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX356'))");
    board.run("rememberEscortLocks('go', [escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX356'))]); lastFilterSig = ''; render(); syncEscortButtons();");
    const afterGo = board.run("nextEscortLabel(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX356')), 'dep')");
    assert.equal(afterGo, "出發中 · 下一步：DONE");
    assert.match(board.el("box-dep").innerHTML || "", /出發中/);
    assert.match(board.el("box-dep").innerHTML || "", /next-done|[>]DONE[<]/);
    assert.match(board.el("box-dep").innerHTML || "", /data-row-escort-act="done"/);
    assert.equal(!!board.escortButton("go", "dep").disabled, false, "the other selected dep still needs GO");
    assert.equal(board.escortButton("go", "dep").textContent, "GO");

    board.posts.length = 0;
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k178) + ", true); togglePickKey(" + JSON.stringify(k843) + ", true); syncEscortButtons();");
    assert.equal(board.run("nextEscortAction(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX178')), 'arr')"), "sby");
    assert.equal(!!board.escortButton("go_vcc", "arr").disabled, true, "cannot skip SBY to GO VCC");
    await board.onEscortAction("go_vcc", "arr");
    assert.equal(board.posts.length, 0, "GO VCC must not send before SBY");

    board.posts.length = 0;
    await board.onEscortAction("sby", "arr");
    // two selected: per-row SBY cannot bulk-send
    assert.equal(board.posts.length, 0);
    const one = board.run("escortReadyFlights('sby','arr', selectedDirFlights('arr')).filter(f => flightKey(f.flight)==='CX178')");
    await board.onEscortAction("sby", "arr", one);
    assert.equal(board.posts.length, 1);
    assert.equal(board.posts[0].action, "sby");
    assert.equal(board.run("nextEscortLabel(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX178')), 'arr')"), "下一步：SIGNED / NO SUP");
    assert.doesNotMatch(board.el("box-arr").innerHTML || "", /SIGNED \/ NO SUP/, "combined SIGNED / NO SUP pill must be gone");
    assert.match(board.el("box-arr").innerHTML || "", />SIGNED</);
    assert.match(board.el("box-arr").innerHTML || "", />NO SUP</);
    assert.match(board.el("box-arr").innerHTML || "", /data-row-escort-act="signed"/);
    assert.match(board.el("box-arr").innerHTML || "", /data-row-escort-act="no_sup"/);

    board.run("primeEscortStage('go_vcc','arr'); lastFilterSig=''; render(); syncEscortButtons();");
    assert.equal(!!board.escortButton("go_vcc", "arr").disabled, false);
    assert.equal(board.escortButton("go_vcc", "arr").textContent, "GO VCC · 2班");

    // Mixed progress: one arrival still needs SBY, hide top GO VCC.
    board.run("escortLocks.clear(); rememberEscortLocks('sby', [escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX178'))]); rememberEscortLocks('signed', [escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX178'))]); lastFilterSig=''; render(); syncEscortButtons();");
    assert.equal(!!board.escortButton("go_vcc", "arr").disabled, true, "bulk GO VCC hides when a selected flight has not reached that step");
    assert.equal(board.run("topBulkFlights('go_vcc','arr').length"), 0);
  } finally {
    board.dispose();
  }
});

test("board 128 picking a departure must not fire GO or POST an escort job", async () => {
  const clock = { now: new Date("2026-12-02T11:34:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({
      flight: "CX239", al: "CX", dir: "dep", ymd: today, schedYmd: today,
      std: "10:40", atd: "10:39", st: "S23", reg: "BHOY", src: "FV", status: "Dep"
    }),
    boardRow({
      flight: "CX368", al: "CX", dir: "dep", ymd: today, schedYmd: today,
      std: "09:45", etd: "10:47", st: "S2", reg: "BHOP", src: "FV", status: ""
    })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "dep", al: "all", kind: "pax", showArr: false, showDep: true, showPax: true, showCargo: false },
    picks: [],
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    const go = board.escortButton("go", "dep");
    assert.ok(go, "top GO button exists");
    board.run(`
      _escortCallCount = 0;
      const _origEscort = onEscortAction;
      onEscortAction = function () {
        _escortCallCount += 1;
        return _origEscort.apply(this, arguments);
      };
    `);
    board.posts.length = 0;
    const k239 = board.run("rowKey(ROWS.find(r => r.flight === 'CX239'))");
    board.run("togglePickKey(" + JSON.stringify(k239) + ", true);");
    assert.equal(board.run("selected.size"), 1);
    assert.equal(!!go.hidden, false, "GO should appear after a departure is ticked");
    assert.equal(board.run("_escortCallCount"), 0, "togglePickKey must not call onEscortAction");
    assert.equal(board.posts.length, 0, "togglePickKey must not POST");

    // iOS retargeted click / stray pointerup on the newly revealed GO
    go.dispatchEvent({ type: "click", button: 0, target: go, detail: 1 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_escortCallCount"), 0, "ghost click on GO must not call escort");
    assert.equal(board.posts.length, 0, "ghost click on GO must not POST");
    go.dispatchEvent({ type: "pointerup", button: 0, target: go, pointerId: 11 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_escortCallCount"), 0, "pointerup without pointerdown on GO must not call escort");
    assert.equal(board.posts.length, 0);

    const k368 = board.run("rowKey(ROWS.find(r => r.flight === 'CX368'))");
    board.run("togglePickKey(" + JSON.stringify(k368) + ", true);");
    assert.equal(board.run("selected.size"), 2);
    go.dispatchEvent({ type: "click", button: 0, target: go, detail: 1 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.posts.length, 0, "ticking a second flight still must not POST");
    assert.equal(board.run("_escortCallCount"), 0);

    // After the guard, a real press on the GO button itself still sends.
    board.run("escortGuardUntil = 0");
    // Leave one ticked so the intentional GO POST is a single flight.
    board.run("togglePickKey(" + JSON.stringify(k368) + ", false); escortGuardUntil = 0;");
    assert.equal(board.run("selected.size"), 1);
    go.dispatchEvent({ type: "pointerdown", button: 0, target: go, pointerId: 12 });
    go.dispatchEvent({ type: "pointerup", button: 0, target: go, pointerId: 12 });
    await new Promise(r => setTimeout(r, 80));
    assert.equal(board.run("_escortCallCount"), 1, "an intentional GO press must call escort");
    assert.equal(board.posts.length, 1, "an intentional GO press must POST");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights), ["CX239"]);
  } finally {
    board.dispose();
  }
});

test("board 129 airline picker must not fire clear MyOrder, and records the selected airline", async () => {
  const clock = { now: new Date("2026-12-02T11:47:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({
      flight: "CX368", al: "CX", dir: "dep", ymd: today, schedYmd: today,
      std: "12:10", st: "S2", reg: "BKQF", src: "FV", status: "Gate"
    }),
    boardRow({
      flight: "LH796", al: "LH", dir: "dep", ymd: today, schedYmd: today,
      std: "12:00", st: "N1", reg: "ABCD", src: "FV", status: ""
    })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "dep", al: "all", kind: "pax", showArr: false, showDep: true, showPax: true, showCargo: false },
    picks: [],
    rows,
    myOrder: { flights: [today + "|D|CX368"], on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = true; lastOk = '2026-12-02 11:47:28'; lastFilterSig = ''; setMyOrderView(true); render(); renderAirlineSeg();");
    board.run(`
      _confirmCalls = [];
      window.confirm = function (msg) {
        _confirmCalls.push(String(msg || ""));
        return false;
      };
      _resetCalls = 0;
      const _origReset = resetMyOrder;
      resetMyOrder = function () {
        _resetCalls += 1;
        return _origReset.apply(this, arguments);
      };
    `);

    const clearBtn = board.el("btn-clear-myorder");
    const saveBtn = board.el("btn-save-myorder");
    const picksBtn = board.el("btn-clear-picks");
    const mask = board.el("al-picker-mask");
    assert.ok(clearBtn && mask, "clear MyOrder button and airline mask exist");

    board.run("setAirlinePickerOpen(true); renderAirlineSeg();");
    assert.equal(board.run("isAirlinePickerOpen()"), true);
    assert.equal(!!mask.hidden, false, "opaque backdrop must show while the picker is open");
    assert.equal(!!clearBtn.disabled, true, "清除 MyOrder must be disabled while the picker is open");
    assert.equal(!!saveBtn.disabled, true);
    assert.equal(!!picksBtn.disabled, true);
    assert.equal(clearBtn.classList.contains("is-picker-blocked"), true);

    // A click that lands on the covered 清除 MyOrder button, or a retargeted
    // click while the list is open, must not confirm or wipe the list.
    clearBtn.dispatchEvent({ type: "click", button: 0, target: clearBtn, detail: 1 });
    clearBtn.dispatchEvent({ type: "pointerup", button: 0, target: clearBtn, pointerId: 21 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_confirmCalls.length"), 0, "open picker must not confirm 清除 MyOrder");
    assert.equal(board.run("_resetCalls"), 0);
    assert.equal(board.run("myOrderHas(ROWS.find(r => r.flight==='CX368'))"), true);

    // Choosing NH updates the trigger label and the selected option.
    board.run("setAirline('NH'); setAirlinePickerOpen(false); saveFilters(); renderAirlineSeg(); lastFilterSig = ''; render();");
    assert.equal(board.run("currentAirlineLabel()"), "NH");
    assert.equal(board.el("btn-al").textContent, "NH");
    const fal = board.el("f-al").innerHTML || "";
    assert.match(fal, /data-val="NH"[^>]*class="on"|class="on"[^>]*data-val="NH"/);
    assert.equal(board.run("isAirlinePickerOpen()"), false);
    assert.equal(!!mask.hidden, true);
    assert.equal(!!clearBtn.disabled, false, "danger buttons restore after the picker closes");
    assert.equal(clearBtn.classList.contains("is-picker-blocked"), false);

    // 124: MyOrder stays on the existing order even when NH is selected.
    const myHtml = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    assert.match(myHtml, /CX368/, "MyOrder still lists the existing CX order when NH is selected");

    // Ghost click after the list closes (same touch / short guard) must not confirm.
    clearBtn.dispatchEvent({ type: "click", button: 0, target: clearBtn, detail: 1 });
    clearBtn.dispatchEvent({ type: "pointerup", button: 0, target: clearBtn, pointerId: 22 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_confirmCalls.length"), 0, "ghost click after closing the picker must not confirm");
    assert.equal(board.run("_resetCalls"), 0);
    assert.equal(board.run("myOrder.size"), 1);

    // Main board (MyOrder off) must actually filter to the selected airline.
    board.run("setMyOrderView(false); setAirline('CX'); lastFilterSig = ''; render();");
    const mainCx = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    assert.match(mainCx, /CX368/);
    assert.doesNotMatch(mainCx, /LH796/);
    board.run("setAirline('LH'); lastFilterSig = ''; render();");
    const mainLh = (board.el("box-arr").innerHTML || "") + (board.el("box-dep").innerHTML || "");
    assert.match(mainLh, /LH796/);
    assert.doesNotMatch(mainLh, /CX368/);
    assert.equal(board.run("currentAirlineLabel()"), "LH");

    // After the guard, an intentional press may open confirm, but this test always
    // answers 取消 so MyOrder is never actually cleared.
    board.run("escortGuardUntil = 0; setMyOrderView(true); lastFilterSig = ''; render();");
    clearBtn.dispatchEvent({ type: "pointerdown", button: 0, target: clearBtn, pointerId: 23 });
    clearBtn.dispatchEvent({ type: "pointerup", button: 0, target: clearBtn, pointerId: 23 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_confirmCalls.length"), 1, "a real press on 清除 MyOrder may confirm after the guard");
    assert.equal(board.run("_resetCalls"), 0, "confirm dismissed, MyOrder must stay");
    assert.equal(board.run("myOrder.size"), 1);
  } finally {
    board.dispose();
  }
});

test("board 130 places the next-step pill beside the flight number", async () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const cellsSrc = html.slice(html.indexOf("function rowCellsHtml("), html.indexOf("function rowTrHtml("));
  const headSrc = html.slice(html.indexOf("function tableHeadHtml("), html.indexOf("function table("));
  assert.match(cellsSrc, /<td class="flight">[\s\S]*<td class="next-act">[\s\S]*\$\{times\}/);
  assert.match(headSrc, /<th class="flight">航班<\/th>\$\{actHead\}<th class="time">/);
  assert.match(headSrc, /next-act\\">下一步/);
  assert.doesNotMatch(headSrc, /航線<\/th>\$\{actHead\}/);
  assert.match(html, /theadNextActAfterFlight/);
  assert.match(html, /next-pill next-\$\{tone\}|class="row-act next-pill next-/);
  assert.match(html, /\.next-go/);
  assert.match(html, /\.next-sby/);
  assert.match(html, /\.next-signed/);
  assert.match(html, /\.next-govcc/);
  assert.match(html, /\.next-done/);

  const clock = { now: new Date("2026-12-02T10:55:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX356", al: "CX", dir: "dep", std: "12:10", st: "W46", status: "Gate", reg: "AB", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX178", al: "CX", dir: "arr", std: "11:40", st: "S4", status: "", reg: "QY", src: "FV", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: false },
    rows,
    myOrder: { flights: rows.map(r => today + (r.dir === "dep" ? "|D|" : "|A|") + r.flight), on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = null; lastOk = '2026-12-02 10:50:00'; lastFilterSig = ''; setMyOrderView(true); render();");
    const depHead = board.el("box-dep").innerHTML || "";
    const arrHead = board.el("box-arr").innerHTML || "";
    assert.match(depHead, /<th class="flight">航班<\/th><th class="next-act">下一步<\/th><th class="time">STD/);
    assert.match(arrHead, /<th class="flight">航班<\/th><th class="next-act">下一步<\/th><th class="time">STA/);
    assert.doesNotMatch(depHead, /航線<\/th><th class="next-act">/);
    assert.match(depHead, /next-pill next-go/);
    assert.match(depHead, />GO</);
    assert.doesNotMatch(depHead, /data-row-escort-act="go"/, "departure GO stays a top control, not a row button");
    assert.match(arrHead, /next-sby/);
    assert.match(arrHead, /data-row-escort-act="sby"/);

    const k356 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX356'))");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k356) + ", true); primeEscortStage('done','dep'); lastFilterSig=''; render();");
    const afterGo = board.el("box-dep").innerHTML || "";
    assert.match(afterGo, /出發中/);
    assert.match(afterGo, /next-done/);
    assert.match(afterGo, /data-row-escort-act="done"/);
    assert.equal(board.run("nextEscortLabel(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX356')), 'dep')"), "出發中 · 下一步：DONE");

    const k178 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX178'))");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k178) + ", true); primeEscortStage('signed','arr'); lastFilterSig=''; render();");
    const afterSby = board.el("box-arr").innerHTML || "";
    assert.doesNotMatch(afterSby, /SIGNED \/ NO SUP/, "combined SIGNED / NO SUP pill must be gone");
    assert.match(afterSby, />SIGNED</);
    assert.match(afterSby, />NO SUP</);
    assert.match(afterSby, /next-signed/);
    assert.match(afterSby, /data-row-escort-act="signed"/);
    assert.match(afterSby, /data-row-escort-act="no_sup"/);
    board.run("primeEscortStage('go_vcc','arr'); lastFilterSig=''; render();");
    assert.match(board.el("box-arr").innerHTML || "", /next-govcc/);
    board.run("primeEscortStage('done','arr'); lastFilterSig=''; render();");
    assert.match(board.el("box-arr").innerHTML || "", /next-done/);
  } finally {
    board.dispose();
  }
});

test("board 131 pick toggles on and off, stays on one direction, and LD LOADING filters today LD departures", async () => {
  const clock = { now: new Date("2026-12-02T12:12:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const yest = probe.hkYmd(-1);
  const tom = probe.hkYmd(1);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX368", al: "CX", dir: "dep", std: "09:45", st: "S2", status: "Gate", reg: "AB", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LH797", al: "LH", dir: "dep", std: "14:00", st: "S1", status: "", reg: "CD", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LH796", al: "LH", dir: "arr", std: "16:30", etd: "16:31", st: "S4", status: "", reg: "EF", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD681", al: "LD", dir: "arr", t: "F", std: "05:10", st: "X11", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD720", al: "LD", dir: "dep", t: "F", std: "22:10", st: "X2", src: "FV", ymd: yest, schedYmd: yest }),
    boardRow({ flight: "LD801", al: "LD", dir: "dep", t: "F", std: "01:10", st: "X3", src: "FV", ymd: tom, schedYmd: tom }),
    boardRow({ flight: "CX356", al: "CX", dir: "dep", std: "12:10", st: "W46", status: "Gate", src: "FV", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [today + "|D|CX368", today + "|D|LH797", today + "|A|LH796"], on: true }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = true; lastOk = '2026-12-02 12:12:46'; lastFilterSig = ''; setMyOrderView(true); render();");
    const k368 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX368'))");
    const k797 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='LH797'))");
    const k796 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='LH796'))");

    // Tap on, tap off, both directions, and the count follows immediately.
    board.run("togglePickKey(" + JSON.stringify(k796) + ", true)");
    assert.equal(board.run("selected.size"), 1);
    assert.equal(board.run("selected.has(" + JSON.stringify(k796) + ")"), true);
    board.run("togglePickKey(" + JSON.stringify(k796) + ", false)");
    assert.equal(board.run("selected.size"), 0);
    assert.equal(board.run("selected.has(" + JSON.stringify(k796) + ")"), false);
    board.run("togglePickKey(" + JSON.stringify(k796) + ")");
    assert.equal(board.run("selected.has(" + JSON.stringify(k796) + ")"), true);
    board.run("togglePickKey(" + JSON.stringify(k796) + ")");
    assert.equal(board.run("selected.has(" + JSON.stringify(k796) + ")"), false, "second toggle without on-flag must deselect");

    // A second pointerup (a real second tap) must toggle off even inside 450ms;
    // a follow-up click after pointerup must not flip it back.
    board.run(`
      (function (key) {
        const inp = {
          classList: { contains: function (n) { return n === "pick-box"; } },
          checked: selected.has(key),
          getAttribute: function () { return key; }
        };
        onPickPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 31, target: inp });
        onPickPointerUp({ button: 0, clientX: 11, clientY: 11, pointerId: 31, target: inp, preventDefault() {} });
        globalThis.__afterFirst = selected.has(key);
        onPickClick({ type: "click", target: inp, preventDefault() {} });
        globalThis.__afterGhostClick = selected.has(key);
        onPickPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 32, target: inp });
        onPickPointerUp({ button: 0, clientX: 11, clientY: 11, pointerId: 32, target: inp, preventDefault() {} });
        globalThis.__afterSecondTap = selected.has(key);
      })(${JSON.stringify(k796)})
    `);
    assert.equal(board.run("globalThis.__afterFirst"), true, "first short tap selects an arrival");
    assert.equal(board.run("globalThis.__afterGhostClick"), true, "the trailing click must not toggle again");
    assert.equal(board.run("globalThis.__afterSecondTap"), false, "a second tap must deselect the arrival");

    // Pointerup retargeted onto the nearby SBY pill must still commit the pick.
    board.run("selected.clear(); syncPickInputs();");
    board.run(`
      (function (key) {
        const inp = {
          classList: { contains: function (n) { return n === "pick-box"; } },
          checked: false,
          getAttribute: function () { return key; },
          closest: function (sel) { return sel === "th.pick, td.pick" || sel === "td.pick" ? inp : (sel === "a, button" ? null : null); },
          matches: function (sel) { return sel === "th.pick, td.pick" || sel === "input.pick-box"; }
        };
        const sby = {
          classList: { contains: function (n) { return n === "row-act"; } },
          closest: function (sel) { return sel === "a, button" || sel === "button" || String(sel).indexOf("row-act") >= 0 ? sby : null; },
          matches: function () { return false; },
          getAttribute: function () { return null; }
        };
        onPickPointerDown({ button: 0, clientX: 10, clientY: 80, pointerId: 33, target: inp });
        onPickPointerUp({ button: 0, clientX: 12, clientY: 80, pointerId: 33, target: sby, preventDefault() {} });
        globalThis.__retargetPicked = selected.has(key);
      })(${JSON.stringify(k796)})
    `);
    assert.equal(board.run("globalThis.__retargetPicked"), true, "pointerup landing on the SBY pill must still commit the circle tap");
    assert.equal(board.run("selected.size"), 1);

    // One direction at a time: picking a departure drops the arrival pick.
    board.run("togglePickKey(" + JSON.stringify(k368) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k368) + ")"), true);
    assert.equal(board.run("selected.has(" + JSON.stringify(k796) + ")"), false, "choosing a departure must drop arrival picks");
    board.run("togglePickKey(" + JSON.stringify(k797) + ", true)");
    assert.equal(board.run("selected.size"), 2, "same-direction picks stay");
    assert.equal(board.run("visiblePickCount ? visiblePickCount() : selected.size") || board.run("selected.size"), 2);
    board.run("syncEscortButtons()");
    assert.equal(board.escortButton("go", "dep").textContent, "GO · 2班");
    board.run("togglePickKey(" + JSON.stringify(k796) + ", true)");
    assert.equal(board.run("selected.has(" + JSON.stringify(k796) + ")"), true);
    assert.equal(board.run("selected.has(" + JSON.stringify(k368) + ")"), false);
    assert.equal(board.run("selected.has(" + JSON.stringify(k797) + ")"), false);
    assert.equal(board.run("selected.size"), 1, "choosing an arrival must drop departure picks");
    board.run("syncEscortButtons()");
    assert.equal(!!(board.escortButton("go", "dep") && board.escortButton("go", "dep").hidden || board.escortButton("go", "dep").disabled), true, "top GO must not follow a leftover departure pick");

    board.posts.length = 0;
    board.run("togglePickKey(" + JSON.stringify(k796) + ", true)");
    assert.equal(board.posts.length, 0, "toggling a pick must not POST an escort job");

    // MyEV / MyKey open: danger buttons go grey and a ghost click must not confirm 清除.
    board.run(`
      _confirmCalls = [];
      window.confirm = function (msg) {
        _confirmCalls.push(String(msg || ""));
        return false;
      };
      _resetCalls = 0;
      const _origReset = resetMyOrder;
      resetMyOrder = function () {
        _resetCalls += 1;
        return _origReset.apply(this, arguments);
      };
    `);
    const clearBtn = board.el("btn-clear-myorder");
    const mask = board.el("al-picker-mask");
    // The test harness constructs #f-al without the HTML hidden attribute.
    board.run("setAirlinePickerOpen(false); setEvKeyPickerOpen(true);");
    assert.equal(board.run("isEvKeyPickerOpen()"), true);
    assert.equal(!!mask.hidden, true, "native MyEV/MyKey must not show the airline dim mask");
    assert.equal(!!clearBtn.disabled, true, "清除 MyOrder must be grey-disabled while MyEV/MyKey is open");
    assert.equal(clearBtn.classList.contains("is-picker-blocked"), true);
    clearBtn.dispatchEvent({ type: "click", button: 0, target: clearBtn, detail: 1 });
    clearBtn.dispatchEvent({ type: "pointerup", button: 0, target: clearBtn, pointerId: 41 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_confirmCalls.length"), 0, "open MyEV/MyKey must not confirm 清除 MyOrder");
    assert.equal(board.run("_resetCalls"), 0);
    board.run("setEvKeyPickerOpen(false);");
    assert.equal(board.run("isEvKeyPickerOpen()"), false);
    assert.equal(!!clearBtn.disabled, false);
    clearBtn.dispatchEvent({ type: "click", button: 0, target: clearBtn, detail: 1 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.run("_confirmCalls.length"), 0, "ghost click after closing MyEV/MyKey must not confirm");
    assert.equal(board.run("myOrder.size"), 3);

    // LD LOADING: leave MyOrder, force today, only today's LD departures.
    const names = () => board.run("listedViewRows().map(r => String(r.flight)).sort().join(',')");
    board.run("state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('CX');");
    board.run("state.ldLoading = true; setMyOrderView(false); state.date = canonicalBoardDate('today'); lastFilterSig = ''; render();");
    assert.equal(board.run("isLdLoadingView()"), true);
    assert.equal(board.run("isLdDepToday(ROWS.find(r => r.flight==='LD768'))"), true);
    assert.equal(board.run("isLdDepToday(ROWS.find(r => r.flight==='LD681'))"), false, "today's LD arrival is excluded");
    assert.equal(board.run("isLdDepToday(ROWS.find(r => r.flight==='CX356'))"), false, "today's CX departure is excluded");
    assert.equal(board.run("isLdDepToday(ROWS.find(r => r.flight==='LD720'))"), false, "yesterday's LD departure is excluded");
    assert.equal(board.run("isLdDepToday(ROWS.find(r => r.flight==='LD801'))"), false, "tomorrow's LD departure is excluded");
    assert.equal(names(), "LD768", "LD LOADING lists only today's LD departures");
    assert.equal(board.el("sec-arr").style.display, "none");
    assert.equal(board.el("sec-dep").style.display, "");
    assert.doesNotMatch(board.el("box-dep").innerHTML || "", /CX356|LD720|LD801|LD681/);

    // Turning LD LOADING off returns to the main-board filters (airline CX, both dirs).
    board.run("state.ldLoading = false; lastFilterSig = ''; render();");
    assert.equal(board.run("isLdLoadingView()"), false);
    assert.match(names(), /CX356/);
    assert.match(names(), /CX368/);
    assert.doesNotMatch("," + names() + ",", /,LD768,/);
    assert.doesNotMatch(names(), /LH797/);
  } finally {
    board.dispose();
  }
});

test("board 132 pointerdown flight stays selected after a layout-shift click on a neighbor", async () => {
  const clock = { now: new Date("2026-12-02T12:33:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX368", al: "CX", dir: "dep", std: "09:45", st: "S2", status: "Gate", reg: "AB", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LH797", al: "LH", dir: "dep", std: "14:00", st: "S1", status: "", reg: "CD", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX356", al: "CX", dir: "dep", std: "12:10", st: "W46", status: "Gate", src: "FV", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "dep", al: "all", kind: "pax", showArr: false, showDep: true, showPax: true, showCargo: false },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = true; lastOk = '2026-12-02 12:33:00'; lastFilterSig = ''; render();");
    const k368 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX368'))");
    const k797 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='LH797'))");
    const k356 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX356'))");
    board.run("selected.clear(); syncPickInputs();");

    assert.match(html, /lockedKey: start\.key/);
    assert.match(html, /function pickKeyAllowed/);
    assert.match(html, /min-height: 44px/);
    assert.match(html, /Never stringify the full board on the same tick/);
    assert.doesNotMatch(
      html.slice(html.indexOf("function setEscortButtonsDisabled"), html.indexOf("function setEscortButtonsDisabled") + 700),
      /el\.disabled = !!on/
    );

    board.run(`
      (function (keyA, keyB) {
        function box(key) {
          return {
            classList: { contains: function (n) { return n === "pick-box"; } },
            checked: selected.has(key),
            getAttribute: function () { return key; },
            closest: function (sel) { return sel === "th.pick, td.pick" || sel === "td.pick" ? this : (sel === "a, button" ? null : null); },
            matches: function (sel) { return sel === "th.pick, td.pick" || sel === "input.pick-box"; }
          };
        }
        const a = box(keyA);
        const b = box(keyB);
        onPickPointerDown({ button: 0, clientX: 10, clientY: 40, pointerId: 61, target: a });
        onPickPointerUp({ button: 0, clientX: 10, clientY: 40, pointerId: 61, target: b, preventDefault() {} });
        globalThis.__afterLock = selected.has(keyA) && !selected.has(keyB);
        globalThis.__countAfterLock = selected.size;
        // iOS delayed click / stray pointerup after the list shifted under the finger.
        onPickClick({ type: "click", target: b, preventDefault() {} });
        onPickPointerUp({ button: 0, clientX: 10, clientY: 84, pointerId: 61, target: b, preventDefault() {} });
        globalThis.__afterShiftClick = selected.has(keyA) && !selected.has(keyB);
        globalThis.__countAfterShift = selected.size;
        const status = (document.getElementById("status") || {}).textContent || "";
        globalThis.__statusImmediate = status.indexOf("已選 1 班") >= 0;
        // A new genuine pointerdown on the neighbor must still work immediately.
        const b2 = box(keyB);
        onPickPointerDown({ button: 0, clientX: 10, clientY: 84, pointerId: 62, target: b2 });
        onPickPointerUp({ button: 0, clientX: 10, clientY: 84, pointerId: 62, target: b2, preventDefault() {} });
        globalThis.__afterRealB = selected.has(keyA) && selected.has(keyB);
      })(${JSON.stringify(k368)}, ${JSON.stringify(k797)})
    `);
    assert.equal(board.run("globalThis.__afterLock"), true, "pointerup must commit the pointerdown flight, not the shifted target");
    assert.equal(board.run("globalThis.__countAfterLock"), 1);
    assert.equal(board.run("globalThis.__afterShiftClick"), true, "delayed click on a neighbor must not jump the tick");
    assert.equal(board.run("globalThis.__countAfterShift"), 1);
    assert.equal(board.run("globalThis.__statusImmediate"), true, "已選 count must update on the same tick, not after a network wait");
    assert.equal(board.run("globalThis.__afterRealB"), true, "a new pointerdown on another same-direction flight must still toggle immediately");
    assert.equal(board.run("selected.has(" + JSON.stringify(k356) + ")"), false);
  } finally {
    board.dispose();
  }
});

test("board 132 escort actions still POST the existing WhatsApp path and stay usable mid-send", async () => {
  const clock = { now: new Date("2026-12-02T12:33:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX368", al: "CX", dir: "dep", std: "09:45", st: "S2", status: "Gate", reg: "AB", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LH796", al: "LH", dir: "arr", std: "16:30", st: "S4", status: "", reg: "EF", src: "FV", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: false },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = true; lastOk = '2026-12-02 12:33:00'; lastFilterSig = ''; render();");
    const k368 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX368'))");
    const k796 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='LH796'))");

    const posted = [];
    async function send(action, dir, key, prime) {
      board.posts.length = 0;
      board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false;");
      if (dir === "dep") {
        board.run("selected.clear(); togglePickKey(" + JSON.stringify(k368) + ", true);");
        if (prime) board.run("primeEscortStage(" + JSON.stringify(prime) + ", 'dep'); syncEscortButtons();");
        if (action === "done") {
          await board.onEscortAction("done", "dep", [board.run("escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX368'))")]);
        } else {
          await board.onEscortAction(action, "dep");
        }
      } else {
        board.run("selected.clear(); togglePickKey(" + JSON.stringify(k796) + ", true); escortLocks.clear();");
        if (prime) board.run("primeEscortStage(" + JSON.stringify(prime) + ", 'arr'); syncEscortButtons();");
        const row = board.run("escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='LH796'))");
        await board.onEscortAction(action, "arr", ["sby", "signed", "no_sup"].indexOf(action) >= 0 || action === "go_vcc" || action === "done" ? [row] : undefined);
      }
      assert.equal(board.posts.length, 1, action + " must POST /api/done");
      assert.equal(board.posts[0].action, action, action + " must keep the existing action name");
      assert.ok(Array.isArray(board.posts[0].flights) && board.posts[0].flights.length, action + " must send flights");
      posted.push(action);
    }

    await send("go", "dep");
    // Restore the departure after GO so DONE can be sent as a row action.
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; doneHidden.clear();");
    board.restoreRowCache();
    board.run("lastFilterSig = ''; render(); selected.clear(); togglePickKey(" + JSON.stringify(k368) + ", true); primeEscortStage('done','dep');");
    await send("done", "dep", k368, "done");

    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; doneHidden.clear(); lastFilterSig=''; render();");
    await send("sby", "arr");
    await send("signed", "arr", k796, "signed");
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false;");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k796) + ", true); primeEscortStage('signed','arr');");
    board.posts.length = 0;
    await board.onEscortAction("no_sup", "arr", [board.run("escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='LH796'))")]);
    assert.equal(board.posts.length, 1, "NO SUP must POST");
    assert.equal(board.posts[0].action, "no_sup");
    posted.push("no_sup");

    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false;");
    await send("go_vcc", "arr", k796, "go_vcc");
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; doneHidden.clear(); lastFilterSig=''; render();");
    await send("done", "arr", k796, "done");

    assert.deepEqual(posted, ["go", "done", "sby", "signed", "no_sup", "go_vcc", "done"]);

    // Mid-send, action buttons must stay enabled. A genuine GO press right
    // after a pick (guard still armed) must still send.
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; doneHidden.clear(); lastFilterSig=''; render();");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k368) + ", true); syncEscortButtons();");
    const go = board.escortButton("go", "dep");
    assert.equal(!!go.hidden, false);
    board.run("setEscortButtonsDisabled(true); doneSending = true;");
    assert.equal(!!go.disabled, false, "setEscortButtonsDisabled must not freeze the GO button");
    board.run("doneSending = false; setEscortButtonsDisabled(false); lastEscortSig=''; lastEscortAt=0;");
    board.posts.length = 0;
    // Do not clear escortGuardUntil: a real pointerdown must bypass the time wall.
    go.dispatchEvent({ type: "pointerdown", button: 0, target: go, pointerId: 71 });
    go.dispatchEvent({ type: "pointerup", button: 0, target: go, pointerId: 71 });
    await new Promise(r => setTimeout(r, 80));
    assert.equal(board.posts.length, 1, "a genuine GO pointerdown must POST even if the short guard is still armed");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights), ["CX368"]);
  } finally {
    board.dispose();
  }
});


test("board 133 drops the combined SIGNED/NO SUP pill, keeps independent buttons, and top GO posts without a confirm window", async () => {
  const clock = { now: new Date("2026-12-02T12:58:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const rows = [
    boardRow({ flight: "CX852", al: "CX", dir: "dep", std: "13:05", st: "N36", status: "", reg: "", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX966", al: "CX", dir: "dep", std: "13:20", st: "S45", status: "", reg: "", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX710", al: "CX", dir: "arr", std: "11:25", etd: "11:16", atd: "12:20", st: "S11", status: "", reg: "", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX361", al: "CX", dir: "arr", std: "11:30", etd: "11:12", atd: "11:29", st: "S23", status: "", reg: "", src: "FV", ymd: today, schedYmd: today })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: false },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.run("liveOk = true; lastOk = '2026-12-02 12:58:00'; lastFilterSig = ''; render();");

    const cellSrc = (html.slice(html.indexOf("function nextActCellHtml"), html.indexOf("function primeEscortStage")));
    assert.doesNotMatch(cellSrc, /SIGNED \/ NO SUP<\/span>/, "nextActCellHtml must not paint the combined pill");
    assert.match(html, /return btn\("signed", "SIGNED"\) \+ btn\("no_sup", "NO SUP"\)/);
    assert.match(html, /function skipsEscortConfirm\(/);
    assert.match(html, /a === "go" \|\| a === "go_vcc"/);
    assert.match(html, /a === "done" && dir === "arr"/);

    const k710 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX710'))");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k710) + ", true); primeEscortStage('signed','arr'); lastFilterSig=''; render();");
    const arrHtml = board.el("box-arr").innerHTML || "";
    assert.doesNotMatch(arrHtml, /SIGNED \/ NO SUP/, "combined SIGNED / NO SUP pill must not appear in the arrival list");
    assert.match(arrHtml, />SIGNED</);
    assert.match(arrHtml, />NO SUP</);
    assert.match(arrHtml, /data-row-escort-act="signed"/);
    assert.match(arrHtml, /data-row-escort-act="no_sup"/);
    assert.equal(board.run("nextEscortLabel(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX710')), 'arr')"), "下一步：SIGNED / NO SUP");

    // Independent SIGNED and NO SUP still POST the existing action names.
    const row710 = board.run("escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX710'))");
    board.posts.length = 0;
    await board.onEscortAction("signed", "arr", [row710]);
    assert.equal(board.posts.length, 1, "SIGNED must POST");
    assert.equal(board.posts[0].action, "signed");
    assert.deepEqual(names(board.posts[0].flights), ["CX710"]);

    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; primeEscortStage('signed','arr');");
    board.posts.length = 0;
    await board.onEscortAction("no_sup", "arr", [row710]);
    assert.equal(board.posts.length, 1, "NO SUP must POST");
    assert.equal(board.posts[0].action, "no_sup");
    assert.deepEqual(names(board.posts[0].flights), ["CX710"]);

    // Ticking alone must never POST (128).
    const k852 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX852'))");
    const k966 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX966'))");
    board.posts.length = 0;
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; selected.clear();");
    board.run("togglePickKey(" + JSON.stringify(k852) + ", true); togglePickKey(" + JSON.stringify(k966) + ", true); syncEscortButtons();");
    assert.equal(board.run("selected.size"), 2);
    assert.equal(board.posts.length, 0, "ticking departures must not POST");
    assert.equal(!!board.escortButton("go", "dep").hidden, false);
    assert.equal(board.escortButton("go", "dep").textContent, "GO · 2班");

    // A ghost click / pointerup without pointerdown on GO still must not send.
    const go = board.escortButton("go", "dep");
    board.run("hideEscortConfirmCard(); closeModal(); escortConfirmAction = ''; escortConfirmFlights = [];");
    go.dispatchEvent({ type: "click", button: 0, target: go, detail: 1 });
    go.dispatchEvent({ type: "pointerup", button: 0, target: go, pointerId: 81 });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(board.posts.length, 0, "ghost click on GO must not POST");
    assert.equal(!!board.el("escort-confirm-card").hidden, true);
    assert.equal(board.run("escortConfirmFlights.length"), 0);
    // An explicit GO press posts both ticked departures and does not open the confirm window.
    go.dispatchEvent({ type: "pointerdown", button: 0, target: go, pointerId: 82 });
    go.dispatchEvent({ type: "pointerup", button: 0, target: go, pointerId: 82 });
    await new Promise(r => setTimeout(r, 80));
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "explicit GO must not open 確認發出");
    assert.equal(board.posts.length, 1, "explicit GO must POST immediately");
    assert.equal(board.posts[0].action, "go");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX852", "CX966"]);

    // Arrival bulk GO VCC posts the ticked flights immediately, like top GO.
    const k361 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX361'))");
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; doneHidden.clear();");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k710) + ", true); togglePickKey(" + JSON.stringify(k361) + ", true); primeEscortStage('go_vcc','arr'); syncEscortButtons(); hideEscortConfirmCard(); closeModal();");
    board.posts.length = 0;
    await board.onEscortAction("go_vcc", "arr");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "GO VCC must not open 確認發出");
    assert.equal(board.posts.length, 1, "GO VCC with 2+ ticked arrivals must POST immediately");
    assert.equal(board.posts[0].action, "go_vcc");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX361", "CX710"]);
  } finally {
    board.dispose();
  }
});

test("board 134 vertically centers Loading and other data cells on tall next-act rows", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = html.slice(html.indexOf("<style"), html.indexOf("</style>"));
  assert.match(css, /th,\s*td\s*\{[^}]*vertical-align:\s*middle/);
  const infoRule = css.slice(css.indexOf("th.info, td.info"), css.indexOf("td.info .info-code"));
  assert.match(infoRule, /vertical-align:\s*middle/);
  assert.doesNotMatch(infoRule, /vertical-align:\s*top/);
  assert.match(css, /th\.pick,\s*td\.pick\s*\{[^}]*vertical-align:\s*middle/);
  assert.match(css, /th\.next-act,\s*td\.next-act\s*\{[^}]*vertical-align:\s*middle/);
  const cellsSrc = html.slice(html.indexOf("function rowCellsHtml("), html.indexOf("function rowTrHtml("));
  assert.match(cellsSrc, /class="flight"[\s\S]*class="next-act"[\s\S]*\$\{times\}[\s\S]*primaryStand[\s\S]*\$\{infoCell\}[\s\S]*class="ac-reg"/);
});


test("board 136 table wrap is not a scroll container so Android Chrome natively flings the page", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = htmlSrc.slice(htmlSrc.indexOf("<style"), htmlSrc.indexOf("</style>"));
  const wrapCss = css.slice(css.indexOf(".table-wrap {"), css.indexOf(".table-wrap table"));
  assert.match(wrapCss, /overflow-x:\s*auto/);
  assert.match(wrapCss, /overflow-y:\s*hidden/);
  assert.doesNotMatch(wrapCss, /overflow-y:\s*auto/);
  assert.match(wrapCss, /touch-action:\s*auto/);
  assert.doesNotMatch(wrapCss, /touch-action:\s*pan-y/);
  assert.doesNotMatch(htmlSrc, /function onBoardTouchMove\(/);
  assert.doesNotMatch(htmlSrc, /touchmove", onBoardTouchMove/);
  assert.match(htmlSrc, /pointerup", onPickPointerUp, \{ passive: true \}/);
  assert.match(htmlSrc, /function blurPickFocus\(/);
  const htmlRule = css.slice(css.lastIndexOf("\n  html {"), css.indexOf("\n  body {", css.lastIndexOf("\n  html {")));
  assert.match(htmlRule, /overflow-x:\s*clip/);
  assert.match(htmlRule, /overflow-y:\s*auto/);
  assert.doesNotMatch(htmlRule, /overflow-x:\s*auto/);

  const clock = { now: new Date("2026-12-02T13:30:00+08:00") };
  const today = "2026-12-02";
  const rows = [];
  for (let i = 0; i < 86; i++) {
    rows.push(boardRow({
      flight: "CX" + (700 + i),
      dir: "dep",
      al: "CX",
      ymd: today,
      schedYmd: today,
      std: "13:00",
      src: "HKIA"
    }));
  }
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "dep", al: "CX", kind: "pax" },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    assert.ok((board.el("box-dep").innerHTML || "").includes("CX700"), "long departure list should paint");
    board.run(`
      globalThis.__scrollLog = [];
      window.scrollX = 0; window.scrollY = 0;
      window.pageXOffset = 0; window.pageYOffset = 0;
      window.scrollTo = function (x, y) {
        if (x && typeof x === "object") { y = x.top; x = x.left || 0; }
        window.scrollX = x || 0;
        window.scrollY = y;
        window.pageXOffset = window.scrollX;
        window.pageYOffset = window.scrollY;
        globalThis.__scrollLog.push([window.scrollX, window.scrollY]);
      };
      window.scrollBy = function (x, y) {
        window.scrollTo((window.scrollX || 0) + (x || 0), (window.scrollY || 0) + (y || 0));
      };
    `);
    const box = board.el("box-dep");
    function swipe(x0, y0, x1, y1) {
      const evs = { prevented: false };
      box.dispatchEvent({
        type: "touchstart",
        touches: [{ clientX: x0, clientY: y0 }],
        cancelable: true,
        preventDefault() { evs.prevented = true; }
      });
      box.dispatchEvent({
        type: "touchmove",
        touches: [{ clientX: x1, clientY: y1 }],
        cancelable: true,
        preventDefault() { evs.prevented = true; }
      });
      box.dispatchEvent({ type: "touchend", touches: [] });
      return evs;
    }
    // Android Chrome must keep the gesture: no preventDefault, no JS scrollTo.
    const up = swipe(40, 320, 42, 200);
    assert.equal(up.prevented, false, "vertical swipe must not preventDefault (native document fling)");
    assert.equal(board.run("globalThis.__scrollLog.length"), 0, "vertical swipe must not JS-scroll the page");
    const side = swipe(40, 300, 160, 302);
    assert.equal(side.prevented, false, "horizontal pan must not preventDefault");
    assert.equal(board.run("globalThis.__scrollLog.length"), 0);
    // 126: after ticking a flight, the same native swipe path stays unblocked.
    const k = today + "|dep|CX700";
    board.run("togglePickKey(" + JSON.stringify(k) + ")");
    assert.equal(board.run("selected.has(" + JSON.stringify(k) + ")"), true);
    const afterPick = swipe(40, 320, 40, 200);
    assert.equal(afterPick.prevented, false, "scroll must stay native after a pick");
    assert.equal(board.run("globalThis.__scrollLog.length"), 0);
    assert.equal(board.run("selected.has(" + JSON.stringify(k) + ")"), true, "scroll must not clear the tick");
  } finally {
    board.dispose();
  }
});

test("board 137 top GO VCC and arrival DONE post ticked flights, and a stale pending job does not false-block", async () => {
  const clock = { now: new Date("2026-12-02T16:20:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  probe.dispose();
  const arr = (name, extra) => boardRow(Object.assign({
    flight: name, al: "CX", dir: "arr", t: "J", std: "14:50", st: "W40",
    atd: "15:08", status: "At gate", src: "HKIA", ymd: today, schedYmd: today
  }, extra || {}));
  const rows = [
    arr("CX134", { std: "14:50", etd: "14:49", atd: "15:08", st: "W40" }),
    arr("CX922", { std: "15:20", etd: "15:00", atd: "15:17", st: "N66" })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "arr", al: "all", kind: "pax", showArr: true, showDep: false, showPax: true, showCargo: false },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    const k134 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX134'))");
    const k922 = board.run("rowKey(ROWS.find(r => flightKey(r.flight)==='CX922'))");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k134) + ", true); togglePickKey(" + JSON.stringify(k922) + ", true);");
    assert.equal(board.posts.length, 0, "ticking arrivals must not POST");

    const stale = {
      status: "pending",
      action: "go_vcc",
      flights: [
        { flight: "CX134", dir: "arr", ymd: today },
        { flight: "CX922", dir: "arr", ymd: today }
      ],
      created_at: "2026-12-02T07:00:00.000Z",
      updated_at: "2026-12-02T07:00:00.000Z"
    };
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false;");
    board.run("applyEscortLocksFromJobs(" + JSON.stringify([stale]) + "); primeEscortStage('go_vcc','arr'); lastFilterSig=''; render(); syncEscortButtons(); hideEscortConfirmCard(); closeModal();");
    assert.equal(board.run("nextEscortAction(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX134')), 'arr')"), "go_vcc");
    assert.equal(board.run("nextEscortAction(escortFlightFromRow(ROWS.find(r => flightKey(r.flight)==='CX922')), 'arr')"), "go_vcc");
    assert.equal(!!board.escortButton("go_vcc", "arr").disabled, false);
    assert.equal(board.escortButton("go_vcc", "arr").textContent, "GO VCC · 2班");
    board.posts.length = 0;
    await board.onEscortAction("go_vcc", "arr");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "GO VCC must not open 確認發出");
    assert.equal(board.posts.length, 1, "stale pending GO VCC must not block a new POST");
    assert.equal(board.posts[0].action, "go_vcc");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX134", "CX922"]);
    assert.doesNotMatch(String(board.el("done-toast").textContent || ""), /已經交過呢個動作/);

    // A truly sent GO VCC stays blocked.
    board.posts.length = 0;
    board.run("lastEscortSig = ''; lastEscortAt = 0; doneSending = false;");
    board.run("applyEscortLocksFromJobs(" + JSON.stringify([{ status: "sent", action: "go_vcc", flights: stale.flights, updated_at: "2026-12-02T08:00:00.000Z" }]) + "); syncEscortButtons();");
    await board.run("submitEscortSend('go_vcc', selectedDirFlights('arr'))");
    assert.equal(board.posts.length, 0, "sent GO VCC must not POST again");
    assert.match(String(board.el("done-toast").textContent || ""), /已經交過呢個動作/);

    // Arrival bulk DONE also posts the ticked flights with no confirm window.
    board.run("escortLocks.clear(); lastEscortSig = ''; lastEscortAt = 0; doneSending = false; doneHidden.clear();");
    board.run("selected.clear(); togglePickKey(" + JSON.stringify(k134) + ", true); togglePickKey(" + JSON.stringify(k922) + ", true); primeEscortStage('done','arr'); syncEscortButtons(); hideEscortConfirmCard(); closeModal();");
    board.posts.length = 0;
    await board.onEscortAction("done", "arr");
    assert.equal(!!board.el("escort-confirm-card").hidden, true, "arrival DONE must not open 確認發出");
    assert.equal(board.posts.length, 1, "arrival DONE with 2+ ticked flights must POST immediately");
    assert.equal(board.posts[0].action, "done");
    assert.deepEqual(names(board.posts[0].flights).sort(), ["CX134", "CX922"]);
  } finally {
    board.dispose();
  }
});


test("board 141 drops frozen columns, keeps a locked header, and uses native table horizontal scroll", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = htmlSrc.slice(htmlSrc.indexOf("<style"), htmlSrc.indexOf("</style>"));
  const headerRule = css.slice(css.indexOf("\n  header {"), css.indexOf("\n  #meta"));
  assert.match(headerRule, /position:\s*sticky/);
  assert.match(headerRule, /top:\s*0/);
  assert.match(headerRule, /width:\s*100%/);
  assert.match(headerRule, /max-width:\s*100%/);
  assert.doesNotMatch(headerRule, /left:\s*0/);

  const htmlRule = css.slice(css.lastIndexOf("\n  html {"), css.indexOf("\n  body {", css.lastIndexOf("\n  html {")));
  assert.match(htmlRule, /overflow-x:\s*clip/, "the page must not scroll horizontally");
  assert.match(htmlRule, /overflow-y:\s*auto/);
  assert.doesNotMatch(htmlRule, /overflow-x:\s*auto/);

  const bodyRule = css.slice(css.lastIndexOf("\n  body {"), css.indexOf("</style>"));
  assert.match(bodyRule, /overflow-x:\s*clip/);
  assert.doesNotMatch(bodyRule, /min-width:\s*min-content/);

  const wrapCss = css.slice(css.indexOf(".table-wrap {"), css.indexOf(".table-wrap table"));
  assert.match(wrapCss, /overflow-x:\s*auto/, "table uses native overflow-x so swipe has native inertia");
  assert.match(wrapCss, /overflow-y:\s*hidden/, "overflow-y hidden so the wrap is not a vertical scroller");
  assert.match(wrapCss, /-webkit-overflow-scrolling:\s*touch/);
  assert.match(wrapCss, /touch-action:\s*auto/);
  assert.doesNotMatch(wrapCss, /overflow-y:\s*auto/);
  assert.doesNotMatch(wrapCss, /touch-action:\s*pan-y/);
  assert.doesNotMatch(htmlSrc, /function onBoardTouchMove\(/);
  assert.doesNotMatch(htmlSrc, /touchmove", onBoardTouchMove/);
  assert.doesNotMatch(htmlSrc, /function onTableHPanStart\(/);
  assert.doesNotMatch(htmlSrc, /onTableHPanMove/);
  assert.doesNotMatch(htmlSrc, /syncStickyColOffsets/);
  assert.doesNotMatch(htmlSrc, /--sticky-pick-w|--sticky-flight-w/);

  const pickRule = css.slice(css.indexOf("\n  th.pick, td.pick {"), css.indexOf("\n  th.pick::before"));
  assert.match(pickRule, /position:\s*relative/);
  assert.doesNotMatch(pickRule, /position:\s*sticky/);
  assert.doesNotMatch(css, /th\.flight,\s*td\.flight\s*\{[^}]*position:\s*sticky/);
  const nextRule = css.slice(css.indexOf("\n  th.next-act, td.next-act {"), css.indexOf("\n  td.next-act .next-lab"));
  assert.match(nextRule, /position:\s*relative/);
  assert.doesNotMatch(nextRule, /position:\s*sticky/);
  assert.match(htmlSrc, /touch-action:\s*manipulation/, "pick and pills keep a tap-friendly hit area");

  const clock = { now: new Date("2026-12-02T13:30:00+08:00") };
  const today = "2026-12-02";
  const rows = [];
  for (let i = 0; i < 86; i++) {
    rows.push(boardRow({
      flight: "CX" + (700 + i),
      dir: "dep",
      al: "CX",
      ymd: today,
      schedYmd: today,
      std: "13:00",
      src: "HKIA"
    }));
  }
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "dep", al: "CX", kind: "pax" },
    rows
  }, clock);
  try {
    board.restoreRowCache();
    board.render();
    const depHtml = board.el("box-dep").innerHTML || "";
    assert.match(depHtml, /class="next-act"/);
    assert.match(depHtml, /class="pick"/);
    const box = board.el("box-dep");
    board.run(`
      globalThis.__scrollLog = [];
      window.scrollX = 0; window.scrollY = 0;
      window.pageXOffset = 0; window.pageYOffset = 0;
      window.scrollTo = function (x, y) {
        if (x && typeof x === "object") { y = x.top; x = x.left || 0; }
        window.scrollX = x || 0;
        window.scrollY = y;
        window.pageXOffset = window.scrollX;
        window.pageYOffset = window.scrollY;
        globalThis.__scrollLog.push([window.scrollX, window.scrollY]);
      };
      window.scrollBy = function (x, y) {
        window.scrollTo((window.scrollX || 0) + (x || 0), (window.scrollY || 0) + (y || 0));
      };
    `);
    const evs = { prevented: false };
    box.dispatchEvent({
      type: "touchstart",
      touches: [{ clientX: 40, clientY: 320 }],
      cancelable: true,
      preventDefault() { evs.prevented = true; }
    });
    box.dispatchEvent({
      type: "touchmove",
      touches: [{ clientX: 42, clientY: 200 }],
      cancelable: true,
      preventDefault() { evs.prevented = true; }
    });
    box.dispatchEvent({ type: "touchend", touches: [] });
    assert.equal(evs.prevented, false, "vertical pan must not preventDefault");
    assert.equal(board.run("globalThis.__scrollLog.length"), 0, "vertical pan must not JS-scroll the page");
    evs.prevented = false;
    box.dispatchEvent({
      type: "touchstart",
      touches: [{ clientX: 200, clientY: 300 }],
      cancelable: true,
      preventDefault() { evs.prevented = true; }
    });
    box.dispatchEvent({
      type: "touchmove",
      touches: [{ clientX: 120, clientY: 302 }],
      cancelable: true,
      preventDefault() { evs.prevented = true; }
    });
    box.dispatchEvent({ type: "touchend", touches: [] });
    assert.equal(evs.prevented, false, "horizontal pan must stay native (no preventDefault)");
    assert.equal(board.run("globalThis.__scrollLog.length"), 0, "horizontal pan must not JS-scroll the page");
  } finally {
    board.dispose();
  }
});


test("board 142 date/dir/kind chips toggle independently and stay off across refresh and redraw", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(htmlSrc, /function toggleBoardDate\(/);
  assert.match(htmlSrc, /ev && ev.type === "click" && handledAt\[key\]/);
  assert.match(htmlSrc, /toggleBoardDate\(val\)/);
  assert.doesNotMatch(htmlSrc, /state\.date = canonicalBoardDate\("today"\)/);
  assert.doesNotMatch(htmlSrc, /if \(state\.date !== "all" && !tabs\.some\(t => t\[0\] === state\.date\)\) state\.date = hkYmd\(0\)/);
  assert.doesNotMatch(htmlSrc, /function onBoardTouchMove\(/);
  assert.doesNotMatch(htmlSrc, /function onTableHPanStart\(/);
  assert.doesNotMatch(htmlSrc, /syncStickyColOffsets/);

  const clock = { now: new Date("2026-12-02T20:50:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tomorrow = probe.hkYmd(1);
  probe.dispose();
  assert.equal(today, "2026-12-02");
  assert.equal(tomorrow, "2026-12-03");

  const rows = [
    boardRow({ flight: "CX178", al: "CX", dir: "arr", t: "J", std: "10:40", st: "S4", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX356", al: "CX", dir: "dep", t: "J", std: "08:10", st: "W46", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD681", al: "LD", dir: "arr", t: "F", std: "05:10", st: "X11", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX201", al: "CX", dir: "arr", t: "J", std: "11:10", st: "S23", src: "FV", ymd: tomorrow, schedYmd: tomorrow }),
    boardRow({ flight: "CX500", al: "CX", dir: "dep", t: "J", std: "09:00", st: "W12", src: "FV", ymd: tomorrow, schedYmd: tomorrow }),
    boardRow({ flight: "LD800", al: "LD", dir: "arr", t: "F", std: "06:00", st: "X4", src: "FV", ymd: tomorrow, schedYmd: tomorrow }),
    boardRow({ flight: "LD900", al: "LD", dir: "dep", t: "F", std: "04:40", st: "X2", src: "FV", ymd: tomorrow, schedYmd: tomorrow })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all" },
    rows,
    myOrder: { flights: [today + "|D|CX356"], on: false }
  }, clock);
  const snap = () => ({
    dates: board.run("enabledDates().slice().sort().join(',')"),
    date: board.run("state.date"),
    showArr: board.run("!!state.showArr"),
    showDep: board.run("!!state.showDep"),
    showPax: board.run("!!state.showPax"),
    showCargo: board.run("!!state.showCargo")
  });
  const names = () => board.run("listedViewRows().map(r => String(r.flight)).sort().join(',')");
  const fireChip = (id, val, type) => {
    if (type === "pointerup") {
      board.run("lastActivateAt[" + JSON.stringify(id + ":" + val) + "] = Date.now() - 800");
    }
    const el = board.el(id);
    const btn = {
      disabled: false,
      getAttribute(k) { return k === "data-val" ? val : null; },
      closest() { return this; },
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }
    };
    const prev = el.contains;
    el.contains = n => n === btn || (prev && prev.call(el, n));
    el.dispatchEvent({ type, button: 0, pointerId: 11, target: btn });
  };
  const assertStableOff = (label, expected) => {
    const before = snap();
    board.run("lastFilterSig = ''; render();");
    board.run("saveFilters(); loadFilters(); lastFilterSig = ''; render();");
    board.applyBoardSnapshot(JSON.parse(JSON.stringify(rows)), "2026-12-02T20:51:00+08:00");
    board.run("setAirline('LD'); lastFilterSig = ''; render(); setAirline('all'); lastFilterSig = ''; render();");
    board.run("setMyOrderView(true); lastFilterSig = ''; render(); setMyOrderView(false); lastFilterSig = ''; render();");
    board.run("state.ldLoading = true; setMyOrderView(false); saveFilters(); lastFilterSig = ''; render();");
    board.run("state.ldLoading = false; lastFilterSig = ''; render();");
    const after = snap();
    assert.deepEqual(after, before, label + " must not bounce after refresh/redraw/airline/MyOrder/LD LOADING");
    assert.deepEqual(after, expected, label);
  };
  try {
    board.restoreRowCache();
    board.run("setMyOrderView(false); lastFilterSig = ''; render();");
    assert.equal(snap().dates, today);
    assert.equal(board.run("chipIsOn('date', " + JSON.stringify(today) + ")"), true);
    assert.equal(board.run("chipIsOn('date', " + JSON.stringify(tomorrow) + ")"), false);
    assert.equal(names(), "CX178,CX201,CX356,CX500,LD681,LD768,LD800,LD900".split(",").filter(f =>
      ["CX178","CX356","LD681","LD768"].includes(f)
    ).join(","));
    assert.equal(names(), "CX178,CX356,LD681,LD768", "default today + all dirs/kinds lists today's union");

    // 入口 off: pointerup turns it off; a late iOS click must not bounce it back on.
    assert.equal(board.run("state.showArr"), true);
    fireChip("f-dir", "arr", "pointerup");
    assert.equal(board.run("state.showArr"), false, "pointerup turns 入口 off");
    board.run("lastActivateAt['f-dir:arr'] = Date.now() - 800");
    fireChip("f-dir", "arr", "click");
    assert.equal(board.run("state.showArr"), false, "delayed click after pointerup must not turn 入口 back on");
    assert.equal(names(), "CX356,LD768");

    // 客機 off, same delayed-click guard.
    fireChip("f-kind", "pax", "pointerup");
    assert.equal(board.run("state.showPax"), false, "pointerup turns 客機 off");
    board.run("lastActivateAt['f-kind:pax'] = Date.now() - 800");
    fireChip("f-kind", "pax", "click");
    assert.equal(board.run("state.showPax"), false, "delayed click must not turn 客機 back on");
    assert.equal(names(), "LD768", "only 出口+貨機 today remains");

    // 出口 and 貨機 can also be turned off and stay off (no silent reopen).
    fireChip("f-dir", "dep", "pointerup");
    fireChip("f-kind", "cargo", "pointerup");
    assert.equal(names(), "", "all four dir/kind off lists nothing");
    assertStableOff("all dir/kind off", {
      dates: today, date: today, showArr: false, showDep: false, showPax: false, showCargo: false
    });
    assert.equal(names(), "");

    // Turn 出口+貨機 back on: list shows only departure cargo for the open date(s).
    fireChip("f-dir", "dep", "pointerup");
    fireChip("f-kind", "cargo", "pointerup");
    assert.equal(board.run("state.showDep"), true);
    assert.equal(board.run("state.showCargo"), true);
    assert.equal(names(), "LD768");

    // Dates are independent unions. 3Dec can join 2Dec; both stay on.
    fireChip("f-date", tomorrow, "pointerup");
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(today) + ")"), true);
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(tomorrow) + ")"), true);
    assert.equal(names(), "LD768,LD900", "2Dec+3Dec with 出口+貨機 shows both days' departure cargo");
    board.run("lastActivateAt['f-date:" + tomorrow + "'] = Date.now() - 800");
    fireChip("f-date", tomorrow, "click");
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(tomorrow) + ")"), true, "delayed click must not turn 3Dec back off");

    // Turn 2Dec off: only tomorrow cargo departures. 2Dec must stay off across refresh.
    fireChip("f-date", today, "pointerup");
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(today) + ")"), false);
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(tomorrow) + ")"), true);
    assert.equal(names(), "LD900");
    board.run("lastActivateAt['f-date:" + today + "'] = Date.now() - 800");
    fireChip("f-date", today, "click");
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(today) + ")"), false, "delayed click must not turn 2Dec back on");
    assertStableOff("2Dec off, 3Dec + 出口 + 貨機 on", {
      dates: tomorrow, date: tomorrow, showArr: false, showDep: true, showPax: false, showCargo: true
    });
    assert.equal(names(), "LD900");

    // Both dates off: empty list, today is not silently reopened.
    fireChip("f-date", tomorrow, "pointerup");
    assert.equal(board.run("enabledDates().join(',')"), "");
    assert.equal(names(), "");
    assertStableOff("both dates off", {
      dates: "", date: "none", showArr: false, showDep: true, showPax: false, showCargo: true
    });
    assert.equal(names(), "");
    assert.equal(board.run("dateIsEnabled(" + JSON.stringify(today) + ")"), false);
    assert.equal(board.run("chipIsOn('date', " + JSON.stringify(today) + ")"), false);

    // Opening 2Dec+入口+客機 again shows only that intersection.
    fireChip("f-date", today, "pointerup");
    fireChip("f-dir", "arr", "pointerup");
    fireChip("f-kind", "pax", "pointerup");
    fireChip("f-dir", "dep", "pointerup");
    fireChip("f-kind", "cargo", "pointerup");
    assert.equal(names(), "CX178", "only 2Dec 入口 客機");

    // A genuine later pointerup still toggles (guard must not block a new press).
    board.run("lastActivateAt['f-dir:arr'] = Date.now() - 800");
    fireChip("f-dir", "arr", "pointerup");
    assert.equal(board.run("state.showArr"), false, "a later real press can turn 入口 off again");
    assert.equal(names(), "");
  } finally {
    board.dispose();
  }
});


test("board 147 LD LOADING stays today-only LD departures even with 3Dec+4Dec on, and does not fall back to the full board", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(htmlSrc, /if \(myView && !arrList\.length && !depList\.length\)/, "empty-list fallback must stay MyOrder-only");
  assert.doesNotMatch(htmlSrc, /if \(state\.ldLoading\) \{\s*setMyOrderView\(false\);\s*state\.date = canonicalBoardDate\("today"\);/);
  const click = htmlSrc.slice(htmlSrc.indexOf('bindActivate(document.getElementById("btn-ld-loading")'), htmlSrc.indexOf('bindActivate(document.getElementById("btn-al")'));
  assert.doesNotMatch(click, /state\.date\s*=/, "turning LD LOADING on must not overwrite date chips");

  const clock = { now: new Date("2026-12-03T20:26:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tom = probe.hkYmd(1);
  const yest = probe.hkYmd(-1);
  probe.dispose();
  assert.equal(today, "2026-12-03");
  assert.equal(tom, "2026-12-04");

  const rows = [
    boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD681", al: "LD", dir: "arr", t: "F", std: "05:10", st: "X11", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LD801", al: "LD", dir: "dep", t: "F", std: "01:10", st: "X3", src: "FV", ymd: tom, schedYmd: tom }),
    boardRow({ flight: "LD720", al: "LD", dir: "dep", t: "F", std: "22:10", st: "X2", src: "FV", ymd: yest, schedYmd: yest }),
    boardRow({ flight: "CX304", al: "CX", dir: "dep", t: "J", std: "19:25", st: "R20", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "LH8461", al: "LH", dir: "dep", t: "F", std: "19:30", st: "X9", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX918", al: "CX", dir: "arr", t: "J", std: "20:20", st: "W44", src: "FV", ymd: today, schedYmd: today }),
    boardRow({ flight: "CX113", al: "CX", dir: "dep", t: "J", std: "21:25", st: "S1", src: "FV", ymd: tom, schedYmd: tom })
  ];
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [today + "|D|CX304", today + "|A|CX918"], on: false }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); lastFilterSig = ''; render();");
    const datesOn = () => board.run("enabledDates().slice().sort().join(',')");
    const names = () => board.run("listedViewRows().map(r => String(r.flight)).sort().join(',')");
    assert.equal(datesOn(), today + "," + tom);
    assert.match(names(), /CX304/);
    assert.match(names(), /CX113/);

    board.run("state.ldLoading = true; setMyOrderView(false); lastFilterSig = ''; render();");
    assert.equal(board.run("isLdLoadingView()"), true);
    assert.equal(datesOn(), today + "," + tom, "date chips 3Dec+4Dec must stay selected");
    assert.equal(board.el("sec-arr").style.display, "none", "LD LOADING must not list arrivals");
    assert.equal(board.el("sec-dep").style.display, "");
    assert.equal(names(), "LD768", "only today's LD departures, not 4Dec / arrivals / non-LD");
    assert.doesNotMatch(board.el("box-dep").innerHTML || "", /CX304|LH8461|CX113|LD801|LD720|LD681|CX918/);

    board.run("state.ldLoading = false; lastFilterSig = ''; render();");
    assert.equal(board.run("isLdLoadingView()"), false);
    assert.equal(datesOn(), today + "," + tom, "turning LD LOADING off must leave date chips unchanged");
    assert.match(names(), /CX304/);
    assert.match(names(), /CX113/);
    assert.match(names(), /LD801/);
  } finally {
    board.dispose();
  }

  const emptyBoard = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows: rows.filter(r => r.flight !== "LD768"),
    myOrder: { flights: [], on: false }
  }, clock);
  try {
    emptyBoard.restoreRowCache();
    emptyBoard.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = true; lastFilterSig = ''; render();");
    const emptyNames = emptyBoard.run("listedViewRows().map(r => String(r.flight)).sort().join(',')");
    assert.equal(emptyNames, "", "empty today's LD list must not fall back to the 3Dec+4Dec main board");
    assert.equal(emptyBoard.el("sec-arr").style.display, "none");
    assert.doesNotMatch(emptyBoard.el("box-dep").innerHTML || "", /CX304|LH8461|CX113|LD801/);
  } finally {
    emptyBoard.dispose();
  }
});


test("board 149 LD LOADING ↔ MyOrder does not paint the date-chip board, and ignores a leftover iOS click", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const bindSrc = htmlSrc.slice(htmlSrc.indexOf("function bindActivate("), htmlSrc.indexOf("function bindSegActivate("));
  assert.match(bindSrc, /\(k === "btn-myorder" \|\| k === "btn-ld-loading"\) && ev && ev\.type === "click" && handledAt && Date\.now\(\) - handledAt < 2000/, "MyOrder and LD LOADING must ignore a leftover iOS click");
  assert.match(htmlSrc, /let holdEmptyMyOrder = false;/);
  assert.match(htmlSrc, /if \(state\.ldLoading && !hasMyOrderData\(\) && !hasOpenEscortWork\(\)\) holdEmptyMyOrder = true;/);
  assert.match(htmlSrc, /hasMyOrderData\(\) \|\| hasOpenEscortWork\(\) \|\| holdEmptyMyOrder/);
  assert.match(htmlSrc, /if \(myView && !arrList\.length && !depList\.length\)/, "empty-list fallback must stay MyOrder-only");
  assert.match(htmlSrc, /function resetBoardViewSizeProbe\(/);
  assert.match(htmlSrc, /const APP_VER = "2026-12-05-board-155"/);

  const clock = { now: new Date("2026-12-03T21:22:46+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tom = probe.hkYmd(1);
  probe.dispose();
  assert.equal(today, "2026-12-03");
  assert.equal(tom, "2026-12-04");

  const rows = [];
  for (let i = 0; i < 80; i++) {
    const ymd = i < 40 ? today : tom;
    const dir = i % 2 === 0 ? "dep" : "arr";
    const al = i % 5 === 0 ? "LH" : "CX";
    const flight = al + (200 + i);
    rows.push(boardRow({
      flight, al, dir, t: "J", std: (10 + (i % 10)) + ":00", st: "S" + (1 + (i % 20)),
      src: "FV", ymd, schedYmd: ymd
    }));
  }
  rows.push(boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }));
  rows.push(boardRow({ flight: "LD681", al: "LD", dir: "arr", t: "F", std: "05:10", st: "X11", src: "FV", ymd: today, schedYmd: today }));
  rows.push(boardRow({ flight: "LD801", al: "LD", dir: "dep", t: "F", std: "01:10", st: "X3", src: "FV", ymd: tom, schedYmd: tom }));
  rows.push(boardRow({ flight: "CX304", al: "CX", dir: "dep", t: "J", std: "19:25", st: "R20", src: "FV", ymd: today, schedYmd: today }));
  rows.push(boardRow({ flight: "CX918", al: "CX", dir: "arr", t: "J", std: "20:20", st: "W44", src: "FV", ymd: today, schedYmd: today }));

  const fire = (board, id, type) => {
    const el = board.el(id);
    el.dispatchEvent({ type, button: 0, pointerId: 91, target: el });
  };
  const tap = (board, id) => {
    fire(board, id, "pointerdown");
    fire(board, id, "pointerup");
  };
  const namesOf = board => board.run("listedViewRows().map(r => String(r.flight)).sort().join(',')");
  const probeOf = board => board.run("({ last: boardViewSizeProbe.last, max: boardViewSizeProbe.max, paints: boardViewSizeProbe.paints, lastWrote: boardViewSizeProbe.lastWrote, maxWrote: boardViewSizeProbe.maxWrote, writes: boardViewSizeProbe.writes })");
  const mainBoardCount = rows.length; // 85 flights, all in 3Dec+4Dec date-chip scope

  // --- empty MyOrder: LD LOADING → MyOrder must stay empty, not paint 85 flights ---
  const emptyBoard = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [], on: false }
  }, clock);
  try {
    emptyBoard.restoreRowCache();
    emptyBoard.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = true; lastFilterSig = ''; render();");
    assert.equal(emptyBoard.run("isLdLoadingView()"), true);
    assert.equal(namesOf(emptyBoard), "LD768", "LD LOADING lists only today's LD departure");
    emptyBoard.run("resetBoardViewSizeProbe()");
    tap(emptyBoard, "btn-myorder");
    assert.equal(emptyBoard.run("!!state.myOrderOn"), true);
    assert.equal(emptyBoard.run("!!state.ldLoading"), false);
    assert.equal(namesOf(emptyBoard), "", "empty MyOrder must not fall back to the 3Dec+4Dec main board");
    assert.doesNotMatch(emptyBoard.el("box-dep").innerHTML || "", /CX304|CX200|LH200|LD801|LD681/);
    let sizes = probeOf(emptyBoard);
    assert.ok(sizes.max < 10, "LD LOADING → empty MyOrder must not build the " + mainBoardCount + "-flight date-chip list, max was " + sizes.max);
    assert.ok(sizes.maxWrote < 10, "must not write the date-chip table, maxWrote was " + sizes.maxWrote);

    // Leftover iOS click after the 450ms beginActivate window must not undo MyOrder and paint the full board.
    await new Promise(res => setTimeout(res, 600));
    fire(emptyBoard, "btn-myorder", "click");
    assert.equal(emptyBoard.run("!!state.myOrderOn"), true, "delayed click must not turn MyOrder back off");
    assert.equal(namesOf(emptyBoard), "");
    sizes = probeOf(emptyBoard);
    assert.ok(sizes.max < 10, "leftover click must not paint the date-chip board, max was " + sizes.max);

    // Reverse: MyOrder (empty) → LD LOADING, then leftover click must stay on LD LOADING.
    emptyBoard.run("resetBoardViewSizeProbe()");
    tap(emptyBoard, "btn-ld-loading");
    assert.equal(emptyBoard.run("isLdLoadingView()"), true);
    assert.equal(emptyBoard.run("!!state.myOrderOn"), false);
    assert.equal(namesOf(emptyBoard), "LD768");
    sizes = probeOf(emptyBoard);
    assert.ok(sizes.max < 10, "MyOrder → LD LOADING must not paint the date-chip board, max was " + sizes.max);
    assert.ok(sizes.maxWrote < 10, "must not write the date-chip table, maxWrote was " + sizes.maxWrote);
    await new Promise(res => setTimeout(res, 600));
    fire(emptyBoard, "btn-ld-loading", "click");
    assert.equal(emptyBoard.run("isLdLoadingView()"), true, "delayed click must not turn LD LOADING back off");
    assert.equal(namesOf(emptyBoard), "LD768");
    sizes = probeOf(emptyBoard);
    assert.ok(sizes.max < 10, "leftover LD click must not paint the date-chip board, max was " + sizes.max);
  } finally {
    emptyBoard.dispose();
  }

  // --- MyOrder with flights in both directions: toggle stays scoped, unused empty card stays hidden ---
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "pax", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [today + "|D|CX304", today + "|A|CX918"], on: false }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = true; lastFilterSig = ''; render();");
    assert.equal(namesOf(board), "LD768");
    board.run("resetBoardViewSizeProbe()");
    tap(board, "btn-myorder");
    assert.equal(board.run("!!state.myOrderOn"), true);
    assert.equal(board.run("!!state.ldLoading"), false);
    assert.equal(namesOf(board), "CX304,CX918");
    assert.equal(board.el("sec-arr").style.display, "");
    assert.equal(board.el("sec-dep").style.display, "");
    assert.doesNotMatch(board.el("box-dep").innerHTML || "", /LD768|CX200|LD801/);
    let sizes = probeOf(board);
    assert.ok(sizes.max <= 2, "MyOrder with two flights must not include the date-chip board, max was " + sizes.max);
    assert.ok(sizes.maxWrote <= 2, "must not write more than the MyOrder rows, maxWrote was " + sizes.maxWrote);

    board.run("resetBoardViewSizeProbe()");
    tap(board, "btn-ld-loading");
    assert.equal(board.run("isLdLoadingView()"), true);
    assert.equal(namesOf(board), "LD768");
    sizes = probeOf(board);
    assert.ok(sizes.max <= 2, "MyOrder → LD LOADING must stay scoped, max was " + sizes.max);
    assert.ok(sizes.maxWrote <= 2, "must not write the date-chip table, maxWrote was " + sizes.maxWrote);

    // One-direction MyOrder still hides the unused empty card.
    board.run("myOrder = new Set([" + JSON.stringify(today + "|D|CX304") + "]); bumpViewData(); setMyOrderView(true); state.ldLoading = false; lastFilterSig = ''; lastTableFp = ''; render();");
    assert.equal(namesOf(board), "CX304");
    assert.equal(board.el("sec-dep").style.display, "", "departure MyOrder stays visible");
    assert.equal(board.el("sec-arr").style.display, "none", "MyOrder must not paint an empty arrival card when only departures are on the list");
  } finally {
    board.dispose();
  }
});


test("board 151 virtualizes large lists, keeps MyOrder ↔ LD LOADING cheap, and does not JS-scroll", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const css = htmlSrc.slice(htmlSrc.indexOf("<style"), htmlSrc.indexOf("</style>"));
  const wrapCss = css.slice(css.indexOf(".table-wrap {"), css.indexOf(".table-wrap table"));
  assert.match(wrapCss, /overflow-x:\s*auto/);
  assert.match(wrapCss, /overflow-y:\s*hidden/);
  assert.doesNotMatch(wrapCss, /overflow-y:\s*auto/);
  assert.match(htmlSrc, /const APP_VER = "2026-12-05-board-155"/);
  assert.match(htmlSrc, /function virtualWindow\(/);
  assert.match(htmlSrc, /function shouldVirtualize\(/);
  assert.match(htmlSrc, /function syncVirtualTables\(/);
  assert.match(htmlSrc, /lastDomRows/);
  assert.match(htmlSrc, /maxDomRows/);
  // Mode chips paint first; table work is scheduled so a large teardown cannot freeze the button.
  const myHandler = htmlSrc.slice(htmlSrc.indexOf('bindActivate(document.getElementById("btn-myorder")'), htmlSrc.indexOf('bindActivate(document.getElementById("btn-ld-loading")'));
  const ldHandler = htmlSrc.slice(htmlSrc.indexOf('bindActivate(document.getElementById("btn-ld-loading")'), htmlSrc.indexOf('bindActivate(document.getElementById("btn-al")'));
  assert.match(myHandler, /renderAirlineSeg\(\)/);
  assert.match(myHandler, /scheduleRender\(\)/);
  assert.doesNotMatch(myHandler, /\brender\(\);/);
  assert.match(ldHandler, /renderAirlineSeg\(\)/);
  assert.match(ldHandler, /scheduleRender\(\)/);
  assert.doesNotMatch(ldHandler, /\brender\(\);/);

  const clock = { now: new Date("2026-12-04T10:00:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tom = probe.hkYmd(1);
  // Pure window math: 200 rows must not all be in the painted slice.
  const win0 = probe.run("virtualWindow(200, { rowH: 44, viewH: 600, scrollTop: 0, buffer: 8 })");
  assert.equal(win0.start, 0);
  assert.ok(win0.end - win0.start <= 30, "top window must be a short slice, was " + (win0.end - win0.start));
  assert.ok(win0.bottomPad > 1000, "off-screen rows must be represented as a spacer");
  const winMid = probe.run("virtualWindow(200, { rowH: 44, viewH: 600, scrollTop: 44 * 80, buffer: 8 })");
  assert.ok(winMid.start >= 70 && winMid.start <= 80, "scrolled window start was " + winMid.start);
  assert.ok(winMid.end - winMid.start <= 30, "scrolled window must stay short, was " + (winMid.end - winMid.start));
  probe.dispose();

  const rows = [];
  for (let i = 0; i < 200; i++) {
    const ymd = i < 100 ? today : tom;
    rows.push(boardRow({
      flight: "CX" + (200 + i),
      al: "CX",
      dir: i % 2 === 0 ? "dep" : "arr",
      t: "J",
      std: (8 + (i % 12)) + ":00",
      st: "S" + (1 + (i % 20)),
      src: "FV",
      ymd,
      schedYmd: ymd
    }));
  }
  rows.push(boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }));

  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [], on: false }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = false; boardVirtual.force = true; boardVirtual.rowHeight = 44; boardVirtual.viewHeight = 600; boardVirtual.scrollTop = 0; lastFilterSig = ''; lastTableFp = ''; resetBoardViewSizeProbe(); render();");
    const listed = board.run("listedViewRows().length");
    assert.ok(listed >= 200, "listedViewRows must keep the full date-chip set, was " + listed);
    const sizes = board.run("({ last: boardViewSizeProbe.last, max: boardViewSizeProbe.max, lastWrote: boardViewSizeProbe.lastWrote, maxWrote: boardViewSizeProbe.maxWrote, lastDomRows: boardViewSizeProbe.lastDomRows, maxDomRows: boardViewSizeProbe.maxDomRows })");
    assert.ok(sizes.max >= 200, "probe last/max still counts the logical list, max was " + sizes.max);
    assert.ok(sizes.maxDomRows > 0 && sizes.maxDomRows <= 40, "painted DOM rows must be capped, maxDomRows was " + sizes.maxDomRows);
    assert.ok(sizes.lastDomRows <= 40, "last painted DOM window was " + sizes.lastDomRows);
    const depHtml = board.el("box-dep").innerHTML || "";
    const arrHtml = board.el("box-arr").innerHTML || "";
    assert.match(depHtml + arrHtml, /CX200/, "the visible window must include the first flight");
    assert.doesNotMatch(depHtml + arrHtml, /CX390|CX399/, "far flights must stay out of the DOM window");
    assert.match(depHtml + arrHtml, /virt-pad/, "off-screen rows must be spacers, not table rows");

    // Leaving the large board for LD LOADING / empty MyOrder must not write the 200-row table again.
    board.run("resetBoardViewSizeProbe()");
    const fire = (id, type) => {
      const el = board.el(id);
      el.dispatchEvent({ type, button: 0, pointerId: 151, target: el });
    };
    const tap = id => { fire(id, "pointerdown"); fire(id, "pointerup"); };
    tap("btn-ld-loading");
    assert.equal(board.run("isLdLoadingView()"), true);
    assert.equal(board.run("listedViewRows().map(r => String(r.flight)).join(',')"), "LD768");
    let after = board.run("({ max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote, maxDomRows: boardViewSizeProbe.maxDomRows })");
    assert.ok(after.max < 10, "LD LOADING must not rebuild the date-chip list, max was " + after.max);
    assert.ok(after.maxWrote < 10, "must not write the date-chip table, maxWrote was " + after.maxWrote);
    assert.ok(after.maxDomRows < 10, "must not paint the date-chip DOM, maxDomRows was " + after.maxDomRows);

    board.run("resetBoardViewSizeProbe()");
    tap("btn-myorder");
    assert.equal(board.run("!!state.myOrderOn"), true);
    assert.equal(board.run("!!state.ldLoading"), false);
    assert.equal(board.run("listedViewRows().length"), 0);
    after = board.run("({ max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote, maxDomRows: boardViewSizeProbe.maxDomRows })");
    assert.ok(after.max < 10, "empty MyOrder must not snap to the date-chip board, max was " + after.max);
    assert.ok(after.maxWrote < 10, "must not write the date-chip table, maxWrote was " + after.maxWrote);
    assert.ok(after.maxDomRows < 10, "must not paint the date-chip DOM, maxDomRows was " + after.maxDomRows);

    board.run("resetBoardViewSizeProbe()");
    await new Promise(res => setTimeout(res, 500));
    tap("btn-ld-loading");
    assert.equal(board.run("isLdLoadingView()"), true);
    after = board.run("({ max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote, maxDomRows: boardViewSizeProbe.maxDomRows })");
    assert.ok(after.max < 10 && after.maxWrote < 10 && after.maxDomRows < 10, "MyOrder → LD must stay scoped, " + JSON.stringify(after));
  } finally {
    board.dispose();
  }
});


test("board 152 LD LOADING → empty MyOrder does not scan the date-chip board", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(htmlSrc, /const APP_VER = "2026-12-05-board-155"/);
  assert.match(htmlSrc, /let boardScanProbe = /);
  assert.match(htmlSrc, /function noteBoardScan\(/);
  assert.match(htmlSrc, /if \(myView && !hasMyOrderData\(\) && !hasOpenEscortWork\(\)\)/);
  assert.match(htmlSrc, /noteBoardScan\(0, "lists"\)/);
  assert.match(htmlSrc, /Walking the whole date-chip board here/);
  assert.match(htmlSrc, /if \(!myOrder\.size && !\(unfinishedEscort && unfinishedEscort\.size\)\) return false;/);

  const clock = { now: new Date("2026-12-04T10:20:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tom = probe.hkYmd(1);
  probe.dispose();
  assert.equal(today, "2026-12-04");
  assert.equal(tom, "2026-12-05");

  const rows = [];
  for (let i = 0; i < 270; i++) {
    const ymd = i < 135 ? today : tom;
    rows.push(boardRow({
      flight: "CX" + (200 + i),
      al: "CX",
      dir: i % 2 === 0 ? "dep" : "arr",
      t: "J",
      std: (8 + (i % 12)) + ":00",
      st: "S" + (1 + (i % 20)),
      src: "FV",
      ymd,
      schedYmd: ymd
    }));
  }
  rows.push(boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }));

  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [], on: false }
  }, clock);
  try {
    board.restoreRowCache();
    board.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = false; lastFilterSig = ''; lastTableFp = ''; render();");
    const mainN = board.run("listedViewRows().length");
    assert.ok(mainN >= 270, "fixture must be a large date-chip board, was " + mainN);

    const fire = (id, type) => {
      const el = board.el(id);
      el.dispatchEvent({ type, button: 0, pointerId: 152, target: el });
    };
    const tap = id => { fire(id, "pointerdown"); fire(id, "pointerup"); };
    const scanOf = () => board.run("({ pass: boardScanProbe.pass, lists: boardScanProbe.lists, picks: boardScanProbe.picks, lastLists: boardScanProbe.lastLists, lastPicks: boardScanProbe.lastPicks, max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote })");

    tap("btn-ld-loading");
    assert.equal(board.run("isLdLoadingView()"), true);
    assert.equal(board.run("listedViewRows().map(r => String(r.flight)).join(',')"), "LD768");

    board.run("resetBoardViewSizeProbe()");
    tap("btn-myorder");
    const emptyState = board.run("({ hold: holdEmptyMyOrder, my: !!state.myOrderOn, ld: !!state.ldLoading, has: hasMyOrderData(), open: hasOpenEscortWork(), active: myOrderViewActive(), listed: listedViewRows().length })");
    assert.equal(emptyState.my, true, "MyOrder chip should be on");
    assert.equal(emptyState.ld, false, "LD LOADING should have turned off");
    assert.equal(emptyState.hold, true, "holdEmptyMyOrder should stay on after leaving LD");
    assert.equal(board.run("listedViewRows().length"), 0, "empty MyOrder must stay empty");
    let scan = scanOf();
    assert.ok(scan.max < 10, "must not snap to the date-chip board, max was " + scan.max);
    assert.ok(scan.maxWrote < 10, "must not write the date-chip table, maxWrote was " + scan.maxWrote);
    assert.ok(scan.lastLists === 0 && scan.lists === 0, "empty MyOrder must not walk the date-chip list, lists=" + scan.lists + " lastLists=" + scan.lastLists);
    assert.ok(scan.lastPicks === 0 && scan.picks === 0, "empty MyOrder with no ticks must not scan displayRows for picks, picks=" + scan.picks);
    assert.ok(scan.pass < 10, "empty MyOrder must not pass() the whole board, pass=" + scan.pass);

    // Reverse: empty MyOrder → LD LOADING is allowed one list walk to find
    // today's LD departures, but must not do a second full pick-row scan.
    board.run("resetBoardViewSizeProbe()");
    await new Promise(res => setTimeout(res, 500));
    tap("btn-ld-loading");
    assert.equal(board.run("isLdLoadingView()"), true, "empty MyOrder → LD should enter LD LOADING");
    assert.equal(board.run("listedViewRows().map(r => String(r.flight)).join(',')"), "LD768");
    scan = scanOf();
    assert.ok(scan.max < 10 && scan.maxWrote < 10, "MyOrder → LD must stay scoped, " + JSON.stringify(scan));
    assert.ok(scan.lastPicks === 0 && scan.picks === 0, "LD LOADING with no ticks must not rescan the whole board for picks, picks=" + scan.picks);

    // A leftover tick must still be recoverable without painting the board.
    board.run("setMyOrderView(false); state.ldLoading = false; lastFilterSig = ''; lastTableFp = ''; render();");
    const tickKey = board.run("listedViewRows().filter(r => (orderFlightBase(r)||flightKey(r.flight))==='CX200').map(r => rowKey(r))[0]");
    assert.ok(tickKey, "need a main-board row to tick");
    board.run("togglePickKey(" + JSON.stringify(tickKey) + ", true);");
    board.run("resetBoardViewSizeProbe()");
    await new Promise(res => setTimeout(res, 500));
    tap("btn-ld-loading");
    board.run("resetBoardViewSizeProbe()");
    await new Promise(res => setTimeout(res, 500));
    tap("btn-myorder");
    assert.equal(board.run("listedViewRows().length"), 0);
    assert.equal(board.run("selected.has(" + JSON.stringify(tickKey) + ")"), true, "empty MyOrder must keep a leftover tick");
    const addable = board.run("addablePickKeys()");
    assert.ok(Array.isArray(addable) && addable.indexOf(tickKey) >= 0, "addablePickKeys must still see the leftover tick");
    scan = scanOf();
    assert.ok(scan.max < 10, "ticked empty MyOrder must not paint the date-chip board, max was " + scan.max);
    assert.ok(scan.pass < 10, "finding one leftover tick must not pass() the whole board, pass=" + scan.pass);
  } finally {
    board.dispose();
  }
});


test("board 153 first login and startBoard do not paint a 4Dec+5Dec list; iPhone and Android share the submit path", async () => {
  const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const loginSrc = htmlSrc.slice(htmlSrc.indexOf("let loginBusy = false;"), htmlSrc.indexOf("bindActivate(document.getElementById(\"btn-logout\")"));
  const startSrc = htmlSrc.slice(htmlSrc.indexOf("function openBoardOnMyOrder()"), htmlSrc.indexOf("bindActivate(document.getElementById(\"maint-staff-login\")"));
  const css = htmlSrc.slice(htmlSrc.indexOf("<style>"), htmlSrc.indexOf("</style>"));

  assert.match(htmlSrc, /const APP_VER = "2026-12-05-board-155"/);
  assert.match(htmlSrc, /id="login-pw"[^>]*enterkeyhint="go"/, "iPhone Safari Go and Android Chrome enter must submit the form");
  assert.match(htmlSrc, /id="login-pw"[^>]*autocapitalize="off"/);
  assert.match(htmlSrc, /id="login-id"[^>]*enterkeyhint="next"/);
  assert.match(htmlSrc, /<button type="submit" id="login-submit">登入<\/button>/);
  assert.match(css, /button\[type="submit"\]\[aria-busy="true"\]/);
  assert.doesNotMatch(htmlSrc, /navigator\.serviceWorker/, "no service worker path that would differ by OS");
  assert.match(loginSrc, /if \(loginBusy\) return;/);
  assert.match(loginSrc, /setLoginBusy\(true\);/);
  assert.match(loginSrc, /btn\.textContent = loginBusy \? "登入中…" : "登入"/);
  assert.match(loginSrc, /btn\.disabled = false;/);
  assert.match(loginSrc, /showLoggedIn\(data\.user\);\s*startBoard\(\)/);
  assert.doesNotMatch(loginSrc, /await startBoard\(/, "must not hold the login tick on startBoard fold/snapshot");
  assert.match(loginSrc, /function warmLoginRuntime\(/);
  assert.match(loginSrc, /fetch\("\/api\/app-ver\?t=" \+ Date\.now\(\)/);
  // Same submit handler for both phones: not a click-only or bindActivate path.
  assert.match(htmlSrc, /getElementById\("login-form"\)\.addEventListener\("submit"/);
  assert.doesNotMatch(loginSrc, /bindActivate\(document\.getElementById\("login-submit"\)/);
  assert.match(startSrc, /function holdLoginEmptyMyOrder\(/);
  assert.match(startSrc, /holdEmptyMyOrder = true;/);
  assert.match(startSrc, /await yieldBoardPaint\(\);/);
  assert.match(startSrc, /await yieldBoardPaint\(\);\s*if \(ROWS\.length\) ROWS = applyPlanOverrides\(finalizeRegs\(foldDayDelays\(ROWS\), fr24RegMap\)\)/);
  assert.match(htmlSrc, /warmLoginRuntime\(\);/);
  assert.match(htmlSrc, /if \(!holdEmptyMyOrder && !hasMyOrderData\(\) && !hasOpenEscortWork\(\)\) setMyOrderView\(false\);/, "prune must not turn off a held empty MyOrder after login paint");

  const clock = { now: new Date("2026-12-04T11:05:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tom = probe.hkYmd(1);
  probe.dispose();
  assert.equal(today, "2026-12-04");
  assert.equal(tom, "2026-12-05");

  const rows = [];
  for (let i = 0; i < 270; i++) {
    const ymd = i < 135 ? today : tom;
    rows.push(boardRow({
      flight: "CX" + (200 + i),
      al: "CX",
      dir: i % 2 === 0 ? "dep" : "arr",
      t: "J",
      std: (8 + (i % 12)) + ":00",
      st: "S" + (1 + (i % 20)),
      src: "FV",
      ymd,
      schedYmd: ymd
    }));
  }
  rows.push(boardRow({ flight: "LD768", al: "LD", dir: "dep", t: "F", std: "03:25", st: "X29", src: "FV", ymd: today, schedYmd: today }));

  const seed = {
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [], on: false },
    hangLive: true,
    loginUser: { staff_id: "1001941", is_admin: false },
    loginDelayMs: 80
  };

  // startBoard on a fresh session (empty MyOrder, huge cached 4Dec+5Dec list)
  const board = await bootBoard(seed, clock);
  try {
    board.restoreRowCache();
    board.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = false; lastFilterSig = ''; lastTableFp = '';");
    const mainN = board.run("listedViewRows().length");
    assert.ok(mainN >= 270, "fixture must be a large date-chip board, was " + mainN);
    board.run("showLoggedIn({ staff_id: '1001941', is_admin: false }); resetBoardViewSizeProbe()");
    const t0 = Date.now();
    await board.startBoard();
    // Flush the post-login paint() that loadLive fires from the row cache.
    await new Promise(res => setTimeout(res, 150));
    const elapsed = Date.now() - t0;
    const emptyState = board.run("({ hold: holdEmptyMyOrder, my: !!state.myOrderOn, ld: !!state.ldLoading, has: hasMyOrderData(), open: hasOpenEscortWork(), active: myOrderViewActive(), listed: listedViewRows().length })");
    assert.equal(emptyState.my, true, "login/startBoard must open MyOrder");
    assert.equal(emptyState.ld, false);
    assert.equal(emptyState.hold, true, "empty first login must hold the empty MyOrder, not fall through to the date-chip board");
    assert.equal(emptyState.active, true);
    assert.equal(emptyState.listed, 0, "empty MyOrder after login must stay empty");
    const scan = board.run("({ pass: boardScanProbe.pass, lists: boardScanProbe.lists, lastLists: boardScanProbe.lastLists, max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote })");
    assert.ok(scan.max < 10, "first startBoard must not paint the " + mainN + "-flight list, max was " + scan.max);
    assert.ok(scan.maxWrote < 10, "must not write the date-chip table, maxWrote was " + scan.maxWrote);
    assert.ok(scan.lastLists === 0 && scan.lists === 0, "must not walk the date-chip list, " + JSON.stringify(scan));
    assert.ok(scan.pass < 10, "must not pass() the whole board, pass=" + scan.pass);
    assert.ok(elapsed < 1000, "empty first startBoard took " + elapsed + "ms");
  } finally {
    board.dispose();
  }

  // Same path via the login form submit used by iPhone Safari and Android Chrome.
  const loginBoard = await bootBoard(seed, clock);
  try {
    loginBoard.restoreRowCache();
    loginBoard.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = false; lastFilterSig = ''; lastTableFp = '';");
    loginBoard.el("login-id").value = "1001941";
    loginBoard.el("login-pw").value = "test-pw";
    loginBoard.run("resetBoardViewSizeProbe()");
    const form = loginBoard.el("login-form");
    const ev = { type: "submit", preventDefault() { ev.defaultPrevented = true; }, defaultPrevented: false };
    form.dispatchEvent(ev);
    assert.equal(loginBoard.el("login-submit").textContent, "登入中…", "submit must show 登入中 before /api/auth/login returns");
    assert.equal(loginBoard.el("login-submit").getAttribute("aria-busy"), "true");
    assert.equal(loginBoard.el("login-submit").disabled, false, "must stay enabled so iPhone Go / Android enter can retry after a failure");
    assert.equal(loginBoard.run("document.body.classList.contains('authed')"), false, "must not enter the board before login returns");
    const t1 = Date.now();
    while (Date.now() - t1 < 1000 && !loginBoard.run("document.body.classList.contains('authed')")) {
      await new Promise(res => setTimeout(res, 20));
    }
    assert.equal(loginBoard.run("document.body.classList.contains('authed')"), true, "successful login must hide the gate");
    // Let una-awaited startBoard and the cached loadLive paint flush, without
    // calling startBoard again (that would reset probes mid-flight).
    await new Promise(res => setTimeout(res, 150));
    const after = loginBoard.run("({ hold: holdEmptyMyOrder, my: !!state.myOrderOn, listed: listedViewRows().length, login: document.body.classList.contains('login'), authed: document.body.classList.contains('authed'), btn: document.getElementById('login-submit').textContent, busy: !!loginBusy })");
    assert.equal(after.authed, true);
    assert.equal(after.login, false);
    assert.equal(after.my, true);
    assert.equal(after.hold, true);
    assert.equal(after.listed, 0, "post-password first paint must stay on empty MyOrder");
    assert.equal(after.busy, false);
    assert.equal(after.btn, "登入");
    const scan = loginBoard.run("({ pass: boardScanProbe.pass, lists: boardScanProbe.lists, lastLists: boardScanProbe.lastLists, max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote })");
    assert.ok(scan.max < 10, "login first paint must not build the date-chip board, max was " + scan.max);
    assert.ok(scan.lists === 0, "login first paint must not walk the date-chip list, " + JSON.stringify(scan));
    assert.ok(scan.pass < 10, "login first paint must not pass() the whole board, pass=" + scan.pass);
  } finally {
    loginBoard.dispose();
  }
});

test("board 153 startBoard still lists own MyOrder flights without painting the date-chip board", async () => {
  const clock = { now: new Date("2026-12-04T11:05:00+08:00") };
  const probe = await bootBoard(null, clock);
  const today = probe.hkYmd(0);
  const tom = probe.hkYmd(1);
  probe.dispose();

  const rows = [];
  for (let i = 0; i < 270; i++) {
    const ymd = i < 135 ? today : tom;
    rows.push(boardRow({
      flight: "CX" + (200 + i),
      al: "CX",
      dir: i % 2 === 0 ? "dep" : "arr",
      t: "J",
      std: (8 + (i % 12)) + ":00",
      st: "S" + (1 + (i % 20)),
      src: "FV",
      ymd,
      schedYmd: ymd
    }));
  }
  const mine = today + "|D|CX200";
  const board = await bootBoard({
    cacheToday: today,
    filters: { date: today, dir: "all", al: "all", kind: "all", showArr: true, showDep: true, showPax: true, showCargo: true },
    rows,
    myOrder: { flights: [mine], on: false },
    hangLive: true
  }, clock);
  try {
    board.restoreRowCache();
    board.run("syncDateStateFromDates([" + JSON.stringify(today) + "," + JSON.stringify(tom) + "]); state.showArr = true; state.showDep = true; state.showPax = true; state.showCargo = true; setAirline('all'); setMyOrderView(false); state.ldLoading = false; lastFilterSig = ''; lastTableFp = '';");
    board.run("resetBoardViewSizeProbe()");
    await board.startBoard();
    const st = board.run("({ hold: holdEmptyMyOrder, my: !!state.myOrderOn, has: hasMyOrderData(), listed: listedViewRows().map(r => String(r.flight)).join(','), n: listedViewRows().length, max: boardViewSizeProbe.max, maxWrote: boardViewSizeProbe.maxWrote })");
    assert.equal(st.my, true);
    assert.equal(st.has, true);
    assert.equal(st.hold, false, "a real MyOrder must not be held empty");
    assert.equal(st.listed, "CX200");
    assert.equal(st.n, 1);
    assert.ok(st.max < 10, "own-order MyOrder must not paint the date-chip board, max was " + st.max);
    assert.ok(st.maxWrote < 10, "must not write the date-chip table, maxWrote was " + st.maxWrote);
  } finally {
    board.dispose();
  }
});
