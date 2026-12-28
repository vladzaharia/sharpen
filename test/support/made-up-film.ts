// The made-up record of the drawn film, put where a film's files lie.
import { env } from "cloudflare:test";
import type { Env } from "../../src/env";
import type { NumberRow } from "../../src/team/coaching/record/carry";
import {
  type Head,
  headKey,
  type Loaded,
  type PartName,
  type PathRow,
  recordKey,
  type Shift,
  unpackPart,
} from "../../src/team/coaching/record/form";
import { openRecord } from "../../src/team/coaching/record/judge";
import madeUp from "../fixtures/record/made-up.json";

/** Nothing read on shifts 1 and 2: either could be 9's or 17's. 22 is read on shift 8. */
export const unread = (madeUp.numbers as unknown as NumberRow[]).filter(
  (row) => row[0] > 2,
);

/** Puts the record under `prefix`, and gives what `writeNumbers` reads numbers against. */
export async function putMadeUpFilm(prefix: string) {
  const film = (env as Env).HONE_FILM;
  const head = madeUp.head as unknown as Head;
  await film.put(headKey(prefix), JSON.stringify(head));
  const loaded: Loaded = {};
  for (const [name, files] of Object.entries(madeUp.files)) {
    const part = head.parts[name as PartName];
    if (!part) continue;
    const minutes: Record<number, unknown> = {};
    for (const [n, gz] of Object.entries(files)) {
      const bytes = Uint8Array.from(atob(gz), (c) => c.charCodeAt(0));
      await film.put(
        recordKey(prefix, name as PartName, part.make, Number(n), part.files),
        bytes,
      );
      minutes[Number(n)] = await unpackPart(
        name as PartName,
        bytes.buffer,
        head,
      );
    }
    loaded[name as PartName] = minutes;
  }
  return {
    record: openRecord(head, loaded),
    paths: loaded.paths?.[0] as PathRow[],
    shifts: loaded.shifts?.[0] as Shift[],
  };
}
