// The map a film program drew of a rink's sheet, kept for the next film of that sheet. It holds feet, angles and marks:
// nothing of a film, a team or a server. A sheet has one camera of the whole rink, so one map is enough: one of another
// picture shape is of a camera that is gone, and the next film replaces it.

import { sha256Hex } from "../../../sha256";
import { within } from "./store";

/** By the building's own names, as in every order. */
type Sheet = { venue: string; surface: string };
/** The program reads a longer one as none. */
const mapBytes = 16 * 1024;
const fileOf = ({ venue, surface }: Sheet) =>
  `rinks/${sha256Hex(new TextEncoder().encode(JSON.stringify([venue, surface])))}.json`;

/** Whether a kept map is the one a record's rink was named by: another drawing of the sheet has another name. */
export function isMapOf(
  map: string | undefined,
  rink: { id: string; version: number },
) {
  try {
    const drawn = JSON.parse(map ?? "null");
    return drawn?.sheet_id === rink.id && drawn?.version === rink.version;
  } catch {
    return false;
  }
}

/** It throws when the store does not answer: that is no word that there is no map. */
export async function readRink(bucket: R2Bucket, sheet?: Sheet) {
  if (!sheet) return;
  const file = await within(bucket.get(fileOf(sheet)));
  if (file && file.size > mapBytes) await file.body.cancel();
  else return (file && (await within(file.text()))) || undefined;
}

/** Without one the program draws the sheet afresh, so no film waits or fails for it. */
export const keptRink = (bucket: R2Bucket, sheet?: Sheet) =>
  readRink(bucket, sheet).catch(() => undefined);

/** Only a program that drew a map names one: a kept map that fits is not written again. */
export async function keepRink(
  bucket: R2Bucket,
  sheet: Sheet | undefined,
  map: unknown,
) {
  if (!sheet || typeof map !== "string" || !map || map.length > mapBytes)
    return;
  await within(bucket.put(fileOf(sheet), map)).catch(() => {});
}
