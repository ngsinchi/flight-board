// Temporary site-wide maintenance. Set MAINTENANCE_MODE to false to reopen.
export const MAINTENANCE_MODE = false;
export const MAINTENANCE_BYPASS_STAFF_ID = "1000741";
export const MAINTENANCE_MESSAGE = "網頁維護中，稍後再用。";

export function isMaintenanceBypass(staffId) {
  return String(staffId || "") === MAINTENANCE_BYPASS_STAFF_ID;
}

export function maintenanceBody() {
  return { error: MAINTENANCE_MESSAGE, maintenance: true };
}
