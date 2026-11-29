import { pruneStoredOrders } from "../functions/api/myorder.js";
import { feedYmd } from "../functions/_lib/flight-times.js";

export async function runAllStaffSweep(db, nowMs = Date.now(), todayYmd = feedYmd(0)) {
  await pruneStoredOrders(db, { nowMs, todayYmd });
}

export default {
  async scheduled(_event, env) {
    await runAllStaffSweep(env.DB);
  },
};
