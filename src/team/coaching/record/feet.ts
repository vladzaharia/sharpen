import { type Mark, marked } from "../forgotten";
import {
  mapBytes,
  type ReplayPart,
  type ReplaySpan,
  type ReplayTick,
  validReplayMap,
} from "../replay-format";
import { printKey, validColor } from "../replay-print";
import { appendSightings, type Sighting } from "../replay-sightings";
import type { NumberRow } from "./carry";
import {
  type Head,
  headBytes,
  headKey,
  MINUTE,
  type PartName,
  type PathRow,
  partBytes,
  RATE,
  readHead,
  recordKey,
  unpackPart,
} from "./form";
import { type GameRecord, openRecord } from "./judge";

// Feet, digits and colors of a replay's map have one source: the record and the rows of `hone_paths`. Whoever reads a
// map reads it through `mapReader`.
type Bucket = Pick<R2Bucket, "get">;

async function bytes(bucket: Bucket, key: string, limit: number) {
  const file = await bucket.get(key);
  if (!file) return;
  if (file.size < 1 || file.size > limit) {
    await file.body.cancel();
    return;
  }
  return file.arrayBuffer();
}

/** The head of a replay's record. Nothing: it has none, or not in form. Throws only on trouble with the storage. */
export async function recordHead(
  bucket: Bucket,
  prefix: string,
): Promise<Head | undefined> {
  // Only a replay has a record, never a clip.
  if (!prefix.startsWith("replays/")) return;
  const data = await bytes(bucket, headKey(prefix), headBytes);
  try {
    return data && readHead(data);
  } catch {
    return;
  }
}

/** One file of a part as it lies. */
export async function partFile(
  bucket: Bucket,
  prefix: string,
  head: Head,
  name: PartName,
  n = 0,
): Promise<ArrayBuffer | undefined> {
  const part = head.parts[name];
  if (!part || n >= part.files) return;
  return bytes(
    bucket,
    recordKey(prefix, name, part.make, n, part.files),
    partBytes(name).packed,
  );
}

/** The same, unpacked and checked. */
export async function recordPart(
  bucket: Bucket,
  prefix: string,
  head: Head,
  name: PartName,
  n = 0,
): Promise<unknown> {
  const data = await partFile(bucket, prefix, head, name, n);
  return data && unpackPart(name, data, head).catch(() => undefined);
}

const seconds = (tick: ReplayTick, i: number, start: number) =>
  start + (tick[5] ?? i * 200_000) / 1e6;
const moment = (at: number) => Math.floor(at * RATE + 0.5);

/**
 * Every place from the record: tenths of a foot from the center dot, as today. Where the record has none there is
 * none, also when the map brought one: two sources are never mixed.
 */
export function fillFeet(
  ticks: ReplayTick[],
  start: number,
  record: Pick<GameRecord, "judge">,
  rink: { length: number; width: number },
): ReplayTick[] {
  // Adding zero: JSON knows no -0.
  const tenths = (feet: number, size: number) =>
    Math.round((feet - size / 2) * 10) + 0;
  for (const [i, tick] of ticks.entries())
    for (const spot of tick[4] ?? []) {
      const on = record.judge(spot[0], seconds(tick, i, start), "other");
      spot[5] = on && tenths(on.x, rink.length);
      spot[6] = on && tenths(on.y, rink.width);
    }
  return ticks;
}

/**
 * Digits and colors as the rows say, by path and moment; a digit no row vouches for goes. The code of a side without a
 * color's name says no color, so the map keeps its own. Before the rows are written the map's own digits stay, without
 * those of a marked sweater.
 */
export function fillNumbers(
  ticks: ReplayTick[],
  start: number,
  rows: readonly NumberRow[] | undefined,
  marks: Mark[],
): ReplayTick[] {
  const on = new Map<number, NumberRow[]>();
  for (const row of rows ?? [])
    on.set(row[0], [...(on.get(row[0]) ?? []), row]);
  for (const [i, tick] of ticks.entries()) {
    const at = moment(seconds(tick, i, start));
    for (const spot of tick[4] ?? []) {
      if (spot.length !== 15) continue;
      if (!rows) {
        if (spot[14] !== null && marked(marks, spot[14], spot[8]))
          spot[14] = null;
        continue;
      }
      const row = on.get(spot[0])?.find((r) => r[5] <= at && at <= r[6]);
      spot[14] = row?.[1] ?? null;
      if (row && validColor(row[2])) spot[8] = row[2];
    }
  }
  return ticks;
}

/** Where each sweater is first read in each part of the film. */
export function sightingsOf(
  rows: readonly NumberRow[],
  parts: readonly ReplaySpan[],
): Sighting[] {
  let out: Sighting[] = [];
  for (const [i, part] of parts.entries()) {
    if (part.plain) continue;
    const start = Math.ceil(part.start * 1000);
    // The incoming part wins an overlap.
    const end = Math.min(
      (part.start + part.seconds) * 1000,
      (parts[i + 1]?.start ?? Infinity) * 1000,
    );
    const first = new Map<number, Sighting>();
    for (const [, number, code, , , from, to] of rows) {
      const ms = Math.max(from * 100, start);
      // The last microsecond is left alone: ends are sums of fractions.
      if (number === null || ms > to * 100 || ms >= end - 0.001) continue;
      const color = validColor(code) ? code : undefined;
      const key = printKey(number, color);
      if (ms < (first.get(key)?.[0] ?? Infinity))
        first.set(key, color ? [ms, number, color] : [ms, number]);
    }
    const found = [...first.values()].sort(
      (a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] ?? 0) - (b[2] ?? 0),
    );
    // Two at once with one number need two known colors.
    out = appendSightings(
      out,
      found.filter(
        (s, k) =>
          s[2] || found[k + 1]?.[0] !== s[0] || found[k + 1]?.[1] !== s[1],
      ),
    );
  }
  return out;
}

/** What may be told of the sweaters in a film. */
export type Told = {
  rows: readonly NumberRow[] | undefined;
  marks: Mark[];
  /** Which of its rows, by the side each path is on. Nothing: all of them. */
  bySide?: (sides: Head["sides"], paths: readonly PathRow[]) => NumberRow[];
};

/**
 * The rows to tell. None while a film has a record or rows but not the sides of its paths: nobody can say whose a number
 * is then. Nothing: a film without a record, told as its map says.
 */
export async function toldRows(
  bucket: Bucket,
  prefix: string,
  { rows, bySide }: Told,
  head: Head | undefined,
): Promise<readonly NumberRow[] | undefined> {
  if (!bySide || (!rows && !head)) return rows;
  const paths = head && (await recordPart(bucket, prefix, head, "paths"));
  return head && paths ? bySide(head.sides, paths as PathRow[]) : [];
}

/**
 * The maps of one replay: checked, with their feet from its record and their digits from its rows. A film without a
 * record keeps what lies in its maps: feet of an old one, none in a new one. Nothing: not a map.
 */
export function mapReader(
  bucket: Bucket,
  prefix: string,
  told: Told,
  read: (key: string, limit: number) => Promise<unknown>,
): (part: ReplayPart) => Promise<ReplayTick[] | undefined> {
  let head: Promise<Head | undefined> | undefined;
  let rows: ReturnType<typeof toldRows> | undefined;
  const minutes = new Map<number, Promise<unknown>>();
  return async (part) => {
    const ticks = await read(`${prefix}${part.index}.json`, mapBytes);
    if (!validReplayMap(ticks, part)) return;
    head ??= recordHead(bucket, prefix);
    const found = await head;
    rows ??= toldRows(bucket, prefix, told, found);
    fillNumbers(ticks, part.start, await rows, told.marks);
    if (!found) return ticks;
    const places: Record<number, unknown> = {};
    for (const [i, tick] of ticks.entries()) {
      const n = Math.floor(moment(seconds(tick, i, part.start)) / MINUTE);
      if (n in places) continue;
      const minute =
        minutes.get(n) ?? recordPart(bucket, prefix, found, "places", n);
      minutes.set(n, minute);
      places[n] = await minute;
    }
    const there = Object.entries(places).filter(([, v]) => v !== undefined);
    return fillFeet(
      ticks,
      part.start,
      openRecord(found, { places: Object.fromEntries(there) }),
      found.rink,
    );
  };
}
