/** Reads what a reading without plays left in its folder, and nothing else of it. */
import type { NumberRow } from "./record/carry";
import {
  type Head,
  headKey,
  type PartName,
  recordKey,
  unpackPart,
  validHead,
} from "./record/form";
import { within } from "./record/store";
import type { ScoutRecord } from "./scout-rows";

/** Beside the record, and removed with its folder: the numbers read on the film
 * and what was counted of both sides. */
export const scoutFiles = (prefix: string) => ({
  numbers: `${prefix}record/scout.json`,
  tally: `${prefix}record/scout-tally.gz`,
});

/** Nothing: the record is gone, or some of it is. */
export async function takeScoutRecord(
  bucket: R2Bucket,
  prefix: string,
): Promise<
  (ScoutRecord & { sides: Head["sides"]; numbers: NumberRow[] }) | undefined
> {
  const get = (key: string) => within<R2ObjectBody | null>(bucket.get(key));
  const file = await get(headKey(prefix));
  if (!file) return;
  const head = await within(file.json<Head>());
  const files = scoutFiles(prefix);
  const numbers = await get(files.numbers);
  const tally = await get(files.tally);
  if (!validHead(head) || !numbers || !tally) return;
  async function part(name: PartName, n = 0) {
    const made = head.parts[name];
    if (!made) return;
    const data = await get(recordKey(prefix, name, made.make, n, made.files));
    return data
      ? unpackPart(name, await within(data.arrayBuffer()), head)
      : undefined;
  }
  const puck: ScoutRecord["puck"][number][] = [];
  for (let n = 0; n < (head.parts.puck?.files ?? 0); n++) {
    const minute = await part("puck", n);
    if (minute) puck.push(minute as ScoutRecord["puck"][number]);
  }
  return {
    sides: head.sides,
    numbers: await within(numbers.json<NumberRow[]>()),
    tally: (await unpackPart(
      "tally",
      await within(tally.arrayBuffer()),
      head,
    )) as ScoutRecord["tally"],
    clock: ((await part("clock")) ?? null) as ScoutRecord["clock"],
    plays: ((await part("plays")) ?? []) as ScoutRecord["plays"],
    puck,
  };
}
