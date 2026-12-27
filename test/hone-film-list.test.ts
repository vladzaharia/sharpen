import { Temporal } from "@js-temporal/polyfill";
import { afterEach, describe, expect, it, vi } from "vitest";
import list from "../lab/leagues.json";
import {
  type CalendarFilm,
  halfHours,
  notOnTheList,
  wantedFilm,
} from "../lab/src/allowed";
import { unlistedLeagues, wantedFilms } from "../src/team/coaching/film-list";
import calendar from "./fixtures/film-list-calendar.json";

type Row = [
  number,
  string,
  number,
  string,
  string,
  number | null,
  number | null,
  number | null,
];
const events = calendar.events as Row[];
const teams: Record<string, number | null> = calendar.teams;

const event = ([id, type, sheet, start, end, home, away, league]: Row) => ({
  type: "events",
  id: String(id),
  attributes: {
    event_type_id: type,
    resource_id: sheet,
    start,
    end,
    hteam_id: home,
    vteam_id: away,
    league_id: league,
  },
});

/** An answer of the calendar as it pages and filters it. */
const answer = (rows: Row[], leagues = teams) => {
  return JSON.stringify({
    meta: { page: { total: rows.length } },
    data: rows.map(event),
    included: Object.entries(leagues).map(([id, league]) => ({
      type: "teams",
      id,
      attributes: { league_id: league },
    })),
  });
};

const from = (rows: Row[]) => async (url: string) => {
  const query = new URL(url).searchParams;
  const low = query.get("filter[start__gte]") ?? "";
  const high = query.get("filter[start__lte]") ?? "";
  return answer(rows.filter((row) => row[3] >= low && row[3] <= high));
};

const films = (rows: Row[], first: string, last = first) =>
  wantedFilms(first, last, { ask: from(rows), since: "2026-11-27" });

const LEAGUE_GAMES = [
  399135, 398907, 398905, 398906, 398908, 398912, 398910, 398909, 398911,
  399137, 398916, 398915, 398914, 398913, 399142, 398920, 398917, 398918,
  399145, 398919,
];

/** Sunday January 10 as the calendar has it. */
const session: Row = [
  404831,
  "c",
  3,
  "2027-01-10T16:20:00",
  "2027-01-10T17:20:00",
  14300,
  null,
  3294,
];
const second: Row = [
  404847,
  "c",
  3,
  "2027-01-10T17:30:00",
  "2027-01-10T18:30:00",
  14301,
  null,
  3294,
];
// Two 10A/B teams and no league of its own.
const game: Row = [
  398923,
  "g",
  6,
  "2027-01-03T22:50:00",
  "2027-01-04T00:05:00",
  13913,
  13914,
  null,
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the list of film to save", () => {
  it("gives exactly the league games of a month, never a locker room", async () => {
    const found = await films(events, "2026-11-27", "2026-12-28");
    expect(found.unknown).toEqual([]);
    expect(found.refused).toEqual([]);
    expect(found.films.map((film) => film.game).sort()).toEqual(
      [...LEAGUE_GAMES].sort(),
    );
    expect(events.filter((row) => row[1] === "L").length).toBeGreaterThan(0);
  });

  it("takes a game with no league, and a team that plays in 9B", async () => {
    const found = await films(events, "2027-01-03");
    expect(found.films.map((film) => film.game)).toEqual([
      398924, 398922, 399146, 398921, 398923,
    ]);
    const late = found.films.at(-1);
    expect(late?.league).toBeNull();
    expect(late?.kept).toEqual({ start: game[3], end: game[4] });
    expect(
      found.films.flatMap((film) => halfHours(film.sheet, film.kept)),
    ).toHaveLength(16);
  });

  it("keeps the sessions from 16:20, never earlier", async () => {
    const found = await films(events, "2027-01-10");
    expect(found.films.map((film) => [film.game, film.kept])).toEqual([
      [404831, { start: "2027-01-10T16:20:00", end: "2027-01-10T17:32:00" }],
      [404847, { start: "2027-01-10T17:32:00", end: "2027-01-10T18:38:00" }],
    ]);
    expect(found.films[0]?.colors).toEqual(["Blue", "Purple"]);
    expect(found.films[0]?.endsAt).toBe(Date.parse("2027-01-11T01:32:00Z"));
    const halves = found.films.flatMap((film) =>
      halfHours(film.sheet, film.kept),
    );
    expect(new Set(halves.map((half) => half.start.slice(11, 16)))).toEqual(
      new Set(["16:00", "16:30", "17:00", "17:30", "18:00", "18:30"]),
    );
  });

  it("does not save a session at another time, sheet or team", async () => {
    const moved: Row[] = [
      [
        1,
        "c",
        3,
        "2027-01-10T15:00:00",
        "2027-01-10T16:00:00",
        14300,
        null,
        3294,
      ],
      [2, "c", 2, second[3], second[4], 14301, null, 3294],
    ];
    const found = await films(moved, "2027-01-10");
    expect(found.films).toEqual([]);
    expect(found.refused.map(({ game, why }) => [game, why])).toEqual([
      [1, "time"],
      [2, "sheet"],
    ]);
    const other = await films(
      [[3, "c", 3, session[3], session[4], 14448, null, 3294]],
      "2027-01-10",
    );
    expect(other).toEqual({ films: [], refused: [], unknown: [] });
  });

  it("does not save a sheet that others stand on", async () => {
    const skate = (start: string, end: string): Row => [
      9,
      "k",
      3,
      `2027-01-10T${start}:00`,
      `2027-01-10T${end}:00`,
      null,
      null,
      null,
    ];
    const found = await films(
      [session, second, skate("18:35", "19:35")],
      "2027-01-10",
    );
    expect(found.films.map((film) => film.game)).toEqual([404831]);
    expect(found.refused).toMatchObject([{ game: 404847, why: "shared" }]);
    const before = await films(
      [session, skate("15:30", "16:30")],
      "2027-01-10",
    );
    expect(before.refused).toMatchObject([{ game: 404831, why: "shared" }]);
    // A game that runs past midnight meets what starts after it.
    const night: Row = [
      8,
      "r",
      6,
      "2027-01-04T00:00:00",
      "2027-01-04T01:00:00",
      null,
      null,
      null,
    ];
    expect((await films([game, night], "2027-01-03")).refused).toMatchObject([
      { game: 398923, why: "shared" },
    ]);
  });

  it("knows a film by sheet and start, whatever its number", async () => {
    const [, ...rest] = game;
    const renumbered: Row = [999999, ...rest];
    const [film] = (await films([renumbered], "2027-01-03")).films;
    expect([film?.sheet, film?.start]).toEqual([6, game[3]]);
  });

  it("admits only the leagues of the file, for adults, from its first day", () => {
    const film: CalendarFilm = {
      calendar: "kraken",
      game: 1,
      type: "g",
      sheet: 6,
      start: game[3],
      end: game[4],
      league: null,
      teams: [
        { id: 13913, league: 3239 },
        { id: 2, league: 3239 },
      ],
    };
    expect(wantedFilm(film).ok).toBe(true);
    const youth = [film.teams[0], { id: 2, league: 2999 }];
    expect(wantedFilm({ ...film, teams: youth as never })).toEqual({
      ok: false,
      why: "adults",
    });
    expect(wantedFilm({ ...film, league: 2999 })).toMatchObject({
      why: "adults",
    });
    expect(wantedFilm({ ...film, calendar: "other" }).ok).toBe(false);
    expect(wantedFilm({ ...film, start: "2026-12-20T22:50:00" }).ok).toBe(
      false,
    );
    for (const { bornBy } of [
      ...list.wanted.leagues,
      ...list.wanted.otherLeagues,
      ...list.wanted.sessions,
    ])
      expect(
        Temporal.PlainDate.from(bornBy).add({ years: 18 }).toString() <=
          "2027-01-10",
      ).toBe(true);
  });

  it("counts half hours across the change of the clock", () => {
    const halves = halfHours(1, {
      start: "2027-03-14T01:10:00",
      end: "2027-03-14T03:20:00",
    });
    expect(halves.map((half) => half.start.slice(11, 16))).toEqual([
      "01:00",
      "01:30",
      "03:00",
    ]);
    expect(halves[2]?.at).toBe(Date.parse("2027-03-14T10:00:00Z"));
    // 16:20 is one hour earlier in UTC after the change.
    expect(
      halfHours(3, {
        start: "2027-03-14T16:20:00",
        end: "2027-03-14T17:32:00",
      })[0]?.at,
    ).toBe(Date.parse("2027-03-14T23:00:00Z"));
    expect(() =>
      halfHours(1, {
        start: "2027-03-14T02:30:00",
        end: "2027-03-14T03:30:00",
      }),
    ).toThrow();
  });

  it("knows nothing from a refused or broken answer", async () => {
    const broken = [
      null,
      "",
      "{}",
      JSON.stringify({ data: [], meta: { page: { total: 3 } } }),
      answer([game]).replace('"13913"', '"x"'),
      answer([game]).replace(game[3], "2027-02-30T10:00:00"),
      answer([game]).replace('"resource_id":6', '"resource_id":-6'),
    ];
    for (const body of broken)
      expect(
        await wantedFilms("2027-01-03", "2027-01-03", {
          ask: async () => body,
        }),
      ).toEqual({ films: [], refused: [], unknown: ["2027-01-03"] });
  });

  it("asks once for each day, with no redirect and nothing before the list", async () => {
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("no", { status: 429 }));
    const found = await wantedFilms("2026-12-19", "2026-12-22");
    expect(found.unknown).toEqual(["2026-12-21", "2026-12-22"]);
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(fetched.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("names the leagues that look like ours and are not in the file", async () => {
    const league = (id: number, name: string) => ({
      id: String(id),
      attributes: { name, start_date: "2027-01-10T00:00:00" },
    });
    const data = [
      league(3294, "Adult Learn to Play (Winter 27)"),
      league(3400, "Division 10A"),
      league(3401, "Adult Learn To Play (Spring 27)"),
      league(3299, "Women's Division Registration"),
    ];
    const body = JSON.stringify({ data, meta: { page: { total: 4 } } });
    expect(
      (await unlistedLeagues("2026-12-27", async () => body))?.map(
        ({ id }) => id,
      ),
    ).toEqual([3400, 3401]);
    expect(await unlistedLeagues("2026-12-27", async () => null)).toBeNull();
    expect(notOnTheList(3239, "Division 10A/B")).toBe(false);
  });
});
