import { CabinetEventsSchema, recordCabinetEvents } from "@/lib/cabinets";
import { clientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { bearer, handle, HttpError, json, readJson } from "@/lib/http";
import { CABINET_POLICY, throttled } from "@/lib/throttle";

/** Called by the ESP32 door sensor in each supply cabinet. */
export const POST = handle(async (req) => {
  const parsed = CabinetEventsSchema.safeParse(await readJson(req, 50_000));
  if (!parsed.success) throw new HttpError(400, "bad_request");
  const d = db();
  const result = await throttled(d, CABINET_POLICY, clientIp(req.headers), ["unauthorized"], () => recordCabinetEvents(d, bearer(req), parsed.data));
  return json({ ...result, serverTime: new Date().toISOString() });
});
