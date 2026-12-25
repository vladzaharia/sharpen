import { runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { CA_ONLY } from "../src/copy";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { subWindows } from "../src/core/sub-window";
import { Profiles } from "../src/profiles";
import { type Answerer, answer, lastGoalieOut } from "../src/team/availability";
import { gameDuties, saveDutiesOn, saveDutyOptIns } from "../src/team/duties";
import { addGame, deleteGame, removeTeamGames } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { savePlayerPrefs, setSubWindow } from "../src/team/player-prefs";
import { saveTeamKind } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import type { Rank } from "../src/team/ranks";
import { ensureRoster, overMaximum } from "../src/team/roster";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { saveGameSettings } from "../src/team/settings";
import {
  acceptedSpot,
  advanceAsks,
  askStatus,
  nextAskWake,
  replyAsk,
  replyAskFor,
  startAsk,
  stopAsk,
} from "../src/team/sub-asks";
import { saveTeamSubs, subCandidates, teamSubs } from "../src/team/subs";
import { runTeamSweeps, teamWake } from "../src/team/sweeps";
import {
  ASK_STOP_BEFORE,
  askStep,
  localInstant,
  QUIET_ASK_BEFORE,
} from "../src/team/timing";
import { benchCount, seated, waitingFor } from "../src/team/waitlist";
import { namespace } from "./helpers";
import { allowNoControl, expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
const QUIET = {
  timeZone: ZONE,
  team: { quietStart: "22:00", quietEnd: "08:00" },
};
const at = (date: string, time: string) => localInstant(date, time, ZONE);
const zoned = (text: string) =>
  Temporal.ZonedDateTime.from(`${text}[${ZONE}]`).epochMilliseconds / 1000;
const members = ["cap", "alt", "p1", "p2", "p3"];
const subs = ["s1", "s2", "s3", "g1"];
const ranks: Record<string, Rank> = {
  cap: "captain",
  alt: "alternate",
  p1: "player",
  p2: "player",
  p3: "player",
};
const as = (personId: string): Answerer => ({
  personId,
  rank: () => ranks[personId] ?? null,
  onTeam: (_, id) => id in ranks,
});
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};

/** The Captain once the sub counts as one of the team, as after being added to it. */
const marking: Answerer = { ...as("cap"), onTeam: () => true };

type Ctx = {
  storage: DurableObjectStorage;
  sql: SqlStorage;
  teamId: string;
  gameId: string;
  startsAt: number;
};
let sequence = 0;

/** A server with Blue Team, its members, four subs with Discord accounts, and one game at `date` `time`. */
async function server(date = "2027-01-12", time = "20:30") {
  const name = `team-subs-${sequence++}`;
  const ids = await runInDurableObject(
    namespace().getByName(name),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const teamId = new Profiles(sql).saveTeam({ name: "Blue Team" });
      for (const id of [...members, ...subs])
        sql.exec(
          "INSERT OR IGNORE INTO people(id, name) VALUES (?, ?)",
          id,
          id,
        );
      for (const id of members)
        sql.exec(
          "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 0)",
          teamId,
          id,
        );
      for (const id of subs)
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
          `d-${id}`,
          id,
        );
      for (const [seq, id] of subs.entries())
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, ?, ?, 'm', 0)",
          teamId,
          id,
          id.startsWith("g") ? "G" : "W",
          seq + 1,
        );
      const game = addGame(
        sql,
        { access: { manager: true }, actorId: "m", rank: () => null },
        ZONE,
        at("2026-12-01", "12:00"),
        { teamId, date, time },
      );
      return { teamId, gameId: game.id, startsAt: game.starts_at };
    },
  );
  const inside = <T>(run: (ctx: Ctx) => T) =>
    runInDurableObject(namespace().getByName(name), async (_, state) =>
      run({ storage: state.storage, sql: state.storage.sql, ...ids }),
    );
  return { ...ids, inside };
}

const people = (sql: SqlStorage, askId: string) =>
  Object.fromEntries(
    sql
      .exec<{ person_id: string; state: string; until: number | null }>(
        "SELECT person_id, state, until FROM sub_ask_people WHERE ask_id = ?",
        askId,
      )
      .toArray()
      .map((row) => [row.person_id, row]),
  );
const notices = (sql: SqlStorage) =>
  sql
    .exec<{ id: string; user_id: string; next_attempt: number }>(
      "SELECT id, user_id, next_attempt FROM notices WHERE id LIKE 'sub:%' ORDER BY id",
    )
    .toArray();

describe("sub list", () => {
  it("keeps the list in order with places per position, Captains and Alternates only", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId }) => {
      expect(
        fails(() =>
          saveTeamSubs(
            sql,
            as("p1"),
            teamId,
            [{ personId: "s1", position: "W" }],
            1,
          ),
        ),
      ).toBe(CA_ONLY);
      expect(
        fails(() =>
          saveTeamSubs(
            sql,
            as("cap"),
            teamId,
            [{ personId: "p2", position: "W" }],
            1,
          ),
        ),
      ).not.toBe("");
      expect(
        fails(() =>
          saveTeamSubs(
            sql,
            as("cap"),
            teamId,
            [{ personId: "s1", position: "X" }],
            1,
          ),
        ),
      ).not.toBe("");
      saveTeamSubs(
        sql,
        as("cap"),
        teamId,
        [
          { personId: "s1", position: "W" },
          { personId: "g1", position: "G" },
          { personId: "s2", position: "W" },
        ],
        1,
      );
      expect(teamSubs(sql, teamId)).toEqual([
        { personId: "s1", position: "W", place: 1 },
        { personId: "g1", position: "G", place: 1 },
        { personId: "s2", position: "W", place: 2 },
      ]);
    });
  });

  it("a waitlisted member is not offered as a sub, a waitlisted non-member is, before the subs", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      const now = startsAt - 86400;
      for (const [id, seq] of [
        ["p2", 2],
        ["p1", 1],
        ["s2", 3],
      ] as const)
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at, wait_seq) VALUES (?, ?, 'in', 'card', ?, 0, 0, ?)",
          gameId,
          id,
          id,
          seq,
        );
      saveTeamSubs(
        sql,
        as("alt"),
        teamId,
        [
          { personId: "s1", position: "W" },
          { personId: "g1", position: "G" },
        ],
        1,
      );
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests) VALUES ('s3', 'any')",
      );
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('s3', 'W', 1, 'self', 's3', 0)",
      );
      // s1 is In for another team's game an hour later: a clash.
      const red = new Profiles(sql).saveTeam({ name: "Red Team" });
      const other = addGame(
        sql,
        { access: { manager: true }, actorId: "m", rank: () => null },
        ZONE,
        now,
        { teamId: red, date: "2027-01-12", time: "21:30" },
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 's1', 'in', 'card', 's1', 0, 0)",
        other.id,
      );
      expect(subCandidates(sql, gameId, { kind: "skater" }, now)).toEqual([
        {
          personId: "s2",
          source: "waitlist",
          position: "S",
          clash: false,
          off: false,
        },
        {
          personId: "s1",
          source: "team",
          position: "W",
          clash: true,
          off: false,
        },
        {
          personId: "s3",
          source: "server",
          position: "W",
          clash: false,
          off: false,
        },
      ]);
      expect(subCandidates(sql, gameId, { kind: "goalie" }, now)).toEqual([
        {
          personId: "g1",
          source: "team",
          position: "G",
          clash: false,
          off: false,
        },
      ]);
    });
  });
});

describe("sub candidates and asks, who may be asked", () => {
  beforeEach(() => allowNoControl());

  it("offers the club's 10 PM through both clock changes and elapsed hours across midnight", () => {
    for (const date of ["2027-03-14", "2027-11-07"]) {
      const now = at(date, "00:30");
      const ends = subWindows(now, ZONE);
      expect(ends[0]?.until).toBe(at(date, "22:00"));
      expect(ends[1]?.until).toBe(now + 7200);
    }
    expect(subWindows(at("2027-01-12", "23:00"), ZONE)[0]).toEqual({
      until: at("2027-01-13", "01:00"),
      label: "Tomorrow 1:00 AM PST",
    });
  });

  it("limits an active signal to permitted teams, positions and puck drops, without accepting a seat", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, teamId, startsAt }) => {
      const now = startsAt - 4 * 3600;
      const until = startsAt + 3600;
      const candidates = () =>
        subCandidates(sql, gameId, { kind: "skater" }, now);
      setSubWindow(sql, "s1", now, { until, expectedVersion: 0 });
      expect(candidates()[0]).toMatchObject({
        personId: "s1",
        availableUntil: until,
      });
      expect(
        subCandidates(sql, gameId, { kind: "goalie" }, now).some(
          (who) => who.availableUntil,
        ),
      ).toBe(false);
      expect(sql.exec("SELECT * FROM availability").toArray()).toEqual([]);
      expect(notices(sql)).toEqual([]);
      sql.exec("UPDATE games SET starts_at = ? WHERE id = ?", until, gameId);
      expect(candidates()[0]).not.toHaveProperty("availableUntil");
      sql.exec("UPDATE games SET starts_at = ? WHERE id = ?", startsAt, gameId);
      sql.exec(
        "DELETE FROM team_subs WHERE team_id = ? AND person_id = 's1'",
        teamId,
      );
      expect(candidates().some((who) => who.personId === "s1")).toBe(false);
      savePlayerPrefs(sql, "s1", { subRequests: "any", subPositions: ["G"] });
      setSubWindow(sql, "s1", now, { until, expectedVersion: 2 });
      expect(candidates().some((who) => who.personId === "s1")).toBe(false);
      expect(
        subCandidates(sql, gameId, { kind: "goalie" }, now),
      ).toContainEqual(
        expect.objectContaining({
          personId: "s1",
          source: "server",
          availableUntil: until,
        }),
      );
      const stale = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1"] },
        now,
        QUIET,
      );
      expect(stale.state).toBe("ended");
      expect(notices(sql)).toEqual([]);
    });
  });

  it("hides the signal and blocks a cached available-only ask if the game becomes ineligible", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, teamId, startsAt }) => {
      const now = startsAt - 3600;
      const until = startsAt + 3600;
      const available = () =>
        subCandidates(sql, gameId, { kind: "skater" }, now)
          .filter((candidate) => candidate.availableUntil)
          .map((candidate) => candidate.personId);
      for (const id of ["s1", "s2"])
        setSubWindow(sql, id, now, { until, expectedVersion: 0 });
      expect(available()).toEqual(["s1", "s2"]);
      sql.exec(
        `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
         VALUES ('susp', 's1', ?, 'entered', 'active', '2027-01-11', 1, 'test', 1)`,
        teamId,
      );
      expect(available()).toEqual(["s2"]);
      expect(() =>
        startAsk(
          sql,
          as("cap"),
          gameId,
          {
            kind: "skater",
            mode: "all",
            availableOnly: true,
            personIds: ["s1"],
          },
          now,
          QUIET,
        ),
      ).toThrow("Nobody available for this game.");
      expect(notices(sql)).toEqual([]);
    });
  });

  it("asks only active candidates, rechecking consent when an offline captain reconnects and observing quiet hours", async () => {
    const { inside } = await server("2027-01-12", "14:00");
    await inside(({ sql, gameId, startsAt }) => {
      const now = at("2027-01-12", "06:00");
      const until = startsAt + 7200;
      const input = {
        kind: "skater",
        mode: "all",
        availableOnly: true,
        personIds: ["s1", "s2"],
      } as const;
      const ask = () =>
        startAsk(
          sql,
          as("cap"),
          gameId,
          { ...input, personIds: [...input.personIds] },
          now,
          QUIET,
        );
      setSubWindow(sql, "s1", now, { until, expectedVersion: 0 });
      setSubWindow(sql, "s1", now, { until: null, expectedVersion: 1 });
      expect(ask).toThrow("Nobody available");
      expect(notices(sql)).toEqual([]);
      setSubWindow(sql, "s2", now, { until, expectedVersion: 0 });
      setSubWindow(sql, "s3", now, { until, expectedVersion: 0 });
      const selected = ask();
      expect(Object.keys(people(sql, selected.id))).toEqual(["s2"]);
      expect(notices(sql)).toEqual([
        expect.objectContaining({
          user_id: "d-s2",
          next_attempt: at("2027-01-12", "08:00") * 1000,
        }),
      ]);
      expect(sql.exec("SELECT * FROM availability").toArray()).toEqual([]);
    });
  });

  it("lists a server goalie who takes any sub request", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      sql.exec("INSERT INTO people(id, name) VALUES ('g2', 'g2')");
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('g2', '', 'goalie', 'self', 'g2', 0)",
      );
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests) VALUES ('g2', 'any')",
      );
      const found = subCandidates(
        sql,
        gameId,
        { kind: "goalie" },
        startsAt - 86400,
      );
      expect(found.map((c) => [c.personId, c.source])).toEqual([
        ["g1", "team"],
        ["g2", "server"],
      ]);
    });
  });

  it("leaves out the other team's players and never asks a stranger on My teams", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      const now = startsAt - 86400;
      sql.exec(
        "INSERT INTO people(id, name) VALUES ('x1', 'x1'), ('o1', 'o1')",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('d-x1', 'x1', '[]')",
      );
      const red = new Profiles(sql).saveTeam({ name: "Red Team" });
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, 'o1', 'm', 0)",
        red,
      );
      sql.exec(
        "UPDATE games SET opponent_team_id = ? WHERE id = ?",
        red,
        gameId,
      );
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests) VALUES ('o1', 'any')",
      );
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('o1', 'W', 1, 'self', 'o1', 0)",
      );
      expect(
        subCandidates(sql, gameId, { kind: "skater" }, now).map(
          (c) => c.personId,
        ),
      ).not.toContain("o1");
      const input = { kind: "skater" as const, mode: "all" as const };
      expect(
        fails(() =>
          startAsk(
            sql,
            as("cap"),
            gameId,
            { ...input, personIds: ["o1"] },
            now,
            QUIET,
          ),
        ),
      ).toBe("That player is on the other team.");
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { ...input, personIds: ["x1"] },
        now,
        QUIET,
      );
      expect(people(sql, ask.id).x1?.state).toBe("expired");
      expect(teamId).toBeTruthy();
    });
  });

  it("answers taken when a member filled the spot during the ask", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      const now = startsAt - 86400;
      saveGameSettings(sql, teamId, { max_skaters: 1 });
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1"] },
        now,
        QUIET,
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'p1', 'in', 'card', 'p1', 0, 0)",
        gameId,
      );
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 1, QUIET)).toEqual({
        state: "taken",
      });
      expect(
        sql
          .exec(
            "SELECT 1 FROM availability WHERE person_id = 's1' AND status = 'in'",
          )
          .toArray(),
      ).toEqual([]);
    });
  });
});

describe("sub asks", () => {
  // The queued sub DM is a stand-in; its Accept and Decline controls come with the Discord side.
  beforeEach(() => allowNoControl());

  it("asks a sub at Changes only without a direct message, and Your night with one", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      for (const [id, level] of [
        ["s1", "essentials"],
        ["s2", "gameday"],
      ])
        sql.exec(
          "UPDATE profiles SET reminders = ? WHERE person_id = ?",
          level,
          id,
        );
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1", "s2"] },
        startsAt - 86400,
        QUIET,
      );
      expect(people(sql, ask.id)).toMatchObject({
        s1: { state: "asked" },
        s2: { state: "asked" },
      });
      expect(notices(sql).map((n) => n.user_id)).toEqual(["d-s2"]);
    });
  });

  it("does not ask a sub who saved time away while waiting", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const input = {
        kind: "skater" as const,
        mode: "order" as const,
        personIds: ["s1", "s2"],
      };
      const ask = startAsk(sql, as("cap"), gameId, input, now, QUIET);
      sql.exec(
        "INSERT INTO time_away (id, person_id, first_day, last_day, starts_at, ends_at, at) VALUES ('a1', 's2', '', '', 0, 9999999999, 0)",
      );
      expect(notices(sql).map((notice) => notice.user_id)).toEqual(["d-s1"]);
      replyAsk(sql, ask.id, "s1", "decline", now + 1, QUIET);
      expect(notices(sql).map((notice) => notice.user_id)).not.toContain(
        "d-s2",
      );
    });
  });

  describe("a second goalie", () => {
    const goalies = (personIds: string[], too?: boolean) => ({
      kind: "goalie" as const,
      mode: "order" as const,
      personIds,
      too,
    });
    const told = (sql: SqlStorage) =>
      sql
        .exec<{ user_id: string }>(
          "SELECT user_id FROM notices WHERE id LIKE 'sub-edit:%'",
        )
        .toArray();
    const inGoal = (sql: SqlStorage, gameId: string) =>
      sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in' AND person_id IN ('g1','s3')",
          gameId,
        )
        .toArray()
        .map((row) => row.person_id);
    /** g1 asked first, his request delivered, then s3 beside him. */
    const two = (
      { sql, gameId }: Ctx,
      now: number,
      { delivered = true } = {},
    ) => {
      const ask = startAsk(sql, as("cap"), gameId, goalies(["g1"]), now, QUIET);
      if (delivered) {
        sql.exec(
          "UPDATE sub_ask_people SET message_id = ?, channel_id = ?",
          "m1",
          "c1",
        );
        sql.exec("DELETE FROM notices");
      }
      startAsk(sql, as("alt"), gameId, goalies(["s3"], true), now + 60, QUIET);
      return ask.id;
    };

    it("is asked beside the first, and the first yes takes the net and tells the other", async () => {
      const { inside } = await server();
      await inside((ctx) => {
        const { sql, gameId, startsAt } = ctx;
        const now = startsAt - 86400;
        const id = two(ctx, now);
        expect(sql.exec("SELECT id FROM sub_asks").toArray()).toHaveLength(1);
        expect(people(sql, id)).toMatchObject({
          g1: { state: "asked" },
          s3: { state: "asked" },
        });
        expect(askStatus(sql, gameId)[0]?.current?.personId).toBe("g1");
        const yes = () => replyAsk(sql, id, "s3", "accept", now + 120, QUIET);
        expect(yes()).toEqual({ state: "subbing" });
        // The second yes of the same moment.
        expect(replyAsk(sql, id, "g1", "accept", now + 120, QUIET)).toEqual({
          state: "taken",
        });
        expect(yes()).toEqual({ state: "subbing" });
        expect(inGoal(sql, gameId)).toEqual(["s3"]);
        expect(told(sql)).toEqual([{ user_id: "d-g1" }]);
      });
    });

    it("takes the net after the first said no, with nobody left to tell", async () => {
      const { inside } = await server();
      await inside((ctx) => {
        const { sql, gameId, startsAt } = ctx;
        const now = startsAt - 86400;
        const id = two(ctx, now);
        replyAsk(sql, id, "g1", "decline", now + 90, QUIET);
        replyAsk(sql, id, "s3", "accept", now + 120, QUIET);
        expect(inGoal(sql, gameId)).toEqual(["s3"]);
        // The first one's message loses Undo: an edit, which never rings.
        expect(told(sql)).toEqual([{ user_id: "d-g1" }]);
      });
    });

    it("asks the first again when the yes is taken back, and seats only one", async () => {
      const { inside } = await server();
      await inside((ctx) => {
        const { sql, gameId, startsAt } = ctx;
        const now = startsAt - 86400;
        const id = two(ctx, now);
        replyAsk(sql, id, "s3", "accept", now + 120, QUIET);
        replyAsk(sql, id, "s3", "decline", now + 130, QUIET);
        expect(people(sql, id)).toMatchObject({
          g1: { state: "asked" },
          s3: { state: "declined" },
        });
        expect(replyAsk(sql, id, "g1", "accept", now + 140, QUIET)).toEqual({
          state: "subbing",
        });
        expect(inGoal(sql, gameId)).toEqual(["g1"]);
      });
    });

    it("says nothing about a request that never went out", async () => {
      const { inside } = await server();
      await inside((ctx) => {
        const { sql, startsAt } = ctx;
        const now = startsAt - 86400;
        const id = two(ctx, now, { delivered: false });
        replyAsk(sql, id, "s3", "accept", now + 120, QUIET);
        expect(told(sql)).toEqual([]);
        expect(notices(sql)).toEqual([]);
      });
    });

    it("is refused to a player, twice over, to a blocked sender, once the net is filled and too close to the game", async () => {
      const { inside } = await server();
      await inside(({ sql, gameId, startsAt }) => {
        const now = startsAt - 86400;
        const too = (who: string, ids: string[], at = now) =>
          fails(() =>
            startAsk(sql, as(who), gameId, goalies(ids, true), at, QUIET),
          );
        expect(too("cap", ["s3"])).toBe("This request is out of date.");
        const id = startAsk(
          sql,
          as("cap"),
          gameId,
          goalies(["g1"]),
          now,
          QUIET,
        ).id;
        expect(too("p1", ["s3"])).toBe(CA_ONLY);
        expect(too("cap", ["g1"])).toBe("Already asking them.");
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('d-alt', 'alt', '[]')",
        );
        sql.exec(
          "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES ('b1', 'd-s2', 'd-alt', 'player', 1)",
        );
        expect(too("alt", ["s2"])).toBe("Nobody available for this game.");
        expect(too("alt", ["s3"])).toBe("");
        expect(too("alt", ["s3"])).toBe("Already asking them.");
        expect(too("alt", ["s1"])).toBe("This request is out of date.");
        expect(notices(sql)).toHaveLength(2);
        expect(too("cap", ["s1"], startsAt - 60)).toBe(
          "Too close to the game to ask.",
        );
        replyAsk(sql, id, "s3", "accept", now + 60, QUIET);
        expect(too("cap", ["s1"], now + 90)).toBe("The spot is filled");
      });
    });
  });

  it("refuses a second goalie ask while one is open, naming who asked", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const input = (personIds: string[]) => ({
        kind: "goalie" as const,
        mode: "all" as const,
        personIds,
      });
      const first = startAsk(sql, as("cap"), gameId, input(["g1"]), now, QUIET);
      // The same ask again, and another Captain's that waited for a signal.
      for (const [who, ids] of [
        ["cap", ["g1"]],
        ["alt", ["s3"]],
      ] as const)
        expect(
          fails(() =>
            startAsk(sql, as(who), gameId, input([...ids]), now + 600, QUIET),
          ),
        ).toBe("cap is already asking.");
      expect(notices(sql)).toHaveLength(1);
      stopAsk(sql, as("cap"), first.id, now + 700);
      startAsk(sql, as("alt"), gameId, input(["s3"]), now + 800, QUIET);
      expect(replyAsk(sql, first.id, "g1", "accept", now + 900, QUIET)).toEqual(
        {
          state: "closed",
        },
      );
    });
  });

  it("lets only one goalie take the net when two asks are open after a merge", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const ask = (personId: string) =>
        startAsk(
          sql,
          as("cap"),
          gameId,
          { kind: "goalie", mode: "all", personIds: [personId] },
          now,
          QUIET,
        );
      const first = ask("g1");
      sql.exec("UPDATE sub_asks SET game_id = 'other'");
      const second = ask("s3");
      sql.exec("UPDATE sub_asks SET game_id = ?", gameId);
      expect(replyAsk(sql, first.id, "g1", "accept", now + 1, QUIET)).toEqual({
        state: "subbing",
      });
      expect(replyAsk(sql, second.id, "s3", "accept", now + 2, QUIET)).toEqual({
        state: "closed",
      });
    });
  });

  it("does not ask again someone who declined or let their turn pass in an open ask", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId }) => {
      const now = at("2027-01-12", "10:00");
      const input = (personIds: string[]) => ({
        kind: "skater" as const,
        mode: "order" as const,
        personIds,
      });
      const first = startAsk(
        sql,
        as("cap"),
        gameId,
        input(["s1", "s2", "s3"]),
        now,
        QUIET,
      );
      replyAsk(sql, first.id, "s1", "decline", now + 1, QUIET);
      sql.exec(
        "UPDATE sub_ask_people SET state = 'expired' WHERE ask_id = ? AND person_id = 's2'",
        first.id,
      );
      expect(
        fails(() =>
          startAsk(sql, as("alt"), gameId, input(["s1", "s2"]), now + 2, QUIET),
        ),
      ).toBe("Already asking them.");
    });
  });

  it("only Captains and Alternates start or stop an ask", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const input = {
        kind: "skater" as const,
        mode: "order" as const,
        personIds: ["s1"],
      };
      expect(
        fails(() => startAsk(sql, as("p1"), gameId, input, now, QUIET)),
      ).toBe(CA_ONLY);
      const ask = startAsk(sql, as("alt"), gameId, input, now, QUIET);
      expect(fails(() => stopAsk(sql, as("p1"), ask.id, now))).toBe(CA_ONLY);
      stopAsk(sql, as("cap"), ask.id, now);
      expect(askStatus(sql, gameId)[0]).toMatchObject({ state: "stopped" });
      expect(notices(sql)).toEqual([]);
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 1, QUIET)).toEqual({
        state: "closed",
      });
    });
  });

  it("sends one person a few requests a day for a game, however often the ask restarts", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId }) => {
      const now = at("2027-01-12", "10:00");
      const input = {
        kind: "skater" as const,
        mode: "all" as const,
        personIds: ["s1"],
      };
      const round = (step: number, sent: boolean) => {
        const ask = startAsk(sql, as("cap"), gameId, input, now + step, QUIET);
        const queued = notices(sql).length;
        // A sent request leaves the outbox.
        if (sent) sql.exec("DELETE FROM notices WHERE id LIKE 'sub:%'");
        stopAsk(sql, as("cap"), ask.id, now + step);
        return queued;
      };
      // Withdrawn before it went out: none of these count.
      expect([0, 1, 2, 3].map((step) => round(step, false))).toEqual([
        1, 1, 1, 1,
      ]);
      expect([4, 5, 6, 7, 8].map((step) => round(step, true))).toEqual([
        1, 1, 1, 0, 0,
      ]);
    });
  });

  it("counts a request that was on its way when its ask was stopped", async () => {
    const { inside } = await server();
    await inside(({ storage, sql, gameId }) => {
      const now = at("2027-01-12", "10:00");
      vi.setSystemTime(now * 1000);
      const input = {
        kind: "skater" as const,
        mode: "all" as const,
        personIds: ["s1"],
      };
      const round = () => {
        const ask = startAsk(sql, as("cap"), gameId, input, now, QUIET);
        const [queued] = notices(sql);
        stopAsk(sql, as("cap"), ask.id, now);
        if (queued)
          teamModule.noticeSent?.(
            { storage } as Parameters<
              NonNullable<typeof teamModule.noticeSent>
            >[0],
            queued.id,
            queued.user_id,
            { channelId: "c", messageId: "m" },
          );
        return queued ? 1 : 0;
      };
      expect([0, 1, 2, 3, 4].map(round)).toEqual([1, 1, 1, 0, 0]);
    });
  });

  it("ask in order advances after step, stops 30 min before", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = at("2027-01-12", "10:00");
      const step = askStep(startsAt, now);
      expect(step).toBe(20 * 60);
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        {
          kind: "skater",
          position: "W",
          mode: "order",
          personIds: ["s1", "s2", "s3"],
        },
        now,
        QUIET,
      );
      expect(people(sql, ask.id)).toMatchObject({
        s1: { state: "asked", until: now + step },
        s2: { state: "waiting", until: null },
        s3: { state: "waiting", until: null },
      });
      expect(notices(sql)).toEqual([
        { id: `sub:${ask.id}:d-s1`, user_id: "d-s1", next_attempt: now * 1000 },
      ]);
      expect(askStatus(sql, gameId)).toEqual([
        {
          askId: ask.id,
          kind: "skater",
          position: "W",
          asked: 1,
          of: 3,
          current: { personId: "s1", until: now + step },
          state: "asking",
        },
      ]);
      expect(nextAskWake(sql)).toBe(now + step);

      advanceAsks(sql, now + step - 1, QUIET);
      expect(people(sql, ask.id).s1?.state).toBe("asked");
      advanceAsks(sql, now + step, QUIET);
      expect(people(sql, ask.id)).toMatchObject({
        s1: { state: "expired" },
        s2: { state: "asked", until: now + 2 * step },
      });
      expect(
        replyAsk(sql, ask.id, "s2", "decline", now + step + 5, QUIET),
      ).toEqual({
        state: "passed",
      });
      expect(people(sql, ask.id).s3).toMatchObject({
        state: "asked",
        until: now + step + 5 + step,
      });

      // s3 is asked again 40 minutes before the game: the step is cut at the stop.
      const stopAt = startsAt - ASK_STOP_BEFORE;
      sql.exec(
        "UPDATE sub_ask_people SET state = 'expired' WHERE ask_id = ?",
        ask.id,
      );
      sql.exec(
        "UPDATE sub_ask_people SET state = 'waiting' WHERE ask_id = ? AND person_id = 's3'",
        ask.id,
      );
      advanceAsks(sql, stopAt - 600, QUIET);
      expect(people(sql, ask.id).s3?.state).toBe("asked");
      expect(askStatus(sql, gameId)[0]?.current).toEqual({
        personId: "s3",
        until: stopAt,
      });
      expect(nextAskWake(sql)).toBe(stopAt);
      advanceAsks(sql, stopAt, QUIET);
      expect(askStatus(sql, gameId)[0]).toMatchObject({
        state: "ended",
        current: null,
      });
      expect(nextAskWake(sql)).toBeNull();
      expect(replyAsk(sql, ask.id, "s3", "accept", stopAt + 1, QUIET)).toEqual({
        state: "closed",
      });
    });
  });

  it("asks everyone at once and ends when all have passed", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = at("2027-01-11", "12:00");
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      // Everyone is asked until the stop, read from the game's start when the ask moves on.
      expect(people(sql, ask.id)).toMatchObject({
        s1: { state: "asked", until: null },
        s2: { state: "asked", until: null },
      });
      expect(nextAskWake(sql)).toBe(startsAt - ASK_STOP_BEFORE);
      expect(notices(sql).map((n) => n.user_id)).toEqual(["d-s1", "d-s2"]);
      replyAsk(sql, ask.id, "s1", "decline", now + 1, QUIET);
      expect(askStatus(sql, gameId)[0]?.state).toBe("asking");
      replyAsk(sql, ask.id, "s2", "decline", now + 2, QUIET);
      expect(askStatus(sql, gameId)[0]?.state).toBe("ended");
    });
  });

  it("two accepts at once: one subbing, one taken", async () => {
    const { inside, gameId, startsAt } = await server();
    const now = startsAt - 86400;
    const askId = await inside(({ storage, sql }) =>
      storage.transactionSync(
        () =>
          startAsk(
            sql,
            as("cap"),
            gameId,
            { kind: "skater", mode: "all", personIds: ["s1", "s2"] },
            now,
            QUIET,
          ).id,
      ),
    );
    const replies = await Promise.all(
      ["s1", "s2"].map((personId) =>
        inside(({ storage, sql }) =>
          storage.transactionSync(() =>
            replyAsk(sql, askId, personId, "accept", now + 10, QUIET),
          ),
        ),
      ),
    );
    expect(replies.map((r) => r.state).sort()).toEqual(["subbing", "taken"]);
    const winner = replies[0]?.state === "subbing" ? "s1" : "s2";
    await inside(({ sql }) => {
      expect(
        sql
          .exec(
            "SELECT person_id, status, guest FROM availability WHERE game_id = ?",
            gameId,
          )
          .toArray(),
      ).toEqual([{ person_id: winner, status: "in", guest: 1 }]);
      expect(askStatus(sql, gameId)[0]).toMatchObject({
        state: "filled",
        current: null,
      });
      expect(people(sql, askId)).toMatchObject({
        [winner]: { state: "accepted" },
        [winner === "s1" ? "s2" : "s1"]: { state: "taken" },
      });
    });
  });

  it("duplicate accept is idempotent", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      const card = cardPostId(gameId);
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject, revision) VALUES (?, 'game-card', 'c', ?, 0, 0, 'team', ?, 5)",
        card,
        startsAt * 1000,
        gameId,
      );
      const cardRevision = () =>
        sql.exec("SELECT revision FROM posts WHERE id = ?", card).one()
          .revision;
      // A redelivered sweep queues nothing twice.
      advanceAsks(sql, now, QUIET);
      advanceAsks(sql, now, QUIET);
      expect(notices(sql)).toHaveLength(1);
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 10, QUIET)).toEqual({
        state: "subbing",
      });
      expect(cardRevision()).toBe(6);
      const first = sql
        .exec(
          "SELECT status, guest, version FROM availability WHERE person_id = 's1'",
        )
        .toArray();
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 20, QUIET)).toEqual({
        state: "subbing",
      });
      expect(cardRevision()).toBe(6);
      expect(
        sql
          .exec(
            "SELECT status, guest, version FROM availability WHERE person_id = 's1'",
          )
          .toArray(),
      ).toEqual(first);
      expect(
        sql
          .exec(
            "SELECT COUNT(*) AS n FROM availability_log WHERE person_id = 's1'",
          )
          .one().n,
      ).toBe(1);
      expect(replyAsk(sql, ask.id, "s2", "accept", now + 30, QUIET)).toEqual({
        state: "taken",
      });
      expect(
        fails(() => replyAsk(sql, ask.id, "s3", "accept", now + 30, QUIET)),
      ).not.toBe("");
    });
  });

  it("restart mid-ask resumes at the stored until", async () => {
    const { inside, gameId, startsAt } = await server();
    // Two days and six hours out: 14:30, so both steps stay clear of quiet hours.
    const now = startsAt - 2 * 86400 - 6 * 3600;
    const until = now + 3600;
    const askId = await inside(({ storage, sql }) =>
      storage.transactionSync(
        () =>
          startAsk(
            sql,
            as("cap"),
            gameId,
            { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
            now,
            QUIET,
          ).id,
      ),
    );
    // A new instance knows only what is stored.
    await inside(({ storage, sql }) => {
      expect(teamWake(sql)).toBe(until);
      runTeamSweeps({ storage }, until - 1);
      expect(people(sql, askId).s1?.state).toBe("asked");
      runTeamSweeps({ storage }, until + 90);
      expect(people(sql, askId)).toMatchObject({
        s1: { state: "expired" },
        s2: { state: "asked", until: until + 90 + 3600 },
      });
      expect(teamWake(sql)).toBe(until + 90 + 3600);
    });
  });

  it("a game that fails in duties holds back neither sub asks nor other games' duties", async () => {
    expectLogs("team_duties_failed");
    const { inside, gameId, teamId, startsAt } = await server();
    const now = startsAt - 2 * 86400 - 6 * 3600;
    const until = now + 3600;
    const askId = await inside(({ storage, sql }) => {
      saveDutiesOn(sql, teamId, ["beer"], now);
      for (const id of ["p1", "p2"]) {
        saveDutyOptIns(sql, id, teamId, ["beer"], now);
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, first_set_at, set_at) VALUES (?, ?, 'in', 'web', ?, ?, ?)",
          gameId,
          id,
          id,
          now,
          now,
        );
      }
      // Sorts before the real game and cannot be given duties: its zone is unknown.
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('bad', ?, ?, ?, 'Mars/Base', '2027-01-12', '19:30', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        teamId,
        startsAt - 3600,
        startsAt - 1800,
      );
      return storage.transactionSync(
        () =>
          startAsk(
            sql,
            as("cap"),
            gameId,
            { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
            now,
            QUIET,
          ).id,
      );
    });
    await inside(({ storage, sql }) => {
      runTeamSweeps({ storage }, until + 90);
      expect(people(sql, askId)).toMatchObject({
        s1: { state: "expired" },
        s2: { state: "asked" },
      });
      expect(gameDuties(sql, gameId)).toEqual([
        { duty: "beer", personId: "p1" },
      ]);
    });
  });

  it("Off never asked", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      const now = startsAt - 86400;
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests) VALUES ('s1', 'off')",
      );
      saveTeamSubs(
        sql,
        as("cap"),
        teamId,
        [
          { personId: "s1", position: "W" },
          { personId: "s2", position: "W" },
        ],
        1,
      );
      expect(
        subCandidates(sql, gameId, { kind: "skater" }, now).map((c) => [
          c.personId,
          c.off,
        ]),
      ).toEqual([
        ["s1", true],
        ["s2", false],
      ]);
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      expect(people(sql, ask.id)).toMatchObject({
        s1: { state: "expired", until: null },
        s2: { state: "asked" },
      });
      expect(notices(sql).map((n) => n.user_id)).toEqual(["d-s2"]);
      expect(askStatus(sql, gameId)[0]).toMatchObject({ asked: 1, of: 2 });
    });
  });

  it("quiet hours hold an ask unless the game is near", async () => {
    const { inside } = await server("2027-01-12", "20:30");
    await inside(({ sql, gameId, startsAt }) => {
      const now = at("2027-01-11", "23:00");
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1"] },
        now,
        QUIET,
      );
      const end = at("2027-01-12", "08:00");
      expect(startsAt).toBeGreaterThanOrEqual(end + QUIET_ASK_BEFORE);
      expect(notices(sql)[0]?.next_attempt).toBe(end * 1000);
      expect(people(sql, ask.id).s1?.until).toBe(end + askStep(startsAt, end));
    });
    const near = await server("2027-01-12", "10:30");
    await near.inside(({ sql, gameId }) => {
      const now = at("2027-01-11", "23:00");
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1"] },
        now,
        QUIET,
      );
      expect(notices(sql)[0]?.next_attempt).toBe(now * 1000);
      expect(people(sql, ask.id).s1?.until).toBe(now + 20 * 60);
    });
  });

  it("DST weekend step lengths in America/Los_Angeles", async () => {
    // Spring forward: 2027-03-14 02:00 PST becomes 03:00 PDT; that night's quiet hours last 9 hours.
    const spring = await server("2027-03-14", "18:00");
    await spring.inside(({ sql, gameId, startsAt }) => {
      expect(startsAt).toBe(zoned("2027-03-14T18:00"));
      // Elapsed time decides the step, not the calendar.
      expect(askStep(startsAt, startsAt - 3 * 86400 - 1)).toBe(3 * 3600);
      expect(askStep(startsAt, startsAt - 3 * 86400)).toBe(3600);
      expect(askStep(startsAt, startsAt - 86400)).toBe(3600);
      expect(askStep(startsAt, startsAt - 86400 + 1)).toBe(20 * 60);
      // Saturday 18:00 PST is one calendar day out but only 23 hours.
      expect(startsAt - zoned("2027-03-13T18:00")).toBe(23 * 3600);
      expect(askStep(startsAt, zoned("2027-03-13T18:00"))).toBe(20 * 60);
      // Asked at 21:50 PST: 10 minutes before quiet hours, 10 after them.
      const now = zoned("2027-03-13T21:50");
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      const until = people(sql, ask.id).s1?.until ?? 0;
      expect(until).toBe(zoned("2027-03-14T08:10"));
      expect(until - now).toBe(20 * 60 + 9 * 3600);
    });
    // Fall back: 2027-11-07 02:00 PDT becomes 01:00 PST; that night's quiet hours last 11 hours.
    const fall = await server("2027-11-07", "18:00");
    await fall.inside(({ sql, gameId, startsAt }) => {
      expect(startsAt - zoned("2027-11-06T18:00")).toBe(25 * 3600);
      expect(askStep(startsAt, zoned("2027-11-06T18:00"))).toBe(3600);
      const now = zoned("2027-11-06T21:50");
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      const until = people(sql, ask.id).s1?.until ?? 0;
      expect(until).toBe(zoned("2027-11-07T08:10"));
      expect(until - now).toBe(20 * 60 + 11 * 3600);
    });
  });

  it("a game moved later keeps asking until its new stop", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const oldStop = startsAt - ASK_STOP_BEFORE;
      const all = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1"] },
        oldStop - 3600,
        QUIET,
      );
      const order = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "goalie", mode: "order", personIds: ["g1"] },
        oldStop - 600,
        QUIET,
      );
      sql.exec(
        "UPDATE games SET starts_at = starts_at + 7200, ends_at = ends_at + 7200 WHERE id = ?",
        gameId,
      );
      advanceAsks(sql, oldStop, QUIET);
      expect(askStatus(sql, gameId).map((a) => a.state)).toEqual([
        "asking",
        "asking",
      ]);
      expect(people(sql, all.id).s1?.state).toBe("asked");
      expect(people(sql, order.id).g1?.state).toBe("asked");
      expect(askStatus(sql, gameId)[1]?.current).toEqual({
        personId: "g1",
        until: oldStop + 600,
      });
      expect(nextAskWake(sql)).toBe(oldStop + 600);
      advanceAsks(sql, oldStop + 7200, QUIET);
      expect(askStatus(sql, gameId).map((a) => a.state)).toEqual([
        "ended",
        "ended",
      ]);
    });
  });

  it("an accepted sub plays and never waits; the waiting member keeps their place", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      const now = startsAt - 86400;
      saveGameSettings(sql, teamId, { max_skaters: 1 });
      answer(sql, as("p1"), now, { gameId, status: "in" });
      answer(sql, as("p2"), now + 1, { gameId, status: "in" });
      expect(waitingFor(sql, gameId).map((w) => [w.personId, w.place])).toEqual(
        [["p2", 1]],
      );
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", position: "D", mode: "all", personIds: ["s1"] },
        now + 2,
        QUIET,
      );
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 3, QUIET)).toEqual({
        state: "subbing",
      });
      expect(
        sql
          .exec(
            "SELECT status, guest, wait_seq FROM availability WHERE game_id = ? AND person_id = 's1'",
            gameId,
          )
          .toArray(),
      ).toEqual([{ status: "in", guest: 1, wait_seq: null }]);
      expect(seated(sql, gameId).has("s1")).toBe(true);
      expect(benchCount(sql, gameId).skaters).toEqual({ in: 2, max: 1 });
      expect(waitingFor(sql, gameId).map((w) => [w.personId, w.place])).toEqual(
        [["p2", 1]],
      );
    });
  });

  it.each([
    ["is seated again while the spot is open", null, "subbing", "in"],
    ["hears the spot is taken once a member holds it", "p2", "taken", "out"],
  ])(
    "an accepted sub a Captain marked Out %s",
    async (_, member, state, status) => {
      const { inside } = await server();
      await inside(({ sql, teamId, gameId, startsAt }) => {
        const now = startsAt - 86400;
        saveGameSettings(sql, teamId, { max_skaters: 2 });
        answer(sql, as("p1"), now, { gameId, status: "in" });
        const ask = startAsk(
          sql,
          as("cap"),
          gameId,
          { kind: "skater", mode: "all", personIds: ["s1"] },
          now + 1,
          QUIET,
        );
        replyAskFor(sql, as("cap"), ask.id, "s1", "accept", now + 2, QUIET);
        answer(sql, marking, now + 3, {
          gameId,
          personId: "s1",
          status: "out",
        });
        if (member) answer(sql, as(member), now + 4, { gameId, status: "in" });
        expect(replyAsk(sql, ask.id, "s1", "accept", now + 5, QUIET)).toEqual({
          state,
        });
        expect(
          sql
            .exec(
              "SELECT status FROM availability WHERE game_id = ? AND person_id = 's1'",
              gameId,
            )
            .one(),
        ).toEqual({ status });
      });
    },
  );

  it("an accepted sub who was marked Out and says no lets the next one be asked", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      replyAskFor(sql, as("cap"), ask.id, "s1", "accept", now + 1, QUIET);
      answer(sql, marking, now + 2, {
        gameId,
        personId: "s1",
        status: "out",
      });
      replyAsk(sql, ask.id, "s1", "decline", now + 3, QUIET);
      expect(people(sql, ask.id).s2?.state).toBe("asked");
    });
  });

  it("one ask is one spot: with no maximum the first accept fills it", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 1, QUIET)).toEqual({
        state: "subbing",
      });
      expect(replyAsk(sql, ask.id, "s2", "accept", now + 2, QUIET)).toEqual({
        state: "taken",
      });
      expect(askStatus(sql, gameId)[0]?.state).toBe("filled");
      expect(
        sql
          .exec(
            "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in'",
            gameId,
          )
          .toArray(),
      ).toEqual([{ person_id: "s1" }]);
    });
  });

  it("a position fits its kind; asks of one kind run together, but nobody is asked twice", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const start = (
        kind: "skater" | "goalie",
        position: string | undefined,
        personIds: string[],
        mode: "all" | "order" = "all",
      ) =>
        startAsk(
          sql,
          as("cap"),
          gameId,
          { kind, ...(position ? { position } : {}), mode, personIds },
          now,
          QUIET,
        );
      expect(fails(() => start("goalie", "W", ["g1"]))).toBe(
        "Choose a position.",
      );
      expect(fails(() => start("skater", "G", ["s1"]))).toBe(
        "Choose a position.",
      );
      // Two skaters short: two skater asks run at once.
      const any = start("skater", undefined, ["s1"]);
      const wing = start("skater", "W", ["s2"]);
      expect(askStatus(sql, gameId).map((a) => a.state)).toEqual([
        "asking",
        "asking",
      ]);
      // The same start delivered again asks nobody twice.
      expect(fails(() => start("skater", undefined, ["s1"]))).toBe(
        "Already asking them.",
      );
      // Someone waiting their turn in another ask is not asked either.
      const goalie = start("goalie", "G", ["g1", "s3"], "order");
      expect(people(sql, goalie.id)).toMatchObject({
        g1: { state: "asked" },
        s3: { state: "waiting" },
      });
      expect(fails(() => start("skater", "D", ["s3", "s2"]))).toBe(
        "Already asking them.",
      );
      stopAsk(sql, as("cap"), any.id, now);
      const defence = start("skater", "D", ["s3", "s1"]);
      expect(Object.keys(people(sql, defence.id))).toEqual(["s1"]);
      expect(people(sql, wing.id)).toMatchObject({ s2: { state: "asked" } });
      expect(
        notices(sql)
          .map((n) => n.user_id)
          .sort(),
      ).toEqual(["d-g1", "d-s1", "d-s2"]);
      expect(askStatus(sql, gameId)).toHaveLength(4);
    });
  });

  it("someone who declined cannot accept later; someone whose turn ran out can", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const all = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      expect(replyAsk(sql, all.id, "s1", "decline", now + 1, QUIET)).toEqual({
        state: "passed",
      });
      expect(replyAsk(sql, all.id, "s1", "accept", now + 2, QUIET)).toEqual({
        state: "passed",
      });
      expect(people(sql, all.id).s1?.state).toBe("declined");
      expect(seated(sql, gameId).has("s1")).toBe(false);
      expect(askStatus(sql, gameId)[0]?.state).toBe("asking");
      stopAsk(sql, as("cap"), all.id, now + 3);
      const order = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s3", "g1"] },
        now + 4,
        QUIET,
      );
      const until = people(sql, order.id).s3?.until ?? 0;
      advanceAsks(sql, until, QUIET);
      expect(people(sql, order.id)).toMatchObject({
        s3: { state: "expired" },
        g1: { state: "asked" },
      });
      expect(replyAsk(sql, order.id, "s3", "accept", until + 1, QUIET)).toEqual(
        { state: "subbing" },
      );
      expect(seated(sql, gameId).has("s3")).toBe(true);
    });
  });

  it("acceptedSpot names the seat a sub accepted, and nothing for anyone else", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const wing = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", position: "W", mode: "all", personIds: ["s1", "s2"] },
        now,
        QUIET,
      );
      replyAsk(sql, wing.id, "s1", "accept", now + 1, QUIET);
      replyAsk(sql, wing.id, "s2", "decline", now + 2, QUIET);
      expect(acceptedSpot(sql, gameId, "s1")).toEqual({
        kind: "skater",
        position: "W",
      });
      expect(acceptedSpot(sql, gameId, "s2")).toBeNull();
      expect(acceptedSpot(sql, gameId, "p1")).toBeNull();
      expect(acceptedSpot(sql, "other-game", "s1")).toBeNull();
    });
    const fresh = await server();
    await fresh.inside(({ sql, gameId, startsAt }) => {
      const now = startsAt - 86400;
      const any = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "order", personIds: ["s3", "g1"] },
        now,
        QUIET,
      );
      const until = people(sql, any.id).s3?.until ?? 0;
      advanceAsks(sql, until, QUIET);
      expect(people(sql, any.id).s3?.state).toBe("expired");
      expect(acceptedSpot(sql, gameId, "s3")).toBeNull();
      expect(replyAsk(sql, any.id, "s3", "accept", until + 1, QUIET)).toEqual({
        state: "subbing",
      });
      expect(acceptedSpot(sql, gameId, "s3")).toEqual({
        kind: "skater",
        position: null,
      });
    });
  });

  it("a goalie sub sits in the goalie seat, whatever their own kind", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      const now = startsAt - 86400;
      saveGameSettings(sql, teamId, { max_skaters: 2, max_goalies: 1 });
      saveTeamKind(sql, "s1", "", "skater", "ca", "m", 0);
      answer(sql, as("p1"), now, { gameId, status: "in" });
      answer(sql, as("p2"), now + 1, { gameId, status: "in" });
      const game = { id: gameId, team_id: teamId };
      saveTeamKind(sql, "p3", teamId, "goalie", "ca", "cap", 0);
      answer(sql, as("p3"), now, { gameId, status: "in" });
      answer(sql, as("p3"), now + 1, { gameId, status: "out" });
      expect(lastGoalieOut(sql, game)?.person_id).toBe("p3");
      const before = benchCount(sql, gameId);
      const ask = startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "goalie", mode: "all", personIds: ["s1"] },
        now + 2,
        QUIET,
      );
      expect(replyAsk(sql, ask.id, "s1", "accept", now + 3, QUIET)).toEqual({
        state: "subbing",
      });
      expect(lastGoalieOut(sql, game)).toBeUndefined();
      const after = benchCount(sql, gameId);
      expect(after.goalies.in).toBe(before.goalies.in + 1);
      expect(after.skaters).toEqual(before.skaters);
      const roster = ensureRoster(sql, gameId, "cap", now + 4);
      const slot = roster.slots.find((s) => s.personId === "s1")?.slot;
      expect(slot).toBeDefined();
      expect(overMaximum(sql, roster)?.suggested ?? []).not.toContain(slot);
    });
  });

  it("deleting a game takes its asks, their people and their unsent DMs with it", async () => {
    const { inside } = await server();
    await inside(({ sql, gameId, startsAt }) => {
      startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1", "s2"] },
        startsAt - 86400,
        QUIET,
      );
      expect(notices(sql)).toHaveLength(2);
      deleteGame(
        sql,
        { access: { manager: true }, actorId: "m", rank: () => null },
        gameId,
      );
      expect(
        sql.exec("SELECT id FROM sub_asks WHERE game_id = ?", gameId).toArray(),
      ).toEqual([]);
      expect(sql.exec("SELECT ask_id FROM sub_ask_people").toArray()).toEqual(
        [],
      );
      expect(notices(sql)).toEqual([]);
      expect(nextAskWake(sql)).toBeNull();
    });
  });

  it("deleting a team takes its games' asks and their people with it", async () => {
    const { inside } = await server();
    await inside(({ sql, teamId, gameId, startsAt }) => {
      startAsk(
        sql,
        as("cap"),
        gameId,
        { kind: "skater", mode: "all", personIds: ["s1"] },
        startsAt - 86400,
        QUIET,
      );
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", gameId);
      removeTeamGames(sql, teamId);
      expect(sql.exec("SELECT id FROM sub_asks").toArray()).toEqual([]);
      expect(sql.exec("SELECT ask_id FROM sub_ask_people").toArray()).toEqual(
        [],
      );
      expect(notices(sql)).toEqual([]);
    });
  });
});
