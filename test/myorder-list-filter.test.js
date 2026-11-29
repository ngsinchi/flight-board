const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function el(id) {
  const node = {
    id,
    style: {},
    dataset: {},
    hidden: false,
    disabled: false,
    textContent: "",
    innerHTML: "",
    value: "",
    className: "",
    classList: {
      add() {},
      remove() {},
      contains() { return false; },
      toggle() {},
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    setAttribute() {},
    getAttribute() { return null; },
    appendChild() {},
    closest() { return null; },
    matches() { return false; },
    focus() {},
    blur() {},
  };
  return node;
}

function loadBoard() {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const start = html.indexOf("<script>");
  const end = html.indexOf("</script>", start);
  const code = html.slice(start + "<script>".length, end) + `
globalThis.__board = {
  get state() { return state; },
  setRows(rows) { ROWS = rows; },
  applyServerOrders,
  visibleMyOrderCount,
  render,
};
`;
  const nodes = new Map();
  const byId = (id) => {
    if (!nodes.has(id)) nodes.set(id, el(id));
    return nodes.get(id);
  };
  const head = el("head");
  const body = el("body");
  const ctx = {
    console,
    Intl,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    URL,
    TextEncoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    Blob: class Blob {},
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.addEventListener = function () {};
  ctx.localStorage = {
    getItem() { return null; },
    setItem() {},
    removeItem() {},
  };
  ctx.location = { protocol: "https:", hostname: "hkg-flight-board-55m.pages.dev" };
  ctx.navigator = { serviceWorker: { register() { return Promise.resolve(); } } };
  ctx.requestAnimationFrame = function () { return 0; };
  ctx.fetch = async function () {
    return { ok: false, status: 401, json: async () => ({}) };
  };
  ctx.URL.createObjectURL = function () { return "blob:test"; };
  ctx.document = {
    getElementById: byId,
    querySelector() { return el("q"); },
    querySelectorAll() { return []; },
    addEventListener() {},
    createElement: () => el("el"),
    head,
    body,
    documentElement: el("html"),
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { timeout: 4000 });
  return { board: ctx.__board, byId };
}

const ORDERS = [{
  ymd: "2026-11-28",
  flights: [
    { flight: "CX316", dir: "D", time: "08:55", info: "1A" },
    { flight: "CX830", dir: "D", time: "09:30", info: "1A" },
    { flight: "CX694", dir: "A", time: "08:44", info: "AKE47428CX" },
  ],
}];

function row(flight, dir, ymd) {
  return {
    flight, dir, ymd, schedYmd: ymd, date: ymd, al: "CX", t: "J",
    std: "08:55", etd: "", atd: "", st: "1A", status: "", type: "333",
    route: "TPE", ha: "", src: "HKIA", reg: "",
  };
}

function flightCells(html) {
  return [...String(html || "").matchAll(/class="flight">([^<]*)</g)].map((m) => m[1]);
}

function sectionCount(text) {
  const m = String(text || "").match(/（(\d+)）/);
  return m ? Number(m[1]) : null;
}

function showOrders(board, dir, rows) {
  board.applyServerOrders(JSON.parse(JSON.stringify(ORDERS)));
  board.state.myOrderOn = true;
  board.state.dir = dir;
  board.state.date = "2026-11-28";
  board.state.kind = "pax";
  board.state.al = "all";
  board.state.q = "";
  board.setRows(rows);
  board.render();
}

test("departure MyOrder rows tagged D show under 離港 and the section count matches", () => {
  const { board, byId } = loadBoard();
  showOrders(board, "dep", [
    row("CX316", "D", "2026-11-28"),
    row("CX830", "D", "2026-11-28"),
    row("CX694", "A", "2026-11-28"),
  ]);
  const count = board.visibleMyOrderCount();
  const depFlights = flightCells(byId("box-dep").innerHTML);
  const depCount = sectionCount(byId("c-dep").textContent);
  assert.ok(count > 0, "MyOrder count is above zero while D items exist");
  assert.deepEqual(depFlights, ["CX316", "CX830"]);
  assert.equal(depCount, depFlights.length);
  assert.equal(byId("box-dep").innerHTML.includes("呢個篩選暫時無航班"), false);
  assert.equal(depFlights.includes("CX694"), false);
});

test("arrival MyOrder rows tagged A show under 入口 and the section count matches", () => {
  const { board, byId } = loadBoard();
  showOrders(board, "arr", [
    row("CX316", "D", "2026-11-28"),
    row("CX830", "D", "2026-11-28"),
    row("CX694", "A", "2026-11-28"),
  ]);
  const arrFlights = flightCells(byId("box-arr").innerHTML);
  const arrCount = sectionCount(byId("c-arr").textContent);
  assert.deepEqual(arrFlights, ["CX694"]);
  assert.equal(arrCount, arrFlights.length);
  assert.equal(arrFlights.includes("CX316"), false);
  assert.equal(arrFlights.includes("CX830"), false);
});

test("離港 still lists D rows when MyOrder view is off and the section count matches", () => {
  const { board, byId } = loadBoard();
  board.applyServerOrders(JSON.parse(JSON.stringify(ORDERS)));
  board.state.myOrderOn = false;
  board.state.dir = "dep";
  board.state.date = "2026-11-28";
  board.state.kind = "pax";
  board.state.al = "all";
  board.state.q = "";
  board.setRows([
    row("CX316", "D", "2026-11-28"),
    row("CX830", "D", "2026-11-28"),
    row("CX694", "A", "2026-11-28"),
  ]);
  board.render();
  const depFlights = flightCells(byId("box-dep").innerHTML);
  assert.ok(board.visibleMyOrderCount() > 0);
  assert.deepEqual(depFlights, ["CX316", "CX830"]);
  assert.equal(sectionCount(byId("c-dep").textContent), depFlights.length);
  assert.equal(byId("box-dep").innerHTML.includes("呢個篩選暫時無航班"), false);
  assert.equal(byId("sec-dep").style.display, "");
});

test("board rows already tagged dep and arr stay in those sections", () => {
  const { board, byId } = loadBoard();
  showOrders(board, "dep", [
    row("CX316", "dep", "2026-11-28"),
    row("CX830", "dep", "2026-11-28"),
    row("CX694", "arr", "2026-11-28"),
  ]);
  assert.deepEqual(flightCells(byId("box-dep").innerHTML), ["CX316", "CX830"]);
  showOrders(board, "arr", [
    row("CX316", "dep", "2026-11-28"),
    row("CX830", "dep", "2026-11-28"),
    row("CX694", "arr", "2026-11-28"),
  ]);
  assert.deepEqual(flightCells(byId("box-arr").innerHTML), ["CX694"]);
});
