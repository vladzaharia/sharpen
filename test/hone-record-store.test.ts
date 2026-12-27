import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import {
  type Answer,
  type Head,
  headBytes,
  headKey,
  type PathRow,
  partBytes,
  recordBytes,
  unpackPart,
  validHead,
} from "../src/team/coaching/record/form";
import {
  clearRecord,
  keysForRecord,
  storeOurs,
  storeWait,
  transferRecord,
} from "../src/team/coaching/record/store";
import madeUp from "./fixtures/record/made-up.json";

const bucket = () => (env as Env).HONE_FILM;
const made = madeUp.head as unknown as Head;
type Files = Record<string, Record<string, Uint8Array>>;
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const files = (): Files =>
  Object.fromEntries(
    Object.entries(madeUp.files).map(([part, minutes]) => [
      part,
      Object.fromEntries(
        Object.entries(minutes).map(([n, text]) => [n, bytes(text)]),
      ),
    ]),
  );
const gz = async (value: unknown) =>
  new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(value)])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
const container = (from: Files) =>
  vi.fn(async (path: string, _init?: RequestInit) => {
    const [, , part, n] = path.split("/");
    const file = from[part as string]?.[n as string];
    return file
      ? new Response(file, {
          headers: { "Content-Length": String(file.byteLength) },
        })
      : new Response(null, { status: 404 });
  });
let games = 0;
const folder = () => `replays/${"c".repeat(64)}/game-${++games}/`;
const stored = async (prefix: string) =>
  (await bucket().list({ prefix: `${prefix}record/` })).objects.map(
    (o) => o.key,
  );
/** Enough minutes that one step does not hold them all. */
async function long() {
  const head = {
    ...made,
    seconds: 1800,
    parts: {
      places: { ...made.parts.places, files: 30 },
      movement: { ...made.parts.movement, files: 30 },
      paths: made.parts.paths,
    },
  } as Head;
  const empty = await gz([]);
  const each = Object.fromEntries(
    Array.from({ length: 30 }, (_, n) => [String(n), empty]),
  );
  return {
    head,
    from: { places: each, movement: each, paths: { "0": empty } },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("whose answers are kept", () => {
  const [ours, theirs] = [made.sides.a as number, made.sides.b as number];
  const says = (path: number, shift: number | null) => ({
    kind: "recovery",
    at: 100,
    path,
    shift,
    says: 0,
    sure: 90,
    weak: false,
    facts: {},
  });
  const mine = [says(1, 1), says(1, null), says(8, 8), says(9, 8)];
  const others = [says(3, 3), says(11, 9), says(4, null)];
  // An official, somebody nobody knows, nobody, and two whose path and shift do not go together.
  const nobodys = [
    says(7, null),
    says(10, null),
    says(99, null),
    says(1, 3),
    says(3, 1),
    says(1, 99),
  ];
  const everything = [...nobodys, ...others, ...mine];
  /** What lies in the store once the Workshop has said what we wear. */
  async function keep(
    own: number | "both" | undefined,
    answers?: unknown,
    paths = {},
  ) {
    const prefix = folder();
    const waits: Record<string, ArrayBuffer> = {};
    const from = {
      ...files(),
      ...paths,
      answers: { "0": await gz(answers ?? everything) },
    };
    await expect(
      transferRecord(
        bucket(),
        container(from),
        prefix,
        made,
        0,
        undefined,
        (part, data) => {
          waits[part] = data;
        },
      ),
    ).resolves.toBe("done");
    const before = await stored(prefix);
    expect(before).toHaveLength(11);
    const store = async (color = own) =>
      waits.answers &&
      storeOurs(
        bucket(),
        prefix,
        "answers",
        waits.answers,
        color,
        made.parts.answers as never,
      );
    await store();
    const head = await (await bucket().get(headKey(prefix)))?.json<Head>();
    const key = (await stored(prefix)).find((k) => !before.includes(k));
    const file = key ? await bucket().get(key) : null;
    return {
      prefix,
      before,
      key,
      store,
      waited: !!waits.answers,
      side: file?.customMetadata?.side,
      named: !!head?.parts.answers,
      answers:
        file &&
        ((await unpackPart(
          "answers",
          await file.arrayBuffer(),
          made,
        )) as Answer[]),
    };
  }

  it("keeps those about our own players, and none of the other side", async () => {
    expect(await keep(ours)).toMatchObject({
      answers: mine,
      side: "a",
      named: true,
    });
    expect(await keep(theirs)).toMatchObject({
      answers: others,
      side: "b",
      named: true,
    });
  });

  it("keeps none of a path that may be theirs, or of a shift with such a path", async () => {
    const paths = (await unpackPart(
      "paths",
      files().paths?.["0"]?.buffer as ArrayBuffer,
      made,
    )) as PathRow[];
    const as = async (side: "b" | null) => ({
      paths: {
        "0": await gz(
          paths.map((p) =>
            p[0] === 9 ? [...p.slice(0, 3), side, ...p.slice(4)] : p,
          ),
        ),
      },
    });
    const kept = async (side: "b" | null) =>
      (await keep(ours, mine, await as(side))).answers?.map((a) => a.path);
    expect(await kept(null)).toEqual([1, 1, 8]);
    expect(await kept("b")).toEqual([1, 1]);
    // Where the team plays itself it is one of ours on either side, but no shift is of both.
    const both = async (side: "b" | null) =>
      (await keep("both", mine, await as(side))).answers?.map((a) => a.path);
    expect(await both(null)).toEqual([1, 1, 8, 9]);
    expect(await both("b")).toEqual([1, 1]);
  });

  it("keeps those of both sides where the team plays itself, and nobody else's", async () => {
    expect(await keep("both")).toMatchObject({
      answers: [...others, ...mine],
      side: "both",
      named: true,
    });
  });

  it.each([
    ["our color is not known", undefined],
    ["nobody wears our color", 9],
  ])("stores and names none when %s", async (_, own) => {
    expect(await keep(own)).toMatchObject({
      waited: true,
      key: undefined,
      named: false,
    });
  });

  it("keeps the record when they are not in form", async () => {
    expect(await keep(ours, [{ ...mine[0], weak: true }])).toMatchObject({
      waited: false,
      key: undefined,
      named: false,
    });
  });

  it("leaves none that nothing names, and loses no record without them", async () => {
    const cut = await keep(undefined);
    const put = bucket().put.bind(bucket());
    const spy = vi
      .spyOn(bucket(), "put")
      .mockImplementation(((key: string, ...rest: [never]) =>
        key.endsWith("head.json")
          ? Promise.reject(new Error("Evicted"))
          : put(key, ...rest)) as R2Bucket["put"]);
    await expect(cut.store(ours)).rejects.toThrow("Evicted");
    spy.mockRestore();
    expect(await stored(cut.prefix)).toHaveLength(cut.before.length + 1);
    await clearRecord(bucket(), cut.prefix, true);
    expect(await stored(cut.prefix)).toEqual(cut.before);

    const kept = await keep(ours);
    await bucket().delete(kept.key as string);
    await clearRecord(bucket(), kept.prefix, true);
    expect(await stored(kept.prefix)).toEqual(kept.before);
  });
});

describe("keeping a record", () => {
  it("stores every file, the head last, and names each of them", async () => {
    const prefix = folder();
    const put = vi.spyOn(bucket(), "put");
    await expect(
      transferRecord(bucket(), container(files()), prefix, made, 0),
    ).resolves.toBe("done");
    expect(put.mock.calls.at(-1)?.[0]).toBe(headKey(prefix));
    const keys = await stored(prefix);
    expect(keys).toHaveLength(11);
    expect(keysForRecord(prefix, made)).toEqual(expect.arrayContaining(keys));
    expect(keysForRecord(prefix)).toEqual([headKey(prefix)]);
  });

  it("goes on where it stopped and changes nothing the second time", async () => {
    const prefix = folder();
    const { head, from } = await long();
    const fetch = container(from);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 0),
    ).resolves.toBe(24);
    expect(fetch).toHaveBeenCalledTimes(24);
    expect(await stored(prefix)).not.toContain(headKey(prefix));
    // Evicted before the place was saved: the same step again.
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 0),
    ).resolves.toBe(24);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 24),
    ).resolves.toBe(48);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 48),
    ).resolves.toBe("done");
    expect(await stored(prefix)).toHaveLength(62);
    fetch.mockClear();
    const put = vi.spyOn(bucket(), "put");
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 48),
    ).resolves.toBe("done");
    expect(fetch).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("leaves nothing when a file the head names is missing", async () => {
    const prefix = folder();
    const from = files();
    delete from.clock;
    await expect(
      transferRecord(bucket(), container(from), prefix, made, 0),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it.each([
    ["a file that is not of the form", "plays", () => gz({ no: "plays" })],
    [
      "a file over the limit",
      "plays",
      async () => new Uint8Array(partBytes("plays").packed + 1),
    ],
    ["parts that do not fit each other", "paths", () => gz([])],
  ])("leaves nothing after %s", async (_, part, wrong) => {
    const prefix = folder();
    const from = files();
    from[part] = { "0": await wrong() };
    await expect(
      transferRecord(bucket(), container(from), prefix, made, 0),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it("refuses a record that is too large altogether", async () => {
    const prefix = folder();
    const half = new Uint8Array(recordBytes / 2 + 1);
    const { places, movement } = made.parts;
    for (const n of [0, 1]) {
      await bucket().put(
        `${prefix}record/places-${places.make}/${n}.gz`,
        files().places?.[n] as Uint8Array,
      );
      await bucket().put(
        `${prefix}record/movement-${movement?.make}/${n}.gz`,
        half,
      );
    }
    await expect(
      transferRecord(bucket(), container(files()), prefix, made, 4),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it("keeps no part it cannot check", async () => {
    const prefix = folder();
    const head = {
      ...made,
      parts: { ...made.parts, facing: made.parts.places },
      prior: made.parts,
    } as unknown as Head;
    await transferRecord(bucket(), container(files()), prefix, head, 0);
    // The answers are of both sides, and wait.
    const { answers: _, ...parts } = made.parts;
    await expect(
      (await bucket().get(headKey(prefix)))?.json(),
    ).resolves.toEqual({ ...made, parts });
  });

  it.each(["answer", "content"])(
    "gives up on a slow container's %s, and the step may be tried again",
    async (slow) => {
      const prefix = folder();
      const late = new AbortController();
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const wait = vi.spyOn(AbortSignal, "timeout").mockImplementation(timeout);
      const fetch = async (_path: string, init?: RequestInit) => {
        // The time runs out while the request or the body is still open.
        expect(init?.signal).toBe(late.signal);
        if (slow === "answer") {
          late.abort();
          return new Promise<Response>(() => {});
        }
        return new Response(new ReadableStream({ pull: () => late.abort() }), {
          headers: { "Content-Length": "30" },
        });
      };
      // The first is the bucket's, the second the container's.
      wait.mockImplementationOnce(timeout).mockReturnValueOnce(late.signal);
      await expect(
        transferRecord(bucket(), fetch, prefix, made, 0),
      ).rejects.toThrow("Took too long");
      expect(wait).toHaveBeenCalledWith(storeWait);
      wait.mockRestore();
      expect(await stored(prefix)).toEqual([]);
      await expect(
        transferRecord(bucket(), container(files()), prefix, made, 0),
      ).resolves.toBe("done");
    },
  );

  const short = () => {
    const list = bucket().list.bind(bucket());
    vi.spyOn(bucket(), "list").mockImplementation((options) =>
      list({ ...options, limit: 7 }),
    );
  };

  it("finds and clears every file, however short a list's page is", async () => {
    const prefix = folder();
    const { head, from } = await long();
    short();
    const fetch = container(from);
    await transferRecord(bucket(), fetch, prefix, head, 0);
    delete (from as Partial<typeof from>).paths;
    await transferRecord(bucket(), fetch, prefix, head, 24);
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 48),
    ).resolves.toBe("refused");
    vi.restoreAllMocks();
    expect(await stored(prefix)).toEqual([]);
  });

  it("writes no head over files that are gone", async () => {
    const prefix = folder();
    const { head, from } = await long();
    const fetch = container(from);
    await transferRecord(bucket(), fetch, prefix, head, 0);
    await transferRecord(bucket(), fetch, prefix, head, 24);
    // Its movement has been checked against it: no later step reads it.
    await bucket().delete(
      `${prefix}record/places-${made.parts.places.make}/0.gz`,
    );
    await expect(
      transferRecord(bucket(), fetch, prefix, head, 48),
    ).resolves.toBe("refused");
    expect(await stored(prefix)).toEqual([]);
  });

  it("stops reading a file at its limit when no length is said", async () => {
    const prefix = folder();
    let pulled = 0;
    const fetch = async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            // Far more than any file may be, and it ends.
            if (++pulled > 1024) c.close();
            else c.enqueue(new Uint8Array(64 * 1024));
          },
        }),
      );
    await expect(
      transferRecord(bucket(), fetch, prefix, made, 0),
    ).resolves.toBe("refused");
    expect(pulled).toBeLessThan(1024);
    expect(await stored(prefix)).toEqual([]);
  });

  it("takes no head over its size limit", () => {
    const head = (word: string) => {
      const later = Object.fromEntries(
        [..."abcdefgh"].map((c) => [
          `later${c}`,
          {
            make: "0".repeat(12),
            of: Object.fromEntries(
              [..."12345678"].map((i) => [`${word}${i}`, word]),
            ),
            from: {},
            files: 1,
          },
        ]),
      );
      const all = { ...made.parts, ...later };
      return { ...made, parts: all, prior: all };
    };
    expect(validHead(head("x"))).toBe(true);
    expect(JSON.stringify(head("x".repeat(60))).length).toBeGreaterThan(
      headBytes,
    );
    expect(validHead(head("x".repeat(60)))).toBe(false);
  });

  it("stops at once when its time is over, and writes nothing", async () => {
    const prefix = folder();
    const limit = new AbortController();
    const put = vi.spyOn(bucket(), "put");
    const fetch = async () => {
      limit.abort();
      return new Promise<Response>(() => {});
    };
    await expect(
      transferRecord(bucket(), fetch, prefix, made, 0, limit.signal),
    ).rejects.toThrow("Took too long");
    expect(put).not.toHaveBeenCalled();
  });

  it("removes a file that lands after it was given up", async () => {
    const prefix = folder();
    const limit = new AbortController();
    const put = bucket().put.bind(bucket());
    let land = () => {};
    const held = new Promise<void>((resolve) => {
      land = resolve;
    });
    vi.spyOn(bucket(), "put").mockImplementationOnce(async (key, data) => {
      limit.abort();
      await held;
      return (await put(key, data)) as R2Object;
    });
    const remove = bucket().delete.bind(bucket());
    let removed = () => {};
    const gone = new Promise<void>((resolve) => {
      removed = resolve;
    });
    vi.spyOn(bucket(), "delete").mockImplementation(async (keys) => {
      await remove(keys);
      removed();
    });
    await expect(
      transferRecord(
        bucket(),
        container(files()),
        prefix,
        made,
        0,
        limit.signal,
      ),
    ).resolves.toBe("refused");
    land();
    await gone;
    expect(await stored(prefix)).toEqual([]);
  });

  it("never tries a given-up name again, though the clearing fails", async () => {
    const prefix = folder();
    const late = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const put = bucket().put.bind(bucket());
    const list = bucket().list.bind(bucket());
    let failing = false;
    vi.spyOn(bucket(), "list").mockImplementation(async (options) => {
      if (failing) throw new Error("No list");
      return list(options);
    });
    const wait = vi.spyOn(AbortSignal, "timeout").mockImplementation(timeout);
    let land = () => {};
    const held = new Promise<void>((resolve) => {
      land = resolve;
    });
    vi.spyOn(bucket(), "put").mockImplementationOnce(async (key, data) => {
      failing = true;
      late.abort();
      await held;
      return (await put(key, data)) as R2Object;
    });
    // The list's, the container's and then the put's own time.
    wait
      .mockImplementationOnce(timeout)
      .mockImplementationOnce(timeout)
      .mockReturnValueOnce(late.signal);
    await expect(
      transferRecord(bucket(), container(files()), prefix, made, 0),
    ).resolves.toBe("refused");
    land();
  });

  it.each([false, true])(
    "clears the whole folder of a record, held: %s",
    async (held) => {
      const prefix = folder();
      await transferRecord(bucket(), container(files()), prefix, made, 0);
      await bucket().put(`${prefix}record/unnamed.gz`, "late");
      short();
      await clearRecord(bucket(), prefix, held);
      vi.restoreAllMocks();
      // A record that is held and whole is left alone.
      expect(await stored(prefix)).toHaveLength(held ? 12 : 0);
    },
  );

  it.each(["head.json", "a named file"])(
    "clears what is left of a held record without %s",
    async (gone) => {
      const prefix = folder();
      await transferRecord(bucket(), container(files()), prefix, made, 0);
      await bucket().delete(
        gone === "head.json"
          ? headKey(prefix)
          : `${prefix}record/places-${made.parts.places.make}/0.gz`,
      );
      await clearRecord(bucket(), prefix, true);
      expect(await stored(prefix)).toEqual([]);
    },
  );

  it("names the files of an earlier make for removal", () => {
    const prefix = folder();
    const prior = { ...made.parts.places, make: "0".repeat(12) };
    expect(
      keysForRecord(prefix, { ...made, prior: { places: prior } } as Head),
    ).toContain(`${prefix}record/places-${prior.make}/0.gz`);
  });
});
