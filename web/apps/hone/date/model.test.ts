import { describe, expect, it } from "vitest";
import { keyOf } from "../../../../src/team/coaching/report-key";
import type {
  EvidenceGame,
  Finding,
} from "../../../../src/team/coaching/topics";
import type { HoneData } from "../../../../src/team/coaching/view";
import { honeEntry, honeSearch } from "../links";
import {
  benchOf,
  dateModel,
  dateVisit,
  habitOf,
  playersOn,
  shiftBars,
  subjectKey,
  subjectOf,
} from "./model";

const day = (n: number) => 1_800_000_000 + n * 86_400;
const played = (id: string, n: number, clips: unknown[] = []) =>
  ({
    id,
    title: "Lakers",
    at: day(n),
    hits: 1,
    seen: 2,
    clips,
  }) as unknown as EvidenceGame;
const clip = (id: string, matched: boolean) => ({
  id,
  reel: "game-1",
  at: 40,
  matched,
  score: 90,
  replay: { start: 36, end: 44 },
});
const finding = (key: string, games: EvidenceGame[]) =>
  ({ key, hits: 1, seen: 2, unclear: 0, games }) as unknown as Finding;
const self = { id: "one", name: "Hollander", number: "24" };
const review = {
  gameId: "counted",
  personId: "one",
  name: "Hollander",
  role: "skater",
  title: "Hogs",
  startsAt: day(3),
  seconds: 720,
  shifts: 15,
};
const film = {
  id: "game-9",
  game: "film",
  opponent: "Falcons",
  startsAt: day(4),
  seconds: 3600,
};

const data = (more: object = {}) =>
  ({
    name: "Ice Owls",
    practice: { self, roster: [self] },
    evidence: {
      personal: [
        finding("support", [played("seen", 1, [clip("good", true)])]),
        finding("hold", [
          played("seen", 1, [clip("fix", false)]),
          played("gone", 2),
          played("scrimmage-2026-12-01", 5, [clip("skate", true)]),
        ]),
      ],
      team: [finding("support", [played("seen", 1, [clip("ours", true)])])],
      players: [],
      scouts: [],
      matchups: [],
    },
    reviews: [review],
    replays: [film, { ...film, id: "game-10", game: "s", kind: "scrimmage" }],
    ...more,
  }) as unknown as HoneData;

const me = { kind: "personal" } as const;
const team = { kind: "team" } as const;

describe("one date", () => {
  it("lists every date once, the newest first", () => {
    expect(dateModel(data(), me, "seen").dates.map((d) => d.id)).toEqual([
      "scrimmage-2026-12-01",
      "film",
      "s",
      "counted",
      "gone",
      "seen",
    ]);
  });

  it("knows what there is of a date, each half by itself", () => {
    const standing = (game: string) => dateModel(data(), me, game).standing;
    expect(standing("seen")).toBe("clips");
    expect(standing("gone")).toBe("expired");
    expect(standing("counted")).toBe("counted");
    expect(standing("film")).toBe("film");
    expect(standing("nowhere")).toBe("none");
  });

  it("puts what to improve first and opens on its habit", () => {
    const model = dateModel(data(), me, "seen");
    expect(model.clips.map((c) => [c.id, c.habit])).toEqual([
      ["fix", "hold"],
      ["good", "support"],
    ]);
    expect(habitOf(model)).toBe("hold");
    expect(habitOf(model, "support")).toBe("support");
    expect(habitOf(model, "reset")).toBe("hold");
    expect(habitOf(dateModel(data(), me, "gone"))).toBe("hold");
    expect(habitOf(dateModel(data(), me, "film"))).toBeUndefined();
  });

  it("asks for our side only where film stands alone and nobody told", () => {
    const id = "scrimmage-9";
    const replays = [{ ...film, id }];
    const sides = (filmSides: object | undefined, game = "film") =>
      dateModel(data({ filmSides, replays }), me, game).sides;
    expect(sides({})).toBe(true);
    expect(dateModel(data({ filmSides: {} }), me, "film").sides).toBe(false);
    expect(sides({ [id]: "left" })).toBe(false);
    expect(sides(undefined)).toBe(false);
    expect(sides({}, "seen")).toBe(false);
  });

  it("gives the team no numbers of one person", () => {
    const model = dateModel(data(), team, "counted");
    expect(model.review).toBeUndefined();
    expect(model.standing).toBe("none");
  });

  it("opens a player for the staff only", () => {
    const given = data({
      evidence: {
        personal: [],
        team: [],
        players: [
          { id: "one", findings: [finding("hold", [played("seen", 1)])] },
        ],
      },
    });
    const key = `player-${keyOf("one")}`;
    const player = { kind: "player", id: "one" } as const;
    expect(subjectOf(given, true, key)).toEqual(player);
    expect(subjectKey(player)).toBe(key);
    expect(subjectOf(given, false, key)).toEqual(me);
    expect(subjectOf(given, true, "player-nobody")).toEqual(team);
    expect(subjectOf(data(), false, "team")).toEqual(team);
    expect(playersOn(given, "seen").map((p) => p.id)).toEqual(["one"]);
    expect(playersOn(given, "film")).toEqual([]);
  });

  it("draws every shift against the longest", () => {
    expect(
      shiftBars([30, 60, 60]).map((b) => [b.n, b.share, b.longest]),
    ).toEqual([
      [1, 0.5, false],
      [2, 1, true],
      [3, 1, false],
    ]);
    expect(shiftBars([])).toEqual([]);
  });

  it("comes back from its own address, without a name in it", () => {
    const visit = dateVisit({ kind: "player", id: "one" }, "seen", {
      detail: "hold",
      half: "do",
    });
    const search = honeSearch({ ...visit, watch: "fix" });
    expect(search).toMatchObject({ section: "reviews", half: "do" });
    expect(JSON.stringify(search)).not.toContain("Hollander");
    expect(honeEntry(search)).toMatchObject(visit);
    expect(honeEntry({ section: "reviews" }).page).toBe("reviews");
  });
});

it("keeps the lines and the notes of a date with those who run the team", () => {
  const met = {
    id: "lakers",
    name: "Lakers",
    findings: [finding("support", [played("g-1", 1)])],
    units: [],
    opponent: [],
  };
  const note = (game: string) => ({ game, title: "Lakers", at: 1, note: "Go" });
  const data = {
    evidence: { matchups: [met] },
    notes: [note("g-1"), note("g-2")],
  } as unknown as HoneData;
  const team = { kind: "team" } as const;
  expect(benchOf(data, true, team, "g-1")).toEqual({
    met,
    notes: [note("g-1")],
  });
  expect(benchOf(data, true, team, "g-2").met).toBeUndefined();
  for (const [staff, subject] of [
    [false, team],
    [true, { kind: "personal" }],
  ] as const)
    expect(benchOf(data, staff, subject, "g-1")).toEqual({ notes: [] });
});
