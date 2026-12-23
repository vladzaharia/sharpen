import { afterEach, describe, expect, it, vi } from "vitest";
import type { SharpeningHistoryRow } from "../../../src/player/views";
import {
  pairSummaries,
  parseSkates,
  reconcileCuts,
  removeFromLog,
  SKATE_CHANGE,
  type SkateLog,
  savePair,
  saveSkate,
  skatePairs,
  skateSnapshot,
  skateStorageKey,
  suggestions,
  writeSkates,
} from "./skate-log";

const completed: SharpeningHistoryRow = {
  sessionId: "manual:1",
  at: 20,
  description: "Walk-in",
  hollowId: "radius-1_2",
  hollow: '1/2"',
  passes: 6,
  outcome: "sharpened",
};
const source = {
  history: [
    completed,
    {
      ...completed,
      at: 15,
      sessionId: "missed",
      outcome: "not-sharpened" as const,
    },
  ],
  appearances: [
    { gameId: "practice", at: 12, practice: true },
    { gameId: "game", at: 22, practice: false },
  ],
  now: 50,
};
const base = savePair(
  savePair({ pairs: [], entries: [] }, "  Primary  ", 2),
  "Backup",
  1,
);
const first = base.pairs[0]?.id ?? "";
const second = base.pairs[1]?.id ?? "";
const outing = (log: SkateLog, at: number, pair = first) =>
  saveSkate(log, source, pair, { kind: "outing", at }, source.now);
const game = (log: SkateLog, pair = first) =>
  saveSkate(
    log,
    source,
    pair,
    { kind: "game", at: 22, ref: "game" },
    source.now,
  );
const cut = (log: SkateLog, pair = first, pairs = 1) =>
  saveSkate(
    log,
    { ...source, history: [{ ...completed, pairs }] },
    pair,
    { kind: "cut", at: completed.at, ref: completed.sessionId },
    source.now,
  );
const count = (log: SkateLog) => pairSummaries(log).map((pair) => pair.count);

describe("private skate log", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not count suggestions, skipped games, bookings or incomplete work", () => {
    expect(count(base)).toEqual([0, 0]);
    expect(suggestions(base, source, first)).toEqual({
      games: source.appearances,
      cuts: [completed],
    });
    expect(() =>
      saveSkate(
        base,
        source,
        first,
        { kind: "game", at: 22, ref: "skipped" },
        50,
      ),
    ).toThrow();
    for (const ref of ["missed", "reserved", completed.sessionId]) {
      expect(() =>
        saveSkate(base, source, first, { kind: "cut", at: 15, ref }, 50),
      ).toThrow();
    }
    expect(() => outing(base, 51)).toThrow();
    expect(() => outing(base, Number.NaN)).toThrow();
    expect(() => game(base, "another-user")).toThrow();
    expect(() => game(game(base), second)).toThrow();
    const logged = saveSkate(
      base,
      source,
      first,
      { kind: "game", at: 12, ref: "practice" },
      50,
    );
    expect(logged.entries[0]?.kind).toBe("practice");
  });

  it("counts by pair after the latest linked cut, including backdated outings", () => {
    const log = game(outing(outing(base, 14), 23, second));
    expect(count(log)).toEqual([2, 1]);
    expect(count(outing(cut(log), 17))).toEqual([1, 1]);
    const earlier = { ...completed, at: 10, sessionId: "older" };
    const linkedEarlier = saveSkate(
      cut(log),
      { ...source, history: [completed, earlier] },
      first,
      { kind: "cut", at: 10, ref: "older" },
      50,
    );
    expect(count(linkedEarlier)).toEqual([1, 1]);
    const wrongPair = saveSkate(
      log,
      source,
      second,
      { kind: "edit", id: log.entries[2]?.id ?? "", at: 1 },
      50,
    );
    expect(wrongPair.entries.at(-1)?.at).toBe(22);
    expect(count(wrongPair)).toEqual([1, 2]);
    const borrowed = removeFromLog(
      wrongPair,
      wrongPair.entries.at(-1)?.id ?? "",
    );
    expect(count(borrowed)).toEqual([1, 1]);
    expect(suggestions(borrowed, source, second).games).toHaveLength(2);
    expect(count(removeFromLog(borrowed, first))).toEqual([1]);
  });

  it("uses paired work limits and revokes changed, reversed or deleted completions", () => {
    const previous = outing(outing(base, 1), 3, second);
    const linked = cut(previous);
    expect(count(linked)).toEqual([0, 1]);
    expect(() => cut(linked, second)).toThrow();
    expect(() => cut(linked, first, 2)).toThrow();
    const two = cut(linked, second, 2);
    expect(count(two)).toEqual([0, 0]);
    expect(() =>
      saveSkate(
        two,
        source,
        first,
        { kind: "edit", id: two.entries.at(-1)?.id ?? "" },
        50,
      ),
    ).toThrow();
    expect(count(reconcileCuts(two, source))).toEqual([1, 1]);
    expect(reconcileCuts(linked, source)).toBe(linked);
    expect(count(reconcileCuts(linked, { ...source, history: [] }))).toEqual([
      1, 1,
    ]);
    expect(
      count(
        reconcileCuts(linked, {
          ...source,
          history: [{ ...completed, outcome: "not-sharpened" }],
        }),
      ),
    ).toEqual([1, 1]);
    expect(
      count(
        reconcileCuts(linked, {
          ...source,
          history: [{ ...completed, at: 21 }],
        }),
      ),
    ).toEqual([1, 1]);
    expect(reconcileCuts(linked, { ...source, now: 19, history: [] })).toBe(
      linked,
    );
    expect(
      reconcileCuts(linked, {
        ...source,
        historyTruncated: true,
        history: [{ ...completed, at: 40, sessionId: "new" }],
      }),
    ).toBe(linked);
  });

  it("exposes one stable notification key per pair and completed cut cycle", () => {
    const due = outing(game(base), 25);
    expect(pairSummaries(due)[0]).toEqual({
      id: first,
      name: "Primary",
      interval: 2,
      count: 2,
      dueKey: first,
    });
    expect(
      pairSummaries(savePair(outing(due, 28), "Renamed", 3, first))[0]?.dueKey,
    ).toBe(first);
    expect(
      pairSummaries(savePair(due, "Renamed", 4, first))[0]?.dueKey,
    ).toBeUndefined();
    const next = cut(due);
    const key = pairSummaries(next)[0]?.dueKey;
    expect(key).toBe(`${first}.${next.entries.at(-1)?.id}`);
    expect(pairSummaries(outing(next, 32))[0]?.dueKey).toBe(key);
    expect(key).toHaveLength(73);
  });

  it("starts one pair's count again at a shop sharpening not yet linked", () => {
    const one = savePair({ pairs: [], entries: [] }, "Primary", 2);
    const id = one.pairs[0]?.id ?? "";
    const due = outing(outing(one, 25, id), 30, id);
    const shop = [{ ...completed, at: 40, sessionId: "shop" }];
    expect(pairSummaries(due, shop)[0]).toMatchObject({ count: 0 });
    expect(pairSummaries(outing(due, 45, id), shop)[0]).toMatchObject({
      count: 1,
    });
    expect(pairSummaries(savePair(due, "Backup", 2), shop)[0]).toMatchObject({
      count: 2,
    });
  });

  it("refuses invalid names, duplicate pairs, invalid intervals and malformed logs", () => {
    for (const name of [
      "",
      "  ",
      "  baCKup ",
      "A".repeat(33),
      "Bad\nName",
      "Bad\u202eName",
    ])
      expect(() => savePair(base, name, 1)).toThrow();
    for (const n of [0, -1, 1.2, 1000, Number.NaN])
      expect(() => savePair(base, "Test", n)).toThrow();
    expect(parseSkates(null)).toEqual({ pairs: [], entries: [] });
    expect(parseSkates(undefined)).toBeNull();
    expect(parseSkates("{")).toBeNull();
    expect(
      parseSkates(JSON.stringify({ ...base, entries: [null] })),
    ).toBeNull();
    expect(
      parseSkates(
        JSON.stringify({ ...base, pairs: [{ ...base.pairs[0], id: "a" }] }),
      ),
    ).toBeNull();
    const valid = game(base);
    expect(parseSkates(JSON.stringify(valid))).toEqual(valid);
    expect(
      parseSkates(
        JSON.stringify({
          ...valid,
          entries: [...valid.entries, ...valid.entries],
        }),
      ),
    ).toBeNull();
    expect(parseSkates(JSON.stringify({ ...valid, pairs: [] }))).toBeNull();
  });

  it("persists and publishes only the authenticated club and viewer’s summaries, rejecting stale writes", async () => {
    const values = new Map<string, string>();
    const events = new EventTarget();
    const changed = vi.fn();
    events.addEventListener(SKATE_CHANGE, changed);
    vi.stubGlobal("window", events);
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, raw: string) => values.set(key, raw),
      removeItem: (key: string) => values.delete(key),
    });
    const key = skateStorageKey("club", "actor");
    await writeSkates(key, null, game(base));
    expect(changed).toHaveBeenCalledOnce();
    expect(skatePairs("club", "actor")).toEqual(pairSummaries(game(base)));
    expect(skatePairs("club", "someone")).toEqual([]);
    expect(skatePairs("elsewhere", "actor")).toEqual([]);
    expect(skatePairs("", "")).toEqual([]);
    await expect(writeSkates(key, null, base)).rejects.toThrow("changed");
    expect(changed).toHaveBeenCalledOnce();
    await writeSkates(key, skateSnapshot(key) ?? null, {
      pairs: [],
      entries: [],
    });
    expect(values.size).toBe(0);
    vi.stubGlobal("localStorage", undefined);
    expect(skatePairs("club", "actor")).toEqual([]);
  });
});
