// The map a film program drew of a rink's sheet, kept for the next film of that sheet. It holds feet, angles and marks:
// nothing of a film, a team or a server.

import { sha256Hex } from "../../../sha256";
import { within } from "./store";

/** By the building's own names, as in every order. */
type Sheet = { venue: string; surface: string };
/** The program takes none that is longer. */
const mapBytes = 16 * 1024;
const fileOf = ({ venue, surface }: Sheet) =>
  `rinks/${sha256Hex(new TextEncoder().encode(JSON.stringify([venue, surface])))}.json`;

/** Without one the program draws the sheet afresh, so no film waits or fails for it. */
export async function keptRink(bucket: R2Bucket, sheet?: Sheet) {
  if (!sheet) return;
  try {
    const file = await within(bucket.get(fileOf(sheet)));
    return (file && (await within(file.text()))) || undefined;
  } catch {
    return;
  }
}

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
