import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { type Dispatch, runner } from "../src/team/coaching/jobs";
import { fillNumbers, sightingsOf } from "../src/team/coaching/record/feet";
import {
  type ReplayManifest,
  type ReplaySpot,
  type ReplayTick,
  validReplayManifest,
  validReplayMap,
} from "../src/team/coaching/replay-format";
import {
  appendSightings,
  findSightings,
  type Sighting,
  sightingBytes,
  sightingLimit,
  validSightings,
} from "../src/team/coaching/replay-sightings";
import {
  clearFilm,
  DeliveryError,
  keysForReplay,
  masterIndex,
  ready,
  startTransfer,
  type Transfer,
  transferParts,
} from "../src/team/coaching/replay-transfer";
import { archivePrefix } from "../src/team/coaching/replays";
import type { ReviewedClip } from "../src/team/coaching/video-api";
import { outbound } from "./setup";

type Contact = Extract<ReplaySpot, { length: 15 }>;
function mark(
  jersey: number | null = 0,
  id = 817,
  x = 1920,
  color = 0,
): Contact {
  return [id, x, 960, 44, 110, null, null, 2, color, 1, 0, 0, 1, 1, jersey];
}
function linked(spot: Contact, previous: 0 | 1, next: 0 | 1) {
  const copy: Contact = [...spot];
  copy[9] = previous;
  copy[12] = previous;
  copy[13] = next;
  return copy;
}
const frame = (...spots: ReplaySpot[]): ReplayTick => [0, 18, 56, 0, spots];
const legacy: ReplaySpot = [1, 1920, 960, 44, 110, null, null, 2, 0, 1, 0, 0];
const span = { start: 6.125, seconds: 1 };
const series = (n = 5) =>
  Array.from({ length: n }, (_, i) => frame(mark(0, 817, 1920 + i * 5)));

describe("A side without a color's name", () => {
  it("shows a sweater in the color of the map, and no color of its own", () => {
    const shown = (code: number) =>
      fillNumbers(
        [frame(mark(null, 1, 1920, 5))],
        0,
        [[1, 12, code, 5, 95, 0, 9]],
        [],
      )[0]?.[4]?.map((spot) => [spot[8], spot[14]]);
    expect(shown(2)).toEqual([[2, 12]]);
    for (const code of [17, 18]) expect(shown(code)).toEqual([[5, 12]]);
  });

  it("gives a jump by its number alone, and none where both sides have it at once", () => {
    const jumps = (...codes: number[]) =>
      sightingsOf(
        codes.map((code, i) => [i + 1, 12, code, 5, 95, 10, 90]),
        [{ start: 0, seconds: 10 }],
      );
    expect(jumps(2)).toEqual([[1000, 12, 2]]);
    expect(jumps(17)).toEqual([[1000, 12]]);
    expect(jumps(1, 17)).toEqual([[1000, 12, 1]]);
    expect(jumps(17, 18)).toEqual([[1000, 12]]);
  });
});

describe("Measured jersey jumps", () => {
  it("takes the first picture of the longest clear run for each jersey in timestamp and number order", () => {
    const ticks = Array.from({ length: 12 }, (_, i) =>
      frame(
        mark(99, 810, 1300),
        mark(i === 3 ? null : 0),
        mark(i === 5 || i === 11 ? null : 1, 819, 2400),
      ),
    );
    const input = structuredClone(ticks);
    expect(findSightings(ticks, { ...span, seconds: 2.4 })).toEqual([
      [6210, 1],
      [6210, 99],
      [7010, 0],
    ]);
    expect(ticks).toEqual(input);
    expect(
      findSightings(ticks, { ...span, seconds: 2.4, plain: true }),
    ).toEqual([]);
  });

  it("keeps the same number in visibly different colors, ordered by jersey then color", () => {
    const ticks = Array.from({ length: 5 }, () =>
      frame(
        mark(82, 811, 1000, 14),
        mark(99, 812, 1400, 1),
        mark(82, 813, 2300, 11),
        mark(0, 814, 2800, 16),
      ),
    );
    expect(findSightings(ticks, span)).toEqual([
      [6210, 0, 16],
      [6210, 82, 11],
      [6210, 82, 14],
      [6210, 99, 1],
    ]);
  });

  it("blocks a matching duplicate and lets an unknown duplicate block every color of that number", () => {
    for (const [color, remaining] of [
      [11, 14],
      [14, 11],
      [0, null],
    ] as const) {
      const ticks = Array.from({ length: 5 }, (_, i) => {
        const extra = mark(82, 814, 2900, color);
        extra[7] = 0;
        return frame(
          mark(82, 811, 1000, 14),
          mark(82, 812, 1800, 11),
          mark(7, 813, 2300),
          ...(i === 2 ? [linked(extra, 0, 0)] : []),
        );
      });
      expect(validReplayMap(ticks, span)).toBe(true);
      const expected: Sighting[] = [[6210, 7]];
      if (remaining) expected.push([6210, 82, remaining]);
      expect(findSightings(ticks, span)).toEqual(expected);
    }
  });

  it("keeps legacy flags separate from sweater colors and requires space even between different colors", () => {
    for (const flag of [-1, 0, 1]) {
      const old: ReplaySpot = [...legacy];
      old[8] = flag;
      const ticks = Array.from({ length: 5 }, () =>
        frame(old, mark(82, 811, 1200, 14)),
      );
      expect(findSightings(ticks, span)).toEqual([[6210, 82, 14]]);
    }
    const crowded = Array.from({ length: 5 }, () =>
      frame(mark(82, 811, 1200, 14), mark(82, 812, 1250, 11)),
    );
    expect(validReplayMap(crowded, span)).toBe(true);
    expect(findSightings(crowded, span)).toEqual([]);
  });

  it("ranks each color and isolated unknown run separately, keeping the earlier tie", () => {
    const track = (colors: number[]) =>
      findSightings(
        colors.map((color) => frame(mark(82, 817, 1920, color))),
        { ...span, seconds: colors.length / 5 },
      );
    expect(track([11, 11, 0, 11, 11])).toEqual([]);
    expect(track([0, 0, 14, 0, 0])).toEqual([]);
    expect(track([11, 11, 14, 14])).toEqual([]);
    expect(
      track([14, 14, 14, 0, 0, 0, 11, 11, 11, 14, 14, 14, 14, 11, 11, 11]),
    ).toEqual([
      [6810, 82],
      [7410, 82, 11],
      [8010, 82, 14],
    ]);
  });

  it("uses actual microsecond samples, including a fractional first exposure and a short last one", () => {
    const offsets = [78231, 244898, 453231, 661565, 869898];
    const ticks = series();
    for (const [i, tick] of ticks.entries()) tick[5] = offsets[i];
    const part = { start: 7.654321, seconds: 0.89 };
    expect(validReplayMap(ticks, part)).toBe(true);
    const jumps = findSightings(ticks, part);
    expect(jumps).toEqual([[7818, 0]]);
    const local = (jumps[0]?.[0] ?? 0) * 1000 - 7654321;
    expect(local).toBeGreaterThanOrEqual(78231 + 50000);
    expect(local).toBeLessThanOrEqual(244898 - 50000);
    // Three tightly packed readings and a long pause do not imply 5 Hz.
    const irregular = [0, 300000, 420000, 530000, 800000];
    for (const [i, tick] of ticks.entries()) tick[5] = irregular[i];
    expect(validReplayMap(ticks, span)).toBe(true);
    expect(findSightings(ticks, span)).toEqual([]);
  });

  it("follows a run of looks 3.75 a second apart", () => {
    const ticks = series();
    for (const [i, tick] of ticks.entries()) tick[5] = 266_933 * i;
    const part = { ...span, seconds: 1.3 };
    expect(validReplayMap(ticks, part)).toBe(true);
    expect(findSightings(ticks, part)).toEqual([[6210, 0]]);
  });

  it("starts only after a real direct link and never labels a brief or legacy observation", () => {
    const first = mark(0);
    first[9] = 0;
    first[12] = 0;
    const ticks = [frame(first), ...series(4)];
    expect(findSightings(ticks, span)).toEqual([[6410, 0]]);
    for (const count of [1, 2])
      expect(
        findSightings(series(count), { ...span, seconds: count / 5 }),
      ).toEqual([]);
    expect(
      findSightings(
        Array.from({ length: 5 }, () => frame(legacy)),
        span,
      ),
    ).toEqual([]);
    expect(findSightings(series(), { ...span, start: -1 })).toEqual([]);
    expect(findSightings(series(), { ...span, seconds: 0.2 })).toEqual([]);
  });

  it("breaks on missing, weak, exchanged, contradicted, clipped or abruptly moving contacts", () => {
    for (const change of [
      { 14: null },
      { 14: 38 },
      { 7: 1 },
      { 1: 2010 },
      { 3: 88 },
      { 4: 220 },
      { 1: 22 },
      { 1: 3818 },
      { 2: 110 },
      { 2: 1919 },
      { 5: 975, 6: 400 },
    ]) {
      const middle = Object.assign(mark(), change);
      const ticks = [...series(2), frame(middle), ...series(2)];
      expect(validReplayMap(ticks, span)).toBe(true);
      expect(findSightings(ticks, span)).toEqual([]);
    }
    const a = mark();
    const b = mark();
    a[8] = 1;
    b[8] = 11;
    expect(
      findSightings([frame(a), frame(mark()), frame(b)], {
        ...span,
        seconds: 0.6,
      }),
    ).toEqual([]);
    const switched = [
      frame(mark()),
      frame(linked(mark(), 1, 0)),
      frame(linked(mark(0, 808), 0, 1)),
      frame(linked(mark(0, 808), 1, 0)),
      frame(linked(mark(0, 809), 0, 0)),
    ];
    expect(validReplayMap(switched, span)).toBe(true);
    expect(findSightings(switched, span)).toEqual([]);
  });

  it("requires room to frame both the helmet and skates in a corrected close-up", () => {
    for (const [x, y, w, h] of [
      [29, 960, 54, 120],
      [3811, 1100, 54, 120],
      [3589, 521, 87, 357],
      [161, 1850, 20, 45],
    ] as const) {
      const ticks = Array.from({ length: 5 }, () =>
        frame(Object.assign(mark(), { 1: x, 2: y, 3: w, 4: h })),
      );
      expect(validReplayMap(ticks, span)).toBe(true);
      expect(findSightings(ticks, span)).toEqual([]);
    }
  });

  it("never spans a missing sample, cut, declared return, or invalid map", () => {
    const missing: ReplayTick = [0, 18, 56, 0, null];
    const outgoing = mark();
    outgoing[13] = 2;
    const returned = mark();
    returned[9] = 0;
    returned[12] = 2;
    const ticks = [
      frame(mark()),
      frame(outgoing),
      frame(),
      frame(returned),
      frame(mark()),
    ];
    expect(validReplayMap(ticks, span)).toBe(true);
    expect(findSightings(ticks, span)).toEqual([]);
    ticks[2] = missing;
    expect(validReplayMap(ticks, span)).toBe(false);
    expect(findSightings(ticks, span)).toEqual([]);
    const bad = [...series(4), frame(mark(100))];
    expect(findSightings(bad, span)).toEqual([]);
    const duplicate = [...series(4), frame(mark(), mark())];
    expect(findSightings(duplicate, span)).toEqual([]);
  });

  it("rejects an unknown color beside a duplicate number and even faint nearby marks", () => {
    for (const other of [
      mark(0, 818, 3300),
      mark(null, 818, 1978),
      mark(85, 818, 1920),
    ]) {
      other[7] = 0;
      other[8] = 11;
      if (other[14] === 85) other[2] += 90;
      const ticks = [
        ...series(2),
        frame(mark(), linked(other, 0, 0)),
        ...series(2),
      ];
      expect(validReplayMap(ticks, span)).toBe(true);
      expect(findSightings(ticks, span)).toEqual([]);
    }
  });
});

function manifest(count = 1): ReplayManifest {
  return {
    version: 1,
    seconds: count + 1,
    lens: [-1.1, 19.89, 0.73],
    parts: Array.from({ length: count }, (_, i) => ({
      start: i + 0.125,
      seconds: 1,
    })),
  };
}
function many(count: number): Sighting[] {
  return Array.from({ length: count }, (_, i) => [
    Math.floor(i / 100) * 1000 + 210,
    i % 100,
  ]);
}

describe("Private sighting format", () => {
  const index: ReplayManifest = {
    ...manifest(2),
    parts: [
      { start: 0.1, seconds: 0.2 },
      { start: 0.3, seconds: 1, plain: true },
      { start: 1.300001, seconds: 0.3 },
      { start: 2, seconds: 1 },
    ],
  };
  it("accepts only ordered distinct game-clock pairs in mapped half-open spans", () => {
    expect(validSightings([], index)).toBe(true);
    expect(
      validSightings(
        [
          [100, 0],
          [100, 99],
          [299, 4],
          [1301, 0],
          [1600, 1],
          [2000, 0],
          [2999, 99],
        ],
        index,
      ),
    ).toBe(true);
    for (const bad of [
      null,
      "[]",
      {},
      [1],
      [[100]],
      [[100, 1, 817]],
      [[100, "1"]],
      [[100, true]],
      [[100, null]],
      [[100, -1]],
      [[100, 100]],
      [[100, 0.5]],
      [[100, NaN]],
      [[Infinity, 1]],
      [[99, 1]],
      [[100.1, 1]],
      [[300, 1]],
      [[1300, 1]],
      [[1601, 1]],
      [[1999, 1]],
      [[3000, 1]],
      [
        [100, 8],
        [100, 8],
      ],
      [
        [100, 0],
        [200, 0],
      ],
      [
        [100, 8],
        [100, 0],
      ],
      [
        [201, 1],
        [200, 2],
      ],
    ])
      expect(validSightings(bad, index)).toBe(false);
    expect(validSightings([[100, 1]], masterIndex(index))).toBe(false);
  });
  it("allows one jump per color in a part and keeps unclassified numbers at separate times", () => {
    const rows: Sighting[] = Array.from({ length: 16 }, (_, i) => [
      100,
      82,
      i + 1,
    ]);
    expect(
      validSightings([...rows, [100, 99], [101, 82], [1301, 82, 1]], index),
    ).toBe(true);
    expect(
      validSightings(
        [
          [100, 82],
          [101, 82, 14],
        ],
        index,
      ),
    ).toBe(true);
    for (const bad of [
      [
        [100, 82, 11],
        [100, 82, 11],
      ],
      [
        [100, 82, 11],
        [101, 82, 14],
        [102, 82, 11],
      ],
      [
        [100, 82, 14],
        [100, 82, 11],
      ],
      [
        [100, 82, 11],
        [100, 82],
      ],
      [
        [100, 82],
        [100, 82, 14],
      ],
      [
        [100, 82, 14],
        [100, 81, 16],
      ],
      [[100, 82, 11, 14]],
      [[100, 1482]],
    ])
      expect(validSightings(bad, index)).toBe(false);
    for (const color of [
      undefined,
      null,
      true,
      "11",
      -1,
      0,
      1.5,
      17,
      NaN,
      Infinity,
    ])
      expect(validSightings([[100, 82, color]], index)).toBe(false);
  });
  it("takes a span only beside a lens, and only one the film program knows", () => {
    const index = manifest(1);
    for (const view of [
      [180, 90],
      [180, 45],
    ])
      expect(validReplayManifest({ ...index, view })).toBe(true);
    for (const view of [
      [180, 72],
      [120, 90],
      [30, 15],
      ["180", 45],
      [0, 45],
      [29.9, 45],
      [180, 14.9],
      [181, 45],
      [180, 0],
      [180, 91],
      [180, NaN],
      [180],
      [180, 45, 1],
      "180x45",
      null,
    ])
      expect(validReplayManifest({ ...index, view })).toBe(false);
    const { lens: _, ...flat } = index;
    expect(validReplayManifest({ ...flat, view: [180, 45] })).toBe(false);
  });
  it("uses the incoming part at a tolerated one-microsecond overlap, never a rounded future start", () => {
    const joined: ReplayManifest = {
      ...manifest(2),
      parts: [
        { start: 0, seconds: 1.000001 },
        { start: 1, seconds: 1, plain: true },
      ],
    };
    expect(validReplayManifest(joined)).toBe(true);
    expect(validSightings([[1000, 0]], joined)).toBe(false);
    joined.parts = [
      { start: 0, seconds: 1.000001, plain: true },
      { start: 1, seconds: 1 },
    ];
    expect(validSightings([[1000, 0]], joined)).toBe(true);
    joined.parts = [{ start: 1.0000004, seconds: 1 }];
    expect(validSightings([[1000, 0]], joined)).toBe(false);
    joined.parts = [{ start: 0.1, seconds: 0.2 }];
    expect(validSightings([[300, 0]], joined)).toBe(false);
  });
  it("bounds a complete list separately from the raw object read limit", () => {
    const data = many(6144);
    expect(sightingLimit).toBe(6144);
    expect(sightingBytes).toBe(128 * 1024);
    expect(JSON.stringify(data).length).toBeLessThan(sightingBytes);
    expect(validSightings(data, manifest(62))).toBe(true);
    expect(validSightings(many(6145), manifest(62))).toBe(false);
    const latest = manifest(62);
    const offset = 14400 - latest.seconds;
    latest.seconds = 14400;
    for (const part of latest.parts) part.start += offset;
    const colors = data.map(
      ([ms, jersey]): Sighting => [ms + offset * 1000, jersey, 16],
    );
    expect(validSightings(colors, latest)).toBe(true);
    expect(JSON.stringify(colors).length).toBeLessThan(sightingBytes);
  });

  it("keeps every rare print when eight colors of #0 recur across 1,024 parts", () => {
    const index: ReplayManifest = {
      ...manifest(),
      seconds: 14400,
      parts: Array.from({ length: 1024 }, (_, i) => ({
        start: i * 14,
        seconds: 14,
      })),
    };
    expect(validReplayManifest(index)).toBe(true);
    const rare: Sighting[] = [];
    let rows: Sighting[] = [];
    for (const [i, span] of index.parts.entries()) {
      const ms = span.start * 1000 + 285;
      const part: Sighting[] = Array.from({ length: 8 }, (_, c) => [
        ms,
        0,
        c + 1,
      ]);
      // Every other print occurs just once, with unclassified readings
      // at separate times from any other color of that number.
      for (let key = i; key < 1700; key += 1024) {
        const color = Math.floor(key / 100);
        const number = key % 100;
        if (number === 0 && color >= 1 && color <= 8) continue;
        const at = ms + (key < 1024 ? 1000 : 2000);
        const row: Sighting = color ? [at, number, color] : [at, number];
        rare.push(row);
        part.push(row);
      }
      rows = appendSightings(rows, part);
    }
    expect(rows).toHaveLength(sightingLimit);
    expect(JSON.stringify(rows).length).toBeLessThan(sightingBytes);
    expect(validSightings(rows, index)).toBe(true);
    expect(rows.filter(([ms]) => ms % 14000 !== 285)).toEqual(rare);
    for (let c = 1; c <= 8; c++) {
      const common = rows.filter(([, n, color]) => n === 0 && color === c);
      expect([556, 557]).toContain(common.length);
      expect(common[0]).toEqual([285, 0, c]);
      expect(common.at(-1)).toEqual([14322285, 0, c]);
    }
  });
});

const film = (env as Env).HONE_FILM;

function jobFor(
  index: ReplayManifest,
  level: Dispatch["level"] = "own",
): Dispatch {
  const id = "10000000-0000-4000-8000-000000000032";
  const teamId = "t";
  return {
    id,
    teamId,
    guildId: "100000000000000002",
    level,
    startsAt: 1,
    endsAt: index.seconds + 1,
    kind: "game",
    request: {
      id,
      level,
      feeds: [],
      assignment: { numbers: [], expectedSide: "home" },
    },
    quote: {
      ...emptyUsage(),
      teamId,
      level,
      jobId: id,
      fixtureId: "game",
      month: "2030-01",
      totalMicros: 0,
      clips: 1,
      summary: false,
      upgrade: false,
      duplicate: false,
      state: "held",
    },
  };
}
function prefixFor(job: Dispatch) {
  return archivePrefix(job.guildId, job.teamId, job.id, job.level === "own");
}
function begin(index: ReplayManifest, job: Dispatch, current?: Transfer) {
  const clips: ReviewedClip[] =
    job.level === "own"
      ? []
      : [
          {
            id: "play",
            angle: "rink",
            start: 0,
            end: index.seconds,
            at: 1,
            score: 90,
            reads: [
              {
                side: "home",
                metric: "touch",
                at: 1,
                observed: true,
                confidence: 1,
                sideConfidence: 1,
              },
            ],
          },
        ];
  const transfer = startTransfer(job, { replay: index, clips }, current);
  if (!transfer) throw new Error("Missing transfer");
  return transfer;
}
const source = (ticks = series()) =>
  vi.fn(async (path: string) => {
    const body = path.endsWith(".json") ? JSON.stringify(ticks) : path;
    return new Response(body, {
      headers: { "Content-Length": String(body.length) },
    });
  });
async function resume(job: Dispatch, transfer: Transfer) {
  const stub = runner(env as Env, job);
  await runInDurableObject(stub, (_, state) =>
    state.storage.kv.put("run", { replay: transfer }),
  );
  await evictDurableObject(stub);
  const saved = await runInDurableObject(stub, (_, state) =>
    state.storage.kv.get<{ replay: Transfer }>("run"),
  );
  if (!saved) throw new Error("Missing checkpoint");
  return saved.replay;
}
function loseAck(path: string) {
  return {
    async put(
      key: string,
      data: string | ReadableStream,
      options?: R2PutOptions,
    ) {
      const result = await film.put(key, data, options);
      if (key === path) throw new Error("lost after write");
      return result;
    },
    delete: film.delete.bind(film),
  } as unknown as R2Bucket;
}

describe("Private sightings during replay transfer", () => {
  it("preserves both sweater colors through eviction and leaves a later unknown sighting separate", async () => {
    const index = manifest(5);
    const job = jobFor(index);
    const transfer = begin(index, job);
    const pair = source(
      Array.from({ length: 5 }, () =>
        frame(mark(82, 811, 1200, 14), mark(82, 812, 2400, 11)),
      ),
    );
    expect(await transferParts(film, pair, job, index, transfer)).toBe(false);
    const expected = [210, 1210, 2210, 3210].flatMap((ms) => [
      [ms, 82, 11],
      [ms, 82, 14],
    ]);
    const saved = await resume(job, transfer);
    expect(saved.sightings).toEqual(expected);
    const unknown = source(Array.from({ length: 5 }, () => frame(mark(82))));
    expect(await transferParts(film, unknown, job, index, saved)).toBe(true);
    const file = await film.get(`${prefixFor(job)}sightings.json`);
    expect(await file?.json()).toEqual([...expected, [4210, 82]]);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("checkpoints only completed parts, resumes without duplication, and deletes all sidecar data on withdrawal", async () => {
    const index = manifest(6);
    index.parts[1] = { start: 1.125, seconds: 1, plain: true };
    const job = jobFor(index);
    const prefix = prefixFor(job);
    const key = `${prefix}sightings.json`;
    const transfer = begin(index, job);
    const load = source();
    const interrupt = async (path: string) =>
      path === "/replay/2.mp4"
        ? new Response(null, { status: 503 })
        : load(path);
    await expect(
      transferParts(film, interrupt, job, index, transfer),
    ).rejects.toBeInstanceOf(DeliveryError);
    expect(transfer.next).toBe(2);
    expect(transfer.sightings).toEqual([[210, 0]]);
    expect(await film.head(key)).toBeNull();
    expect(await film.head(`${prefix}1.json`)).toBeNull();
    const saved = begin(index, job, await resume(job, transfer));
    expect(await transferParts(film, load, job, index, saved)).toBe(true);
    expect(ready(saved)).toEqual({ parts: 6, mapped: true });
    expect(saved).not.toHaveProperty("sightings");
    const file = await film.get(key);
    expect(file?.httpMetadata).toMatchObject({
      contentType: "application/json",
      cacheControl: "private, no-store",
    });
    expect(await file?.json()).toEqual([
      [210, 0],
      [2210, 0],
      [3210, 0],
      [4210, 0],
      [5210, 0],
    ]);
    expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual(
      index,
    );
    const calls = load.mock.calls.length;
    expect(await transferParts(film, load, job, index, saved)).toBe(true);
    expect(load.mock.calls).toHaveLength(calls);
    expect(outbound).not.toHaveBeenCalled();
    await clearFilm(film, keysForReplay(prefix, ready(saved)));
    expect((await film.list({ prefix })).objects).toEqual([]);
  });

  it.each(["sightings.json", "index.json"])(
    "commits the sidecar first and replays a lost %s acknowledgement idempotently",
    async (name) => {
      const index = manifest(5);
      const job = jobFor(index);
      const prefix = prefixFor(job);
      const key = `${prefix}sightings.json`;
      const transfer = begin(index, job);
      const load = source();
      expect(await transferParts(film, load, job, index, transfer)).toBe(false);
      expect(transfer.next).toBe(4);
      expect(await film.head(key)).toBeNull();
      const saved = await resume(job, transfer);
      await expect(
        transferParts(loseAck(prefix + name), load, job, index, saved),
      ).rejects.toBeInstanceOf(DeliveryError);
      expect(ready(saved)).toBeUndefined();
      expect(saved.next).toBe(5);
      const expected = [
        [210, 0],
        [1210, 0],
        [2210, 0],
        [3210, 0],
        [4210, 0],
      ];
      expect(await (await film.get(key))?.json()).toEqual(expected);
      expect(!!(await film.head(`${prefix}index.json`))).toBe(
        name === "index.json",
      );
      const retry = await resume(job, saved);
      load.mockClear();
      expect(await transferParts(film, load, job, index, retry)).toBe(true);
      expect(load).not.toHaveBeenCalled();
      expect(await (await film.get(key))?.json()).toEqual(expected);
      expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual(
        index,
      );
    },
  );

  it("processes every map over a saved master and drops an interrupted publication while retaining just the master", async () => {
    const index = manifest(3);
    const job = jobFor(index);
    const prefix = prefixFor(job);
    const raw = masterIndex(index);
    const master = begin(raw, job);
    master.master = true;
    const load = source();
    expect(await transferParts(film, load, job, raw, master)).toBe(true);
    expect(master).not.toHaveProperty("sightings");
    const key = `${prefix}sightings.json`;
    expect(await film.head(key)).toBeNull();
    const transfer = begin(index, job);
    load.mockClear();
    await expect(
      transferParts(
        loseAck(key),
        load,
        job,
        index,
        transfer,
        undefined,
        master,
      ),
    ).rejects.toBeInstanceOf(DeliveryError);
    expect(load.mock.calls.map(([path]) => path)).toEqual([
      "/replay/0.json",
      "/replay/1.json",
      "/replay/2.json",
    ]);
    expect(await (await film.get(key))?.json()).toEqual([
      [210, 0],
      [1210, 0],
      [2210, 0],
    ]);
    const keep = new Set(keysForReplay(prefix, ready(master)));
    expect(keep.has(key)).toBe(false);
    const discard = keysForReplay(prefix, transfer).filter(
      (path) => !keep.has(path),
    );
    await clearFilm(film, discard);
    expect((await film.list({ prefix })).objects.map((o) => o.key)).toEqual(
      [...keep].sort(),
    );
  });

  it.each(["medium", "deep"] as const)(
    "never stages or keeps a %s scouting sidecar",
    async (level) => {
      const index = manifest(5);
      const job = jobFor(index, level);
      const prefix = prefixFor(job);
      const key = `${prefix}sightings.json`;
      const transfer = begin(index, job);
      const load = source();
      expect(await transferParts(film, load, job, index, transfer)).toBe(false);
      expect(transfer).not.toHaveProperty("sightings");
      expect(await transferParts(film, load, job, index, transfer)).toBe(true);
      expect(await film.head(key)).toBeNull();
      expect(keysForReplay(prefix, ready(transfer))).not.toContain(key);
      expect(await (await film.get(`${prefix}0.json`))?.json()).toEqual(
        series(),
      );
    },
  );

  it("leaves an empty or legacy map without a sidecar, including after a lost publication", async () => {
    const index = manifest();
    const job = jobFor(index);
    const prefix = prefixFor(job);
    const key = `${prefix}sightings.json`;
    await expect(
      transferParts(loseAck(key), source(), job, index, begin(index, job)),
    ).rejects.toBeInstanceOf(DeliveryError);
    expect(await film.head(key)).not.toBeNull();
    const ticks = Array.from({ length: 5 }, () => frame(legacy));
    const transfer = begin(index, job);
    expect(await transferParts(film, source(ticks), job, index, transfer)).toBe(
      true,
    );
    expect(await film.head(key)).toBeNull();
    expect(await (await film.get(`${prefix}0.json`))?.json()).toEqual(ticks);
  });

  it("keeps rare colors and both ends of repeated prints throughout a two-hour game", async () => {
    const index: ReplayManifest = {
      ...manifest(),
      seconds: 7200,
      parts: Array.from({ length: 360 }, (_, i) => ({
        start: 20 * i,
        seconds: 20,
      })),
    };
    const job = jobFor(index);
    const prefix = prefixFor(job);
    const transfer = begin(index, job);
    // Two groups of ten per map. #81 appears on every part in red, once
    // without a known color at the start and once in blue at the end.
    function rink(color: number) {
      const ticks = Array.from({ length: 100 }, () => frame());
      for (const [group, start] of [1, 51].entries()) {
        const skaters = Array.from({ length: 10 }, (_, i) => {
          const number = group * 10 + i;
          if (number === 0 && color !== 4) return mark(81, 1, 800, color);
          return mark(
            number === 19 ? 81 : number,
            number + 1,
            800 + i * 240,
            4,
          );
        });
        ticks[start - 1] = frame(...skaters.map((s) => linked(s, 0, 1)));
        ticks.fill(frame(...skaters), start, start + 2);
        ticks[start + 2] = frame(...skaters.map((s) => linked(s, 1, 0)));
      }
      return JSON.stringify(ticks);
    }
    const first = rink(0);
    const usual = rink(4);
    const last = rink(9);
    const load = async (path: string) => {
      const body =
        path === "/replay/0.json"
          ? first
          : path === "/replay/359.json"
            ? last
            : path.endsWith(".json")
              ? usual
              : path;
      return new Response(body, {
        headers: { "Content-Length": String(body.length) },
      });
    };
    while (!(await transferParts(film, load, job, index, transfer))) {
      expect(transfer.sightings?.length).toBeLessThanOrEqual(sightingLimit);
    }
    const finalMap = await (await film.get(`${prefix}359.json`))?.json<
      ReplayTick[]
    >();
    const blue = [7180285, 81, 9];
    expect(
      findSightings(finalMap ?? [], { start: 7180, seconds: 20 }),
    ).toContainEqual(blue);
    const file = await film.get(`${prefix}sightings.json`);
    expect(file?.size).toBeLessThanOrEqual(sightingBytes);
    const rows = (await file?.json<Sighting[]>()) ?? [];
    expect(rows).toHaveLength(sightingLimit);
    expect(validSightings(rows, index)).toBe(true);
    expect(rows.slice(-20)).toContainEqual(blue);
    expect(rows.slice(0, 10)).toContainEqual([285, 81]);
    expect(rows.at(-1)).toEqual([7190285, 81, 4]);
    const red = rows.filter(
      ([, number, color]) => number === 81 && color === 4,
    );
    expect(red[0]).toEqual([10285, 81, 4]);
    let previous = 0;
    for (const [ms] of red) {
      expect(ms - previous).toBeLessThanOrEqual(60000);
      previous = ms;
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("caps the persisted cursor, survives eviction and finishes remaining movies", async () => {
    const index = manifest(67);
    const job = jobFor(index);
    const prefix = prefixFor(job);
    const transfer = begin(index, job);
    transfer.next = 62;
    transfer.sightings = many(6143);
    const ticks = Array.from({ length: 5 }, () =>
      frame(mark(0), mark(99, 818, 2600)),
    );
    const load = source(ticks);
    const retry = structuredClone(transfer);
    expect(await transferParts(film, load, job, index, transfer)).toBe(false);
    expect(transfer.sightings).toHaveLength(6144);
    expect(transfer.sightings.slice(-2)).toEqual([
      [65210, 0],
      [65210, 99],
    ]);
    const saved = await resume(job, transfer);
    expect(saved.sightings).toEqual(transfer.sightings);
    expect(await transferParts(film, load, job, index, saved)).toBe(true);
    const file = await film.get(`${prefix}sightings.json`);
    expect(file?.size).toBeLessThanOrEqual(sightingBytes);
    const published = (await file?.json<Sighting[]>()) ?? [];
    expect(published).toHaveLength(sightingLimit);
    expect(validSightings(published, index)).toBe(true);
    expect(published.slice(-2)).toEqual([
      [66210, 0],
      [66210, 99],
    ]);
    expect(await film.head(`${prefix}66.mp4`)).not.toBeNull();

    // A movie failure after its map must not evict another entry. Retrying
    // from this shorter checkpoint must yield the exact same catalog.
    const interrupted = async (path: string) =>
      path === "/replay/65.mp4"
        ? new Response(null, { status: 503 })
        : load(path);
    await expect(
      transferParts(film, interrupted, job, index, retry),
    ).rejects.toBeInstanceOf(DeliveryError);
    expect(retry.next).toBe(65);
    expect(retry.sightings?.at(-1)).toEqual([64210, 99]);
    const resumed = begin(index, job, await resume(job, retry));
    expect(await transferParts(film, load, job, index, resumed)).toBe(true);
    expect(await (await film.get(`${prefix}sightings.json`))?.json()).toEqual(
      published,
    );
  });
});
