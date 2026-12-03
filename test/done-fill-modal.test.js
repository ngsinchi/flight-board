const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function styleBlock() {
  const a = html.indexOf("<style>");
  const b = html.indexOf("</style>");
  return html.slice(a + 7, b);
}

function inlineScript() {
  const m = html.match(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/i);
  return m ? m[1] : "";
}

function extractFunction(src, name) {
  const start = src.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing function " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed function " + name);
}

const js = inlineScript();
const css = styleBlock();

test("board rev is identifiable as 144", () => {
  assert.match(html, /<!-- board-rev 144 -->/);
  assert.match(html, /const APP_VER = "2026-12-03-board-144"/);
  assert.match(html, /board-picks\.js\?v=144/);
});

test("phone keyboard resizes the layout instead of panning a fixed mask", () => {
  assert.match(html, /name="viewport" content="[^"]*interactive-widget=resizes-content/);
  assert.match(css, /html\s*\{[^}]*overflow-x:\s*clip/);
  assert.match(css, /body\s*\{[^}]*overflow-x:\s*clip/);
  assert.match(css, /\.table-wrap\s*\{[^}]*contain:\s*inline-size/);
  assert.match(css, /\.table-wrap\s*\{[^}]*max-width:\s*100%/);
  assert.match(css, /#modal-mask\.open\s*\{[^}]*overflow-x:\s*clip/);
});

test("fill-modal actions share the row and inputs stay at 16px", () => {
  assert.match(css, /\.auth-card > button\[type="submit"\]\s*\{[^}]*width:\s*100%/);
  assert.doesNotMatch(css, /\.auth-card button\[type="submit"\]\s*\{[^}]*width:\s*100%/);
  assert.match(css, /\.auth-actions\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.auth-actions\s*\{[^}]*max-width:\s*100%/);
  assert.match(css, /\.auth-actions button\s*\{[^}]*flex:\s*1 1 0/);
  assert.match(css, /\.auth-actions button\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.auth-actions button\s*\{[^}]*width:\s*auto/);
  assert.match(css, /#done-reg-card \.reg-row input\s*\{[^}]*font-size:\s*16px/);
  assert.match(css, /\.auth-card input\[type="text"\][\s\S]*?font-size:\s*16px/);
  assert.match(html, /id="done-reg-card"/);
  assert.match(html, /id="done-reg-cancel"/);
  assert.match(html, /確認發出/);
  assert.match(html, /補填機身編號/);
});

test("Hong Kong clock formatters are not rebuilt on every row", () => {
  for (const name of ["hkNow", "hkYmd", "hkYmdAt", "hkYmdOf", "fmtHk"]) {
    assert.doesNotMatch(extractFunction(js, name), /new Intl\.DateTimeFormat/, name);
  }
  assert.match(js, /const HK_PARTS_FMT = new Intl\.DateTimeFormat/);
  assert.match(js, /const HK_YMD_FMT = new Intl\.DateTimeFormat/);
  const has = extractFunction(js, "hasMyOrderData");
  const cacheAt = has.indexOf("hasMyOrderDataCache.sig === sig");
  const loopAt = has.indexOf("for (const k of myOrder)");
  assert.ok(cacheAt >= 0 && loopAt > cacheAt, "order scan must follow the cache check");
});

test("a row Done with a missing registration opens the fill card before any board scan or send", () => {
  const click = extractFunction(js, "onRowEscortClick");
  const lookup = extractFunction(js, "rowForEscortKey");
  assert.ok(lookup.indexOf("rowByKey") < lookup.indexOf("listedViewRows"));
  assert.match(click, /rowForEscortKey\(key\)/);
  assert.doesNotMatch(click, /listedViewRows\(\)/);

  const act = extractFunction(js, "onEscortAction");
  const rowAt = act.indexOf("if (isRow)");
  const fillAt = act.indexOf("maybeFillThenSend(action, dir, flights)");
  const scanAt = act.indexOf("reconcileSelection()");
  const sendAt = act.indexOf("submitEscortSend(action, flights)");
  assert.ok(rowAt >= 0 && fillAt > rowAt && scanAt > fillAt, "fill check must run before the board scan");
  assert.match(act.slice(rowAt, scanAt), /if \(!maybeFillThenSend\(action, dir, flights\)\) return;/);
  assert.ok(sendAt > fillAt);

  const open = extractFunction(js, "openEscortFillModal");
  assert.match(open, /focusFillInputSoon\(list\)/);
  assert.doesNotMatch(open, /\.focus\(/);
  const focus = extractFunction(js, "focusFillInputSoon");
  assert.match(focus, /preventScroll:\s*true/);
  assert.match(focus, /requestAnimationFrame/);

  const send = extractFunction(js, "submitEscortSend");
  const beforeFetch = send.slice(0, send.indexOf("await authFetch"));
  assert.match(beforeFetch, /showDoneToast\("正在覆去 Escort…"\)/);
  assert.match(beforeFetch, /scheduleRender\(\)/);
  assert.doesNotMatch(beforeFetch, /render\(\)/);
  const toastAt = beforeFetch.indexOf("正在覆去 Escort");
  const renderAt = beforeFetch.indexOf("scheduleRender()");
  assert.ok(toastAt >= 0 && renderAt > toastAt);
  assert.doesNotMatch(send, /\brender\(\)/);
});

test("typing two registration letters does not rewrite an already clean value", () => {
  const src = extractFunction(js, "sanitizeFillInput") + "\n" + extractFunction(js, "bindFillInput");
  const sandbox = { String, Math };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  assert.equal(sandbox.sanitizeFillInput("id", "reg"), "ID");
  assert.equal(sandbox.sanitizeFillInput("i1d!", "reg"), "ID");
  assert.equal(sandbox.sanitizeFillInput("abc", "reg"), "AB");
  assert.equal(sandbox.sanitizeFillInput("12a34", "stand"), "123");
  assert.equal(sandbox.sanitizeFillInput("S45", "stand"), "45");

  const writes = [];
  const inp = {
    value: "A",
    selectionStart: 1,
    setSelectionRange() { writes.push("range"); },
    addEventListener(type, fn) { this["on" + type] = fn; }
  };
  sandbox.bindFillInput(inp, "reg");
  inp.value = "AB";
  inp.oninput();
  assert.equal(inp.value, "AB");
  assert.deepEqual(writes, []);
  inp.value = "ab3";
  inp.oninput();
  assert.equal(inp.value, "AB");
  assert.equal(writes.length, 1);
});
