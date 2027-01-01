import { describe, expect, it, vi } from "vitest";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type { Recap } from "../../../../src/team/coaching/view";
import type { HubData } from "../data";
import type { FilmDate } from "../reviews/model";
import { ownFilm, teamFilm } from "./own-film";

vi.mock("./row.css?url", () => ({ default: "/row.css" }));
vi.mock("../replay/rink.css?url", () => ({ default: "/rink.css" }));

const at = (day: number) => Date.UTC(2030, 0, day, 17) / 1000;
const date = (day: number) => `2030-01-${day}`;

function scrimmage(day: number, more: Partial<Scrimmage> = {}): Scrimmage {
  const skater = (number: number) => ({
    number,
    role: "skater" as const,
    url: "",
    seconds: 80,
    shifts: 2,
    longest: 50,
    goalsFor: 0,
    goalsAgainst: 0,
    partners: [],
    shiftStarts: [5, 400],
    shiftSeconds: [30, 50],
  });
  return {
    date: date(day),
    startsAt: at(day),
    endsAt: at(day) + 720,
    rink: "Rink",
    opponent: "Visitors",
    offensive: 0,
    goals: [],
    skaters: [skater(18), skater(7)],
    routes: [18, 7].map((number) => ({
      number,
      color: 9,
      shift: 2,
      move: "inside" as const,
      at: 410,
      end: 414,
      line: [
        [10, 10],
        [20, 20],
      ],
    })),
    ...more,
  } as Scrimmage;
}

const recap = (day: number, number = 18, personId = "me") =>
  ({
    kind: "scrimmage",
    role: "skater",
    gameId: `scrimmage-${date(day)}`,
    startsAt: at(day),
    personId,
    number,
  }) as unknown as Recap;

const viewer = (
  sessions: Scrimmage[],
  reviews: Recap[] = [],
  staff = false,
) => ({
  staff,
  data: {
    practice: { self: { id: "me" } },
    scrimmages: { sessions },
    reviews,
  } as unknown as HubData,
});
const personal = { kind: "personal" } as const;
const player = { kind: "player", id: "them" } as const;

describe("Own film", () => {
  it("gives the reader every scrimmage with their jersey, the newest first", () => {
    const mine = { myNumber: 18, myColor: 9 };
    const film = ownFilm(
      viewer([scrimmage(12, mine), scrimmage(19, mine)], [recap(12)]),
      personal,
    );
    expect(film.map((f) => f.game)).toEqual([
      "scrimmage-2030-01-19",
      "scrimmage-2030-01-12",
    ]);
    expect(film[0]?.seconds).toBe(80);
    expect(film[0]?.moments).toEqual([]);
    expect(film[0]?.shifts[1]).toMatchObject({
      from: 400,
      to: 450,
      visit: {
        page: "scrimmages",
        game: "2030-01-19",
        detail: "18",
        at: 400,
        playerView: true,
        bookmark: { at: 400, shift: 1 },
      },
    });
    expect(film[1]?.moments).toMatchObject([
      { shift: 2, at: 410, visit: { page: "scrimmages", at: 410 } },
    ]);
  });

  it("gives staff a player through their link", () => {
    const links = [
      { number: 7, personId: "them", sweater: { colors: [9], color: 9 } },
    ];
    const sessions = [scrimmage(12, { links })];
    const open = viewer(sessions, [recap(12, 7, "them")], true);
    const [film] = ownFilm(open, player);
    expect(film?.skater.number).toBe(7);
    expect(film?.moments).toHaveLength(1);
    expect(ownFilm(open, { kind: "team" })).toEqual([]);
  });

  it("gives nothing for a withheld link, another person or no jersey", () => {
    const held = [{ number: 7, personId: "them", withheld: true as const }];
    expect(
      ownFilm(viewer([scrimmage(12, { links: held })], [], true), player),
    ).toEqual([]);
    const other = [{ number: 7, personId: "somebody" }];
    expect(
      ownFilm(viewer([scrimmage(12, { links: other })], [], true), player),
    ).toEqual([]);
    expect(ownFilm(viewer([scrimmage(12)], [recap(12)]), personal)).toEqual([]);
    expect(
      ownFilm(viewer([scrimmage(12, { myNumber: 99 })]), personal),
    ).toEqual([]);
  });

  it("keeps each date to the jersey worn on it", () => {
    const film = ownFilm(
      viewer(
        [
          scrimmage(19, { myNumber: 7, myColor: 9 }),
          scrimmage(12, { myNumber: 18, myColor: 9 }),
        ],
        // What was seen of another jersey is not theirs.
        [recap(19, 18), recap(12)],
      ),
      personal,
    );
    expect(film.map((f) => [f.skater.number, f.moments.length])).toEqual([
      [7, 0],
      [18, 1],
    ]);
  });
});

describe("Team film", () => {
  const row = (day: number, more: Partial<FilmDate> = {}): FilmDate => ({
    id: `scrimmage-${date(day)}`,
    at: at(day),
    title: "",
    session: "scrimmage",
    list: "scrimmages",
    open: { page: "date", game: `scrimmage-${date(day)}` },
    ...more,
  });
  const game = (day: number) =>
    row(day, { id: `game-${day}`, session: undefined, list: "games" });

  it("counts what the list holds, by its one kind or as dates", () => {
    const words = (film: FilmDate[]) => teamFilm(viewer([]), film).words;
    expect(words([row(19), row(12)])).toBe("2 scrimmages");
    expect(words([game(19)])).toBe("1 game");
    expect(words([row(19), game(12)])).toBe("2 dates");
    expect(words([{ ...game(19), session: "practice" }])).toBe("1 date");
  });

  it("opens the newest date with a recording, as the date itself does", () => {
    const open = viewer([scrimmage(12)]);
    expect(teamFilm(open, [game(19), row(12)]).watch).toEqual({
      page: "scrimmages",
      game: "2030-01-12",
      detail: "",
      at: 0,
    });
    open.data.replays = [
      { id: "tape", game: "game-19" },
    ] as unknown as HubData["replays"];
    expect(teamFilm(open, [game(19), row(12)]).watch).toMatchObject({
      page: "replays",
      game: "tape",
    });
    expect(teamFilm(open, [game(5)]).watch).toBeUndefined();
  });

  it("never opens the reader's own open ice for the team", () => {
    const ice = row(19, { list: "ice", open: { page: "ice", detail: "s" } });
    expect(teamFilm(viewer([]), [ice]).watch).toBeUndefined();
  });

  it("holds the team's moments and nobody's shifts", () => {
    const mine = { myNumber: 18, myColor: 9 };
    const observations = [{ kind: "wide", at: 30, end: 36, read: "Wide" }];
    const seen = { ...mine, observations } as unknown as Partial<Scrimmage>;
    const { moments } = teamFilm(
      viewer([scrimmage(12, mine), scrimmage(19, seen)], [recap(12)]),
      [row(19), row(12)],
    );
    expect(moments).toMatchObject([
      {
        game: "scrimmage-2030-01-19",
        shifts: [],
        moments: [
          { at: 30, shift: undefined, visit: { game: "2030-01-19", at: 30 } },
        ],
      },
    ]);
  });
});
