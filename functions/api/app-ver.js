import { json } from "../_lib/auth.js";
import { APP_VER, MAINTENANCE } from "../_lib/app-ver.js";

export async function onRequest() {
  return json({ ok: true, app: APP_VER, maintenance: !!MAINTENANCE });
}
