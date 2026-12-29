import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  drawn,
  type Head,
  headBytes,
  headKey,
  type Loaded,
  type PartName,
  partBytes,
  readHead,
  recordKey,
  type SentHead,
  sentHead,
  unpackPart,
  validHead,
  validPart,
  validSentHead,
} from "../src/team/coaching/record/form";
import {
  countsAs,
  type GameRecord,
  openRecord,
} from "../src/team/coaching/record/judge";
import answers from "./fixtures/record/answers.json";
import cases from "./fixtures/record/cases.json";
import madeUp from "./fixtures/record/made-up.json";
import scoreboard from "./fixtures/record/scoreboard.json";

// Made by video/tests/record_made_up.py. The answers are Python's.
const head = madeUp.head as unknown as Head;
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
const spot = (row: number[] | null) =>
  row && { x: row[0], y: row[1], off: row[2] };

async function parts(): Promise<Loaded> {
  const loaded: Loaded = {};
  for (const [name, files] of Object.entries(madeUp.files)) {
    const minutes: Record<number, unknown> = {};
    for (const [n, gz] of Object.entries(files))
      minutes[Number(n)] = await unpackPart(name as PartName, bytes(gz), head);
    loaded[name as PartName] = minutes;
  }
  return loaded;
}

describe("the form of a record", () => {
  it.each(cases.heads)("head: $name", ({ good, text }) => {
    const data = new TextEncoder().encode(text).buffer;
    if (good) expect(validHead(readHead(data))).toBe(true);
    else expect(() => readHead(data)).toThrow();
  });

  it.each(cases.files)("$part: $name", async ({ part, good, gz }) => {
    const read = unpackPart(part as PartName, bytes(gz), head);
    if (good) await expect(read).resolves.toBeDefined();
    else await expect(read).rejects.toThrow("Not a game record");
  });

  it("keeps the numbers of a reading from the page", () => {
    expect(head.versions).toEqual({
      ...{ places: 1, puck: 1 },
      ...{ answers: 1, skeletons: 1 },
    });
    expect(sentHead(head)).not.toHaveProperty("versions");
  });

  it("reads which networks ran, and keeps that from the page", () => {
    const read = (nets: unknown) =>
      readHead(
        new TextEncoder().encode(JSON.stringify({ ...head, nets })).buffer,
      );
    const nets = { numbers: "ab".repeat(32), "puck-judge": "failed" };
    expect(read(nets).nets).toEqual(nets);
    expect(read({ numbers: "nothing" }).nets).toEqual({ numbers: "nothing" });
    expect(sentHead(read(nets))).not.toHaveProperty("nets");
    for (const bad of [{ puck: "failed" }, { numbers: "lost" }, []])
      expect(() => read(bad)).toThrow();
  });

  it("reads whether a network ran on the graphics chip, and keeps that from the page", () => {
    const read = (forms: unknown) =>
      readHead(
        new TextEncoder().encode(JSON.stringify({ ...head, forms })).buffer,
      );
    expect(read({ numbers: false }).forms).toEqual({ numbers: false });
    expect(sentHead(read({ numbers: true }))).not.toHaveProperty("forms");
    expect(validSentHead({ ...sentHead(head), forms: { numbers: true } })).toBe(
      false,
    );
    for (const bad of [{ "puck-judge": true }, { numbers: 1 }, {}, null])
      expect(() => read(bad)).toThrow();
  });

  it("looks at the size before the content", async () => {
    for (const name of ["places", "plays"] as const)
      await expect(
        unpackPart(name, new ArrayBuffer(partBytes(name).packed + 1), head),
      ).rejects.toThrow();
    expect(() => readHead(new ArrayBuffer(headBytes + 1))).toThrow();
  });

  it("reads attacks and pressure", async () => {
    const play = (kind: string, who: object, values: object) => ({
      ...{ kind, from: 1, to: 9, side: "a", about: null, who, values },
      seen: 40,
    });
    const rows = [
      play("attack", {}, { ended: 0, held: 80 }),
      play("pressure", { carrier: 1, presser: 2 }, { gap_ft: 40, held: 80 }),
    ];
    const packed = new Uint8Array(gzipSync(JSON.stringify(rows))).buffer;
    await expect(unpackPart("plays", packed, head)).resolves.toHaveLength(2);
  });

  it("holds 20,000 paths and no more", () => {
    const rows = Array.from({ length: 20_001 }, (_, n) => [
      ...[n + 1, "skater", 90, null, 0, 0, 1],
    ]);
    expect(validPart("paths", rows.slice(1), head)).toBe(true);
    expect(validPart("paths", rows, head)).toBe(false);
  });

  it("reads what the scoreboard showed, and keeps it from the page", () => {
    const { seconds } = scoreboard;
    const places = { ...head.parts.places, files: seconds / 60 };
    const game = { ...head, seconds, parts: { ...head.parts, places } };
    const good = (part: unknown) => validPart("scoreboard", part, game);
    expect(good(scoreboard.known)).toBe(true);
    expect(good(scoreboard.none)).toBe(true);
    for (const { name, with: wrong } of scoreboard.bad)
      expect(good({ ...scoreboard.known, ...wrong }), name).toBe(false);
    const parts = { ...head.parts, scoreboard: head.parts.paths };
    expect(validHead({ ...head, parts })).toBe(true);
    expect(sentHead({ ...head, parts } as Head)).toEqual(sentHead(head));
  });

  it("does not read a part nobody knows", async () => {
    for (const name of ["facing", "constructor", "../places"]) {
      expect(validPart(name as PartName, [], head)).toBe(false);
      await expect(
        unpackPart(name as PartName, new ArrayBuffer(30), head),
      ).rejects.toThrow();
    }
  });

  it("sends a head without how it was made", () => {
    const later = {
      ...head,
      parts: { ...head.parts, facing: head.parts.places },
      prior: head.parts,
    };
    expect(validHead(later)).toBe(true);
    const sent = sentHead(later);
    expect(validSentHead(sent)).toBe(true);
    expect(sent.parts).toEqual({
      places: { files: 2 },
      movement: { files: 2 },
      paths: { files: 1 },
      shifts: { files: 1 },
      clock: { files: 1 },
      plays: { files: 1 },
      puck: { files: 2 },
    });
    expect(JSON.stringify(sent)).not.toMatch(/make|prior|facing/);
    for (const wrong of [
      head,
      { ...sent, parts: {} },
      { ...sent, parts: { places: { files: 3 } } },
      { ...sent, note: "x" },
    ])
      expect(validSentHead(wrong)).toBe(false);
  });

  it("builds a file's place from checked words only", () => {
    const folder = `replays/${"a".repeat(64)}/game-12/`;
    const make = "0123456789ab";
    expect(recordKey(folder, "places", make, 239, 240)).toBe(
      `${folder}record/places-${make}/239.gz`,
    );
    expect(headKey(folder)).toBe(`${folder}record/head.json`);
    for (const [prefix, part, by, n, files] of [
      [folder, "../places", make, 0, 2],
      [folder, "facing", make, 0, 2],
      [folder, "places", "../../../../", 0, 2],
      [folder, "places", make.toUpperCase(), 0, 2],
      [folder, "places", `${make}\n`, 0, 2],
      [folder, "places", make, 2, 2],
      [folder, "places", make, -1, 2],
      [folder, "places", make, 0.5, 2],
      [folder, "places", make, 0, 241],
      [folder, "plays", make, 1, 2],
      ["", "places", make, 0, 2],
      ["replays/../secrets/", "places", make, 0, 2],
      [folder.slice(0, -1), "places", make, 0, 2],
    ] as const)
      expect(() => recordKey(prefix, part as PartName, by, n, files)).toThrow();
  });

  it("turns a place for drawing", () => {
    expect(drawn([10, 5], 85)).toEqual([10, 80]);
  });
});

// The same table as in video/tests/test_record_judge.py.
it.each([
  ["skater", 49, "unknown"],
  ["skater", 50, "skater"],
  ["goalie", 49, "unknown"],
  ["goalie", 70, "goalie"],
  ["official", 89, "unknown"],
  ["official", 90, "official"],
  ["other", 89, "unknown"],
  ["other", 90, "other"],
  ["unknown", 100, "unknown"],
] as const)("counts a %s who is %i sure as %s", (kind, sure, said) => {
  expect(countsAs(kind, sure)).toBe(said);
});

describe("a side's true color", () => {
  const held = (kits: unknown, sides = head.sides) =>
    validHead({ ...structuredClone(head), sides, kits });

  it("is a lower-case hex of a side whose color is known, or nothing", () => {
    expect(held({})).toBe(true);
    expect(held({ a: "#72b2d5", b: "#6a4d99" }, { a: 14, b: 11 })).toBe(true);
    for (const kits of [
      null,
      { c: "#72b2d5" },
      { a: "#72B2D5" },
      { a: "#72b2d" },
      { a: "red" },
      { a: "#72b2d5;x" },
      { a: 14 },
    ])
      expect(held(kits, { a: 14, b: 11 })).toBe(false);
    expect(held({ a: "#72b2d5" }, { a: null, b: null })).toBe(false);
  });
});

describe("what a record answers", () => {
  function same(record: GameRecord) {
    const ids = [...madeUpIds, 99];
    for (const row of answers) {
      expect(record.present(row.at)).toEqual({ ids: row.ids, seen: row.seen });
      const known = row.of as unknown as Record<
        string,
        [number[] | null, number[] | null, unknown[] | null, unknown[] | null]
      >;
      for (const id of ids) {
        const [him, other, moves, shown] = known[id] ?? [
          null,
          null,
          null,
          null,
        ];
        const { at } = row;
        expect(record.judge(id, at, "him")).toEqual(spot(him));
        expect(record.judge(id, at, "other")).toEqual(spot(other));
        expect(record.movement(id, at)).toEqual(
          moves && {
            speed: moves[0],
            speedOff: moves[1],
            accel: moves[2],
            accelOff: moves[3],
            as: moves[4],
          },
        );
        expect(record.show(id, at)).toEqual(
          shown && { ...spot(shown as number[]), as: shown[3] },
        );
      }
    }
  }
  const madeUpIds = Array.from({ length: 11 }, (_, n) => n + 1);

  it("is what Python answers", async () => {
    const loaded = await parts();
    same(openRecord(head, loaded));
    const { answers: _, ...sent } = loaded; // Not sent to a page.
    same(openRecord(sentHead(head), sent));
  });

  it("does not hang on what was filled in", async () => {
    const loaded = await parts();
    const before = openRecord(head, loaded);
    const other = structuredClone(loaded) as {
      places: Record<number, { x: number[]; how: string; off: number[] }[]>;
      movement: Record<
        number,
        Record<"speed" | "speedOff" | "accel" | "accelOff", number[]>[]
      >;
    };
    for (const [n, rows] of Object.entries(other.places))
      rows.forEach((row, r) => {
        let at = 0;
        let last = 0;
        const move = other.movement[Number(n)]?.[r];
        row.x = row.x.map((step, i) => {
          at += step;
          const filled = row.how[i] === "f";
          const x = filled ? (i * 37) % 800 : at;
          if (filled && move) {
            row.off[i] = 1;
            move.speed[i] = 399;
            move.speedOff[i] = move.accel[i] = move.accelOff[i] = 1;
          }
          const by = x - last;
          last = x;
          return by;
        });
      });
    const after = openRecord(head, other);
    let moved = 0;
    for (let m = 0; m <= 700; m++) {
      const at = m / 10;
      expect(after.present(at)).toEqual(before.present(at));
      for (const id of madeUpIds) {
        for (const as of ["him", "other"] as const)
          expect(after.judge(id, at, as)).toEqual(before.judge(id, at, as));
        expect(after.movement(id, at)).toEqual(before.movement(id, at));
        if (after.show(id, at)?.x !== before.show(id, at)?.x) moved++;
      }
    }
    expect(moved).toBeGreaterThan(30);
  });

  it("refuses shifts of paths there are not", async () => {
    const { paths, shifts } = await parts();
    const rows = (paths?.[0] ?? []) as unknown[][];
    openRecord(head, { paths, shifts });
    for (const some of [
      rows.slice(1),
      rows.map((row) => (row[0] === 1 ? [...row.slice(0, 5), 51, 690] : row)),
      rows.map((row) => (row[0] === 1 ? [...row.slice(0, 5), 50, 689] : row)),
    ])
      expect(() => openRecord(head, { paths: { 0: some }, shifts })).toThrow(
        "do not fit",
      );
    expect(() => openRecord(head, { shifts })).toThrow("do not fit");
  });

  it("refuses what does not belong", async () => {
    const { places, movement } = await parts();
    const sent = sentHead(head);
    const { plays: _, ...fewer } = sent.parts;
    const noPlays: SentHead = { ...sent, parts: fewer };
    expect(() => openRecord(noPlays, { plays: { 0: [] } })).toThrow();
    for (const wrong of [
      { joins: { 0: [] } },
      { places: { 2: [] } },
      { places: { "-1": [] } },
      { places: { 0: [{}] } },
      { movement },
      { places: { 0: places?.[0], 1: [] }, movement },
    ])
      expect(() => openRecord(head, wrong as Loaded)).toThrow();
    const wrong = structuredClone(movement) as Record<
      number,
      { speed: number[]; speedOff: number[] }[]
    >;
    const first = wrong[0]?.[0];
    if (!first) throw new Error("No movement");
    first.speed[470 - 50] = first.speedOff[470 - 50] = 1;
    expect(() => openRecord(head, { places, movement: wrong })).toThrow(
      "do not fit",
    );
    const some = ((movement?.[0] ?? []) as unknown[]).slice(0, 2);
    openRecord(head, { places, movement: { 0: some } });
    expect(() => openRecord({ ...head, seconds: 0 }, {})).toThrow();
  });
});

it("takes a make of sixteen versions, and no more", () => {
  const named = (count: number) => {
    const copy = structuredClone(madeUp.head) as unknown as Head;
    for (const part of Object.values(copy.parts))
      part.of = Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`k${i}`, "v"]),
      );
    return validHead(copy);
  };
  expect(named(16)).toBeTruthy();
  expect(named(17)).toBeFalsy();
});
