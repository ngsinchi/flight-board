// Picks the staff can no longer see must leave the selection set and every escort send.
// Hide timing stays in the board; callers pass hidden / visible / in-scope flags.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BoardPicks = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function asSet(keys) {
    if (keys && typeof keys.has === "function" && !Array.isArray(keys)) return keys;
    const out = new Set();
    (keys || []).forEach(k => out.add(String(k)));
    return out;
  }

  function rowHidden(row) {
    return !!(row && (row.hidden || row.doneHidden));
  }

  function normDir(d) {
    const x = String(d || "").toLowerCase();
    if (x === "arr" || x === "a") return "arr";
    if (x === "dep" || x === "d") return "dep";
    return x;
  }

  function rowOutOfScope(row, key, keyInScope) {
    // On-screen rows stay in the selection even when the key's duty date
    // does not match the date chip (MyOrder can show those flights).
    if (row && row.inScope === true) return false;
    if (row && row.inScope === false) return true;
    if (typeof keyInScope === "function" && keyInScope(key) === false) return true;
    return false;
  }

  // Drop picks that are hidden or not on the current date/direction board.
  // A pick with no loaded row is kept when it is still in scope, so a refresh
  // before flight data arrives does not wipe the list. Search / airline / kind
  // do not drop picks; visiblePickKeys and escortFlights skip them instead.
  function reconcilePicks(selectedKeys, rows, opts) {
    const options = opts || {};
    const keyInScope = options.keyInScope;
    const isDoneHidden = options.isDoneHidden;
    const byKey = new Map();
    (rows || []).forEach(row => {
      if (!row || !row.key || byKey.has(row.key)) return;
      byKey.set(row.key, row);
    });
    const keys = [];
    const dropped = [];
    const seen = new Set();
    (selectedKeys || []).forEach(raw => {
      const k = String(raw || "");
      if (!k || seen.has(k)) {
        if (!seen.has(k)) dropped.push(k);
        return;
      }
      seen.add(k);
      const row = byKey.get(k);
      const hidden = (typeof isDoneHidden === "function" && isDoneHidden(k)) || rowHidden(row);
      if (hidden || rowOutOfScope(row, k, keyInScope)) dropped.push(k);
      else keys.push(k);
    });
    return { keys: keys, dropped: dropped };
  }

  function visiblePickKeys(rows, selectedKeys) {
    const selected = asSet(selectedKeys);
    const seen = new Set();
    const keys = [];
    (rows || []).forEach(row => {
      if (!row || !row.key || seen.has(row.key)) return;
      if (!selected.has(row.key) && !selected.has(String(row.key))) return;
      seen.add(row.key);
      if (row.inScope === false || rowHidden(row) || row.visible === false) return;
      keys.push(row.key);
    });
    return keys;
  }

  function visiblePickCount(rows, selectedKeys) {
    return visiblePickKeys(rows, selectedKeys).length;
  }

  // Same flights every escort action sends: selected, this direction, still on screen.
  function escortFlights(rows, selectedKeys, dir) {
    const selected = asSet(selectedKeys);
    const seen = new Set();
    const out = [];
    (rows || []).forEach(row => {
      if (!row || normDir(row.dir) !== normDir(dir) || !row.key || seen.has(row.key)) return;
      if (!selected.has(row.key) && !selected.has(String(row.key))) return;
      seen.add(row.key);
      if (row.inScope === false || rowHidden(row) || row.visible === false) return;
      const flight = row.flight;
      if (!flight || !flight.flight) return;
      out.push(flight);
    });
    return out;
  }

  return {
    reconcilePicks: reconcilePicks,
    visiblePickKeys: visiblePickKeys,
    visiblePickCount: visiblePickCount,
    escortFlights: escortFlights
  };
});
