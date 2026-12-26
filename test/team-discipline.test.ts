import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CHANGED_SHOWING_LATEST } from "../src/copy";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import type { Actor } from "../src/settings";
import {
  applyDisciplineAction,
  applySuspensions,
  disciplineView,
  leagueLinkConfirmed,
  onSuspensionChanged,
  type SuspensionChange,
  type SuspensionRow,
  type SuspensionsInput,
  standing,
} from "../src/team/discipline";
import { addGame, type Who } from "../src/team/games";
import type { LeagueSuspensionRecord } from "../src/team/league/provider";
import { parseSuspensions } from "../src/team/league/sources/khl/khl-pages";
import { SUSPENSION_NOTE_MAX } from "../src/team/limits";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import fixture from "./fixtures/khl/suspensions.html?raw";
import { guildId, namespace, userId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOW = Date.UTC(2026, 11, 9, 20) / 1000;
/** Games in these tests were scheduled a month before they were played. */
const BEFORE = NOW - 30 * 86400;
const ZONE = "America/Los_Angeles";
const LEAGUE = { provider: "khl", leagueRef: "9941" };
const BLUE_ROLE = "200000000000000001";
const RED_ROLE = "200000000000000002";
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const lead = (teamId: string, actorId = "100000000000000301"): Who => ({
  access: { manager: false },
  actorId,
  rank: (id) => (id === teamId ? "captain" : null),
});
const member: Who = {
  access: { manager: false },
  actorId: "100000000000000302",
  rank: () => "player",
};

type Ctx = { sql: SqlStorage; blue: string; red: string };
let sequence = 0;
async function inServer<T>(
  run: (ctx: Ctx) => T | Promise<T>,
  name = `team-discipline-${sequence++}`,
  seed = true,
): Promise<T> {
  return runInDurableObject(namespace().getByName(name), async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const teams = new Profiles(sql);
    const blue = seed
      ? teams.saveTeam({ name: "Blue Team" })
      : (sql
          .exec<{ id: string }>("SELECT id FROM teams WHERE name = 'Blue Team'")
          .one().id as string);
    const red = seed
      ? teams.saveTeam({ name: "Red Team" })
      : (sql
          .exec<{ id: string }>("SELECT id FROM teams WHERE name = 'Red Team'")
          .one().id as string);
    if (seed) {
      for (const [team, role] of [
        [blue, BLUE_ROLE],
        [red, RED_ROLE],
      ])
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          team,
          role,
        );
      for (const [n, role] of [
        [1, BLUE_ROLE],
        [2, BLUE_ROLE],
        [3, RED_ROLE],
      ] as const) {
        sql.exec(
          "INSERT INTO people (id, name) VALUES (?, ?)",
          `p${n}`,
          `Skater ${n}`,
        );
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          `10000000000000040${n}`,
          `p${n}`,
          JSON.stringify([role]),
        );
      }
      linkTeam(sql, blue, "11260");
      linkPlayer(sql, "p1", "900036");
    }
    return run({ sql, blue, red });
  });
}
function linkTeam(
  sql: SqlStorage,
  teamId: string,
  ref: string,
  season = "2143",
  conflict: string | null = null,
) {
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, conflict) VALUES (?, 'khl', '9941', ?, ?, 'test', 0, ?)",
    teamId,
    season,
    ref,
    conflict,
  );
}
function linkPlayer(
  sql: SqlStorage,
  personId: string,
  ref: string,
  conflict: string | null = null,
) {
  sql.exec(
    "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at, conflict) VALUES (?, 'khl', '9941', ?, 'test', 0, ?)",
    personId,
    ref,
    conflict,
  );
}

const record = (
  extra: Partial<LeagueSuspensionRecord> = {},
): LeagueSuspensionRecord => ({
  leagueKey: "9901",
  playerRef: "900036",
  leagueTeamRef: "11260",
  seasonRef: "2143",
  onDate: "2026-12-03",
  division: "Division 1",
  games: 2,
  ...extra,
});
/** A partial page never marks anything missing. */
const page = (
  records: LeagueSuspensionRecord[],
  complete = false,
): SuspensionsInput => ({ coverage: { complete }, suspensions: records });
const apply = (sql: SqlStorage, input: SuspensionsInput, now = NOW) =>
  applySuspensions(sql, LEAGUE, input, now);
const act = (
  sql: SqlStorage,
  who: Who,
  payload: Record<string, unknown>,
  personId?: string,
) =>
  applyDisciplineAction({ sql, who, personId, now: NOW, zone: ZONE }, payload);
const suspensions = (sql: SqlStorage) =>
  sql
    .exec<SuspensionRow>("SELECT * FROM suspensions ORDER BY on_date, id")
    .toArray();
const byKey = (sql: SqlStorage, key: string) =>
  sql
    .exec<SuspensionRow>("SELECT * FROM suspensions WHERE league_key = ?", key)
    .toArray()[0];
const reviews = (sql: SqlStorage) =>
  sql
    .exec<{
      id: string;
      field: string;
      decision: string | null;
      detail: string;
      team_id: string | null;
      updated_at: number;
    }>(
      "SELECT id, field, decision, detail, team_id, updated_at FROM league_review WHERE kind = 'suspension' ORDER BY created_at, rowid",
    )
    .toArray();
const openReviews = (sql: SqlStorage) =>
  reviews(sql).filter((row) => row.decision === null);
/** Everything a repeated apply must leave alone. */
const snapshot = (sql: SqlStorage) => ({
  suspensions: suspensions(sql),
  reviews: reviews(sql),
  audit: sql.exec<{ n: number }>("SELECT COUNT(*) n FROM team_audit").one().n,
  rows: sql
    .exec(
      "SELECT provider, league_ref, league_key, player_ref, league_team_ref, season_ref, on_date, division, games, first_seen, missing_at FROM league_suspension_rows ORDER BY league_key",
    )
    .toArray(),
});
function listen() {
  const changes: SuspensionChange[] = [];
  const stop = onSuspensionChanged((_, change) => {
    // A recount only tells the cards to settle; it changes no suspension.
    if (change.kind !== "recounted") changes.push(change);
  });
  return { changes, stop };
}
const enter = (
  sql: SqlStorage,
  teamId: string,
  personId: string,
  date: string,
  games: number,
) =>
  act(sql, manager, {
    action: "susp-add",
    teamId,
    personId,
    date,
    games,
  }).suspensionId as string;

describe("league suspensions", () => {
  it("applies the fixture once: rows that concern the server, an unlinked player waits", () =>
    inServer(({ sql, blue }) => {
      const parsed = parseSuspensions(fixture);
      const { changes, stop } = listen();
      const first = apply(sql, parsed);
      // Blue is 11260 in season 2143; p1 is 900036.
      expect(first.skipped).toBe(22);
      expect(first.created).toHaveLength(2);
      expect(first.waiting).toEqual(["9470"]);
      expect(byKey(sql, "9472")).toMatchObject({
        person_id: "p1",
        team_id: blue,
        source: "league",
        state: "active",
        on_date: "2026-12-03",
        games: 2,
        entered_by: "league",
      });
      expect(changes.map((change) => change.kind)).toEqual([
        "created",
        "created",
      ]);
      const before = snapshot(sql);
      const again = apply(sql, parsed, NOW + 60);
      expect(again).toMatchObject({ created: [], changed: [], held: [] });
      expect(snapshot(sql)).toEqual(before);
      expect(changes).toHaveLength(2);
      // The link arrives: the waiting row becomes a suspension, once.
      linkPlayer(sql, "p2", "900037");
      expect(
        leagueLinkConfirmed(sql, "khl", "9941", "900037", NOW),
      ).toHaveLength(1);
      expect(byKey(sql, "9470")).toMatchObject({
        person_id: "p2",
        team_id: blue,
      });
      expect(leagueLinkConfirmed(sql, "khl", "9941", "900037", NOW)).toEqual(
        [],
      );
      stop();
    }));

  it("applies a changed length unless a person edited it, and never raises a kept value again", () =>
    inServer(({ sql, blue }) => {
      apply(sql, page([record()]));
      const made = byKey(sql, "9901") as SuspensionRow;
      expect(apply(sql, page([record({ games: 3 })])).changed).toEqual([
        made.id,
      ]);
      const applied = byKey(sql, "9901") as SuspensionRow;
      expect(applied).toMatchObject({
        games: 3,
        version: 1,
        updated_by: "league",
      });
      act(sql, lead(blue), {
        action: "susp-edit",
        id: made.id,
        expectedVersion: 1,
        games: 2,
      });
      expect(JSON.parse(byKey(sql, "9901")?.edited ?? "")).toEqual(["games"]);
      apply(sql, page([record({ games: 3 })]));
      const [held] = openReviews(sql);
      expect(held).toMatchObject({ field: "games", team_id: blue });
      expect(JSON.parse(held?.detail ?? "")).toMatchObject({
        league: 3,
        yours: 2,
      });
      expect(byKey(sql, "9901")?.games).toBe(2);
      const before = snapshot(sql);
      apply(sql, page([record({ games: 3 })]));
      expect(snapshot(sql)).toEqual(before);
      act(sql, lead(blue), {
        action: "susp-review",
        reviewId: held?.id,
        version: held?.updated_at,
        decision: "keep",
      });
      apply(sql, page([record({ games: 3 })]));
      expect(openReviews(sql)).toEqual([]);
      // The same answer delivered twice is done once, and an answer to a row that changed since it was shown is refused.
      act(sql, lead(blue), {
        action: "susp-review",
        reviewId: held?.id,
        version: held?.updated_at,
        decision: "keep",
      });
      expect(openReviews(sql)).toEqual([]);
      // A new league value is a new disagreement; Use league takes it and the field leaves `edited`.
      apply(sql, page([record({ games: 4 })]));
      const [next] = openReviews(sql);
      expect(JSON.parse(next?.detail ?? "")).toMatchObject({
        league: 4,
        yours: 2,
      });
      expect(() =>
        act(sql, manager, {
          action: "susp-review",
          reviewId: next?.id,
          version: (next?.updated_at ?? 0) - 1,
          decision: "apply",
        }),
      ).toThrow(CHANGED_SHOWING_LATEST);
      expect(byKey(sql, "9901")?.games).toBe(2);
      act(sql, manager, {
        action: "susp-review",
        reviewId: next?.id,
        version: next?.updated_at,
        decision: "apply",
      });
      expect(byKey(sql, "9901")).toMatchObject({ games: 4, edited: "[]" });
      apply(sql, page([record({ games: 5 })]));
      expect(byKey(sql, "9901")?.games).toBe(5);
      expect(openReviews(sql)).toEqual([]);
    }));

  it("holds a row no longer listed, never one past the page's window", () =>
    inServer(({ sql }) => {
      const old = record({ leagueKey: "9902", onDate: "2026-09-24" });
      const recent = record({ leagueKey: "9903", onDate: "2026-12-01" });
      const newest = record({ leagueKey: "9904", onDate: "2026-12-05" });
      apply(sql, page([old, recent, newest], true));
      // The page now starts after the old row: it scrolled off, it is not missing.
      const out = apply(sql, page([recent], true));
      expect(out.missing).toEqual(["9904"]);
      const [held] = openReviews(sql);
      expect(held?.field).toBe("listed");
      expect(JSON.parse(held?.detail ?? "")).toMatchObject({
        suspensionId: byKey(sql, "9904")?.id,
      });
      const before = snapshot(sql);
      apply(sql, page([recent], true));
      expect(snapshot(sql)).toEqual(before);
      // A partial page marks nothing.
      expect(apply(sql, page([old])).missing).toEqual([]);
      // Listed again: the review closes and the row is no longer missing.
      apply(sql, page([recent, newest], true));
      expect(openReviews(sql)).toEqual([]);
      expect(
        sql
          .exec(
            "SELECT missing_at FROM league_suspension_rows WHERE league_key = '9904'",
          )
          .one().missing_at,
      ).toBeNull();
      // Lift from the review.
      apply(sql, page([recent], true));
      const [again] = openReviews(sql);
      act(sql, manager, {
        action: "susp-review",
        reviewId: again?.id,
        version: again?.updated_at,
        decision: "apply",
      });
      expect(byKey(sql, "9904")).toMatchObject({
        state: "lifted",
        lift_reason: "league",
      });
      expect(byKey(sql, "9902")?.state).toBe("active");
    }));
});

describe("origin team", () => {
  it("is the one linked team, NULL for a league team not on the server, and held for a conflicted link", () =>
    inServer(({ sql, blue, red }) => {
      apply(sql, page([record()]));
      expect(byKey(sql, "9901")?.team_id).toBe(blue);
      // Suspended with another league team: shown, counts nothing, a C/A of the person's team sets it.
      apply(sql, page([record({ leagueKey: "9902", leagueTeamRef: "9275" })]));
      const elsewhere = byKey(sql, "9902") as SuspensionRow;
      expect(elsewhere.team_id).toBeNull();
      expect(standing(sql, "p1").warnings).toContain("origin-unknown");
      expect(() =>
        act(sql, lead(red), {
          action: "susp-edit",
          id: elsewhere.id,
          expectedVersion: 0,
          teamId: blue,
        }),
      ).toThrow("Only a Captain");
      act(sql, lead(blue), {
        action: "susp-edit",
        id: elsewhere.id,
        expectedVersion: 0,
        teamId: blue,
      });
      expect(byKey(sql, "9902")?.team_id).toBe(blue);
      // A link in conflict: held and counting nothing until a person picks the team.
      linkTeam(sql, red, "13346", "2143", "managed");
      apply(sql, page([record({ leagueKey: "9903", leagueTeamRef: "13346" })]));
      expect(byKey(sql, "9903")).toBeUndefined();
      const [held] = openReviews(sql);
      expect(held).toMatchObject({ field: "origin", team_id: red });
      expect(() =>
        act(sql, lead(blue), {
          action: "susp-review",
          reviewId: held?.id,
          version: held?.updated_at,
          decision: "apply",
          target: red,
        }),
      ).toThrow("Only a Captain");
      act(sql, lead(red), {
        action: "susp-review",
        reviewId: held?.id,
        version: held?.updated_at,
        decision: "apply",
        target: red,
      });
      expect(byKey(sql, "9903")?.team_id).toBe(red);
      apply(sql, page([record({ leagueKey: "9903", leagueTeamRef: "13346" })]));
      expect(openReviews(sql)).toEqual([]);
    }));

  it("names only exact held identities for managers and never changes the choices", () =>
    inServer(({ sql, blue, red }) => {
      linkPlayer(sql, "p2", "900099", "managed");
      linkTeam(sql, red, "13346", "2143", "managed");
      apply(
        sql,
        page([
          record({ playerRef: "900099" }),
          record({ leagueKey: "9903", leagueTeamRef: "13346" }),
        ]),
      );
      const read = (who: Who, id: string, field: string) =>
        disciplineView(sql, who, id)?.reviews.find(
          (row) => row.field === field,
        );
      const insertPlayer = (provider: string, ref: string, name: string) =>
        sql.exec(
          "INSERT INTO league_players (provider,league_ref,player_ref,name,seen_at) VALUES (?,?,'900099',?,?)",
          provider,
          ref,
          name,
          NOW,
        );
      const insertTeam = (ref: string, season: string, name: string) =>
        sql.exec(
          "INSERT INTO league_teams (provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES (?,?,?,'13346',?,?)",
          LEAGUE.provider,
          ref,
          season,
          name,
          NOW,
        );
      insertPlayer(LEAGUE.provider, "unrelated", "Other player");
      insertPlayer("unrelated", LEAGUE.leagueRef, "Other provider");
      insertTeam("unrelated", "2143", "Other team");
      insertTeam(LEAGUE.leagueRef, "2142", "Old team");
      const person = read(manager, blue, "person");
      const origin = read(manager, red, "origin");
      expect(person).toMatchObject({
        league: "900099",
        options: [{ value: "p2", label: "Skater 2" }],
      });
      expect(origin).toMatchObject({
        league: "13346",
        options: [{ value: red, label: "Red Team" }],
      });
      expect(person).not.toHaveProperty("leagueLabel");
      expect(origin).not.toHaveProperty("leagueLabel");
      insertPlayer(LEAGUE.provider, LEAGUE.leagueRef, "  Skater A  ");
      insertTeam(LEAGUE.leagueRef, "2143", "New team");
      expect(read(manager, blue, "person")).toEqual({
        ...person,
        leagueLabel: "Skater A",
      });
      expect(read(manager, red, "origin")).toEqual({
        ...origin,
        leagueLabel: "New team",
      });
      expect(read(lead(blue), blue, "person")).not.toHaveProperty(
        "leagueLabel",
      );
      expect(read(lead(red), red, "origin")).not.toHaveProperty("leagueLabel");
      expect(disciplineView(sql, member, blue)).toBeNull();
      sql.exec(
        "INSERT INTO forgotten_league_players (provider, league_ref, player_ref) VALUES (?, ?, '900099')",
        LEAGUE.provider,
        LEAGUE.leagueRef,
      );
      expect(read(manager, blue, "person")).toEqual(person);
      sql.exec(
        "UPDATE league_suspension_rows SET league_team_ref='changed' WHERE league_key='9903'",
      );
      expect(read(manager, red, "origin")).toEqual(origin);
    }));

  it("holds a player whose link is in conflict", () =>
    inServer(({ sql, blue }) => {
      linkPlayer(sql, "p2", "900099", "managed");
      apply(sql, page([record({ playerRef: "900099" })]));
      expect(suspensions(sql)).toEqual([]);
      const [held] = openReviews(sql);
      expect(held).toMatchObject({ field: "person", team_id: blue });
      expect(() =>
        act(sql, lead(blue), {
          action: "susp-review",
          reviewId: held?.id,
          version: held?.updated_at,
          decision: "apply",
          target: "p3",
        }),
      ).toThrow("Choose a player on the team.");
      // Only the people the review offers can be chosen, even by a manager.
      expect(() =>
        act(sql, manager, {
          action: "susp-review",
          reviewId: held?.id,
          version: held?.updated_at,
          decision: "apply",
          target: "p3",
        }),
      ).toThrow("Choose a player.");
      // The named choices go to a manager only.
      expect(
        disciplineView(sql, manager, blue)?.reviews[0]?.options?.length,
      ).toBeGreaterThan(0);
      expect(disciplineView(sql, lead(blue), blue)?.reviews[0]?.options).toBe(
        null,
      );
      act(sql, lead(blue), {
        action: "susp-review",
        reviewId: held?.id,
        version: held?.updated_at,
        decision: "apply",
        target: "p2",
      });
      expect(byKey(sql, "9901")).toMatchObject({
        person_id: "p2",
        team_id: blue,
      });
    }));
});

describe("pairing with entered suspensions", () => {
  it("replaces an equal entry with the league row; its served games and appeal follow", () =>
    inServer(({ sql, blue }) => {
      const entry = enter(sql, blue, "p1", "2026-12-01", 2);
      const game = addGame(sql, manager, ZONE, BEFORE, {
        teamId: blue,
        date: "2026-12-04",
        time: "20:00",
      });
      act(sql, lead(blue), {
        action: "susp-game-mark",
        gameId: game.id,
        personId: "p1",
        state: "served",
      });
      const { changes, stop } = listen();
      apply(sql, page([record()]));
      const league = byKey(sql, "9901") as SuspensionRow;
      expect(suspensions(sql).find((row) => row.id === entry)).toMatchObject({
        state: "replaced",
        replaced_by: league.id,
      });
      expect(
        sql
          .exec(
            "SELECT suspension_id FROM suspension_games WHERE game_id = ?",
            game.id,
          )
          .one().suspension_id,
      ).toBe(league.id);
      expect(changes.map((change) => change.kind)).toEqual([
        "created",
        "replaced",
      ]);
      expect(standing(sql, "p1")).toMatchObject({
        owed: 2,
        served: 1,
        remaining: 1,
      });
      stop();
    }));

  it("holds a different length and lets the entry stand; Keep ours is never raised again", () =>
    inServer(({ sql, blue }) => {
      const entry = enter(sql, blue, "p1", "2026-12-01", 3);
      apply(sql, page([record()]));
      expect(byKey(sql, "9901")).toBeUndefined();
      const [held] = openReviews(sql);
      expect(JSON.parse(held?.detail ?? "")).toMatchObject({
        league: 2,
        yours: 3,
        entryId: entry,
      });
      expect(suspensions(sql)[0]?.state).toBe("active");
      act(sql, lead(blue), {
        action: "susp-review",
        reviewId: held?.id,
        version: held?.updated_at,
        decision: "keep",
      });
      expect(byKey(sql, "9901")).toMatchObject({
        games: 3,
        edited: '["games"]',
      });
      expect(suspensions(sql).find((row) => row.id === entry)?.state).toBe(
        "replaced",
      );
      const before = snapshot(sql);
      apply(sql, page([record()]));
      expect(snapshot(sql)).toEqual(before);
    }));

  it("pairs the nearest entry first and holds two equally near", () =>
    inServer(({ sql, blue }) => {
      enter(sql, blue, "p1", "2026-11-30", 2);
      const near = enter(sql, blue, "p1", "2026-12-02", 5);
      apply(sql, page([record()]));
      expect(JSON.parse(openReviews(sql)[0]?.detail ?? "")).toMatchObject({
        entryId: near,
      });
    }).then(() =>
      inServer(({ sql, blue }) => {
        const a = enter(sql, blue, "p1", "2026-12-01", 2);
        const b = enter(sql, blue, "p1", "2026-12-05", 2);
        // Too far away to pair.
        enter(sql, blue, "p1", "2026-11-25", 2);
        apply(sql, page([record()]));
        const [held] = openReviews(sql);
        expect(held?.field).toBe("pair");
        expect(JSON.parse(held?.detail ?? "").yours).toEqual([a, b]);
        expect(
          disciplineView(sql, manager, blue, {
            now: NOW,
            zone: "America/Los_Angeles",
          })?.reviews[0]?.options?.map((option) => option.label),
        ).toEqual(["2 games from Dec 1", "2 games from Dec 5", "None"]);
        const before = snapshot(sql);
        apply(sql, page([record()]));
        expect(snapshot(sql)).toEqual(before);
        act(sql, lead(blue), {
          action: "susp-review",
          reviewId: held?.id,
          version: held?.updated_at,
          decision: "apply",
          target: b,
        });
        expect(suspensions(sql).find((row) => row.id === b)?.state).toBe(
          "replaced",
        );
        expect(suspensions(sql).find((row) => row.id === a)?.state).toBe(
          "active",
        );
        apply(sql, page([record()]));
        expect(openReviews(sql)).toEqual([]);
      }),
    ));
});

describe("suspension actions", () => {
  it("checks who may add, edit, lift, restore and appeal", () =>
    inServer(({ sql, blue, red }) => {
      const add = (who: Who, extra: Record<string, unknown> = {}) =>
        act(sql, who, {
          action: "susp-add",
          teamId: blue,
          personId: "p1",
          games: 3,
          ...extra,
        });
      expect(() => add(member)).toThrow("Only a Captain");
      expect(() => add(lead(red))).toThrow("Only a Captain");
      expect(() => add(lead(blue), { personId: "p3" })).toThrow(
        "Choose a player on the team.",
      );
      expect(() => add(lead(blue), { games: 0 })).toThrow("1 to 99");
      expect(() => add(lead(blue), { date: "2026-11-20" })).toThrow(
        "last 14 days",
      );
      expect(() => add(lead(blue), { date: "2026-12-10" })).toThrow("passed");
      expect(() =>
        add(lead(blue), { note: "x".repeat(SUSPENSION_NOTE_MAX + 1) }),
      ).toThrow(String(SUSPENSION_NOTE_MAX));
      const longest = "x".repeat(SUSPENSION_NOTE_MAX);
      expect(SUSPENSION_NOTE_MAX).toBe(60);
      expect(add(lead(blue), { note: longest }).suspensionId).toBeTruthy();
      expect(suspensions(sql).at(-1)?.note).toBe(longest);
      const id = add(lead(blue), { note: "Called by the league" })
        .suspensionId as string;
      expect(suspensions(sql)[0]).toMatchObject({
        source: "entered",
        state: "active",
        on_date: "2026-12-09",
        games: 3,
        entered_by: lead(blue).actorId,
      });
      const open = add(manager, { openEnded: true, games: undefined });
      expect(
        suspensions(sql).find((row) => row.id === open.suspensionId),
      ).toMatchObject({ games: null, open_ended: 1 });
      expect(() =>
        act(sql, lead(red), {
          action: "susp-lift",
          id,
          expectedVersion: 0,
          reason: "other",
        }),
      ).toThrow("Only a Captain");
      expect(() =>
        act(sql, lead(blue), {
          action: "susp-lift",
          id,
          expectedVersion: 0,
          reason: "nope",
        }),
      ).toThrow("Choose a reason.");
      act(sql, lead(blue), {
        action: "susp-lift",
        id,
        expectedVersion: 0,
        reason: "appeal",
      });
      expect(() =>
        act(sql, lead(blue), {
          action: "susp-restore",
          id,
          expectedVersion: 0,
        }),
      ).toThrow("changed");
      act(sql, lead(blue), { action: "susp-restore", id, expectedVersion: 1 });
      // The player records their own appeal; nobody else on another team can.
      expect(() =>
        act(
          sql,
          member,
          { action: "susp-appeal", id, expectedVersion: 2 },
          "p2",
        ),
      ).toThrow("Only the player");
      act(
        sql,
        member,
        { action: "susp-appeal", id, expectedVersion: 2, date: "2026-12-08" },
        "p1",
      );
      expect(suspensions(sql).find((row) => row.id === id)).toMatchObject({
        appeal_sent_on: "2026-12-08",
        version: 3,
      });
      const audit = sql
        .exec<{ subject: string; actor_id: string; before: string | null }>(
          "SELECT subject, actor_id, before FROM team_audit WHERE subject = ? ORDER BY id",
          `discipline:${id}`,
        )
        .toArray();
      expect(audit).toHaveLength(4);
      expect(audit[0]?.before).toBeNull();
      expect(JSON.parse(audit[1]?.before ?? "").state).toBe("active");
    }));

  it("refuses an appeal for a suspension shorter than the league's minimum", () =>
    runInDurableObject(
      namespace().getByName(`team-discipline-${sequence++}`),
      async (_, state) => {
        const { seedRules } = await import("../src/team/rules/store");
        runMigrations(state.storage, CORE_MIGRATIONS);
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        seedRules(state.storage);
        const sql = state.storage.sql;
        const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
        chooseBook(sql, blue);
        linkTeam(sql, blue, "11260");
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          blue,
          BLUE_ROLE,
        );
        sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000401', 'p1', ?)",
          JSON.stringify([BLUE_ROLE]),
        );
        const short = enter(sql, blue, "p1", "2026-12-08", 2);
        expect(() =>
          act(sql, manager, {
            action: "susp-appeal",
            id: short,
            expectedVersion: 0,
          }),
        ).toThrow("too short");
        enter(sql, blue, "p1", "2026-12-08", 3);
        const view = disciplineView(sql, manager, blue);
        expect(
          view?.suspensions.find((row) => row.games === 3)?.appealDeadline,
        ).toBe("2026-12-15");
        expect(
          view?.suspensions.find((row) => row.games === 2)?.appealDeadline,
        ).toBeNull();
      },
    ));

  it("takes no league's appeal rules for a team with no league link", () =>
    runInDurableObject(
      namespace().getByName(`team-discipline-${sequence++}`),
      async (_, state) => {
        const { seedRules } = await import("../src/team/rules/store");
        runMigrations(state.storage, CORE_MIGRATIONS);
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        seedRules(state.storage);
        const sql = state.storage.sql;
        const teams = new Profiles(sql);
        const blue = teams.saveTeam({ name: "Blue Team" });
        const red = teams.saveTeam({ name: "Red Team" });
        chooseBook(sql, blue);
        linkTeam(sql, blue, "11260");
        for (const [team, role] of [
          [blue, BLUE_ROLE],
          [red, RED_ROLE],
        ])
          sql.exec(
            "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
            team,
            role,
          );
        for (const [n, role] of [
          [1, BLUE_ROLE],
          [3, RED_ROLE],
        ] as const) {
          sql.exec(
            "INSERT INTO people (id, name) VALUES (?, ?)",
            `p${n}`,
            `Skater ${n}`,
          );
          sql.exec(
            "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
            `10000000000000040${n}`,
            `p${n}`,
            JSON.stringify([role]),
          );
        }
        const blueShort = enter(sql, blue, "p1", "2026-12-08", 2);
        const redShort = enter(sql, red, "p3", "2026-12-08", 2);
        // Linked: the league's minimum of 3 refuses an appeal.
        expect(() =>
          act(sql, manager, {
            action: "susp-appeal",
            id: blueShort,
            expectedVersion: 0,
          }),
        ).toThrow("too short");
        // Unlinked: no league rule, so it is appealable with no deadline.
        expect(() =>
          act(sql, manager, {
            action: "susp-appeal",
            id: redShort,
            expectedVersion: 0,
          }),
        ).not.toThrow();
        enter(sql, red, "p3", "2026-12-09", 3);
        const view = disciplineView(sql, manager, red);
        expect(view?.suspensions.map((row) => row.appealDeadline)).toEqual(
          view?.suspensions.map(() => null),
        );
      },
    ));

  it("reads an appeal as open with no deadline on a server with no seeded rules", () =>
    runInDurableObject(
      namespace().getByName(`team-discipline-${sequence++}`),
      async (_, state) => {
        runMigrations(state.storage, CORE_MIGRATIONS);
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        const sql = state.storage.sql;
        const teams = new Profiles(sql);
        const blue = teams.saveTeam({ name: "Blue Team" });
        linkTeam(sql, blue, "11260");
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          blue,
          BLUE_ROLE,
        );
        sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater 1')");
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000401', 'p1', ?)",
          JSON.stringify([BLUE_ROLE]),
        );
        const id = enter(sql, blue, "p1", "2026-12-08", 1);
        expect(() =>
          act(sql, manager, { action: "susp-appeal", id, expectedVersion: 0 }),
        ).not.toThrow();
        const view = disciplineView(sql, manager, blue);
        expect(view?.suspensions.map((row) => row.appealDeadline)).toEqual([
          null,
        ]);
      },
    ));

  it("marks a served game and counts the next games as covered", () =>
    inServer(({ sql, blue, red }) => {
      const id = enter(sql, blue, "p1", "2026-12-01", 2);
      const games = [
        "2026-12-02",
        "2026-12-12",
        "2026-12-19",
        "2026-12-26",
      ].map(
        (date) =>
          addGame(sql, manager, ZONE, BEFORE, {
            teamId: blue,
            date,
            time: "20:00",
          }).id,
      );
      const mark = (who: Who, extra: Record<string, unknown> = {}) =>
        act(sql, who, {
          action: "susp-game-mark",
          gameId: games[0],
          personId: "p1",
          state: "served",
          ...extra,
        });
      expect(() => mark(lead(red))).toThrow("Only a Captain");
      expect(() => mark(lead(blue), { state: "maybe" })).toThrow(
        "Choose served",
      );
      mark(lead(blue));
      expect(() => mark(lead(blue), { state: "not-served" })).toThrow(
        "changed",
      );
      mark(lead(blue), { state: "not-served", expectedVersion: 1 });
      mark(lead(blue), { expectedVersion: 2 });
      expect(standing(sql, "p1")).toMatchObject({
        owed: 2,
        served: 1,
        remaining: 1,
        openEnded: false,
        covered: [games[1]],
        warnings: [],
      });
      expect(
        disciplineView(sql, lead(blue), blue)?.suspensions[0]?.served,
      ).toEqual([
        { gameId: games[0], state: "served", source: "ca", version: 3 },
      ]);
      expect(id).toBeTruthy();
    }));

  it("names a Captain no other team's game among what a suspension covers", () =>
    inServer(({ sql, blue, red }) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'p1'",
        JSON.stringify([BLUE_ROLE, RED_ROLE]),
      );
      enter(sql, blue, "p1", "2026-12-01", 1);
      enter(sql, red, "p1", "2026-12-01", 1);
      const [ours, theirs] = [blue, red].map(
        (teamId) =>
          addGame(sql, manager, ZONE, BEFORE, {
            teamId,
            date: "2026-12-12",
            time: "20:00",
          }).id,
      );
      const covered = (who: Who) =>
        disciplineView(sql, who, blue)
          ?.standing.p1?.items.flatMap((item) => item.covered)
          .sort();
      expect(covered(lead(blue))).toEqual([ours]);
      expect(covered(manager)).toEqual([ours, theirs].sort());
    }));

  it("shows a team's suspensions only to its Captains, Alternates and managers", () =>
    inServer(({ sql, blue, red }) => {
      apply(sql, page([record()]));
      enter(sql, red, "p3", "2026-12-05", 1);
      expect(disciplineView(sql, member, blue)).toBeNull();
      expect(disciplineView(sql, lead(red), blue)).toBeNull();
      expect(disciplineView(sql, manager, "missing")).toBeNull();
      const blueView = disciplineView(sql, lead(blue), blue);
      expect(blueView?.suspensions.map((row) => row.personId)).toEqual(["p1"]);
      expect(Object.keys(blueView?.standing ?? {})).toEqual(["p1"]);
      expect(
        disciplineView(sql, lead(red), red)?.suspensions.map(
          (row) => row.personId,
        ),
      ).toEqual(["p3"]);
    }));
});

describe("concurrency, duplicates and restart", () => {
  it("refuses a stale edit and a stale lift after the league changed the row", () =>
    inServer(({ sql, blue }) => {
      apply(sql, page([record()]));
      const id = byKey(sql, "9901")?.id;
      apply(sql, page([record({ games: 3 })]));
      expect(() =>
        act(sql, lead(blue), {
          action: "susp-edit",
          id,
          expectedVersion: 0,
          games: 1,
        }),
      ).toThrow("changed");
      act(sql, lead(blue), {
        action: "susp-edit",
        id,
        expectedVersion: 1,
        games: 1,
      });
      expect(() =>
        act(sql, lead(blue, "100000000000000309"), {
          action: "susp-lift",
          id,
          expectedVersion: 1,
          reason: "other",
        }),
      ).toThrow("changed");
      expect(byKey(sql, "9901")).toMatchObject({
        games: 1,
        state: "active",
        version: 2,
      });
    }));

  it("keeps everything across a restart, migrates again without harm and applies again as a no-op", async () => {
    const name = `team-discipline-restart-${sequence++}`;
    const before = await inServer(({ sql }) => {
      apply(sql, parseSuspensions(fixture));
      return snapshot(sql);
    }, name);
    await inServer(
      ({ sql }) => {
        const migration = TEAM_SCHEMA_MIGRATIONS.find(
          (m) => m.name === "team-0015-discipline",
        );
        migration?.run(sql as never);
        expect(snapshot(sql)).toEqual(before);
        apply(sql, parseSuspensions(fixture), NOW + 3600);
        expect(snapshot(sql)).toEqual(before);
      },
      name,
      false,
    );
  });
});

describe("workshop", () => {
  const teamRole = "100000000000000031";
  const otherRole = "100000000000000032";
  const captainRole = "100000000000000041";
  const managerRole = "100000000000000043";
  const person = (n: number, roles: string[]): Actor => ({
    id: `1000000000000005${String(n).padStart(2, "0")}`,
    name: `Skater ${n}`,
    roles,
    permissions: "0",
  });
  const captain = person(1, [teamRole, captainRole]);
  const player = person(2, [teamRole]);
  const boss = person(3, [managerRole]);
  const rival = person(4, [otherRole, captainRole]);

  async function server(on: boolean) {
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
      );
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Red Team')",
      );
      for (const [team, role] of [
        ["t1", teamRole],
        ["t2", otherRole],
      ])
        sql.exec(
          "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          team,
          role,
        );
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        captainRoleId: captainRole,
        alternateRoleId: "100000000000000042",
        managerRoleIds: [managerRole],
        team: {
          quietStart: "22:00",
          quietEnd: "08:00",
        },
      });
      state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
    });
    for (const who of [captain, player, boss, rival])
      await workshop().profileMutation(who, {
        requestId: crypto.randomUUID(),
        action: "profile-save",
        name: who.name,
        number: "9",
        team: "Independent",
        preferredHollow: "radius-1_2",
        currentHollow: "radius-1_2",
        currentHollowConfirmed: true,
      });
  }
  const personId = (actor: Actor) =>
    runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM profiles WHERE discord_id = ?",
            actor.id,
          )
          .one().person_id,
    );
  const send = (
    who: Actor,
    body: Record<string, unknown>,
    requestId?: string,
  ) =>
    workshop().submitTeam(who, {
      requestId: requestId ?? crypto.randomUUID(),
      ...body,
    });

  it("runs the susp-* actions once per request, by tier, inside the Teams gate", async () => {
    await server(false);
    expect(await send(captain, { action: "susp-add" })).toEqual({
      error: "Teams are off.",
    });
    await server(true);
    const target = await personId(player);
    const body = {
      action: "susp-add",
      teamId: "t1",
      personId: target,
      games: 2,
    };
    for (const who of [player, rival, captain])
      expect(await send(who, body)).toEqual({
        error: "Only a manager can do this.",
      });
    const requestId = crypto.randomUUID();
    const [one, two] = await Promise.all([
      send(boss, body, requestId),
      send(boss, body, requestId),
    ]);
    expect(one).toEqual(two);
    const id = (one as { result: { suspensionId: string } }).result
      .suspensionId;
    const count = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM suspensions WHERE person_id = ?",
            target,
          )
          .one().n,
    );
    expect(count).toBe(1);
    // Two managers lift at once from the same version: one wins.
    const lifts = await Promise.all([
      send(boss, {
        action: "susp-lift",
        id,
        expectedVersion: 0,
        reason: "other",
      }),
      send(boss, {
        action: "susp-lift",
        id,
        expectedVersion: 0,
        reason: "league",
      }),
    ]);
    expect(lifts.filter((outcome) => "result" in outcome)).toHaveLength(1);
    expect(lifts.filter((outcome) => "error" in outcome)).toHaveLength(1);
    expect(await workshop().teamDiscipline(player, "t1")).toBeNull();
    expect(await workshop().teamDiscipline(rival, "t1")).toBeNull();
    const view = await workshop().teamDiscipline(captain, "t1");
    expect(view?.suspensions.map((row) => row.id)).toEqual([id]);
    expect(
      (await workshop().teamDiscipline(boss, "t1"))?.suspensions,
    ).toHaveLength(1);
  });

  it("serves the read behind the Teams gate and only to the team's leads", async () => {
    expectLogs("request_failed:input");
    vi.setSystemTime(Date.now() + 61_000);
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Skater" } });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (url.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: "100000000000000099" });
      throw new Error("Unexpected network request");
    });
    const session = await signedIn({ id: userId, name: "Skater" });
    const get = () =>
      SELF.fetch(
        `https://sharpen.example/api/team/discipline?guild=${guildId}&team=t1`,
        {
          headers: { Cookie: session.cookie },
        },
      );
    await server(false);
    const off = await get();
    expect(off.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await off.json())).toContain("Teams are off.");
    await server(true);
    const member = await get();
    expect(member.status).toBe(404);
  });
});

describe("review fixes", () => {
  it("closes a held length row once its entry is lifted", () =>
    inServer(({ sql, blue }) => {
      const entry = enter(sql, blue, "p1", "2026-12-01", 3);
      apply(sql, page([record()]));
      expect(openReviews(sql).map((row) => row.field)).toEqual(["games"]);
      act(sql, manager, {
        action: "susp-lift",
        id: entry,
        expectedVersion: 0,
        reason: "other",
      });
      apply(sql, page([record()]));
      expect(byKey(sql, "9901")?.state).toBe("active");
      expect(openReviews(sql)).toEqual([]);
    }));

  it("lets a Captain of any candidate team pick the origin", () =>
    inServer(({ sql, blue, red }) => {
      linkTeam(sql, red, "13346", "2143", "managed");
      apply(sql, page([record({ leagueKey: "9903", leagueTeamRef: "13346" })]));
      // The row names two candidate teams; its own team is the first.
      sql.exec(
        "UPDATE league_review SET team_id = ?, detail = json_set(detail, '$.teams', json(?)) WHERE kind = 'suspension' AND field = 'origin'",
        blue,
        JSON.stringify([blue, red]),
      );
      const [held] = openReviews(sql);
      expect(held).toMatchObject({ field: "origin", team_id: blue });
      act(sql, lead(red), {
        action: "susp-review",
        reviewId: held?.id,
        version: held?.updated_at,
        decision: "apply",
        target: red,
      });
      expect(byKey(sql, "9903")?.team_id).toBe(red);
    }));

  it("lets a Captain only set the origin of a suspension that has none", () =>
    inServer(({ sql, blue }) => {
      apply(sql, page([record({ leagueTeamRef: "9275" })]));
      const row = byKey(sql, "9901") as SuspensionRow;
      expect(row.team_id).toBeNull();
      for (const extra of [
        { action: "susp-lift", reason: "other" },
        { action: "susp-edit", games: 5 },
        { action: "susp-edit", teamId: blue, games: 5 },
      ])
        expect(() =>
          act(sql, lead(blue), { id: row.id, expectedVersion: 0, ...extra }),
        ).toThrow("Only a Captain");
      act(sql, manager, {
        action: "susp-lift",
        id: row.id,
        expectedVersion: 0,
        reason: "other",
      });
    }));

  it("marks a game only for a player on the game's team", () =>
    inServer(({ sql, blue }) => {
      enter(sql, blue, "p2", "2026-12-01", 2);
      const game = addGame(sql, manager, ZONE, BEFORE, {
        teamId: blue,
        date: "2026-12-02",
        time: "20:00",
      }).id;
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'p2'");
      expect(() =>
        act(sql, lead(blue), {
          action: "susp-game-mark",
          gameId: game,
          personId: "p2",
          state: "served",
        }),
      ).toThrow("Choose a player on the team.");
    }));
});

describe("a link that moves keeps the ledger honest (re-review of 88559d5)", () => {
  const unlink = (sql: SqlStorage, personId: string) => {
    sql.exec("DELETE FROM player_league_links WHERE person_id = ?", personId);
    leagueLinkConfirmed(sql, "khl", "9941", "900036", NOW);
  };
  const relink = (sql: SqlStorage, personId: string) => {
    linkPlayer(sql, personId, "900036");
    leagueLinkConfirmed(sql, "khl", "9941", "900036", NOW);
  };

  it("counts a game served under two suspensions once when the link moves to a person with its own", () =>
    inServer(({ sql, blue }) => {
      apply(sql, page([record()]));
      const own = enter(sql, blue, "p2", "2026-12-01", 2);
      const game = addGame(sql, manager, ZONE, BEFORE, {
        teamId: blue,
        date: "2026-12-05",
        time: "20:00",
      }).id;
      for (const personId of ["p1", "p2"])
        act(sql, lead(blue), {
          action: "susp-game-mark",
          gameId: game,
          personId,
          state: "served",
        });
      unlink(sql, "p1");
      relink(sql, "p2");
      expect(byKey(sql, "9901")?.person_id).toBe("p2");
      expect(standing(sql, "p2")).toMatchObject({ owed: 4, served: 1 });
      expect(
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) n FROM suspension_games WHERE game_id = ? AND state = 'served'",
            game,
          )
          .one().n,
      ).toBe(1);
      expect(own).toBeTruthy();
    }));

  it("brings a suspension back on relink even when the league changed it while it was set aside", () =>
    inServer(({ sql }) => {
      apply(sql, page([record()]));
      unlink(sql, "p1");
      expect(byKey(sql, "9901")?.state).toBe("lifted");
      apply(sql, page([record({ games: 3 })]));
      expect(byKey(sql, "9901")).toMatchObject({ state: "lifted", games: 3 });
      relink(sql, "p1");
      expect(byKey(sql, "9901")).toMatchObject({
        state: "active",
        games: 3,
        person_id: "p1",
      });
      expect(standing(sql, "p1")).toMatchObject({ owed: 3 });
    }));
});
