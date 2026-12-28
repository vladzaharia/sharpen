// A film's record as the search for goals wants it: read from the store a minute at a time, and kept as plain numbers.
import { longest } from "./again";
import {
  type Clock,
  type Head,
  headKey,
  MINUTE,
  type PartName,
  type PathMinute,
  type PathRow,
  type PuckMinute,
  RATE,
  readHead,
  recordKey,
  type Scoreboard,
  unpackPart,
} from "./form";
import { EVERY, type Film, type Way } from "./moments";
import { within } from "./store";

/** Tenths of a foot, the first whole and then steps, as feet. */
function* feet(steps: { x: number[]; y: number[] }) {
  let [x, y] = [0, 0];
  for (const [i, step] of steps.x.entries()) {
    x += step;
    y += steps.y[i] as number;
    yield [i, x / 10, y / 10] as const;
  }
}

/** Undefined: the film is too long for the memory there is. It throws when a file is missing or is not what it should be. */
export async function goalFilm(
  bucket: Pick<R2Bucket, "get">,
  prefix: string,
): Promise<(Film & { board?: Scoreboard }) | undefined> {
  const open = async (key: string) => {
    const file = await within<R2ObjectBody | null>(bucket.get(key));
    if (!file) throw new Error("The record lost a file");
    return within(file.arrayBuffer());
  };
  const head: Head = readHead(await open(headKey(prefix)));
  if (head.seconds > longest) return;
  const read = async (part: PartName, n = 0) => {
    const made = head.parts[part];
    if (!made || n >= made.files) return;
    return unpackPart(
      part,
      await open(recordKey(prefix, part, made.make, n, made.files)),
      head,
    );
  };
  const moments = Math.floor(head.seconds * RATE) + 1;
  const none = (size: number) => new Float32Array(size).fill(Number.NaN);
  const ways = new Map<number, Way>();
  for (const [id, kind, , side, , first, last] of (await read(
    "paths",
  )) as PathRow[]) {
    if (kind !== "skater" && kind !== "unknown") continue;
    const from = Math.ceil(first / EVERY);
    const size = Math.max(0, Math.floor(last / EVERY) - from + 1);
    ways.set(id, { side, first: from, x: none(size), y: none(size) });
  }
  const puck = { x: none(moments), y: none(moments) };
  for (let n = 0; n < head.parts.places.files; n++) {
    const [places, seen] = await Promise.all([
      read("places", n) as Promise<PathMinute[]>,
      read("puck", n) as Promise<PuckMinute | undefined>,
    ]);
    for (const row of places) {
      const way = ways.get(row.id);
      if (!way) continue;
      for (const [i, x, y] of feet(row)) {
        const at = n * MINUTE + row.from + i;
        const look = at / EVERY - way.first;
        if (at % EVERY || row.how[i] === "-" || look < 0) continue;
        way.x[look] = x;
        way.y[look] = y;
      }
    }
    for (const run of seen?.runs ?? [])
      for (const [i, x, y] of feet(run))
        if (run.how[i] === "s") {
          puck.x[n * MINUTE + run.from + i] = x;
          puck.y[n * MINUTE + run.from + i] = y;
        }
  }
  const clock = (await read("clock")) as Clock | undefined;
  const board = (await read("scoreboard")) as Scoreboard | undefined;
  return {
    board,
    looks: Math.floor(moments / EVERY) + 1,
    ways: [...ways.values()],
    puck,
    rink: head.rink,
    end: clock?.periods.at(-1)?.to ?? moments,
  };
}
