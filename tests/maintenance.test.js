const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const appVer = fs.readFileSync(path.join(root, "functions/_lib/app-ver.js"), "utf8");
const maint = fs.readFileSync(path.join(root, "functions/_lib/maintenance.js"), "utf8");
const login = fs.readFileSync(path.join(root, "functions/api/auth/login.js"), "utf8");
const mw = fs.readFileSync(path.join(root, "functions/api/_middleware.js"), "utf8");
const appVerApi = fs.readFileSync(path.join(root, "functions/api/app-ver.js"), "utf8");

const rev = html.match(/<!-- board-rev (\d+) -->/);
const ver = html.match(/const APP_VER = "([^"]+)";/);
assert.ok(rev && ver, "board-rev / APP_VER missing");
assert.equal(rev[1], "155");
assert.equal(ver[1], "2026-12-05-board-155");
assert.match(appVer, /export const APP_VER = "2026-12-05-board-155"/);
assert.match(html, /board-picks\.js\?v=154/);

assert.match(maint, /export const MAINTENANCE_MODE = false/);
assert.match(maint, /MAINTENANCE_BYPASS_STAFF_ID = "1000741"/);
assert.match(html, /const MAINTENANCE_MODE = false/);
assert.match(html, /MAINTENANCE_BYPASS_STAFF_ID = "1000741"/);
assert.match(html, /id="maintenance-card"/);
assert.match(html, /id="maint-mascot"/);
assert.match(html, /<h1>維護中<\/h1>/);
assert.match(html, /網頁正在維護，請稍後再試。/);
assert.match(html, /id="maint-staff-login"/);
assert.match(html, /<body class="login">/);
assert.doesNotMatch(html, /<body class="login maintenance">/);
assert.doesNotMatch(html, /id="company-logo"|cathay|國泰/i);

assert.match(login, /MAINTENANCE_MODE && !isMaintenanceBypass\(staffId\)/);
assert.match(login, /maintenanceBody\(\), 403/);
assert.match(mw, /MAINTENANCE_MODE/);
assert.match(mw, /isMaintenanceBypass\(sess\.staff_id\)/);
assert.match(mw, /isWriterPath\(path\) && hasWriterKeyHeader/);
assert.match(mw, /json\(maintenanceBody\(\), 403\)/);
assert.match(appVerApi, /maintenance: MAINTENANCE_MODE/);
assert.match(html, /function showMaintenance\(/);
assert.match(html, /function revealStaffLogin\(/);
