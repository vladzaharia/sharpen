import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import {
  type Head,
  headKey,
  isSent,
  isStoredTally,
  PARTS,
  type PathRow,
  partBytes,
  type Shift,
  type StatList,
  sentHead,
  type Tally,
  unpackPart,
  validSentHead,
} from "../src/team/coaching/record/form";
import list from "../src/team/coaching/record/stats.json";
import {
  clearRecord,
  storedTally,
  storeOurs,
  transferRecord,
} from "../src/team/coaching/record/store";
import copy from "../video/vision/record/stats.json";
import madeUp from "./fixtures/record/made-up.json";

const { stats, sums } = list as StatList;
const bucket = () => (env as Env).HONE_FILM;
const made = {
  ...madeUp.head,
  parts: { ...madeUp.head.parts, tally: madeUp.tally.part },
} as unknown as Head;
const packed = { ...madeUp.files, tally: { "0": madeUp.tally.file } };
const [ours, theirs] = [made.sides.a as number, made.sides.b as number];
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const read = async <T>(part: "tally" | "shifts" | "paths") =>
  (await unpackPart(part, bytes(packed[part]["0"]).buffer, made)) as T;
const gz = async (value: unknown) =>
  new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(value)])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
/** The same file with a name of `size` more bytes in its header. */
function longer(file: Uint8Array, size: number) {
  const out = new Uint8Array(file.length + size).fill(97);
  out.set(file.subarray(0, 10));
  out[3] = 8;
  out[9 + size] = 0;
  out.set(file.subarray(10), 10 + size);
  return out;
}
let games = 0;
/** What is kept of the made-up record, with other files of the parts given. */
async function keep(
  own: number | "both" | undefined,
  other: Partial<Record<"tally" | "shifts" | "paths", unknown>> = {},
  head = made,
  before?: (prefix: string) => unknown,
) {
  let waiting: ArrayBuffer | undefined;
  const prefix = `replays/${"d".repeat(64)}/game-${++games}/`;
  const files: Record<string, Record<string, Uint8Array | string>> = {
    ...packed,
  };
  for (const [part, value] of Object.entries(other))
    files[part] = {
      "0": value instanceof Uint8Array ? value : await gz(value),
    };
  const answer = await transferRecord(
    bucket(),
    async (path) => {
      const [, , part, n] = path.split("/");
      const file = files[part as string]?.[n as string];
      if (file === undefined) return new Response(null, { status: 404 });
      const data = typeof file === "string" ? bytes(file) : file;
      return new Response(data, {
        headers: { "Content-Length": String(data.byteLength) },
      });
    },
    prefix,
    head,
    0,
    undefined,
    (part, data) => {
      if (part === "tally") waiting = data;
    },
  );
  // As the runner does once the Workshop has said what we wear.
  const store = async () =>
    waiting &&
    storeOurs(
      bucket(),
      prefix,
      "tally",
      waiting,
      own,
      head.parts.tally as never,
    );
  await before?.(prefix);
  await store();
  const keys = (await bucket().list({ prefix })).objects.map((o) => o.key);
  const named = await (await bucket().get(headKey(prefix)))?.json<Head>();
  return {
    answer,
    prefix,
    keys,
    store,
    waited: !!waiting,
    waiting,
    named,
    file: keys.find((key) => key.includes("tally")),
    tally: (color = own) => storedTally(bucket(), prefix, made, color),
  };
}
const shiftsIn = (tally?: Tally) => [
  ...new Set([...(tally?.rows ?? []), ...(tally?.bins ?? [])].map((r) => r[0])),
];

describe("the list of statistics", () => {
  it("is the same for both languages", () => expect(copy).toEqual(list));

  it("names every statistic and every sum once", () => {
    for (const names of [stats.map((s) => s.id), sums.map((s) => s.key)])
      expect(new Set(names).size).toBe(names.length);
    const known = new Set(sums.map((s) => s.key));
    for (const one of stats)
      for (const sum of one.sums) expect(known).toContain(sum);
  });
});

describe("the statistics about the team, and the times", () => {
  it("come before those that wait for version 3 of the privacy text", () => {
    const first =
      "spread long_wide lines faceoffs ready shift shifts ice rest double together".split(
        " ",
      );
    const ids = stats.map((s) => s.id);
    const there = first.filter((id) => ids.includes(id));
    expect(ids.slice(0, there.length)).toEqual(there);
  });
});

describe("the limits of a tally's file", () => {
  it("takes 512 KB as it is sent and not a byte more", async () => {
    const { packed } = partBytes("tally");
    expect(packed).toBe(512 * 1024);
    const file = bytes(madeUp.tally.file);
    const full = longer(file, packed - file.length);
    await expect(unpackPart("tally", full.buffer, made)).resolves.toEqual(
      await read<Tally>("tally"),
    );
    await expect(
      unpackPart("tally", longer(file, packed - file.length + 1).buffer, made),
    ).rejects.toThrow("Not a game record");
    expect(await keep(ours, { tally: full })).toMatchObject({
      answer: "done",
      waited: true,
    });
    const over = await keep(ours, {
      tally: longer(file, packed - file.length + 1),
    });
    // The record is whole without it.
    expect(over).toMatchObject({ answer: "done", waited: false });
    expect(over.file).toBeUndefined();
    expect(over.named?.parts).toHaveProperty("shifts");
  });

  it("may wait with both teams and is stored with one", async () => {
    const tally = await read<Tally>("tally");
    expect(isStoredTally(tally)).toBe(false);
    for (const some of ["rows", "bins"] as const) {
      const mine = { ...tally, rows: [], bins: [] } as Tally;
      const all = tally[some] as Tally["rows"];
      const one = (rows: Tally["rows"]) => ({ ...mine, [some]: rows });
      expect(isStoredTally(one(all.filter(([shift]) => shift >= 0)))).toBe(
        true,
      );
      expect(isStoredTally(one(all.filter(([shift]) => shift < 0)))).toBe(
        false,
      );
    }
  });
});

describe("whose rows are kept", () => {
  it("keeps the team and our own shifts, and nothing of the other side", async () => {
    const shifts = await read<Shift[]>("shifts");
    for (const [side, color] of [
      ["a", ours],
      ["b", theirs],
    ] as const) {
      const kept = await keep(color);
      expect(kept.answer).toBe("done");
      const mine = shifts.filter((s) => s.side === side).map((s) => s.id);
      expect(mine.length).toBeGreaterThan(0);
      const tally = await kept.tally();
      expect(shiftsIn(tally).sort()).toEqual([0, ...mine].sort());
      const sent = await read<Tally>("tally");
      for (const some of ["rows", "bins"] as const)
        expect(
          tally?.[some].filter(([shift]) => shift === 0).map((r) => r.slice(1)),
        ).toEqual(
          (sent[some] as Tally["rows"])
            .filter(([shift]) => shift === (side === "a" ? 0 : -1))
            .map((r) => r.slice(1)),
        );
      // The file itself, not only what is read of it.
      const raw = await bucket().get(kept.file as string);
      const inside = await unpackPart(
        "tally",
        await (raw as R2ObjectBody).arrayBuffer(),
        made,
      );
      expect(inside).toEqual(tally);
    }
  });

  it("drops a shift nobody knows and one with a path of the other side", async () => {
    const [tally, shifts, paths] = await Promise.all([
      read<Tally>("tally"),
      read<Shift[]>("shifts"),
      read<PathRow[]>("paths"),
    ]);
    const mixed = shifts.find((s) => s.side === "a" && s.parts.length) as Shift;
    const [path] = mixed.parts[0] as Shift["parts"][number];
    const kept = await keep(ours, {
      tally: { ...tally, rows: [...tally.rows, [999, 1, 0, 1, 1]] },
      paths: paths.map((p) =>
        p[0] === path ? [...p.slice(0, 3), "b", ...p.slice(4)] : p,
      ),
    });
    expect(kept.answer).toBe("done");
    const left = shiftsIn(await kept.tally());
    expect(left).toContain(0);
    expect(left).not.toContain(999);
    expect(left).not.toContain(mixed.id);
  });

  it("drops a sum no statistic of the list asks for", async () => {
    const tally = await read<Tally>("tally");
    const kept = await keep(ours, {
      tally: { ...tally, keys: ["unasked", ...tally.keys.slice(1)] },
    });
    const left = await kept.tally();
    expect(left?.keys).toEqual(tally.keys.slice(1));
    const named = ({ keys, rows }: Tally) =>
      rows.map(([shift, period, key, ...sum]) => [
        shift,
        period,
        keys[key],
        ...sum,
      ]);
    const mine = shiftsIn(left);
    expect(named(left as Tally)).toEqual(
      named(tally).filter(
        (r) => mine.includes(r[0] as number) && r[2] !== tally.keys[0],
      ),
    );
  });

  it("drops what another list has counted, before it waits", async () => {
    const tally = await read<Tally>("tally");
    const kept = await keep(ours, {
      tally: { ...tally, list: list.version + 1 },
    });
    expect(kept.waited).toBe(false);
    expect(kept.file).toBeUndefined();
  });

  it("lets no sum wait that the list does not ask for", async () => {
    const tally = await read<Tally>("tally");
    const kept = await keep(undefined, {
      tally: { ...tally, keys: ["unasked", ...tally.keys.slice(1)] },
    });
    const waiting = (await unpackPart(
      "tally",
      kept.waiting as ArrayBuffer,
      made,
    )) as Tally;
    expect(waiting.keys).toEqual(tally.keys.slice(1));
    expect(waiting.rows.length).toBe(
      tally.rows.filter((r) => r[2] !== 0).length,
    );
  });

  it.each(["official", "other", "unknown"] as const)(
    "counts no shift of somebody %s who is marked as ours",
    async (kind) => {
      const [shifts, paths] = await Promise.all([
        read<Shift[]>("shifts"),
        read<PathRow[]>("paths"),
      ]);
      const one = shifts.find((s) => s.side === "a") as Shift;
      const his = new Set(one.parts.map(([path]) => path));
      const as = (sure: number) =>
        paths.map((p) =>
          his.has(p[0]) ? [p[0], kind, sure, ...p.slice(3)] : p,
        );
      // By the shift's own kind, by its paths', and where nobody is sure.
      for (const other of [
        {
          shifts: shifts.map((s) => (s === one ? { ...s, kind } : s)),
          paths: as(100),
        },
        { paths: as(kind === "unknown" ? 100 : 90) },
      ]) {
        const left = shiftsIn(await (await keep(ours, other)).tally());
        expect(left).toContain(0);
        expect(left).not.toContain(one.id);
      }
    },
  );

  it("gives no sum the list has dropped since it was stored", async () => {
    const kept = await keep(ours);
    const tally = (await kept.tally()) as Tally;
    await bucket().put(
      kept.file as string,
      await gz({ ...tally, keys: ["gone", ...tally.keys.slice(1)] }),
      { customMetadata: { side: "a" } },
    );
    const left = await kept.tally();
    expect(left?.keys).toEqual(tally.keys.slice(1));
    expect(left?.rows.length).toBe(tally.rows.filter((r) => r[2] !== 0).length);
    expect(left?.rows.every((r) => r[2] < (left?.keys.length ?? 0))).toBe(true);
  });

  it("is stored once, and brings no record back that was removed", async () => {
    const kept = await keep(ours);
    const at = async () =>
      (await bucket().head(kept.file as string))?.uploaded.getTime();
    const first = [await at(), kept.named];
    await kept.store();
    const again = await bucket().get(headKey(kept.prefix));
    expect([await at(), await again?.json()]).toEqual(first);

    const removed = await keep(ours, {}, made, (prefix) =>
      bucket().delete(headKey(prefix)),
    );
    expect(removed.named).toBeUndefined();
    expect(removed.file).toBeUndefined();
  });

  it("leaves nothing when the record goes while it is stored", async () => {
    const put = bucket().put.bind(bucket());
    const spy = vi.spyOn(bucket(), "put").mockImplementation((async (
      key: string,
      ...rest: [never]
    ) => {
      const result = await put(key, ...rest);
      if (key.includes("tally"))
        await bucket().delete(headKey(key.slice(0, key.indexOf("record/"))));
      return result;
    }) as R2Bucket["put"]);
    const kept = await keep(ours);
    spy.mockRestore();
    expect(kept.named).toBeUndefined();
    expect(kept.file).toBeUndefined();
  });

  it.each([
    ["our color is not known", undefined, made],
    ["nobody wears our color", 9, made],
    [
      "both sides wear it",
      ours,
      { ...made, sides: { a: ours, b: ours } } as Head,
    ],
    [
      "the team plays itself and both sides wear one color",
      "both" as const,
      { ...made, sides: { a: ours, b: ours } } as Head,
    ],
  ])("keeps the record and nothing counted when %s", async (_, own, head) => {
    const kept = await keep(own, {}, head);
    expect(kept.answer).toBe("done");
    expect(kept.file).toBeUndefined();
    expect(kept.named?.parts).not.toHaveProperty("tally");
    expect(kept.named?.parts).toHaveProperty("shifts");
    expect(await kept.tally()).toBeUndefined();
  });

  it("counts everybody who plays on either side where the team plays itself, and no team", async () => {
    const [shifts, tally] = await Promise.all([
      read<Shift[]>("shifts"),
      read<Tally>("tally"),
    ]);
    const kept = (await (await keep("both")).tally()) as Tally;
    const playing = shifts
      .filter((s) => s.kind === "skater" || s.kind === "goalie")
      .map((s) => s.id);
    expect(shiftsIn(kept).sort()).toEqual(playing.sort());
    expect(kept.rows).toEqual(
      tally.rows.filter(([shift]) => playing.includes(shift)),
    );
  });

  it("counts a shift whose side is not known only where the team plays itself", async () => {
    const [shifts, paths] = await Promise.all([
      read<Shift[]>("shifts"),
      read<PathRow[]>("paths"),
    ]);
    const other = {
      shifts: shifts.map((s) => (s.id === 1 ? { ...s, side: null } : s)),
      paths: paths.map((p) => (p[0] === 1 ? p.with(3, null) : p)),
    };
    expect(shiftsIn(await (await keep("both", other)).tally())).toContain(1);
    expect(shiftsIn(await (await keep(ours, other)).tally())).not.toContain(1);
  });

  it("reads one side's counts for no film the team plays itself in, and both sides' for no game", async () => {
    const [one, both] = [await keep(ours), await keep("both")];
    expect(await one.tally("both")).toBeUndefined();
    expect(await both.tally(ours)).toBeUndefined();
    expect(await both.tally(theirs)).toBeUndefined();
    expect(await both.tally("both")).toBeDefined();
  });

  it("reads nothing once our side is corrected, or not known any more", async () => {
    const kept = await keep(ours);
    expect(await kept.tally(ours)).toBeDefined();
    expect(await kept.tally(theirs)).toBeUndefined();
    expect(
      await storedTally(bucket(), kept.prefix, made, undefined),
    ).toBeUndefined();
  });
});

describe("a tally that is stored twice or cut off", () => {
  const waiting = () => bytes(madeUp.tally.file).buffer;
  const again = (prefix: string, own: number | undefined = ours) =>
    storeOurs(
      bucket(),
      prefix,
      "tally",
      waiting(),
      own,
      made.parts.tally as never,
    );
  const left = async (prefix: string) =>
    (await bucket().list({ prefix })).objects.map((o) => o.key).sort();
  /** The next puts go by `during` first, which may stand in for them. */
  function atPut(
    name: string,
    during: (put: () => Promise<R2Object | null>) => Promise<unknown>,
  ) {
    const put = bucket().put.bind(bucket());
    let done = false;
    return vi.spyOn(bucket(), "put").mockImplementation(((
      key: string,
      ...rest: [never]
    ) => {
      if (done || !key.includes(name)) return put(key, ...rest);
      done = true;
      return during(() => put(key, ...rest));
    }) as R2Bucket["put"]);
  }

  it("keeps the file the head names when two overlap", async () => {
    const kept = await keep(undefined);
    const spy = atPut("head.json", async (put) => {
      await again(kept.prefix);
      return put();
    });
    await again(kept.prefix);
    spy.mockRestore();
    expect(await kept.tally(ours)).toBeDefined();
    const all = await left(kept.prefix);
    await clearRecord(bucket(), kept.prefix, true);
    expect(await left(kept.prefix)).toEqual(all);
  });

  it("keeps the file the head names when a put given up lands late", async () => {
    const kept = await keep(undefined);
    let land = () => {};
    let late: Promise<unknown> | undefined;
    const spy = atPut("tally", (put) => {
      vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
      late = new Promise<void>((resolve) => {
        land = resolve;
      }).then(put);
      return late;
    });
    await expect(again(kept.prefix)).rejects.toThrow("Took too long");
    vi.mocked(AbortSignal.timeout).mockRestore();
    await again(kept.prefix);
    land();
    await late;
    spy.mockRestore();
    // What the late write sets off reads the head before it removes anything.
    for (let i = 0; i < 5; i++) await left(kept.prefix);
    expect(await kept.tally(ours)).toBeDefined();
  });

  it("never costs the record when it is missing", async () => {
    const kept = await keep(ours);
    const rest = (await left(kept.prefix)).filter((k) => k !== kept.file);
    await bucket().delete(kept.file as string);
    await clearRecord(bucket(), kept.prefix, true);
    expect(await left(kept.prefix)).toEqual(rest);
  });

  it("leaves no file of ours that nothing names, when cut off before the head", async () => {
    const kept = await keep(undefined);
    const rest = await left(kept.prefix);
    const spy = atPut("head.json", () => Promise.reject(new Error("Evicted")));
    await expect(again(kept.prefix)).rejects.toThrow("Evicted");
    spy.mockRestore();
    // Our side is not known on the next pass.
    await storeOurs(
      bucket(),
      kept.prefix,
      "tally",
      waiting(),
      undefined,
      made.parts.tally as never,
    );
    await clearRecord(bucket(), kept.prefix, true);
    expect(await left(kept.prefix)).toEqual(rest);
  });
});

describe("who is told of a tally", () => {
  it("is in no head that is sent", () => {
    expect(PARTS).toHaveProperty("tally");
    expect(isSent("tally")).toBe(false);
    const sent = sentHead(made);
    expect(sent.parts).not.toHaveProperty("tally");
    expect(validSentHead(sent)).toBe(true);
    expect(
      validSentHead({ ...sent, parts: { ...sent.parts, tally: { files: 1 } } }),
    ).toBe(false);
  });
});
