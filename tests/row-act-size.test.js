const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function styleBlock() {
  const a = html.indexOf("<style>");
  const b = html.indexOf("</style>");
  return html.slice(a + 7, b);
}

function rulesFor(css, selector) {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "g");
  const out = [];
  let m;
  while ((m = re.exec(css))) out.push(m[1]);
  return out;
}

function parseDecls(block) {
  const o = {};
  String(block || "").split(";").forEach(part => {
    const i = part.indexOf(":");
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) o[k] = v;
  });
  return o;
}

function merged(css, selector) {
  return rulesFor(css, selector).reduce((acc, block) => Object.assign(acc, parseDecls(block)), {});
}

function pxOrEm(v) {
  const s = String(v || "");
  const m = s.match(/^([\d.]+)(px|em)$/);
  return m ? { n: Number(m[1]), u: m[2] } : null;
}

function notSmaller(actual, baseline, label) {
  if (actual === undefined && baseline === undefined) return;
  if (actual === baseline) return;
  const a = pxOrEm(actual);
  const b = pxOrEm(baseline);
  if (a && b && a.u === b.u) {
    assert.ok(a.n >= b.n, label + " " + actual + " must not be smaller than " + baseline);
    return;
  }
  assert.equal(actual, baseline, label);
}

test("departure GO/DONE chips are the same declared size as arrival SBY/GO VCC/SIGNED/NO SUP", () => {
  const css = styleBlock();
  const sharedSel = ".next-pill, button.row-act";
  const sharedRules = rulesFor(css, sharedSel);
  assert.ok(sharedRules.length >= 1, "shared .next-pill, button.row-act rule missing");
  const shared = merged(css, sharedSel);
  const span = Object.assign({}, shared, merged(css, "span.next-pill"));
  const btn = Object.assign({}, shared, merged(css, "button.row-act"));

  assert.equal(shared["font-size"], "11px");
  assert.equal(shared["padding"], "6px 8px");
  assert.equal(shared["min-height"], "36px");
  assert.equal(shared["min-width"], "4em");
  assert.equal(shared["line-height"], "1.15");
  assert.equal(shared["border-radius"], "999px");
  assert.equal(shared["font-weight"], "800");

  for (const key of ["font-size", "padding", "min-height", "min-width", "line-height", "border-radius", "font-weight"]) {
    notSmaller(span[key], shared[key], "span.next-pill " + key);
    notSmaller(btn[key], shared[key], "button.row-act " + key);
    assert.equal(span[key], btn[key], "departure span.next-pill " + key + " must match arrival button.row-act");
  }

  const spanOnly = merged(css, "span.next-pill");
  assert.notEqual(spanOnly["min-height"], "28px", "span.next-pill must not shrink to 28px");
  assert.doesNotMatch(JSON.stringify(spanOnly), /padding":"4px/, "span.next-pill must not use the smaller 4px padding");
  assert.equal(spanOnly.cursor, "default");

  // Departure GO stays a non-clickable label; DONE and arrival actions stay buttons.
  const rowAct = html.slice(html.indexOf("function rowActButtonsHtml("), html.indexOf("function nextActCellHtml("));
  const nextAct = html.slice(html.indexOf("function nextActCellHtml("), html.indexOf("function primeEscortStage("));
  assert.match(rowAct, /dir === "dep" && next === "done".*btn\("done", "DONE"\)/s);
  assert.doesNotMatch(rowAct, /dir === "dep" && next === "go"/);
  assert.match(nextAct, /<span class="next-pill next-\$\{tone\}"/);
  assert.match(rowAct, /class="row-act next-pill next-\$\{tone\}"/);
  assert.match(rowAct, /btn\("sby", "SBY"\)/);
  assert.match(rowAct, /btn\("go_vcc", "GO VCC"\)/);
});
