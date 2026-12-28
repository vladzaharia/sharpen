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
  /** Nothing: what is stored does not unpack, and no later pass would read it. */
  const sound = <T>(made: Promise<T>) => made.catch(() => undefined);
  const text = await within(file.text());
  const head = await sound(
    Promise.resolve().then(() => JSON.parse(text) as Head),
  );
  const files = scoutFiles(prefix);
  const numbers = await get(files.numbers);
  const tally = await get(files.tally);
  if (!head || !validHead(head) || !numbers || !tally) return;
  const read = head;
  async function part(name: PartName) {
    const made = read.parts[name];
    if (!made) return;
    const data = await get(recordKey(prefix, name, made.make, 0, made.files));
    if (!data) return;
    const bytes = await within(data.arrayBuffer());
    return sound(unpackPart(name, bytes, read));
  }
  const listed = await within(numbers.text());
  const rows = await sound(
    Promise.resolve().then(() => JSON.parse(listed) as NumberRow[]),
  );
  const packed = await within(tally.arrayBuffer());
  const counted = await sound(unpackPart("tally", packed, head));
  if (!rows || !counted) return;
  return {
    sides: head.sides,
    numbers: rows,
    tally: counted as ScoutRecord["tally"],
    clock: ((await part("clock")) ?? null) as ScoutRecord["clock"],
  };
}
