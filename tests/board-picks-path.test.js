const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");

test("board-picks script uses a root-absolute path", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /<script src="\/board-picks\.js(?:\?v=\d+)?"><\/script>/);
  assert.doesNotMatch(html, /<script src="board-picks\.js"><\/script>/);
  const rev = html.match(/<!-- board-rev (\d+) -->/);
  const ver = html.match(/const APP_VER = "([^"]+)";/);
  assert.ok(rev, "board-rev comment missing");
  assert.ok(ver, "APP_VER missing");
  assert.ok(ver[1].endsWith("-board-" + rev[1]), "APP_VER must match board-rev");
});

test("app-ver matches the board version", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const htmlVer = html.match(/const APP_VER = "([^"]+)";/)[1];
  const ver = fs.readFileSync(path.join(root, "functions/_lib/app-ver.js"), "utf8");
  const libVer = ver.match(/export const APP_VER = "([^"]+)";/)[1];
  assert.equal(libVer, htmlVer);
});

test("middleware lets /b/.../board-picks.js fall through instead of redirecting", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const htmlVer = html.match(/const APP_VER = "([^"]+)";/)[1];
  const mw = fs.readFileSync(path.join(root, "functions/_middleware.js"), "utf8");
  assert.match(mw, /function isStaticAsset/);
  assert.match(mw, /if \(isStaticAsset\(url\.pathname\)\) return context\.next\(\);/);
  const fn = mw.match(/function isStaticAsset\(pathname\) \{[\s\S]*?\n\}/);
  assert.ok(fn, "isStaticAsset missing");
  const isStaticAsset = new Function(`${fn[0]}; return isStaticAsset;`)();
  assert.equal(isStaticAsset("/b/board-picks.js"), true);
  assert.equal(isStaticAsset("/b/" + htmlVer + "/board-picks.js"), true);
  assert.equal(isStaticAsset("/board-picks.js"), true);
  assert.equal(isStaticAsset("/b/" + htmlVer), false);
  assert.equal(isStaticAsset("/"), false);
});
