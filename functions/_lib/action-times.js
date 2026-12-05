/** Attach escort action times onto the Excel times CSV.
 *  Include sent and error jobs (button was pressed even if WhatsApp send failed).
 *  Pending/sending jobs are excluded until they finish.
 *  Existing columns key,flight,dir,eta,ata,bay are left unchanged.
 *  plan_bay is the LD-plan overlay stand (ld_plans.st), not official/FV bay.
 */

const AIRLINES = ["CX", "LH", "LD", "LX", "3S", "NH", "C6", "MS", "6E", "CK", "MU"];
const ICAO_TO_IATA = {
  CPA: "CX", DLH: "LH", GEC: "LH", AHK: "LD", DHK: "LD", SWR: "LX",
  BOX: "3S", ANA: "NH", MFX: "C6", MSR: "MS", CKK: "CK", CES: "MU", IGO: "6E"
};

export const BASE_HEADER = ["key", "flight", "dir", "eta", "ata", "bay", "plan_bay"];
export const ACTION_HEADER = ["ymd", "sby", "signed_or_no_sup", "go_vcc", "go", "done"];
export const CSV_HEADER = BASE_HEADER.concat(ACTION_HEADER);

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function hhmm(v) {
  const m = String(v || "").trim().match(/^(\d{1,2}):(\d{2})/);
  return m ? pad2(m[1]) + ":" + m[2] : "";
}

function normNo(no) {
  return String(no || "").replace(/\s+/g, "").toUpperCase();
}

export function flightKey(no) {
  let s = normNo(no);
  if (!s) return "";
  for (const icao of Object.keys(ICAO_TO_IATA)) {
    if (s.startsWith(icao) && s.length > icao.length && /\d/.test(s.charAt(icao.length))) {
      s = ICAO_TO_IATA[icao] + s.slice(icao.length);
      break;
    }
  }
  const codes = AIRLINES.slice().sort((a, b) => b.length - a.length);
  let al = "";
  for (const a of codes) {
    if (s.startsWith(a) && (s.length === a.length || (s.length > a.length && /\d/.test(s.charAt(a.length))))) {
      al = a;
      break;
    }
  }
  if (!al) return s;
  const m = s.slice(al.length).match(/^0*(\d+)(.*)$/);
  return m ? al + m[1] + (m[2] || "") : s;
}

export function dirLetter(dir) {
  const d = String(dir || "").toLowerCase();
  if (d === "arr" || d === "a") return "A";
  if (d === "dep" || d === "d") return "D";
  return "";
}

export function actionField(action) {
  const a = String(action || "").toLowerCase().trim().replace(/-/g, "_");
  if (a === "signed" || a === "no_sup" || a === "nosup" || a === "signed_or_no_sup") return "signed_or_no_sup";
  if (a === "govcc") return "go_vcc";
  if (a === "sby" || a === "go_vcc" || a === "go" || a === "done") return a;
  return "";
}

export function isoToHktHhmm(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === "hour")?.value;
  const mm = parts.find((p) => p.type === "minute")?.value;
  return hhmm(`${hh || ""}:${mm || ""}`);
}

export function timeFromJob(body, createdAt, updatedAt) {
  const first = String(body || "").split(/\r?\n/, 1)[0] || "";
  const m = first.match(/：\s*(\d{1,2}:\d{2})/) || first.match(/:(\d{1,2}:\d{2})/);
  if (m) return hhmm(m[1]);
  return isoToHktHhmm(createdAt || updatedAt);
}

function parseFlights(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function stampOf(job) {
  return String(job.updated_at || job.created_at || "");
}

function shouldTake(rec, field, ymd, when, todayYmd) {
  if (!rec[field]) return true;
  const prevYmd = rec._fieldYmd[field] || "";
  const prevTs = rec._ts[field] || "";
  if (todayYmd) {
    if (ymd === todayYmd && prevYmd && prevYmd !== todayYmd) return true;
    if (ymd !== todayYmd && prevYmd === todayYmd) return false;
  }
  return when >= prevTs;
}

export function collectActionTimes(jobs, todayYmd) {
  const map = new Map();
  for (const job of jobs || []) {
    const st = String(job.status || "").toLowerCase();
    if (st !== "sent" && st !== "error") continue;
    const field = actionField(job.action);
    if (!field) continue;
    const time = timeFromJob(job.body, job.created_at, job.updated_at);
    if (!time) continue;
    const when = stampOf(job);
    for (const f of parseFlights(job.flights)) {
      if (!f) continue;
      const fl = flightKey(typeof f === "string" ? f : f.flight);
      const dir = dirLetter(typeof f === "string" ? "" : f.dir);
      if (!fl || !dir) continue;
      const ymdRaw = String((typeof f === "string" ? "" : (f.ymd || f.date)) || "").trim();
      const ymd = /^\d{4}-\d{2}-\d{2}$/.test(ymdRaw) ? ymdRaw : (todayYmd || "");
      const key = fl + dir;
      let rec = map.get(key);
      if (!rec) {
        rec = {
          key, flight: fl, dir, ymd,
          sby: "", signed_or_no_sup: "", go_vcc: "", go: "", done: "",
          _ts: {}, _fieldYmd: {}
        };
        map.set(key, rec);
      }
      if (shouldTake(rec, field, ymd, when, todayYmd)) {
        rec[field] = time;
        rec._ts[field] = when;
        rec._fieldYmd[field] = ymd;
        if (!rec.ymd || ymd === todayYmd) rec.ymd = ymd;
      }
    }
  }
  for (const rec of map.values()) {
    delete rec._ts;
    delete rec._fieldYmd;
  }
  return map;
}

export function collectPlanBays(planRows) {
  const map = new Map();
  for (const row of planRows || []) {
    const fl = flightKey(row.flight);
    const dir = dirLetter(row.dir);
    const st = String(row.st || row.stand || row.bay || "").replace(/\s+/g, "").toUpperCase();
    if (!fl || !dir || !st) continue;
    const ymdRaw = String(row.ymd || row.date || "").trim();
    const ymd = /^\d{4}-\d{2}-\d{2}$/.test(ymdRaw) ? ymdRaw : "";
    const rec = { flight: fl, dir, st, ymd };
    // Dated plans are keyed by day so today's stand cannot leak onto tomorrow's
    // same flight number. Undated plans keep the legacy flight+dir key.
    map.set((ymd ? ymd + "|" : "") + fl + dir, rec);
  }
  return map;
}

function emptyAction() {
  return { sby: "", signed_or_no_sup: "", go_vcc: "", go: "", done: "", ymd: "" };
}

export function collectActionTimesById(jobs, todayYmd) {
  const map = new Map();
  for (const job of jobs || []) {
    const st = String(job.status || "").toLowerCase();
    if (st !== "sent" && st !== "error") continue;
    const field = actionField(job.action);
    if (!field) continue;
    const time = timeFromJob(job.body, job.created_at, job.updated_at);
    if (!time) continue;
    const when = stampOf(job);
    for (const f of parseFlights(job.flights)) {
      if (!f) continue;
      const fl = flightKey(typeof f === "string" ? f : f.flight);
      const dir = dirLetter(typeof f === "string" ? "" : f.dir);
      if (!fl || !dir) continue;
      const ymdRaw = String((typeof f === "string" ? "" : (f.ymd || f.date)) || "").trim();
      const ymd = /^\d{4}-\d{2}-\d{2}$/.test(ymdRaw) ? ymdRaw : (todayYmd || "");
      const key = fl + dir;
      const id = (ymd || "") + "|" + key;
      let rec = map.get(id);
      if (!rec) {
        rec = {
          key, flight: fl, dir, ymd,
          sby: "", signed_or_no_sup: "", go_vcc: "", go: "", done: "",
          _ts: {}, _fieldYmd: {}
        };
        map.set(id, rec);
      }
      if (shouldTake(rec, field, ymd, when, todayYmd)) {
        rec[field] = time;
        rec._ts[field] = when;
        rec._fieldYmd[field] = ymd;
        rec.ymd = ymd;
      }
    }
  }
  for (const rec of map.values()) {
    delete rec._ts;
    delete rec._fieldYmd;
  }
  return map;
}

function csvEscape(s) {
  const t = String(s || "");
  return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

function parseTimesCsv(text) {
  const raw = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/);
  const header = (lines.shift() || "").split(",").map((h) => h.trim());
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  return lines.filter(Boolean).map((line) => {
    const cols = line.split(",");
    const pick = (name) => (idx[name] != null ? (cols[idx[name]] || "") : "");
    return {
      key: pick("key"),
      flight: pick("flight"),
      dir: pick("dir"),
      eta: pick("eta"),
      ata: pick("ata"),
      bay: pick("bay"),
      ymd: pick("ymd")
    };
  }).filter((r) => r.key);
}

function rowId(ymd, key) {
  return (ymd || "") + "|" + (key || "");
}

function lookupPlan(plans, key, ymd) {
  if (ymd && plans.has(ymd + "|" + key)) return plans.get(ymd + "|" + key);
  if (!ymd && plans.has(key)) return plans.get(key);
  return {};
}

export function attachActionTimes(timesCsv, jobs, todayYmd, planRows, dates) {
  const dateSet = new Set((dates && dates.length) ? dates : (todayYmd ? [todayYmd] : []));
  const actions = collectActionTimes(jobs, todayYmd);
  const actionsById = collectActionTimesById(jobs, todayYmd);
  const plans = collectPlanBays(planRows);
  const rows = parseTimesCsv(timesCsv);
  const seen = new Set();
  const out = rows.map((r) => {
    const rowYmd = r.ymd || "";
    const act = (rowYmd && actionsById.get(rowId(rowYmd, r.key)))
      || (!rowYmd ? (actions.get(r.key) || emptyAction()) : emptyAction());
    const plan = lookupPlan(plans, r.key, rowYmd);
    const ymd = rowYmd || todayYmd || act.ymd || "";
    seen.add(rowId(ymd, r.key));
    if (!rowYmd) seen.add(r.key);
    return {
      key: r.key,
      flight: r.flight,
      dir: r.dir,
      eta: r.eta || "",
      ata: r.ata || "",
      bay: r.bay || "",
      plan_bay: plan.st || "",
      ymd,
      sby: act.sby || "",
      signed_or_no_sup: act.signed_or_no_sup || "",
      go_vcc: act.go_vcc || "",
      go: act.go || "",
      done: act.done || ""
    };
  });
  for (const act of actionsById.values()) {
    const ymd = act.ymd || todayYmd || "";
    if (seen.has(rowId(ymd, act.key))) continue;
    if (ymd && dateSet.size && !dateSet.has(ymd)) continue;
    if (!ymd && todayYmd) continue;
    const plan = lookupPlan(plans, act.key, ymd);
    out.push({
      key: act.key,
      flight: act.flight,
      dir: act.dir,
      eta: "",
      ata: "",
      bay: "",
      plan_bay: plan.st || "",
      ymd,
      sby: act.sby || "",
      signed_or_no_sup: act.signed_or_no_sup || "",
      go_vcc: act.go_vcc || "",
      go: act.go || "",
      done: act.done || ""
    });
    seen.add(rowId(ymd, act.key));
  }
  // Legacy leftover path: undated official feed + actions keyed only by flight.
  for (const act of actions.values()) {
    const ymd = todayYmd || act.ymd || "";
    if (seen.has(rowId(ymd, act.key)) || seen.has(act.key)) continue;
    if (act.ymd && dateSet.size && !dateSet.has(act.ymd) && act.ymd !== todayYmd) continue;
    if (act.ymd && todayYmd && act.ymd !== todayYmd && !dateSet.has(act.ymd)) continue;
    const plan = lookupPlan(plans, act.key, ymd);
    out.push({
      key: act.key,
      flight: act.flight,
      dir: act.dir,
      eta: "",
      ata: "",
      bay: "",
      plan_bay: plan.st || "",
      ymd,
      sby: act.sby || "",
      signed_or_no_sup: act.signed_or_no_sup || "",
      go_vcc: act.go_vcc || "",
      go: act.go || "",
      done: act.done || ""
    });
    seen.add(rowId(ymd, act.key));
    seen.add(act.key);
  }
  for (const plan of plans.values()) {
    const ymd = plan.ymd || todayYmd || "";
    const key = plan.flight + plan.dir;
    if (seen.has(rowId(ymd, key)) || (!plan.ymd && seen.has(key))) continue;
    if (plan.ymd && dateSet.size && !dateSet.has(plan.ymd)) continue;
    out.push({
      key,
      flight: plan.flight,
      dir: plan.dir,
      eta: "",
      ata: "",
      bay: "",
      plan_bay: plan.st || "",
      ymd,
      sby: "",
      signed_or_no_sup: "",
      go_vcc: "",
      go: "",
      done: ""
    });
    seen.add(rowId(ymd, key));
    if (!plan.ymd) seen.add(key);
  }
  out.sort((a, b) => ((a.ymd || "") + "|" + a.key).localeCompare((b.ymd || "") + "|" + b.key));
  const lines = [CSV_HEADER.join(",")];
  for (const r of out) {
    lines.push(CSV_HEADER.map((h) => csvEscape(r[h])).join(","));
  }
  return "\uFEFF" + lines.join("\n") + "\n";
}
