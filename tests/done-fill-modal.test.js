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

test("board rev is identifiable as 150", () => {
  assert.match(html, /<!-- board-rev 156 -->/);
  assert.match(html, /const APP_VER = "2026-12-05-board-156"/);
  assert.match(html, /board-picks\.js\?v=154/);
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

function makeEl(tag) {
  const node = {
    tagName: String(tag || "div").toUpperCase(),
    id: "",
    hidden: false,
    disabled: false,
    textContent: "",
    value: "",
    style: {},
    dataset: {},
    children: [],
    attributes: {},
    listeners: {},
    parentNode: null,
    selectedIndex: -1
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
  Object.defineProperty(node, "className", {
    get() { return [...classes].join(" "); },
    set(v) {
      classes.clear();
      String(v || "").split(/\s+/).forEach(n => { if (n) classes.add(n); });
    }
  });
  node.setAttribute = (k, v) => {
    node.attributes[k] = String(v);
    if (k === "id") node.id = String(v);
    if (k === "class") node.className = String(v);
    if (k === "value") node.value = String(v);
    if (String(k).startsWith("data-")) node.dataset[String(k).slice(5)] = String(v);
  };
  node.getAttribute = k => (k in node.attributes ? node.attributes[k] : null);
  node.removeAttribute = k => { delete node.attributes[k]; };
  node.hasAttribute = k => k in node.attributes;
  node.addEventListener = (type, fn) => {
    (node.listeners[type] || (node.listeners[type] = [])).push(fn);
  };
  node.removeEventListener = () => {};
  node.appendChild = child => {
    if (child.parentNode && child.parentNode.children) {
      child.parentNode.children = child.parentNode.children.filter(c => c !== child);
    }
    child.parentNode = node;
    node.children.push(child);
    return child;
  };
  node.remove = () => {
    if (!node.parentNode) return;
    node.parentNode.children = node.parentNode.children.filter(c => c !== node);
    node.parentNode = null;
  };
  node.contains = other => {
    if (other === node) return true;
    return node.children.some(c => c.contains && c.contains(other));
  };
  node.focus = () => {};
  node.blur = () => {};
  node.setSelectionRange = () => {};
  node.querySelectorAll = sel => queryAllFrom(node.children || [], sel);
  node.querySelector = sel => node.querySelectorAll(sel)[0] || null;
  Object.defineProperty(node, "innerHTML", {
    get() { return node._html || ""; },
    set(v) {
      node._html = String(v || "");
      node.children = [];
      parseNodes(node._html).forEach(c => node.appendChild(c));
    }
  });
  return node;
}

function parseNodes(html) {
  const nodes = [];
  let i = 0;
  const s = String(html || "");
  while (i < s.length) {
    if (s[i] !== "<") {
      const next = s.indexOf("<", i);
      const text = s.slice(i, next === -1 ? s.length : next);
      if (text.trim()) {
        const t = makeEl("#text");
        t.textContent = text;
        nodes.push(t);
      }
      i = next === -1 ? s.length : next;
      continue;
    }
    const close = s.indexOf(">", i);
    if (close < 0) break;
    const raw = s.slice(i + 1, close).trim();
    if (raw.startsWith("/")) { i = close + 1; continue; }
    const tag = (raw.match(/^([a-zA-Z0-9]+)/) || ["", "div"])[1].toLowerCase();
    const el = makeEl(tag);
    const attrStr = raw.replace(/^[a-zA-Z0-9]+/, "").replace(/\/\s*$/, "");
    const attrRe = /([:@a-zA-Z0-9-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
    let m;
    while ((m = attrRe.exec(attrStr))) {
      el.setAttribute(m[1], m[2] ?? m[3] ?? m[4] ?? "");
    }
    i = close + 1;
    const selfClose = /\/$/.test(raw) || /^(input|br|img|meta|link|hr)$/.test(tag);
    if (!selfClose) {
      const end = s.toLowerCase().indexOf("</" + tag + ">", i);
      const inner = end < 0 ? "" : s.slice(i, end);
      i = end < 0 ? s.length : end + tag.length + 3;
      parseNodes(inner).forEach(c => el.appendChild(c));
    }
    nodes.push(el);
  }
  return nodes;
}

function descendants(el) {
  const out = [];
  (el.children || []).forEach(c => {
    out.push(c);
    descendants(c).forEach(d => out.push(d));
  });
  return out;
}
function matchesSel(el, part) {
  if (!el || !part) return false;
  if (part.charAt(0) === "#") return el.id === part.slice(1);
  if (part.charAt(0) === ".") return !!(el.classList && el.classList.contains(part.slice(1)));
  if (part.charAt(0) === "[") return false;
  return String(el.tagName || "").toLowerCase() === part.toLowerCase();
}
function queryAllFrom(roots, sel) {
  const parts = String(sel || "").trim().split(/\s+/).filter(Boolean);
  let cur = roots;
  parts.forEach((part, idx) => {
    const next = [];
    cur.forEach(n => {
      const pool = idx === 0 ? [n].concat(descendants(n)) : descendants(n);
      pool.forEach(d => {
        if (matchesSel(d, part) && next.indexOf(d) < 0) next.push(d);
      });
    });
    cur = next;
  });
  return cur;
}
function dispatch(el, type) {
  const event = {
    type: type,
    target: el,
    currentTarget: el,
    button: 0,
    bubbles: true,
    _stop: false,
    preventDefault() {},
    stopPropagation() { this._stop = true; }
  };
  let node = el;
  while (node) {
    event.currentTarget = node;
    (node.listeners && node.listeners[type] || []).forEach(fn => fn(event));
    if (event._stop) break;
    node = node.parentNode;
  }
  return event;
}

function bootFillBoard() {
  const store = new Map();
  const ids = Object.create(null);
  const posts = [];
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
    head: null,
    body: null,
    documentElement: null,
    activeElement: null,
    cookie: "",
    getElementById: byId,
    createElement: makeEl,
    addEventListener() {},
    removeEventListener() {},
    querySelector(sel) { return document.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) { return queryAllFrom(Object.values(ids), sel); }
  };
  document.head = makeEl("head");
  document.body = makeEl("body");
  document.documentElement = makeEl("html");
  document.activeElement = document.body;
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame(fn) { return setTimeout(fn, 16); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    URL, Blob, Intl, Date, Map, Set, Promise, JSON, Math, Number, String, Array, Object, RegExp, Error,
    parseInt, parseFloat, isNaN,
    document,
    location: {
      hostname: "hkg-flight-board-55m.pages.dev",
      protocol: "https:",
      href: "https://hkg-flight-board-55m.pages.dev/",
      origin: "https://hkg-flight-board-55m.pages.dev",
      search: "", hash: "", pathname: "/", replace() {}
    },
    localStorage: {
      getItem(k) { return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { store.set(k, String(v)); },
      removeItem(k) { store.delete(k); }
    },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    fetch: async (url, opts) => {
      posts.push({ url: String(url), method: (opts && opts.method) || "GET" });
      return { ok: false, status: 401, json: async () => ({}) };
    },
    posts,
    addEventListener() {},
    removeEventListener() {},
    navigator: { userAgent: "test" },
    clockMs: Date.parse("2026-12-03T19:28:00+08:00")
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.boardClock = function () { return new Date(sandbox.clockMs); };
  vm.createContext(sandbox);
  const src = inlineScript() + `
    globalThis.__fill = {
      openMissing(flight) {
        posts.length = 0;
        const opened = maybeFillThenSend("done", "dep", [{ flight: flight, dir: "dep", ymd: "2026-12-03", reg: "" }]);
        return opened;
      },
      mask: () => document.getElementById("modal-mask"),
      card: () => document.getElementById("done-reg-card"),
      err: () => document.getElementById("done-reg-err").textContent,
      inputs: () => document.querySelectorAll("#done-reg-list .done-reg-input"),
      posts: () => posts.slice()
    };
  `;
  // posts is not in the script scope. Track via sandbox.posts from fetch.
  vm.runInContext(src.replace("posts.length = 0;", "").replace("posts: () => posts.slice()", "posts: () => []"), sandbox);
  return { sandbox, dispatch, ids };
}

test("Android fill modal stays open for the Done tap's leftover click and an empty confirm does not send", () => {
  const { sandbox, dispatch } = bootFillBoard();
  const api = sandbox.__fill;
  assert.equal(api.openMissing("CX663"), false);
  const mask = api.mask();
  const card = api.card();
  assert.equal(card.hidden, false);
  assert.equal(mask.hidden, false);
  assert.equal(mask.classList.contains("open"), true);
  const inputs = api.inputs();
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].getAttribute("enterkeyhint"), "done");
  assert.equal(sandbox.posts.filter(p => p.method === "POST").length, 0, "opening the fill card must not POST; boot may GET /api/app-ver to warm login");

  dispatch(mask, "click");
  assert.equal(card.hidden, false, "leftover click must not close the fill modal");
  assert.equal(sandbox.posts.filter(p => p.method === "POST").length, 0);

  dispatch(mask, "pointerdown");
  dispatch(mask, "pointerup");
  assert.equal(card.hidden, true, "a later press on the mask cancels");
  assert.equal(mask.hidden, true);
  assert.equal(sandbox.posts.filter(p => p.method === "POST").length, 0);

  assert.equal(api.openMissing("CX663"), false);
  assert.equal(api.card().hidden, false);
  const cancel = sandbox.document.getElementById("done-reg-cancel");
  dispatch(cancel, "pointerup");
  assert.equal(api.card().hidden, true);
  assert.equal(sandbox.posts.filter(p => p.method === "POST").length, 0);

  assert.equal(api.openMissing("CX663"), false);
  dispatch(api.card(), "submit");
  assert.equal(api.card().hidden, false);
  assert.equal(api.err(), "CX663 要填兩個英文字。");
  assert.equal(sandbox.posts.filter(p => String(p.url).indexOf("/api/done") >= 0).length, 0);
});


test("AC/REG fill input requests an English uppercase Latin keyboard on iPhone Safari and Android Chrome", () => {
  const open = extractFunction(js, "openEscortFillModal");
  assert.doesNotMatch(open, /userAgent|iPhone|iOS|Android|safari|chrome/i, "must not use a one-OS keyboard hack");
  assert.match(open, /langAttr = isStand \? "" : ' lang="en"'/);
  assert.match(open, /cap = isStand \? "off" : "characters"/);
  assert.match(open, /mode = isStand \? "numeric" : "text"/);
  assert.match(open, /inputmode="\$\{mode\}"\$\{langAttr\}/);
  assert.match(open, /autocomplete="off"/);
  assert.match(open, /autocorrect="off"/);
  assert.match(open, /autocapitalize="\$\{cap\}"/);
  assert.match(open, /spellcheck="false"/);
  assert.match(open, /enterkeyhint="done"/);
  assert.doesNotMatch(open, /ime-mode|inputmode="email"|inputmode="url"|inputmode="latin"/);

  const { sandbox } = bootFillBoard();
  assert.equal(sandbox.__fill.openMissing("CX663"), false);
  const inputs = sandbox.__fill.inputs();
  assert.equal(inputs.length, 1);
  const inp = inputs[0];
  assert.equal(inp.getAttribute("type"), "text");
  assert.equal(inp.getAttribute("maxlength"), "2");
  assert.equal(inp.getAttribute("inputmode"), "text", "text is the Latin-letter keyboard both iPhone Safari and Android Chrome honor");
  assert.equal(inp.getAttribute("lang"), "en", "lang=en overrides page lang=zh-Hant so both OSes open an English keyboard");
  assert.equal(inp.getAttribute("autocomplete"), "off");
  assert.equal(inp.getAttribute("autocorrect"), "off");
  assert.equal(inp.getAttribute("autocapitalize"), "characters", "characters requests the uppercase Latin keyboard both OSes honor");
  assert.equal(inp.getAttribute("spellcheck"), "false");
  assert.equal(inp.getAttribute("enterkeyhint"), "done");
  assert.equal(inp.hasAttribute("pattern"), false);
});

test("departure Done with an empty registration is rejected by the server", async () => {
  const { onRequestPost } = await import("../functions/api/done.js");
  const session = {
    token: "tok",
    staff_id: "1000431",
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    last_active_at: new Date().toISOString(),
    is_admin: 0
  };
  const inserts = [];
  function prepare(sql) {
    const stmt = {
      bind() {
        return {
          async first() { return /FROM sessions/i.test(sql) ? session : null; },
          async all() { return { results: [] }; },
          async run() {
            if (/INSERT INTO escort_done_jobs/i.test(sql)) inserts.push(sql);
            return { meta: { changes: 1 } };
          }
        };
      }
    };
    stmt.run = () => stmt.bind().run();
    return stmt;
  }
  const res = await onRequestPost({
    env: { DB: { prepare, batch: async () => {} } },
    request: new Request("https://hkg-flight-board-55m.pages.dev/api/done", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cookie": "hkg_fb_session=tok" },
      body: JSON.stringify({
        action: "done",
        flights: [{ flight: "CX663", dir: "dep", ymd: "2026-12-03", reg: "" }]
      })
    })
  });
  const data = await res.json();
  assert.equal(res.status, 400);
  assert.match(data.error, /機身編號/);
  assert.equal(inserts.length, 0);
});
