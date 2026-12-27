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
import type { ScoutRecord } from "./record/scout";
import { within } from "./record/store";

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
  async function part(name: PartName) {
    const made = head.parts[name];
    if (!made) return;
    const data = await get(recordKey(prefix, name, made.make, 0, made.files));
    return data
      ? unpackPart(name, await within(data.arrayBuffer()), head)
      : undefined;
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
  };
}
