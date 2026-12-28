import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  chooseScout,
  nextOpponent,
  nextOpponents,
  type ScoutFilm,
  type ScoutSpent,
  scoutLimit,
  scoutMinutes,
  scoutMonth,
} from "../src/team/coaching/auto-scout";
import { teamModule } from "../src/team/module";
import { workshop } from "./helpers";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { seedResults } from "./strength-season";
import { useTeamModule } from "./team-stub";

const day = 86400;
const at = (time: string) => Date.parse(time) / 1000;
const now = at("2027-01-20T20:00:00Z");

const film = (
  key: string,
  ago: number,
  sources: ScoutFilm["sources"],
  change: Partial<ScoutFilm["game"]> = {},
): ScoutFilm => ({
  sources,
  game: {
    key,
    home: "them",
    away: "other",
    homeName: "Them",
    awayName: "Other",
    startsAt: now - ago * day,
    minutes: 75,
    rink: "Kraken Community Iceplex Rink 2",
    venue: "Kraken Community Iceplex",
    surface: "Rink 2",
    ...change,
  },
});
const choose = (
  films: ScoutFilm[],
  spent: ScoutSpent[] = [],
  ownWaiting = false,
) => chooseScout({ opponent: "them", films, spent, ownWaiting, now });
const paid = (change: Partial<ScoutSpent> = {}): ScoutSpent => ({
  opponent: "earlier",
  month: scoutMonth(now),
  micros: 0,
  minutes: 0,
  ...change,
});

describe("choosing a game to scout", () => {
  it("takes our own film or a read game before ordering anything", () => {
    const films = [
      film("new", 2, ["livebarn"]),
      film("read", 9, ["read"]),
      film("own", 20, ["own"]),
    ];
    expect(choose(films)).toMatchObject({ have: { key: "own" } });
    expect(choose(films.slice(0, 2))).toMatchObject({ have: { key: "read" } });
  });

  it("takes the store before a newer game at LiveBarn, at no minutes", () => {
    expect(
      choose([film("new", 2, ["livebarn"]), film("saved", 9, ["store"])]),
    ).toMatchObject({ read: { key: "saved" }, source: "store", minutes: 0 });
  });

  it("buys the latest game, and only one for each opponent", () => {
    const films = [film("old", 9, ["livebarn"]), film("new", 2, ["livebarn"])];
    expect(choose(films)).toMatchObject({
      read: { key: "new" },
      minutes: 90,
    });
    expect(choose(films, [paid({ opponent: "them" })])).toEqual({
      skip: "bought",
    });
  });

  it("holds each team to its month's minutes and dollars", () => {
    const films = [film("new", 2, ["livebarn"])];
    const full = paid({ minutes: scoutLimit.minutes - 89 });
    expect(choose(films, [full])).toEqual({ skip: "minutes" });
    expect(choose(films, [paid({ micros: scoutLimit.micros })])).toEqual({
      skip: "dollars",
    });
    expect(choose(films, [{ ...full, month: "2026-12" }])).toHaveProperty(
      "read",
    );
  });

  it("ends a month at midnight in Los Angeles", () => {
    expect(scoutMonth(at("2027-02-01T07:59:59Z"))).toBe("2027-01");
    expect(scoutMonth(at("2027-02-01T08:00:00Z"))).toBe("2027-02");
  });

  it("lets own film go first", () => {
    expect(choose([film("new", 2, ["livebarn"])], [], true)).toEqual({
      skip: "own_first",
    });
  });

  it("says why nothing can be had", () => {
    expect(choose([])).toEqual({ skip: "no_film" });
    expect(choose([film("gone", 29, ["livebarn"])])).toEqual({
      skip: "no_film",
    });
    expect(choose([film("x", 2, ["livebarn"], { venue: undefined })])).toEqual({
      skip: "no_rink",
    });
    // Not over long enough for LiveBarn to have it whole.
    expect(
      choose([film("x", 0, ["livebarn"], { startsAt: now - 2 * 3600 })]),
    ).toEqual({ skip: "no_film" });
  });

  it("does not call a game bought for another opponent no film", () => {
    const films = [film("shared", 2, ["livebarn"])];
    expect(choose(films, [paid({ key: "shared", opponent: "us" })])).toEqual({
      skip: "bought",
    });
  });

  it("counts every half hour a game touches", () => {
    const start = at("2027-01-20T04:00:00Z");
    expect(scoutMinutes({ startsAt: start, minutes: 60 })).toBe(60);
    expect(scoutMinutes({ startsAt: start + 900, minutes: 75 })).toBe(90);
  });
});

describe("the next opponent", () => {
  let restore = () => {};
  beforeAll(() => {
    restore = useTeamModule(teamModule);
  });
  afterAll(() => restore());

  it("looks past a practice, a cancelled game and a moved one", () =>
    runInDurableObject(workshop(), (_, { storage: { sql } }) => {
      seedTeam(sql, "t");
      for (const [id, n] of [
        ["practice", 1],
        ["off", 2],
        ["game", 3],
      ] as const)
        seedGame(sql, "t", id, n, {});
      const set = (id: string, kind: string, status: string, days: number) =>
        sql.exec(
          `UPDATE games SET kind=?,status=?,starts_at=?,ends_at=?,opponent=?,
             opponent_team_id=NULL WHERE id=?`,
          kind,
          status,
          now + days * day,
          now + days * day + 3600,
          `Club ${id}`,
          id,
        );
      set("practice", "practice", "scheduled", 1);
      set("off", "game", "cancelled", 2);
      set("game", "playoff", "scheduled", 6);
      const next = nextOpponent(sql, "t", now);
      expect(next?.gameId).toBe("game");
      set("game", "playoff", "scheduled", 9);
      expect(nextOpponent(sql, "t", now)?.opponent).toBe(next?.opponent);
      set("game", "playoff", "scheduled", 15);
      expect(nextOpponent(sql, "t", now)).toBeUndefined();
    }));

  it("takes the nearer to even of one day's two, by date while strength is silent", () =>
    runInDurableObject(workshop(), (_, { storage: { sql } }) => {
      seedTeam(sql, "t");
      // We are B: C is close to us, D far behind.
      const goals: Record<string, number> = {
        A: 8,
        "mine-t": 5,
        C: 3,
        D: 1,
      };
      const seed = (days: number) =>
        seedResults(
          sql,
          "p",
          ["A", "mine-t", "C", "D"],
          (team) => goals[team] ?? 0,
          days,
        );
      for (const [id, opponent, start] of [
        ["early", "D", now + day],
        ["late", "C", now + day + 3600],
      ] as const) {
        seedGame(sql, "t", id, 1, {});
        sql.exec(
          `UPDATE games SET status='scheduled',kind='game',starts_at=?,ends_at=?,season_ref='s',
             opponent=?,opponent_ref=?,opponent_team_id=NULL WHERE id=?`,
          start,
          start + 3600,
          opponent,
          opponent,
          id,
        );
      }
      const order = () => nextOpponents(sql, "t", now).map((n) => n.gameId);
      seed(19);
      expect(order()).toEqual(["early", "late"]);
      seed(20);
      expect(order()).toEqual(["late", "early"]);
    }));
});
