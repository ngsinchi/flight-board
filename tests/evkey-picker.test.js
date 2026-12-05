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

function rule(selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}");
  const m = css.match(re);
  assert.ok(m, "missing css rule " + selector);
  return m[1];
}

test("native MyEV/MyKey controls are not clipped and do not paint a tap disc", () => {
  const row = rule("#row-evkey");
  assert.match(row, /overflow:\s*visible/);
  assert.doesNotMatch(row, /overflow:\s*hidden/);
  assert.match(row, /-webkit-tap-highlight-color:\s*rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/);
  assert.match(rule("#row-evkey .picker"), /overflow:\s*visible/);
  const select = rule("#row-evkey .picker select");
  assert.match(select, /font-size:\s*16px/);
  assert.match(select, /opacity:\s*0/);
  assert.match(select, /-webkit-tap-highlight-color:\s*rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/);
  assert.match(select, /touch-action:\s*manipulation/);
  assert.match(css, /#row-evkey #btn-confirm,\s*#row-evkey \.picker,\s*#row-evkey input\[type="search"\]\s*\{\s*min-height:\s*44px/);
  assert.match(rule("#row-evkey #btn-confirm"), /-webkit-tap-highlight-color:\s*rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/);
  assert.match(css, /#row-evkey #btn-confirm:active\s*,\s*#row-evkey #btn-confirm\.is-pressed\s*\{[^}]*filter:\s*none/);
  assert.doesNotMatch(css, /evkey-open/);
  assert.doesNotMatch(js, /evkey-open/);
});

test("MyEV/MyKey selection does not render the board or stop the gesture", () => {
  const open = extractFunction(js, "setEvKeyPickerOpen");
  assert.doesNotMatch(open, /syncDangerOverlayMask/);
  assert.doesNotMatch(open, /classList/);
  assert.match(open, /syncPickerDangerButtons\(\)/);
  assert.match(open, /lastTapAt = Date\.now\(\)/);
  assert.match(open, /armEscortGuard\(ESCORT_GUARD_AFTER_UP_MS\)/);

  const mask = extractFunction(js, "syncDangerOverlayMask");
  assert.match(mask, /isAirlinePickerOpen\(\)/);
  assert.doesNotMatch(mask, /isDangerOverlayOpen|isEvKeyPickerOpen/);

  const guard = extractFunction(js, "bindEvKeyPickerGuard");
  assert.doesNotMatch(guard, /stopPropagation/);
  assert.doesNotMatch(guard, /\brender\(/);
  assert.doesNotMatch(guard, /innerHTML/);
  assert.match(guard, /addEventListener\("pointerdown", open\)/);
  assert.match(guard, /addEventListener\("focus", open\)/);
  assert.match(guard, /addEventListener\("change"/);
  assert.match(guard, /evkeyReady\(\)/);
  assert.match(guard, /setEvKeyPickerOpen\(false\)/);
  assert.match(guard, /addEventListener\("blur", closeIfNone\)/);

  const face = extractFunction(js, "evkeyFace");
  assert.doesNotMatch(face, /btn\.innerHTML/);
  assert.doesNotMatch(face, /btn\.className\s*=/);

  const confirm = extractFunction(js, "confirmEvKey");
  assert.doesNotMatch(confirm, /\brender\(/);
  assert.doesNotMatch(confirm, /scheduleRender\(/);

  const press = extractFunction(js, "bindActivate");
  assert.match(press, /addEventListener\("pointerleave", clearPressed\)/);
  assert.match(press, /addEventListener\("blur", clearPressed\)/);

  assert.match(js, /if \(evRow && t && evRow\.contains && evRow\.contains\(t\)\) return;/);
});

function bootPicker() {
  const ids = Object.create(null);
  function makeClassList() {
    const set = new Set();
    return {
      add(...names) { names.forEach(n => { if (n) set.add(n); }); },
      remove(...names) { names.forEach(n => set.delete(n)); },
      toggle(name, force) {
        const on = force === undefined ? !set.has(name) : !!force;
        if (on) set.add(name); else set.delete(name);
        return on;
      },
      contains(name) { return set.has(name); }
    };
  }
  function createEl(tag) {
    const node = {
      tag,
      id: "",
      hidden: false,
      disabled: false,
      value: "",
      selectedIndex: -1,
      dataset: {},
      attributes: {},
      listeners: {},
      children: [],
      parent: null,
      textContent: "",
      classList: null
    };
    node.classList = makeClassList();
    Object.defineProperty(node, "className", {
      get() { return node._className || ""; },
      set(v) {
        node._className = String(v || "");
        const next = new Set(node._className.split(/\s+/).filter(Boolean));
        ["picker-btn", "picker-lab", "picker-val", "is-empty"].forEach(name => {
          if (next.has(name)) node.classList.add(name);
          else node.classList.remove(name);
        });
      }
    });
    node.setAttribute = (k, v) => { node.attributes[k] = String(v); };
    node.removeAttribute = k => { delete node.attributes[k]; };
    node.getAttribute = k => (k in node.attributes ? node.attributes[k] : null);
    node.addEventListener = (type, fn) => {
      (node.listeners[type] || (node.listeners[type] = [])).push(fn);
    };
    node.dispatch = type => {
      const ev = { type, target: node, button: 0 };
      (node.listeners[type] || []).forEach(fn => fn(ev));
      return ev;
    };
    node.appendChild = child => {
      if (child.parent && child.remove) child.remove();
      child.parent = node;
      node.children.push(child);
      return child;
    };
    node.remove = () => {
      if (!node.parent) return;
      node.parent.children = node.parent.children.filter(c => c !== node);
      node.parent = null;
    };
    node.querySelector = sel => {
      const cls = sel.charAt(0) === "." ? sel.slice(1) : sel;
      const walk = n => {
        for (const c of n.children) {
          if (c.classList.contains(cls)) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(node);
    };
    node.focus = () => {
      sandbox.document.activeElement = node;
      node.dispatch("focus");
    };
    node.blur = () => {
      if (sandbox.document.activeElement === node) sandbox.document.activeElement = sandbox.document.body;
      node.dispatch("blur");
    };
    return node;
  }
  function register(id, tag, extra) {
    const node = createEl(tag || "div");
    node.id = id;
    if (extra) Object.assign(node, extra);
    ids[id] = node;
    return node;
  }

  const sandbox = {
    Date,
    Set,
    String,
    document: {
      activeElement: null,
      body: null,
      getElementById(id) { return ids[id] || null; },
      createElement(tag) { return createEl(tag); }
    }
  };
  sandbox.document.body = createEl("body");
  sandbox.document.activeElement = sandbox.document.body;

  const mask = register("al-picker-mask", "div", { hidden: true });
  const fal = register("f-al", "div", { hidden: true });
  register("btn-al", "button");
  const clearOrder = register("btn-clear-myorder", "button");
  const clearPicks = register("btn-clear-picks", "button");
  const saveOrder = register("btn-save-myorder", "button");
  const myev = register("myev", "select", { selectedIndex: -1, value: "" });
  const mykey = register("mykey", "select", { selectedIndex: -1, value: "" });
  const myevBtn = register("myev-btn", "span");
  const mykeyBtn = register("mykey-btn", "span");
  myevBtn.classList.add("picker-btn", "is-empty");
  mykeyBtn.classList.add("picker-btn", "is-empty");
  const evLab = sandbox.document.createElement("span");
  evLab.className = "picker-lab";
  evLab.classList.add("picker-lab");
  evLab.textContent = "MyEV";
  myevBtn.appendChild(evLab);
  const keyLab = sandbox.document.createElement("span");
  keyLab.className = "picker-lab";
  keyLab.classList.add("picker-lab");
  keyLab.textContent = "MyKey";
  mykeyBtn.appendChild(keyLab);
  const confirmBtn = register("btn-confirm", "button", { disabled: true });

  const names = [
    "armEscortGuard",
    "isAirlinePickerOpen",
    "isEvKeyPickerOpen",
    "isDangerOverlayOpen",
    "syncDangerOverlayMask",
    "syncPickerDangerButtons",
    "setAirlinePickerOpen",
    "setEvKeyPickerOpen",
    "closeDangerOverlays",
    "evkeyValue",
    "evkeyFace",
    "evkeyReady",
    "evKeySelectFocused",
    "bindEvKeyPickerGuard"
  ];
  const src = [
    "var evKeyPickerOpen = false;",
    "var escortGuardUntil = 0;",
    "var lastTapAt = 0;",
    "const escortActivePointers = new Set();",
    "const escortGuardPointerIds = new Set();",
    "const ESCORT_GUARD_AFTER_UP_MS = 450;",
    ...names.map(n => extractFunction(js, n))
  ].join("\n");
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  sandbox.bindEvKeyPickerGuard("myev");
  sandbox.bindEvKeyPickerGuard("mykey");
  return {
    sandbox, mask, fal, myev, mykey, myevBtn, mykeyBtn, confirmBtn,
    clearOrder, clearPicks, saveOrder, evLab, keyLab
  };
}

test("opening MyEV or MyKey does not dim the board and a pick updates in place", () => {
  const ui = bootPicker();
  const { sandbox, mask, myev, mykey, myevBtn, mykeyBtn, confirmBtn, clearOrder, evLab } = ui;
  const guardBefore = sandbox.escortGuardUntil;

  myev.dispatch("pointerdown");
  assert.equal(sandbox.isEvKeyPickerOpen(), true);
  assert.equal(mask.hidden, true, "native select must not show the dim mask");
  assert.equal(mask.getAttribute("aria-hidden"), null);
  assert.equal(clearOrder.disabled, true, "danger buttons stay locked without a mask");
  assert.ok(sandbox.lastTapAt > 0);
  assert.equal(sandbox.escortGuardUntil, guardBefore, "opening must not arm the delayed-click guard");

  mykey.focus();
  myev.blur();
  assert.equal(sandbox.document.activeElement, mykey);
  assert.equal(sandbox.isEvKeyPickerOpen(), true, "moving from MyEV to MyKey keeps the lock");
  assert.equal(mask.hidden, true);

  myev.selectedIndex = 0;
  myev.value = "988";
  myev.dispatch("change");
  assert.equal(sandbox.isEvKeyPickerOpen(), true, "a change after focus moved must not drop the other picker");
  assert.equal(mask.hidden, true);
  mykey.blur();
  assert.equal(sandbox.isEvKeyPickerOpen(), false);
  assert.equal(mask.hidden, true);
  assert.ok(sandbox.escortGuardUntil > guardBefore);

  myev.focus();
  myev.dispatch("change");
  assert.equal(myevBtn.querySelector(".picker-lab"), evLab, "pick must not rebuild the label node");
  assert.equal(evLab.textContent, "MyEV");
  assert.equal(myevBtn.querySelector(".picker-val").textContent, "988");
  assert.equal(myevBtn.classList.contains("is-empty"), false);
  assert.equal(sandbox.isEvKeyPickerOpen(), false);
  assert.equal(mask.hidden, true);
  assert.ok(sandbox.escortGuardUntil > guardBefore);
  assert.equal(confirmBtn.disabled, true, "MyKey is still empty");

  mykey.selectedIndex = 0;
  mykey.value = "3";
  mykey.dispatch("change");
  assert.equal(mykeyBtn.querySelector(".picker-val").textContent, "3");
  assert.equal(confirmBtn.disabled, false);
  assert.equal(mask.hidden, true);
  assert.equal(clearOrder.disabled, false);

  myev.selectedIndex = -1;
  myev.value = "";
  sandbox.evkeyReady();
  assert.equal(myevBtn.querySelector(".picker-val"), null);
  assert.equal(myevBtn.classList.contains("is-empty"), true);
  assert.equal(myevBtn.classList.contains("picker-btn"), true);
  assert.equal(confirmBtn.disabled, true);
});

test("airline dim mask stays independent of MyEV/MyKey", () => {
  const { sandbox, mask, fal, clearPicks } = bootPicker();
  sandbox.setAirlinePickerOpen(true);
  assert.equal(fal.hidden, false);
  assert.equal(mask.hidden, false);
  assert.equal(mask.getAttribute("aria-hidden"), "false");
  assert.equal(clearPicks.disabled, true);

  sandbox.setEvKeyPickerOpen(true);
  assert.equal(mask.hidden, false, "airline mask stays while a select is also focused");
  sandbox.setEvKeyPickerOpen(false);
  assert.equal(mask.hidden, false, "closing MyEV must not drop the airline mask");

  sandbox.setAirlinePickerOpen(false);
  assert.equal(mask.hidden, true);
  assert.equal(mask.getAttribute("aria-hidden"), "true");
  assert.equal(clearPicks.disabled, false);

  sandbox.setEvKeyPickerOpen(true);
  sandbox.closeDangerOverlays();
  assert.equal(sandbox.isEvKeyPickerOpen(), false);
  assert.equal(mask.hidden, true);
});
