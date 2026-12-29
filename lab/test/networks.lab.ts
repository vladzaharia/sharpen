import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  type Answer,
  maxForm,
  maxNetwork,
  type TaughtPart,
  type Word,
} from "../../src/team/coaching/places/networks";
import openSet from "../../video/open-set.json";
import manifest from "../../video/weights.json";
import { firstOf, missingOf, weightsOf, wordOf } from "../src/networks";
import { PARTS, type Part } from "../src/rules";
import { env, HOUR, lab, learned, NOW, rows, saved, taken } from "./machine";

const DAY = 24 * HOUR;
const FLOOR = manifest.numbers.live;
const PUCK_FLOOR = manifest["puck-judge"].live;
const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const FORM = "f".repeat(64);
const formOf = (onnx: string) => `${FORM.slice(0, 60)}${onnx.slice(0, 4)}`;

const say = (more: Partial<Word> = {}) =>
  (
    exports as unknown as {
      Learning: { networks(said: Word): Promise<Answer> };
    }
  ).Learning.networks({
    v: 1,
    word: "itself",
    failed: [],
    counted: null,
    ...more,
  });
const failed = (sha256: string, inRow = 2) => ({
  failed: [{ part: "numbers" as TaughtPart, sha256, inRow }],
});
const of = (answer: Answer, part: TaughtPart = "numbers") =>
  answer.networks.find((one) => one.part === part);

const sql = (query: string, ...values: unknown[]) =>
  runInDurableObject(lab(), (_, state) =>
    state.storage.sql.exec(query, ...values).toArray(),
  );
type Moves = {
  switchTo(round: string): string | null;
  held(part: Part): boolean;
  back(part: Part, why: string): boolean;
  released(): void;
};
const move = <T>(run: (rounds: Moves) => T) =>
  runInDurableObject(lab(), (instance) =>
    run((instance as unknown as { rounds: Moves }).rounds),
  );
/** Its trial has said yes. */
const switchTo = async (name: string) => {
  await sql(`UPDATE rounds SET yes_at = 1 WHERE name = ?`, name);
  return move((rounds) => rounds.switchTo(name));
};
const round = async (name: string) =>
  (await rows("rounds")).find((one) => one.name === name);
const inBucket = async (key: string) => !!(await env.HONE_WEIGHTS.head(key));

/** A round in its trial that began on `base`, with its network, and its form where it has one. */
async function trial(name: string, onnx: string, base: string = FLOOR) {
  const [part = "", n] = name.split("-");
  const floor = part === "numbers" ? FLOOR : PUCK_FLOOR;
  const net = onnx.replace(/./g, "9").slice(0, 63) + onnx[0];
  const form = part === "numbers" ? formOf(onnx) : null;
  for (const key of [onnx, `nets/${net}`, ...(form ? [form] : [])])
    await env.HONE_WEIGHTS.put(key, "x");
  await sql(
    `INSERT OR IGNORE INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES (?, ?, 1, ?, 1, '[]', ?)`,
    part,
    onnx,
    net,
    Date.now(),
  );
  await sql(
    `INSERT INTO rounds (name, part, n, state, began, ended, base, base_net, program, judge, package, teach, choose,
       onnx, onnx_bytes, onnx_at, net, net_bytes, net_at, form, form_bytes, form_at, floor, share, count_set)
     VALUES (?1, ?2, ?3, 'trial', ?4, ?4, ?5, ?5, 'program-1', 'j', 'x', '[]', '[]', ?6, 1, ?4, ?7, 1, ?4, ?8, ?9, ?10, ?11, 20, ?12)`,
    name,
    part,
    Number(n),
    Date.now(),
    base,
    onnx,
    net,
    form,
    form && 1,
    form && Date.now(),
    floor,
    openSet.sha256,
  );
}
/** The floor as entering it lays it down (rounds.lab.ts). */
const floorEntered = (part: Part = "numbers") =>
  sql(
    `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES (?, ?, 1, 'n', 1, '[]', 0)`,
    part,
    part === "numbers" ? FLOOR : PUCK_FLOOR,
  );
/** A is live and watched. */
async function watched() {
  await say();
  await floorEntered();
  await trial("numbers-1", A);
  expect(await switchTo("numbers-1")).toBeNull();
}

it("keeps the first network of each part in the list of weights", () => {
  for (const part of PARTS)
    expect(weightsOf(part).versions).toHaveProperty(firstOf(part).sha256);
});

describe("which network is live", () => {
  it("is the floor, both parts, until a round goes live", async () => {
    const answer = await say();
    expect(answer.count).toBeNull();
    expect(answer.networks).toEqual([
      {
        part: "numbers",
        floor: FLOOR,
        net: expect.objectContaining({ sha256: FLOOR }),
        since: 0,
        settled: true,
      },
      {
        part: "puck-judge",
        floor: PUCK_FLOOR,
        net: expect.not.objectContaining({ form: expect.anything() }),
        since: 0,
        settled: true,
      },
    ]);
    expect(of(answer)?.net.form?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is the new one with its form after a switch, and stays when the watch is held", async () => {
    await watched();
    expect(of(await say())).toMatchObject({
      net: { sha256: A, form: { sha256: formOf(A) } },
      since: NOW,
      settled: false,
    });
    vi.setSystemTime(NOW + HOUR);
    expect(await move((rounds) => rounds.held("numbers"))).toBe(true);
    expect(of(await say())).toMatchObject({
      net: { sha256: A },
      since: NOW + HOUR,
      settled: true,
    });
    expect(await round("numbers-1")).toMatchObject({ state: "live" });
    // A held one is the store's live one whatever the app's word is.
    expect(of(await say({ word: "released" }))?.net.sha256).toBe(A);
  });

  it("goes back from a watch, keeps the files, and says why", async () => {
    await watched();
    // A round of the other state that began on it ends with it.
    await trial("numbers-2", C, A);
    await sql(`UPDATE rounds SET state = 'passed' WHERE name = 'numbers-2'`);
    vi.setSystemTime(NOW + HOUR);
    expect(await move((rounds) => rounds.back("numbers", "mean"))).toBe(true);
    expect(of(await say())).toMatchObject({
      net: { sha256: FLOOR },
      since: NOW + HOUR,
      settled: true,
    });
    expect(await round("numbers-1")).toMatchObject({ state: "back" });
    expect(await round("numbers-2")).toMatchObject({ state: "closed" });
    expect(await inBucket(A)).toBe(true);
    expect(await inBucket(formOf(A))).toBe(true);
    expect(await inBucket(C)).toBe(false);
    expect((await learned()).exceptions).toContainEqual({
      what: "back",
      part: "numbers",
      bar: "sure",
    });
  });

  it("goes back to the floor when the one before saw a game taken out", async () => {
    await watched();
    await move((rounds) => rounds.held("numbers"));
    vi.setSystemTime(NOW + 14 * DAY);
    await say();
    await trial("numbers-2", B, A);
    expect(await switchTo("numbers-2")).toBeNull();
    await sql(`UPDATE nets SET marked = 1 WHERE onnx = ?`, A);
    await move((rounds) => rounds.back("numbers", "mean"));
    expect(of(await say())?.net.sha256).toBe(FLOOR);
  });

  it("ends a watch and a trial when the app wants released ones, and keeps what was live", async () => {
    await watched();
    await trial("puck-1", B, PUCK_FLOOR);
    const answer = await say({ word: "released" });
    expect(of(answer)).toMatchObject({ net: { sha256: FLOOR }, settled: true });
    expect(await round("numbers-1")).toMatchObject({ state: "closed" });
    expect(await round("puck-1")).toMatchObject({ state: "closed" });
    expect(await inBucket(A)).toBe(true);
    expect(await inBucket(formOf(A))).toBe(true);
    // It never was live.
    expect(await inBucket(B)).toBe(false);
  });

  it("is the floor again once a release names another one", async () => {
    await watched();
    // As after a release: what was switched stands on a floor that is not released any more.
    await sql(`UPDATE rounds SET floor = ?`, C);
    await sql(`UPDATE live SET floor = ?`, C);
    expect(of(await say())).toMatchObject({
      net: { sha256: FLOOR },
      since: 0,
      settled: true,
    });
    expect(await round("numbers-1")).toMatchObject({ state: "closed" });
  });

  it("is not held once a release has closed its watch, though nothing was asked since", async () => {
    await watched();
    await sql(`UPDATE rounds SET floor = ?`, C);
    await sql(`UPDATE live SET floor = ?`, C);
    expect(await move((rounds) => rounds.held("numbers"))).toBe(false);
    expect(await round("numbers-1")).toMatchObject({ state: "closed" });
    expect(of(await say())).toMatchObject({ net: { sha256: FLOOR }, since: 0 });
  });

  it("keeps a network that was live when another round that came to it ends", async () => {
    await watched();
    await move((rounds) => rounds.held("numbers"));
    await trial("numbers-2", A, A);
    await say({ word: "released" });
    expect(await round("numbers-2")).toMatchObject({ state: "closed" });
    expect(await sql(`SELECT 1 FROM nets WHERE onnx = ?`, A)).toHaveLength(1);
  });

  it("is frozen into an order when that is made", async () => {
    await say();
    await floorEntered();
    await saved(400101, "2026-12-01");
    const before = await taken();
    await trial("numbers-1", A);
    expect(await switchTo("numbers-1")).toBeNull();
    await before.begin();
    await before.until(() => !!before.program.order);
    expect(before.program.order?.weights).toMatchObject({
      numbers: { sha256: FLOOR, chip: expect.anything() },
      puck: { sha256: PUCK_FLOOR },
    });
    await before.program.finish();
    await before.over();
    await saved(400102, "2026-12-02");
    const after = await taken();
    await after.begin();
    await after.until(() => !!after.program.order);
    expect(after.program.order?.weights?.numbers).toMatchObject({
      sha256: A,
      chip: { sha256: formOf(A) },
    });
  });

  it("takes back one that the app saw fail twice in a row, once", async () => {
    await watched();
    await move((rounds) => rounds.held("numbers"));
    expect(of(await say(failed(B)))?.net.sha256).toBe(A);
    expect(of(await say(failed(A, 1)))?.net.sha256).toBe(A);
    vi.setSystemTime(NOW + HOUR);
    expect(of(await say(failed(A)))).toMatchObject({
      net: { sha256: FLOOR },
      since: NOW + HOUR,
    });
    vi.setSystemTime(NOW + 2 * HOUR);
    expect(of(await say(failed(A)))).toMatchObject({
      net: { sha256: FLOOR },
      since: NOW + HOUR,
    });
    // The floor does not go back.
    expect(of(await say(failed(FLOOR)))?.since).toBe(NOW + HOUR);
  });

  it("switches one part while the other is not watched", async () => {
    await watched();
    await floorEntered("puck");
    await trial("puck-1", B, PUCK_FLOOR);
    expect(await switchTo("puck-1")).toBe("watch");
    // The end of that watch was all that was missing.
    await move((rounds) => rounds.held("numbers"));
    expect(await round("puck-1")).toMatchObject({ state: "watch" });
    expect(of(await say(), "puck-judge")).toMatchObject({
      net: { sha256: B },
      settled: false,
    });
  });

  it("switches one part again on the fourteenth day and not before", async () => {
    await watched();
    await move((rounds) => rounds.held("numbers"));
    vi.setSystemTime(NOW + 13 * DAY);
    await say();
    await trial("numbers-2", B, A);
    expect(await switchTo("numbers-2")).toBe("days");
    vi.setSystemTime(NOW + 14 * DAY - 1);
    expect(of(await say())?.net.sha256).toBe(A);
    vi.setSystemTime(NOW + 14 * DAY);
    expect(of(await say())?.net.sha256).toBe(B);
  });

  it("counts a way back like a switch for the next of its part, and holds up no way back", async () => {
    await watched();
    vi.setSystemTime(NOW + 5 * DAY);
    await move((rounds) => rounds.back("numbers", "trial"));
    expect(await round("numbers-1")).toMatchObject({ state: "back" });
    vi.setSystemTime(NOW + 18 * DAY);
    await say();
    await trial("numbers-2", B);
    expect(await switchTo("numbers-2")).toBe("days");
    // That of the other part waits for nothing.
    await floorEntered("puck");
    await trial("puck-1", C, PUCK_FLOOR);
    expect(await switchTo("puck-1")).toBeNull();
    await move((rounds) => rounds.held("puck"));
    vi.setSystemTime(NOW + 19 * DAY);
    expect(of(await say())?.net.sha256).toBe(B);
  });
});

describe("what a switch waits for", () => {
  const said = { word: "itself" as const, at: NOW };
  const passed = {
    part: "numbers" as const,
    state: "trial",
    onnx: A,
    onnx_bytes: 1,
    form: FORM,
    form_bytes: 1,
    form_at: 1,
    share: 20,
    count_set: openSet.sha256,
    yes_at: NOW,
  };
  const all = {
    said,
    lastSwitch: null,
    watched: false,
    unmarked: true,
    gone: false,
  };

  it("is named by the first thing that is missing", () => {
    const missing = (more: object = {}, facts: object = {}) =>
      missingOf({ ...passed, ...more }, NOW, { ...all, ...facts });
    expect(missing()).toBeNull();
    expect(missing({ state: "passed" })).toBe("trial");
    expect(missing({ form_at: null })).toBe("form");
    expect(missing({ form: null })).toBe("form");
    expect(missing({ form_bytes: null })).toBe("form");
    expect(missing({ form_bytes: maxForm + 1 })).toBe("form");
    expect(missing({ onnx_bytes: maxNetwork + 1 })).toBe("size");
    // Not counted, over other cuts than those of today, or too low.
    expect(missing({ share: null, count_set: null })).toBe("count");
    expect(missing({ count_set: "0".repeat(64) })).toBe("count");
    expect(missing({ share: 16.7 })).toBe("count");
    expect(missing({}, { said: { ...said, at: NOW - DAY - 1 } })).toBe("app");
    expect(missing({}, { said: { ...said, word: "released" } })).toBe("word");
    expect(missing({}, { unmarked: false })).toBe("taken_out");
    expect(missing({}, { gone: true })).toBe("floor");
    // The judge of the puck has no form and no count.
    expect(missing({ part: "puck", form_at: null, share: null })).toBeNull();
  });

  it("takes a word with every field and no other", () => {
    const word = {
      v: 1,
      word: "itself",
      failed: [{ part: "puck-judge", sha256: A, inRow: 0 }],
      counted: { sha256: A, set: B, share: 20, cuts: 100 },
    };
    expect(wordOf(word)).toEqual(word);
    for (const wrong of [
      { ...word, more: 1 },
      { ...word, word: "both" },
      { ...word, failed: [{ part: "puck", sha256: A, inRow: 0 }] },
      { ...word, failed: Array(5).fill(word.failed[0]) },
      { ...word, counted: { sha256: A, set: B, share: 101, cuts: 1 } },
    ])
      expect(() => wordOf(wrong)).toThrow("bad_request");
  });
});
