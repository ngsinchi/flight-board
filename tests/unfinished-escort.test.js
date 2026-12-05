const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function inlineScript() {
  const m = html.match(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/i);
  return m ? m[1] : "";
}

function makeEl(tag) {
  const node = {
    tagName: String(tag || "div").toUpperCase(),
    id: "",
    hidden: false,
    disabled: false,
    textContent: "",
    innerHTML: "",
    value: "",
    className: "",
    style: {},
    dataset: {},
    children: [],
    attributes: {},
    listeners: {}
  };
  const classes = new Set();
  node.classList = {
    add(...names) { names.forEach(n => { if (n) classes.add(n); }); },
    remove(...names) { names.forEach(n => classes.delete(n)); },
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : !!force;
      if (on) classes.add(name); else classes.delete(name);
      return on;
    },
    contains(name) { return classes.has(name); }
  };
  node.setAttribute = (k, v) => {
    node.attributes[k] = String(v);
    if (k === "id") node.id = String(v);
  };
  node.getAttribute = k => (k in node.attributes ? node.attributes[k] : null);
  node.removeAttribute = k => { delete node.attributes[k]; };
  node.hasAttribute = k => k in node.attributes;
  node.addEventListener = (type, fn) => {
    (node.listeners[type] || (node.listeners[type] = [])).push(fn);
  };
  node.removeEventListener = () => {};
  node.appendChild = child => {
    node.children.push(child);
    child.parentNode = node;
    return child;
  };
  node.contains = other => {
    if (other === node) return true;
    return node.children.some(c => c.contains && c.contains(other));
  };
  node.querySelector = () => null;
  node.querySelectorAll = () => [];
  node.closest = () => null;
  node.focus = () => {};
  node.blur = () => {};
  return node;
}

function bootBoard() {
  const store = new Map();
  const ids = Object.create(null);
  const byId = id => {
    if (!ids[id]) {
      const el = makeEl("div");
      el.id = id;
      el.setAttribute("id", id);
      ids[id] = el;
    }
    return ids[id];
  };
  const document = {
    visibilityState: "visible",
    readyState: "complete",
    head: makeEl("head"),
    body: makeEl("body"),
    documentElement: makeEl("html"),
    activeElement: null,
    getElementById: byId,
    createElement: makeEl,
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  document.activeElement = document.body;
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    URL,
    Blob,
    Intl,
    Date,
    Map,
    Set,
    Promise,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    document,
    location: {
      hostname: "hkg-flight-board-55m.pages.dev",
      protocol: "https:",
      href: "https://hkg-flight-board-55m.pages.dev/",
      origin: "https://hkg-flight-board-55m.pages.dev",
      search: "",
      hash: "",
      pathname: "/",
      replace() {}
    },
    localStorage: {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); }
    },
    fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }),
    clockMs: Date.parse("2026-12-03T18:00:01+08:00"),
    addEventListener() {},
    removeEventListener() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.boardClock = function () { return new Date(sandbox.clockMs); };
  sandbox.navigator = { userAgent: "test" };
  vm.createContext(sandbox);
  const src = inlineScript() + `
    globalThis.__board = {
      get state() { return state; },
      setRows(rows) { ROWS = rows; bumpViewData(); },
      setOrder(keys) { myOrder = new Set(keys); bumpViewData(); },
      applyJobs(jobs) { applyMineEscortJobs(jobs); },
      lists() { return boardViewLists(); },
      buttons(r) { return nextActCellHtml(r, rowListDir(r) || r.dir); },
      hiddenByTime(r) { return hiddenByTime(r); },
      pass(r) { return pass(r); },
      shouldDrop(r, now) { return shouldDropMyOrderFlight(r, now); },
      clearAll() { clearAllMyOrder(); },
      dropPick(date, dir, flight) { dropMyOrderPick(date, dir, flight); bumpViewData(); },
      count() { return visibleMyOrderCount(); },
      hasData() { return hasMyOrderData(); },
      hasOpen() { return hasOpenEscortWork(); },
      onMyOrder(r) { return unfinishedOnMyOrder(r); },
      selectedIsMyOrder(k) { return selectedKeyIsMyOrder(k); },
      paint(lists) {
        let html = "";
        if (lists.showArr) html += table(lists.arrList, "arr");
        if (lists.showDep) html += table(lists.depList, "dep");
        return html;
      },
      bump() { bumpViewData(); },
      loadFilters() { loadFilters(); },
      tabs() { return activeDateTabs().map(t => t.slice()); },
      canon(d) { return canonicalBoardDate(d); }
    };
  `;
  vm.runInContext(src, sandbox);
  return sandbox;
}

function flight(no, extra) {
  return Object.assign({
    date: "2026-12-03",
    ymd: "2026-12-03",
    schedYmd: "2026-12-03",
    opYmd: "2026-12-03",
    dir: "arr",
    al: "CX",
    flight: no,
    t: "J",
    type: "77W",
    std: "17:30",
    etd: "17:10",
    atd: "17:29",
    st: "W65",
    status: "At gate",
    src: "FV＋HKIA"
  }, extra);
}

function sbyJob(no, at) {
  return {
    status: "sent",
    action: "sby",
    created_at: at,
    updated_at: at,
    flights: [{ flight: no, dir: "arr", ymd: "2026-12-03", stand: "W65" }],
    text: "SBY " + no + " W65"
  };
}

const board = bootBoard();
const api = board.__board;

describe("board view", { concurrency: false }, () => {

test("unfinished CX391 stays on MyOrder and the main board with SIGNED / NO SUP", () => {
  const cx391 = flight("CX391", { std: "17:30", etd: "17:10", atd: "17:29", st: "W65" });
  const cx760 = flight("CX760", { std: "17:45", etd: "17:15", atd: "17:37", st: "S35" });
  const cx411 = flight("CX411", { std: "18:10", etd: "17:42", atd: "17:47", st: "S43" });
  const cx999 = flight("CX999", { std: "16:00", etd: "16:00", atd: "17:00", st: "S1" });
  api.state.myOrderOn = true;
  api.state.showArr = true;
  api.state.showDep = false;
  api.state.showPax = true;
  api.state.showCargo = false;
  api.state.ldLoading = false;
  api.setRows([cx391, cx760, cx411, cx999]);
  api.setOrder(["2026-12-03|A|CX760", "2026-12-03|A|CX411"]);
  api.applyJobs([sbyJob("CX391", "2026-12-03T08:36:13.000Z")]);

  board.clockMs = Date.parse("2026-12-03T18:00:01+08:00");
  api.bump();
  let lists = api.lists();
  assert.equal(lists.myView, true);
  assert.ok(lists.arrList.some(r => r.flight === "CX391"));
  assert.equal(lists.showDep, false);
  let painted = api.paint(lists);
  assert.match(painted, /CX391/);
  assert.match(painted, /SIGNED/);
  assert.match(painted, /NO SUP/);
  assert.doesNotMatch(painted, /呢個篩選暫時無航班/);
  assert.match(api.buttons(cx391), /data-row-escort-act="signed"/);
  assert.match(api.buttons(cx391), /data-row-escort-act="no_sup"/);

  board.clockMs = Date.parse("2026-12-03T19:10:00+08:00");
  api.bump();
  assert.equal(api.hiddenByTime(cx391), false);
  lists = api.lists();
  assert.ok(lists.arrList.some(r => r.flight === "CX391"));
  painted = api.paint(lists);
  assert.match(painted, /SIGNED/);
  assert.match(painted, /NO SUP/);

  api.state.myOrderOn = false;
  api.bump();
  assert.equal(api.hiddenByTime(cx391), false);
  assert.equal(api.pass(cx391), true);
  assert.equal(api.hiddenByTime(cx999), true);
  assert.equal(api.pass(cx999), false);
  lists = api.lists();
  assert.ok(lists.arrList.some(r => r.flight === "CX391"));
  assert.ok(!lists.arrList.some(r => r.flight === "CX999"));
  assert.match(api.buttons(cx391), /SIGNED/);
  assert.match(api.buttons(cx391), /NO SUP/);
});

test("Done is the latest job, so CX391 leaves MyOrder and the main board", () => {
  const cx391 = flight("CX391");
  api.state.myOrderOn = true;
  api.state.showArr = true;
  api.state.showDep = false;
  api.state.ldLoading = false;
  api.setRows([cx391, flight("CX760", { std: "17:45", atd: "17:37", st: "S35" })]);
  api.setOrder(["2026-12-03|A|CX391", "2026-12-03|A|CX760"]);
  api.applyJobs([
    sbyJob("CX391", "2026-12-03T08:36:13.000Z"),
    {
      status: "sent",
      action: "done",
      created_at: "2026-12-03T11:07:33.000Z",
      updated_at: "2026-12-03T11:07:33.000Z",
      flights: [{ flight: "CX391", dir: "arr", ymd: "2026-12-03" }]
    }
  ]);
  board.clockMs = Date.parse("2026-12-03T19:10:00+08:00");
  api.bump();
  const lists = api.lists();
  assert.ok(!lists.arrList.some(r => r.flight === "CX391"));
  assert.equal(api.pass(cx391), false);
});

test("MyOrder with only arrivals does not paint the departure empty card", () => {
  api.state.myOrderOn = true;
  api.state.showArr = true;
  api.state.showDep = true;
  api.state.showPax = true;
  api.state.showCargo = false;
  api.state.ldLoading = false;
  api.applyJobs([sbyJob("CX391", "2026-12-03T08:36:13.000Z")]);
  api.setRows([
    flight("CX391"),
    flight("CX760", { std: "17:45", atd: "17:37", st: "S35" }),
    flight("CX411", { std: "18:10", atd: "17:47", st: "S43" })
  ]);
  api.setOrder(["2026-12-03|A|CX760", "2026-12-03|A|CX411"]);
  board.clockMs = Date.parse("2026-12-03T18:00:01+08:00");
  api.bump();
  const mine = api.lists();
  assert.equal(mine.showDep, false);
  assert.ok(mine.arrList.length > 0);
  assert.doesNotMatch(api.paint(mine), /呢個篩選暫時無航班/);

  api.state.myOrderOn = false;
  api.state.showDep = true;
  api.bump();
  const main = api.lists();
  assert.equal(main.showDep, true);
  assert.match(api.paint(main), /呢個篩選暫時無航班/);
});

test("a reused flight number does not expire on the previous day's ATA", () => {
  api.applyJobs([]);
  const at1800 = Date.parse("2026-12-03T18:00:01+08:00");
  const reused = flight("CX500", { opYmd: "2026-12-02", atd: "17:29", std: "17:30", status: "At gate" });
  assert.equal(api.shouldDrop(reused, at1800), false);

  const today = flight("CX500", { opYmd: "2026-12-03", atd: "17:29", std: "17:30", status: "At gate" });
  assert.equal(api.shouldDrop(today, at1800), false);
  assert.equal(api.shouldDrop(today, Date.parse("2026-12-04T17:40:00+08:00")), true);

  board.clockMs = Date.parse("2026-12-03T19:10:00+08:00");
  assert.equal(api.hiddenByTime(reused), false);
  assert.equal(api.hiddenByTime(today), true);

  const yesterday = flight("CX500", {
    ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    atd: "17:29", std: "17:30", status: "At gate"
  });
  assert.equal(api.shouldDrop(yesterday, at1800), true);

  const late = flight("CX880", {
    ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    std: "22:40", etd: "22:40", atd: "22:50", status: "At gate"
  });
  assert.equal(api.shouldDrop(late, Date.parse("2026-12-03T00:30:00+08:00")), false);
});

function goJob(no, dir, ymd, at) {
  return {
    status: "sent",
    action: "go",
    created_at: at,
    updated_at: at,
    flights: [{ flight: no, dir: dir, ymd: ymd }],
    text: no + " GO"
  };
}

function noSupJob(no, dir, ymd, at) {
  return {
    status: "sent",
    action: "no_sup",
    created_at: at,
    updated_at: at,
    flights: [{ flight: no, dir: dir, ymd: ymd }],
    text: no + "\nNo Sup and all correct"
  };
}

function sbyJobOn(no, dir, ymd, at, stand) {
  return {
    status: "sent",
    action: "sby",
    created_at: at,
    updated_at: at,
    flights: [{ flight: no, dir: dir, ymd: ymd, stand: stand || "" }],
    text: "SBY " + no + " " + (stand || "")
  };
}

function jamesEveningBoard() {
  api.state.myOrderOn = true;
  api.state.showArr = true;
  api.state.showDep = true;
  api.state.showPax = true;
  api.state.showCargo = true;
  api.state.ldLoading = false;
  const cx767 = flight("CX767", {
    dir: "dep", ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    std: "08:40", etd: "08:40", atd: "08:49", st: "W46", status: "Dep"
  });
  const cx239 = flight("CX239", {
    dir: "dep", ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    std: "10:40", etd: "10:40", atd: "10:39", st: "S23", status: "Dep"
  });
  const nh860 = flight("NH860", {
    dir: "dep", ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    std: "14:20", etd: "14:20", atd: "14:20", st: "N62", status: "Dep"
  });
  const cx904 = flight("CX904", {
    dir: "arr", ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    std: "08:15", etd: "08:29", atd: "08:30", st: "", status: "At gate"
  });
  const cx672 = flight("CX672", {
    dir: "arr", ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    std: "10:20", etd: "10:20", atd: "10:25", st: "S1", status: "At gate"
  });
  const cx113 = flight("CX113", {
    dir: "dep", ymd: "2026-12-03", schedYmd: "2026-12-03", date: "2026-12-03", opYmd: "2026-12-03",
    std: "21:25", etd: "21:25", atd: "", st: "S1", status: ""
  });
  const cx918 = flight("CX918", {
    dir: "arr", ymd: "2026-12-03", schedYmd: "2026-12-03", date: "2026-12-03", opYmd: "2026-12-03",
    std: "20:17", etd: "20:17", atd: "", st: "", status: ""
  });
  api.setRows([cx767, cx239, nh860, cx904, cx672, cx113, cx918]);
  api.setOrder(["2026-12-03|D|CX113", "2026-12-03|A|CX918"]);
  api.applyJobs([
    goJob("CX767", "dep", "2026-12-02", "2026-12-02T01:54:13.101Z"),
    goJob("CX239", "dep", "2026-12-02", "2026-12-02T03:36:32.204Z"),
    goJob("NH860", "dep", "2026-12-02", "2026-12-02T12:15:13.137Z"),
    noSupJob("CX904", "arr", "2026-12-02", "2026-12-02T02:02:34.820Z"),
    sbyJobOn("CX672", "arr", "2026-12-02", "2026-12-02T02:31:50.246Z", "S1")
  ]);
  return { cx767, cx239, nh860, cx904, cx672, cx113, cx918 };
}

test("yesterday Done/GO leftovers do not appear on 3Dec evening MyOrder", () => {
  // Shared iPhone Safari and Android Chrome path: no user-agent branch.
  board.clockMs = Date.parse("2026-12-03T20:05:11+08:00");
  const rows = jamesEveningBoard();
  api.bump();
  const lists = api.lists();
  const flights = lists.arrList.concat(lists.depList).map(r => r.flight);
  assert.ok(flights.includes("CX113"), flights.join(","));
  assert.ok(flights.includes("CX918"), flights.join(","));
  for (const no of ["CX767", "CX239", "NH860", "CX904", "CX672"]) {
    assert.ok(!flights.includes(no), no + " should have expired off MyOrder: " + flights.join(","));
    assert.equal(api.shouldDrop(rows[no === "NH860" ? "nh860" : no.toLowerCase()], board.clockMs), true);
  }
  assert.equal(api.count(), 2);
  const tabs = api.tabs();
  assert.equal(Array.prototype.map.call(tabs, t => t[1]).join(","), "3Dec,4Dec");
  assert.equal(api.hasOpen(), false);
});

test("clear MyOrder and uncheck drop leftover and still-open escorts on both phones", () => {
  // Before ATA/ATD+24h, a yesterday GO would still be listed; uncheck and
  // 清除 must actually remove it from MyOrder on iPhone and Android.
  board.clockMs = Date.parse("2026-12-03T07:00:00+08:00");
  const rows = jamesEveningBoard();
  api.bump();
  let lists = api.lists();
  assert.ok(lists.depList.some(r => r.flight === "CX767"), "CX767 should still be open at 07:00");
  assert.equal(api.onMyOrder(rows.cx767), true);
  assert.equal(api.selectedIsMyOrder("2026-12-02|D|CX767"), true);

  api.dropPick("2026-12-02", "D", "CX767");
  lists = api.lists();
  assert.ok(!lists.depList.some(r => r.flight === "CX767"), "uncheck must drop CX767");
  assert.equal(api.onMyOrder(rows.cx767), false);
  // Main-board time hide still waits for Done.
  assert.equal(api.hiddenByTime(rows.cx767), false);

  api.clearAll();
  api.state.myOrderOn = true;
  api.bump();
  lists = api.lists();
  const leftover = ["CX767", "CX239", "NH860", "CX904", "CX672"];
  const flights = lists.arrList.concat(lists.depList).map(r => r.flight);
  for (const no of leftover) {
    assert.ok(!flights.includes(no), "clear must drop " + no + " from MyOrder: " + flights.join(","));
  }
  assert.equal(api.hasData(), false);
  assert.equal(api.hasOpen(), false);
  assert.equal(!!lists.myView, false, "MyOrder view must turn off after 清除");
  assert.equal(api.count(), 0);
  assert.equal(api.onMyOrder(rows.cx113) || api.onMyOrder(rows.cx918), false);

  // Same-day unfinished CX391 stays until Done, then clear can dismiss it
  // from MyOrder without taking the main-board ATA+90 exemption away.
  const cx555 = flight("CX555", { std: "17:30", etd: "17:10", atd: "17:29", st: "W65", status: "At gate" });
  board.clockMs = Date.parse("2026-12-03T19:10:00+08:00");
  api.state.myOrderOn = true;
  api.setRows([cx555]);
  api.setOrder([]);
  api.applyJobs([sbyJob("CX555", "2026-12-03T08:36:13.000Z")]);
  api.bump();
  lists = api.lists();
  assert.ok(lists.arrList.some(r => r.flight === "CX555"));
  assert.equal(api.hiddenByTime(cx555), false);
  api.clearAll();
  api.state.myOrderOn = true;
  api.bump();
  assert.equal(api.onMyOrder(cx555), false);
  assert.equal(api.hasOpen(), false);
  assert.equal(!!api.lists().myView, false, "clear must drop the open escort from MyOrder");
  api.state.myOrderOn = false;
  api.bump();
  assert.equal(api.hiddenByTime(cx555), false);
  assert.equal(api.pass(cx555), true);
});

test("2Dec leftover and clear logic is shared, not iPhone- or Android-only", () => {
  const src = function shouldDropMyOrderFlight(){}.toString ? "" : "";
  const htmlSrc = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const start = htmlSrc.indexOf("function shouldDropMyOrderFlight");
  const passAt = htmlSrc.indexOf("function pass(r)");
  const clearAt = htmlSrc.indexOf("function clearAllMyOrder");
  const chunk = htmlSrc.slice(start, start + 1800) + htmlSrc.slice(passAt, passAt + 1200) + htmlSrc.slice(clearAt, clearAt + 600);
  assert.match(chunk, /function shouldDropMyOrderFlight/);
  assert.match(chunk, /function clearAllMyOrder/);
  assert.doesNotMatch(chunk, /iPhone|iOS|Android|userAgent|Safari|Chrome/i);
});

test("saved 2Dec is dropped on 3 Dec unless a late arrival is still on MyOrder", () => {
  board.clockMs = Date.parse("2026-12-03T19:28:00+08:00");
  const saveDates = dates => {
    board.localStorage.setItem("hkg_fb_filters", JSON.stringify({
      dates: dates,
      showArr: true,
      showDep: true,
      showPax: true,
      showCargo: false
    }));
    api.loadFilters();
  };
  api.applyJobs([]);
  api.setRows([flight("CX663", { dir: "dep", std: "19:00", etd: "19:00", atd: "", status: "", st: "" })]);
  api.setOrder(["2026-12-03|D|CX663"]);
  saveDates(["2026-12-02", "2026-12-03"]);
  let tabs = api.tabs();
  const col = (rows, i) => Array.prototype.map.call(rows, t => t[i]).join(",");
  assert.equal(col(tabs, 0), "2026-12-03,2026-12-04");
  assert.equal(col(tabs, 1), "3Dec,4Dec");
  assert.equal([].join.call(api.state.dates, ","), "2026-12-03");
  assert.equal(api.canon("tomorrow"), "2026-12-03");

  saveDates(["2026-12-02"]);
  tabs = api.tabs();
  assert.equal(col(tabs, 0), "2026-12-03,2026-12-04");
  assert.equal([].join.call(api.state.dates, ","), "2026-12-03");

  const late = flight("CX880", {
    ymd: "2026-12-02", schedYmd: "2026-12-02", date: "2026-12-02", opYmd: "2026-12-02",
    dir: "arr", std: "22:40", etd: "22:45", atd: "22:50", status: "At gate", st: "W12"
  });
  api.setRows([late]);
  api.setOrder(["2026-12-02|A|CX880"]);
  saveDates(["2026-12-02", "2026-12-03"]);
  tabs = api.tabs();
  assert.equal(Array.prototype.map.call(tabs, t => t[1]).join(","), "2Dec,3Dec,4Dec");
  assert.ok(api.state.dates.indexOf("2026-12-02") >= 0);
  assert.equal(api.shouldDrop(late, board.clockMs), false);
});

});

function orderDb(seed) {
  const orders = new Map();
  for (const row of seed.orders || []) {
    orders.set(row.staff_id + "|" + row.ymd, {
      flights: JSON.stringify(row.flights || []),
      misc: JSON.stringify(row.misc || []),
      updated_at: row.updated_at || "2026-12-03T00:00:00.000Z"
    });
  }
  const jobs = seed.jobs || [];
  function prepare(sql) {
    const text = String(sql);
    const stmt = {
      bind(...args) {
        return {
          async run() {
            if (/INSERT INTO my_orders/i.test(text)) {
              const [staff, ymd, flights, misc, at] = args;
              orders.set(staff + "|" + ymd, { flights, misc, updated_at: at });
            }
            return { meta: { changes: 1 } };
          },
          async first() {
            if (/FROM my_orders/i.test(text)) {
              const row = orders.get(args[0] + "|" + args[1]);
              return row ? { flights: row.flights, misc: row.misc, updated_at: row.updated_at } : null;
            }
            return null;
          },
          async all() {
            if (/escort_done_jobs/i.test(text)) {
              const staff = args[0];
              const since = args[1];
              return {
                results: jobs.filter(j => j.staff_id === staff && String(j.updated_at || "") >= String(since || ""))
              };
            }
            return { results: [] };
          }
        };
      }
    };
    stmt.run = () => stmt.bind().run();
    stmt.first = () => stmt.bind().first();
    stmt.all = () => stmt.bind().all();
    return stmt;
  }
  return {
    prepare,
    async batch(stmts) { for (const s of stmts || []) await s.run(); },
    saved(staff, ymd) {
      const row = orders.get(staff + "|" + ymd);
      return row ? JSON.parse(row.flights) : null;
    }
  };
}

async function putOrder(db, body) {
  const { onRequestPut } = await import("../functions/api/myorder.js");
  const res = await onRequestPut({
    env: { DB: db, MYORDER_WRITE_KEY: "test-key" },
    request: new Request("https://hkg-flight-board-55m.pages.dev/api/myorder", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-MyOrder-Key": "test-key" },
      body: JSON.stringify(body)
    })
  });
  const data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  return data;
}

const STAFF = "1003141";
const DAY = "2026-12-03";

function jobRow(action, flight, at, ymd) {
  return {
    staff_id: STAFF,
    status: "sent",
    action,
    body: action + " " + flight,
    flights: JSON.stringify([{ flight, dir: "arr", ymd: ymd || DAY }]),
    created_at: at,
    updated_at: at
  };
}

test("writer replace without merge keeps an unfinished escort flight", async () => {
  const at = new Date().toISOString();
  const prev = [
    { flight: "CX391", dir: "A", time: "17:30" },
    { flight: "CX760", dir: "A", time: "17:45" },
    { flight: "CX411", dir: "A", time: "18:10" }
  ];
  const incoming = [
    { flight: "CX760", dir: "A", time: "17:45" },
    { flight: "CX411", dir: "A", time: "18:10" }
  ];
  const db = orderDb({
    orders: [{ staff_id: STAFF, ymd: DAY, flights: prev }],
    jobs: [jobRow("sby", "CX391", at)]
  });
  const replaced = await putOrder(db, { staff_id: STAFF, ymd: DAY, flights: incoming, replace: true });
  assert.ok(replaced.flights.some(f => f.flight === "CX391"));
  assert.deepEqual(replaced.flights.map(f => f.flight).sort(), ["CX391", "CX411", "CX760"]);

  const updated = await putOrder(db, { staff_id: STAFF, ymd: DAY, flights: incoming });
  assert.ok(updated.flights.some(f => f.flight === "CX391"));
});

test("writer replace drops a flight once Done is the latest job, and an explicit drop still removes it", async () => {
  const earlier = new Date(Date.now() - 60 * 1000).toISOString();
  const later = new Date().toISOString();
  const prev = [
    { flight: "CX391", dir: "A", time: "17:30" },
    { flight: "CX760", dir: "A", time: "17:45" }
  ];
  const incoming = [{ flight: "CX760", dir: "A", time: "17:45" }];
  const doneDb = orderDb({
    orders: [{ staff_id: STAFF, ymd: DAY, flights: prev }],
    jobs: [jobRow("sby", "CX391", earlier), jobRow("done", "CX391", later)]
  });
  const done = await putOrder(doneDb, { staff_id: STAFF, ymd: DAY, flights: incoming, replace: true });
  assert.ok(!done.flights.some(f => f.flight === "CX391"));

  const openDb = orderDb({
    orders: [{ staff_id: STAFF, ymd: DAY, flights: prev }],
    jobs: [jobRow("sby", "CX391", later)]
  });
  const dropped = await putOrder(openDb, {
    staff_id: STAFF,
    ymd: DAY,
    flights: incoming,
    replace: true,
    drop: [{ flight: "CX391", dir: "A" }]
  });
  assert.ok(!dropped.flights.some(f => f.flight === "CX391"));
});

test("app version is board 153", async () => {
  const { APP_VER } = await import("../functions/_lib/app-ver.js");
  assert.equal(APP_VER, "2026-12-05-board-155");
  assert.match(html, /<!-- board-rev 155 -->/);
  assert.match(html, /\/board-picks\.js\?v=154/);
});
