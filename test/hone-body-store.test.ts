import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import {
  type Head,
  headKey,
  type Made,
  PARTS,
  partBytes,
  recordKey,
} from "../src/team/coaching/record/form";
import {
  bodyBytes,
  clearRecord,
  nameBody,
  tidyBodies,
  transferBody,
  transferRecord,
  withBody,
} from "../src/team/coaching/record/store";
import {
  aside,
  bytes,
  container,
  folder,
  gz,
  keep,
  keys,
  made,
  madeBody,
  minutes,
} from "./fixtures/record/bodies";

const bucket = () => (env as Env).HONE_FILM;
const head = withBody(made, madeBody) as Head;
const never = new AbortController().signal;
const take = async (
  prefix: string,
  from: Record<string, Uint8Array>,
  shut: number[] = [],
) =>
  transferBody(
    bucket(),
    container(from),
    prefix,
    head,
    new Set(shut),
    0,
    never,
  );
const etag = async (prefix: string) =>
  (await bucket().head(headKey(prefix)))?.etag as string;
const named = async (prefix: string) =>
  (await (await bucket().get(headKey(prefix)))?.json<Head>()) as Head;
const bodies = async (prefix: string) =>
  (await keys(prefix)).filter((key) => key.includes("/body-"));

describe("the bodies of a game in the store", () => {
  it("are never taken with a film's own record, nor counted in it", async () => {
    const prefix = folder();
    const fetch = vi.fn(async (path: string) => {
      const [, , part, n] = path.split("/") as [string, string, string, string];
      return new Response(aside(part, n));
    });
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 0),
    ).resolves.toBe("done");
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain(
      "/record/body/0",
    );
    expect((await named(prefix)).parts.body).toBeUndefined();
    await expect(bodies(prefix)).resolves.toEqual([]);
  });

  it("are stored, then named, and every other byte stays as it was", async () => {
    const prefix = await keep();
    const before = await named(prefix);
    const began = await etag(prefix);
    await expect(take(prefix, await minutes())).resolves.toBe("done");
    expect(await named(prefix)).toEqual(before);
    await expect(nameBody(bucket(), prefix, began, madeBody)).resolves.toBe(
      true,
    );
    const { body, ...parts } = (await named(prefix)).parts;
    expect(body).toEqual(madeBody);
    expect({ ...(await named(prefix)), parts }).toEqual(before);
    // Another part may be written anew meanwhile.
    const { clock } = parts;
    if (!clock) throw new Error("No clock");
    await bucket().delete(recordKey(prefix, "clock", clock.make, 0, 1));
    // An answer that was lost: said again, it is the same.
    await expect(nameBody(bucket(), prefix, began, madeBody)).resolves.toBe(
      true,
    );
    await tidyBodies(bucket(), prefix, madeBody.make);
    await expect(bodies(prefix)).resolves.toHaveLength(2);
    // Taken away again, the head is the one before, byte by byte.
    await tidyBodies(bucket(), prefix);
    await expect(bodies(prefix)).resolves.toEqual([]);
    expect(await etag(prefix)).toBe(began);
  });

  it("are checked against the places they stand on", async () => {
    const prefix = await keep();
    const from = await minutes();
    // Minute 0's bodies in minute 1, where these paths are not.
    await expect(
      take(prefix, { ...from, "1": from["0"] as Uint8Array }),
    ).resolves.toBe("refused");
    await expect(take(prefix, { ...from, "0": bytes("bm8=") })).resolves.toBe(
      "refused",
    );
    await expect(take(prefix, { "1": from["1"] as Uint8Array })).resolves.toBe(
      "refused",
    );
    expect((await named(prefix)).parts.body).toBeUndefined();
  });

  it("are refused in a file that is too large, or cut short", async () => {
    const prefix = await keep();
    const from = await minutes();
    const file = from["0"] as Uint8Array;
    /** The same file with a comment in its packing: it reads as before. */
    const padded = (size: number) => {
      const some = new Uint8Array(size).fill(97);
      some[size - 1] = 0;
      const all = new Uint8Array(file.length + size);
      all.set(file.subarray(0, 10));
      all[3] = 16;
      all.set(some, 10);
      all.set(file.subarray(10), 10 + size);
      return all;
    };
    const over = partBytes("body").packed + 1 - file.length;
    for (const bad of [padded(over), file.subarray(0, -9)])
      await expect(take(prefix, { ...from, "0": bad })).resolves.toBe(
        "refused",
      );
    expect((await named(prefix)).parts.body).toBeUndefined();
    await expect(
      take(prefix, { ...from, "0": padded(over - 1) }),
    ).resolves.toBe("done");
  });

  it("are refused with somebody in them who may not be", async () => {
    const prefix = await keep();
    await expect(take(prefix, await minutes(), [5])).resolves.toBe("refused");
    await expect(take(prefix, await minutes(), [3])).resolves.toBe("done");
  });

  it("have 24 MB of their own", async () => {
    const prefix = await keep();
    const long = 5400;
    const many = {
      ...head,
      seconds: long,
      parts: Object.fromEntries(
        Object.entries(head.parts).map(([part, one]) => [
          part,
          PARTS[part as "body"].minutes ? { ...one, files: long / 60 } : one,
        ]),
      ),
    } as Head;
    const { places, body } = many.parts as { places: Made; body: Made };
    for (const n of [80, 81])
      await bucket().put(
        recordKey(prefix, "places", places.make, n, places.files),
        await gz([]),
      );
    const empty = await gz({ v: 1, rows: [] });
    // Eighty files that fill the limit but for less than two of the next.
    const each = Math.floor((bodyBytes - empty.byteLength * 1.5) / 80);
    const filled = new Uint8Array(each);
    for (let n = 0; n < 80; n++)
      await bucket().put(recordKey(prefix, "body", body.make, n, 90), filled);
    const fetch = container({ "80": empty, "81": empty });
    await expect(
      transferBody(bucket(), fetch, prefix, many, new Set(), 80, never),
    ).resolves.toBe("refused");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("are not named once the head changed or a file went", async () => {
    const prefix = await keep();
    const began = await etag(prefix);
    await take(prefix, await minutes());
    await bucket().delete(recordKey(prefix, "body", madeBody.make, 1, 2));
    await expect(nameBody(bucket(), prefix, began, madeBody)).resolves.toBe(
      false,
    );
    await take(prefix, await minutes());
    await bucket().put(headKey(prefix), JSON.stringify({ ...made, extra: 1 }));
    await expect(nameBody(bucket(), prefix, began, madeBody)).resolves.toBe(
      false,
    );
    await bucket().delete(headKey(prefix));
    await expect(nameBody(bucket(), prefix, began, madeBody)).resolves.toBe(
      false,
    );
    await expect(bucket().head(headKey(prefix))).resolves.toBeNull();
    await tidyBodies(bucket(), prefix, madeBody.make);
    await expect(bodies(prefix)).resolves.toEqual([]);
  });

  it("stay under way while a held record is cleared, and go with one that is not", async () => {
    const prefix = await keep();
    await take(prefix, await minutes());
    await clearRecord(bucket(), prefix, true);
    await expect(bodies(prefix)).resolves.toHaveLength(2);
    // A head that names bodies whose files went is still a whole record.
    await nameBody(bucket(), prefix, await etag(prefix), madeBody);
    await bucket().delete(await bodies(prefix));
    await clearRecord(bucket(), prefix, true);
    expect((await named(prefix)).seconds).toBe(made.seconds);
    await take(prefix, await minutes());
    await clearRecord(bucket(), prefix);
    await expect(keys(prefix)).resolves.toEqual([]);
  });
});
