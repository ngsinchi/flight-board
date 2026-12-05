const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function styleBlock() {
  const a = html.indexOf("<style>");
  const b = html.indexOf("</style>");
  assert.ok(a >= 0 && b > a, "missing stylesheet");
  return html.slice(a + 7, b);
}

function pickBeforeRules(css) {
  return [...css.matchAll(/th\.pick::before\s*,\s*td\.pick::before\s*\{([^}]*)\}/g)];
}

function chromeBin() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ].filter(Boolean);
  return candidates.find(bin => fs.existsSync(bin)) || "";
}

function rowHtml(key, flight, nextHtml, times) {
  return `<tr class="pax" data-key="${key}">
    <td class="pick"><input type="checkbox" class="pick-box" data-key="${key}" aria-label="選擇 ${flight}"></td>
    <td class="flight">${flight}</td>
    <td class="next-act">${nextHtml}</td>
    <td class="time">${times[0]}</td><td class="time">${times[1]}</td><td class="time">—</td><td>X9</td>
  </tr>`;
}

function pill(label, tone) {
  return `<button type="button" class="row-act next-pill next-${tone}">${label}</button>`;
}

function boardTable(rows) {
  return `<div class="table-wrap"><table>
    <thead><tr>
      <th class="pick"></th><th class="flight">航班</th><th class="next-act">下一步</th>
      <th class="time">STA</th><th class="time">ETA</th><th class="time">ATA</th><th>停機位</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

test("pick ::before stays inside the cell and the 48px target remains", () => {
  const css = styleBlock();
  const rules = pickBeforeRules(css);
  assert.ok(rules.length >= 1, "missing th.pick::before, td.pick::before");
  for (const rule of rules) {
    const body = rule[1];
    assert.doesNotMatch(body, /top\s*:\s*-/, "pick ::before top must not be negative");
    assert.doesNotMatch(body, /bottom\s*:\s*-/, "pick ::before bottom must not be negative");
    assert.doesNotMatch(body, /inset\s*:\s*-/);
    assert.match(body, /top\s*:\s*0/);
    assert.match(body, /bottom\s*:\s*0/);
  }
  assert.match(css, /th\.pick,\s*td\.pick\s*\{[^}]*min-width:\s*48px/);
  assert.match(css, /th\.pick,\s*td\.pick\s*\{[^}]*min-height:\s*48px/);
  assert.match(css, /min-height:\s*44px/);
});

test("a short pick cell is not stolen by the taller row below", () => {
  const bin = chromeBin();
  assert.ok(bin, "Chrome is required so elementFromPoint checks real geometry");
  const css = styleBlock();
  const arrival = boardTable([
    rowHtml("cx051", "CX051", `<div class="next-btns">${pill("SBY", "sby")}</div>`, ["11:00", "12:27"]),
    rowHtml("cx075", "CX075", `<div class="next-btns">${pill("SIGNED", "signed")}${pill("NO SUP", "signed")}</div>`, ["06:00", "13:14"]),
    rowHtml("cx099", "CX099", `<div class="next-btns">${pill("GO VCC", "govcc")}</div>`, ["14:00", "14:10"])
  ].join(""));
  const departure = boardTable([
    rowHtml("dep-go", "CX401", `<div class="next-btns">${pill("GO", "go")}</div>`, ["09:00", "09:05"]),
    rowHtml("dep-stack", "CX402", `<div class="next-btns">${pill("SIGNED", "signed")}${pill("NO SUP", "signed")}</div>`, ["10:00", "10:20"])
  ].join(""));
  const doc = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=390, initial-scale=1">
<style>${css}</style>
</head><body>
${arrival}
${departure}
<pre id="out"></pre>
<script>
const rows = [...document.querySelectorAll("tbody tr")].map(tr => {
  const td = tr.querySelector("td.pick");
  const rect = td.getBoundingClientRect();
  const before = getComputedStyle(td, "::before");
  const x = (rect.left + rect.right) / 2;
  const samples = [];
  const start = rect.top + 0.25;
  const end = rect.bottom - 0.25;
  for (let y = start; y <= end + 0.01; y += 1) samples.push(Math.min(y, end));
  if (!samples.length || samples[samples.length - 1] < end - 0.01) samples.push(end);
  return {
    key: tr.dataset.key,
    top: rect.top,
    bottom: rect.bottom,
    height: rect.height,
    width: rect.width,
    beforeTop: before.top,
    beforeBottom: before.bottom,
    z: getComputedStyle(td).zIndex,
    hits: samples.map(y => {
      const el = document.elementFromPoint(x, y);
      const hit = el && el.closest ? el.closest("tr") : null;
      return { y: y, key: hit ? hit.dataset.key : "" };
    })
  };
});
document.getElementById("out").textContent = JSON.stringify({
  innerWidth: innerWidth,
  rows: rows
});
</script>
</body></html>`;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pick-hit-"));
  const file = path.join(dir, "board.html");
  fs.writeFileSync(file, doc);
  let dumped = "";
  try {
    dumped = execFileSync(bin, [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--user-data-dir=" + path.join(dir, "profile"),
      "--window-size=390,844",
      "--virtual-time-budget=3000",
      "--dump-dom",
      file
    ], { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const match = dumped.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  assert.ok(match, "geometry probe did not write a result");
  const report = JSON.parse(match[1]);
  const byKey = Object.fromEntries(report.rows.map(row => [row.key, row]));

  for (const key of ["cx051", "cx075", "cx099", "dep-go", "dep-stack"]) {
    const row = byKey[key];
    assert.ok(row, "missing row " + key);
    assert.ok(row.height >= 48, key + " pick height " + row.height + " is under 48px");
    assert.ok(row.width >= 48, key + " pick width " + row.width + " is under 48px");
    assert.equal(row.beforeTop, "0px", key + " ::before top");
    assert.equal(row.beforeBottom, "0px", key + " ::before bottom");
    const stolen = row.hits.filter(hit => hit.key && hit.key !== key);
    assert.deepEqual(stolen, [], key + " pick column selected another flight inside its border box");
    for (const hit of row.hits) {
      if (hit.key === key) continue;
      assert.ok(row.bottom - hit.y <= 1, key + " lost y=" + hit.y + " well inside the cell");
    }
  }

  const short = byKey.cx051;
  const tall = byKey.cx075;
  assert.ok(Number(short.z) > Number(tall.z), "the upper pick cell must paint above the row below");
  assert.ok(tall.height >= short.height + 30, "SIGNED + NO SUP should stack into a taller row");
  assert.ok(byKey["dep-stack"].height >= byKey["dep-go"].height + 30, "departure two-pill row should be taller");
  for (const key of ["cx051", "dep-go"]) {
    const edge = byKey[key];
    const bottom = edge.hits[edge.hits.length - 1];
    assert.ok(bottom.y > edge.bottom - 1, "probe missed the bottom edge of " + key);
    assert.equal(bottom.key, key, "bottom of " + key + " selected " + bottom.key);
    assert.deepEqual(edge.hits.filter(hit => hit.key !== key), [], key + " pick column left that flight");
  }
});
