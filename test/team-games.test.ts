import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { DEFAULT_SETTINGS, validateSettings } from "../src/settings";
import {
  addGame,
  cancelGame,
  deleteGame,
  editGame,
  gamesView,
  listGames,
  overview,
  readGame,
  restoreGame,
  retryGamePost,
  toldBy,
  type Who,
} from "../src/team/games";
import { leagueDay } from "../src/team/league/feed";
import { leagueView } from "../src/team/league/page";
import { LOCKER_ROOM_MAX, OPPONENT_MAX, RINK_MAX } from "../src/team/limits";
import { teamMessages } from "../src/team/messages";
import { teamModule } from "../src/team/module";
import type { Rank } from "../src/team/ranks";
import { planResultPosts } from "../src/team/result";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { seasonView } from "../src/team/season";
import {
  clearGameSettings,
  gameOverrides,
  gameSettings,
  saveGameSettings,
} from "../src/team/settings";
import { quietAdjust, validateQuietHours } from "../src/team/timing";
import { admin, failure, namespace, teamsOff, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const rankOn =
  (teamId: string, rank: Rank): Who["rank"] =>
  (id) =>
    id === teamId ? rank : null;
const as = (rank: Who["rank"]): Who => ({
  access: { manager: false },
  actorId: "c",
  rank,
});
let sequence = 0;

async function inServer<T>(
  run: (ctx: {
    core: { storage: DurableObjectStorage };
    sql: SqlStorage;
    blue: string;
    red: string;
  }) => T,
): Promise<T> {
  const stub = namespace().getByName(`team-games-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const profiles = new Profiles(state.storage.sql);
    const blue = profiles.saveTeam({ name: "Blue Team" });
    const red = profiles.saveTeam({ name: "Red Team" });
    return run({
      core: { storage: state.storage },
      sql: state.storage.sql,
      blue,
      red,
    });
  });
}
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};
const plan = (sql: SqlStorage, id: string, message: string | null = null) =>
  sql.exec(
    "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, message_id) VALUES (?, 'game-card', 'c', 1, 1, 1, 'team', ?)",
    id,
    message,
  );
const active = (sql: SqlStorage, id: string) =>
  sql
    .exec<{ active: number }>("SELECT active FROM posts WHERE id = ?", id)
    .one().active;
const game = {
  date: "2027-01-12",
  time: "20:30",
  opponent: "Wolves",
  rink: "Rink 2",
};

describe("games table", () => {
  it("creates every column of the specification and the server defaults, once", () =>
    inServer(({ sql }) => {
      TEAM_SCHEMA_MIGRATIONS.find((m) => m.name === "team-0005-games")?.run(
        sql,
      );
      const columns = sql
        .exec<{ name: string }>("PRAGMA table_info(games)")
        .toArray()
        .map((c) => c.name);
      for (const name of [
        "provider",
        "league_ref",
        "season_ref",
        "game_ref",
        "previous_starts_at",
        "moved_at",
        "opponent_ref",
        "opponent_team_id",
        "home",
        "decided_in",
        "result_source",
        "result_by",
        "edited",
        "locker_room",
        "jersey",
        "league_hash",
        "missing_syncs",
        "time_issue",
        "roll_call_confirmed_by",
        "roll_call_confirmed_at",
        "revision",
        "gameday_revision",
        "archived_at",
      ])
        expect(columns).toContain(name);
      expect(gameSettings(sql, "*")).toMatchObject({
        open_days: 7,
        max_lines: 3,
        max_pairs: 3,
        game_minutes: 75,
        roster_publish_minutes: null,
      });
      expect(
        sql.exec("SELECT 1 FROM team_game_settings").toArray(),
      ).toHaveLength(1);
    }));
});

describe("manual games", () => {
  it("converts the local date and time with Temporal in the server zone", () =>
    inServer(({ sql, blue }) => {
      const created = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
      });
      expect(created).toMatchObject({
        source: "manual",
        provider: null,
        status: "scheduled",
        kind: "game",
        time_zone: ZONE,
        local_date: "2027-01-12",
        local_time: "20:30",
        starts_at: Date.UTC(2027, 0, 13, 4, 30) / 1000,
        ends_at: Date.UTC(2027, 0, 13, 4, 30) / 1000 + 75 * 60,
      });
    }));

  it("refuses a time that does not exist and one that happens twice", () =>
    inServer(({ sql, blue }) => {
      const add = (date: string, time: string, pick?: string) =>
        fails(() =>
          addGame(sql, manager, ZONE, NOW, { teamId: blue, date, time, pick }),
        );
      expect(add("2027-03-14", "02:30")).toBe(
        "That time doesn't exist on Mar 14.",
      );
      expect(add("2027-11-07", "01:30")).toBe(
        "That time happens twice on Nov 7. Pick PDT or PST.",
      );
      expect(add("2027-11-07", "01:30", "PDT")).toBe("");
      expect(add("2027-11-07", "01:30", "PST")).toBe("");
      const [early, late] = sql
        .exec<{ starts_at: number }>(
          "SELECT starts_at FROM games ORDER BY starts_at",
        )
        .toArray();
      expect((late?.starts_at ?? 0) - (early?.starts_at ?? 0)).toBe(3600);
      expect(add("2027-02-30", "10:00")).toBe("That date doesn't exist.");
    }));

  it("refuses the past, and a league game within three hours unless forced", () =>
    inServer(({ sql, blue }) => {
      const add = (extra = {}) =>
        fails(() =>
          addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game, ...extra }),
        );
      expect(add({ date: "2026-12-09", time: "03:00" })).toBe(
        "That time has passed.",
      );
      const starts = Date.UTC(2027, 0, 13, 4, 30) / 1000;
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at)
         VALUES ('l1', ?, 'khl', '1', '9', ?, ?, ?, '2027-01-12', '21:30', 'league', 1, 1)`,
        blue,
        starts + 3600,
        starts + 7200,
        ZONE,
      );
      expect(add()).toBe("A league game is within 3 hours.");
      expect(add({ force: true })).toBe("");
    }));

  it("keeps the locker room and the dress time on the side that typed them", () =>
    inServer(({ sql, blue, red }) => {
      addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
        opponentTeamId: red,
        lockerRoom: "5",
        dressMinutes: 45,
      });
      const of = (team: string) =>
        sql
          .exec(
            "SELECT locker_room, locker_by, dress_minutes FROM games WHERE team_id = ?",
            team,
          )
          .one();
      expect(of(blue)).toEqual({
        locker_room: "5",
        locker_by: "person",
        dress_minutes: 45,
      });
      expect(of(red)).toMatchObject({ locker_room: "", dress_minutes: null });
      expect(
        fails(() =>
          addGame(sql, manager, ZONE, NOW, {
            teamId: blue,
            ...game,
            date: "2027-02-12",
            dressMinutes: 181,
          }),
        ),
      ).toMatch(/0 to 180/);
    }));
  it("pairs a game against a server team and keeps the length", () =>
    inServer(({ sql, blue, red }) => {
      const made = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
        opponentTeamId: red,
        minutes: 90,
        kind: "scrimmage",
      });
      const rows = sql
        .exec<{
          team_id: string;
          opponent: string;
          opponent_team_id: string;
          ends_at: number;
          starts_at: number;
        }>(
          "SELECT team_id, opponent, opponent_team_id, starts_at, ends_at FROM games ORDER BY team_id",
        )
        .toArray();
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.team_id === blue)).toMatchObject({
        opponent: "Red Team",
        opponent_team_id: red,
      });
      expect(rows.find((r) => r.team_id === red)).toMatchObject({
        opponent: "Blue Team",
        opponent_team_id: blue,
      });
      expect(made.ends_at - made.starts_at).toBe(5400);
      expect(
        fails(() =>
          addGame(sql, manager, ZONE, NOW, {
            teamId: blue,
            ...game,
            opponentTeamId: blue,
          }),
        ),
      ).toBe("Choose another team.");
      expect(
        fails(() =>
          addGame(sql, manager, ZONE, NOW, {
            teamId: blue,
            ...game,
            kind: "playoff",
          }),
        ),
      ).toBe("Choose a kind.");
    }));

  it("lets a Captain or Alternate write only their own team, and a player nothing", () =>
    inServer(({ sql, blue, red }) => {
      const input = { ...game };
      expect(() =>
        addGame(sql, as(rankOn(blue, "captain")), ZONE, NOW, {
          teamId: blue,
          ...input,
        }),
      ).not.toThrow();
      expect(() =>
        addGame(sql, as(rankOn(blue, "alternate")), ZONE, NOW, {
          teamId: blue,
          ...input,
        }),
      ).not.toThrow();
      for (const who of [
        as(rankOn(blue, "captain")),
        as(rankOn(blue, "player")),
        as(() => null),
      ])
        expect(
          fails(() => addGame(sql, who, ZONE, NOW, { teamId: red, ...input })),
        ).toBe("Only a Captain, an Alternate or a manager can change games.");
      expect(
        fails(() =>
          addGame(sql, as(rankOn(blue, "player")), ZONE, NOW, {
            teamId: blue,
            ...input,
          }),
        ),
      ).not.toBe("");
    }));
});

describe("editing, cancelling and deleting", () => {
  it("records a move and the changed fields", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const moved = editGame(sql, manager, NOW + 5, made.id, {
        time: "21:00",
        rink: "Rink 3",
        minutes: 60,
      });
      expect(moved).toMatchObject({
        local_time: "21:00",
        rink: "Rink 3",
        previous_starts_at: made.starts_at,
        moved_at: NOW + 5,
        revision: 1,
        starts_at: made.starts_at + 1800,
      });
      expect(moved.ends_at - moved.starts_at).toBe(3600);
      const fields = readGame(sql, manager, made.id).changes.map(
        (c) => (c as { field: string }).field,
      );
      expect(fields.sort()).toEqual(["minutes", "rink", "time"]);
      expect(
        editGame(sql, manager, NOW + 6, made.id, { rink: "Rink 3" }).revision,
      ).toBe(1);
      expect(
        fails(() =>
          editGame(sql, manager, NOW + 6, made.id, {
            date: "2026-12-01",
          }),
        ),
      ).toBe("That time has passed.");
    }));

  it("validates rink, opponent and locker room with the limits the form uses", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      for (const [field, max] of [
        ["rink", RINK_MAX],
        ["opponent", OPPONENT_MAX],
        ["lockerRoom", LOCKER_ROOM_MAX],
      ] as const) {
        expect(
          fails(() =>
            editGame(sql, manager, NOW, made.id, {
              [field]: "x".repeat(max + 1),
            }),
          ),
        ).toBe(`Keep it under ${max} characters.`);
        expect(() =>
          editGame(sql, manager, NOW, made.id, { [field]: "x".repeat(max) }),
        ).not.toThrow();
      }
    }));

  it("remembers what a person changed on a league game", () =>
    inServer(({ sql, blue }) => {
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at)
         VALUES ('l1', ?, 'khl', '1', '9', ?, ?, ?, '2027-01-12', '20:30', 'league', 1, 1)`,
        blue,
        Date.UTC(2027, 0, 13, 4, 30) / 1000,
        Date.UTC(2027, 0, 13, 5, 45) / 1000,
        ZONE,
      );
      editGame(sql, manager, NOW, "l1", {
        rink: "Rink 9",
        opponent: "Owls",
        note: "Bring both jerseys",
      });
      expect(readGame(sql, manager, "l1")).toMatchObject({
        edited: ["rink", "opponent"],
      });
      expect(
        fails(() => editGame(sql, manager, NOW, "l1", { kind: "practice" })),
      ).toBe("Choose a kind.");
    }));

  it("cancels, stops unposted posts only, and restores a manual game", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      plan(sql, `game:${made.id}:card`);
      plan(sql, `ca:${made.id}:status`, "m1");
      plan(sql, "game:other:card");
      expect(cancelGame(sql, manager, NOW, made.id).status).toBe("cancelled");
      expect(active(sql, `game:${made.id}:card`)).toBe(0);
      expect(active(sql, `ca:${made.id}:status`)).toBe(1);
      expect(active(sql, "game:other:card")).toBe(1);
      expect(
        fails(() => editGame(sql, manager, NOW, made.id, { rink: "x" })),
      ).toBe("This game can't be changed.");
      expect(restoreGame(sql, manager, NOW, made.id).status).toBe("scheduled");
      expect(fails(() => restoreGame(sql, manager, NOW, made.id))).toBe(
        "Only a cancelled or postponed game can be restored.",
      );
    }));

  it("deletes a manual game and retires its planned rows and notices in one go", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      plan(sql, `game:${made.id}:card`);
      plan(sql, "game:other:card");
      for (const id of [
        `game:${made.id}:nudge:1:u`,
        `lineup:${made.id}:u`,
        "game:other:nudge:1:u",
      ])
        sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, 'u', '{}', 1)",
          id,
        );
      deleteGame(sql, manager, made.id);
      expect(sql.exec("SELECT 1 FROM games").toArray()).toHaveLength(0);
      expect(active(sql, `game:${made.id}:card`)).toBe(0);
      expect(active(sql, "game:other:card")).toBe(1);
      expect(
        sql.exec<{ id: string }>("SELECT id FROM notices").toArray(),
      ).toEqual([{ id: "game:other:nudge:1:u" }]);
    }));

  it("cancels, restores, reads and deletes a game whose id is longer than 60 characters", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;
      sql.exec("UPDATE games SET id = ? WHERE id = ?", long, made.id);
      plan(sql, `game:${long}:card`);
      plan(sql, "game:other:card");
      for (const id of [
        `game:${long}:cancelled:1:u`,
        `lineup:${long}:u`,
        `ca:${long}:u`,
        `ca:below-min:${long}:1:u`,
        "game:other:nudge:1:u",
      ])
        sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, 'u', '{}', 1)",
          id,
        );
      const left = () =>
        sql
          .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
          .toArray()
          .map((row) => row.id);
      expect(cancelGame(sql, manager, NOW, long).status).toBe("cancelled");
      expect(active(sql, `game:${long}:card`)).toBe(0);
      expect(left()).toEqual(["game:other:nudge:1:u"]);
      sql.exec(
        "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, 'u', '{}', 1)",
        `game:${long}:cancelled:1:u`,
      );
      expect(restoreGame(sql, manager, NOW, long).status).toBe("scheduled");
      expect(left()).toEqual(["game:other:nudge:1:u"]);
      expect(readGame(sql, manager, long).id).toBe(long);
      deleteGame(sql, manager, long);
      expect(sql.exec("SELECT 1 FROM games").toArray()).toHaveLength(0);
    }));

  it("refuses to delete a posted game whose id is longer than 60 characters", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const long = `league:${"season-2143-division-5033-".repeat(3)}game`;
      sql.exec("UPDATE games SET id = ? WHERE id = ?", long, made.id);
      plan(sql, `game:${long}:card`, "m1");
      expect(fails(() => deleteGame(sql, manager, long))).toBe(
        "Posted games can only be cancelled.",
      );
    }));

  it("keeps a game protected after only the Captain card was sent", () =>
    inServer(({ sql, blue, red }) => {
      const sent = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const draft = addGame(sql, manager, ZONE, NOW, { teamId: red, ...game });
      expect(readGame(sql, manager, sent.id).deletable).toBe(true);
      plan(sql, `ca:${sent.id}:card`, "m1");
      plan(sql, `ca:${draft.id}:card`);
      expect(readGame(sql, manager, sent.id).deletable).toBe(false);
      expect(fails(() => deleteGame(sql, manager, sent.id))).toBe(
        "Posted games can only be cancelled.",
      );
      expect(readGame(sql, manager, draft.id).deletable).toBe(true);
      deleteGame(sql, manager, draft.id);
      expect(sql.exec("SELECT id FROM games").toArray()).toEqual([
        { id: sent.id },
      ]);
    }));

  it("refuses to delete a posted game or a league game", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      plan(sql, `game:${made.id}:card`, "m1");
      expect(fails(() => deleteGame(sql, manager, made.id))).toBe(
        "Posted games can only be cancelled.",
      );
      sql.exec(
        "UPDATE games SET source = 'league', provider = 'khl', league_ref = '1', game_ref = '1' WHERE id = ?",
        made.id,
      );
      expect(fails(() => deleteGame(sql, manager, made.id))).toBe(
        "A league game can only be cancelled.",
      );
      expect(
        fails(() =>
          deleteGame(
            sql,
            as(() => null),
            made.id,
          ),
        ),
      ).not.toBe("");
    }));
});

describe("reading games", () => {
  it("shows a Captain only their team and splits upcoming from past", () =>
    inServer(({ sql, blue, red }) => {
      addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      addGame(sql, manager, ZONE, NOW, {
        teamId: red,
        ...game,
        date: "2027-01-14",
      });
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at)
         VALUES ('old', ?, 100, 200, ?, '1970-01-01', '00:01', 'manual', 1, 1)`,
        blue,
        ZONE,
      );
      const captain = as(rankOn(blue, "captain"));
      expect(listGames(sql, captain, NOW, {}).map((g) => g.team_id)).toEqual([
        blue,
        blue,
      ]);
      expect(fails(() => listGames(sql, captain, NOW, { team: red }))).not.toBe(
        "",
      );
      expect(listGames(sql, manager, NOW, { when: "upcoming" })).toHaveLength(
        2,
      );
      expect(
        listGames(sql, manager, NOW, { when: "past" }).map((g) => g.id),
      ).toEqual(["old"]);
      expect(listGames(sql, manager, NOW, { season: "" })).toHaveLength(3);
      expect(listGames(sql, manager, NOW, { season: "s1" })).toHaveLength(0);
      expect(
        fails(() =>
          listGames(
            sql,
            as(() => null),
            NOW,
            {},
          ),
        ),
      ).not.toBe("");
      expect(
        fails(() => readGame(sql, as(rankOn(red, "captain")), "old")),
      ).not.toBe("");
    }));

  it("offers Check again to managers and administrators only, and not after today's check", () =>
    inServer(({ sql, blue }) => {
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, source, status, created_at, updated_at)
         VALUES ('f1', ?, 'khl', '1', '9', ?, ?, ?, '2027-01-12', '20:30', 'league', 'final', 1, 1)`,
        blue,
        Date.UTC(2027, 0, 13, 4, 30) / 1000,
        Date.UTC(2027, 0, 13, 5, 45) / 1000,
        ZONE,
      );
      const rank = rankOn(blue, "captain");
      const whos: [string, Who, boolean][] = [
        ["manager", manager, true],
        ["administrator", { ...manager, actorId: "a" }, true],
        ["captain", { ...as(rank), access: { manager: false } }, false],
        [
          "sharpener",
          {
            ...as(rank),
            access: { manager: false, sharpener: true },
          } as unknown as Who,
          false,
        ],
      ];
      for (const [, who, checkable] of whos)
        expect(readGame(sql, who, "f1")).toMatchObject({
          checkable,
          checkedToday: false,
        });
      const day = leagueDay(Date.now()).day;
      sql.exec(
        "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, 'game-sheet', '{}', 0, 4, 'done', 0)",
        `game-sheet:f1:again-${day}:summary`,
        blue,
      );
      expect(readGame(sql, manager, "f1")).toMatchObject({
        checkable: true,
        checkedToday: true,
      });
    }));

  it("scopes a manager's overview to every active team even without a playing rank", () =>
    inServer(({ sql, blue, red }) => {
      addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      expect(overview(sql, manager, NOW).teams).toMatchObject([
        { id: blue, rank: null, next: { opponent: "Wolves" } },
        { id: red, rank: null, next: null },
      ]);
      sql.exec("UPDATE teams SET archived_at = ? WHERE id = ?", NOW, red);
      expect(overview(sql, manager, NOW).teams).toMatchObject([{ id: blue }]);
    }));

  it("gives a member their teams with the next game", () =>
    inServer(({ sql, blue }) => {
      addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const view = overview(sql, as(rankOn(blue, "player")), NOW);
      expect(view.teams).toHaveLength(1);
      expect(view.teams[0]).toMatchObject({
        id: blue,
        rank: "player",
        next: { opponent: "Wolves" },
      });
      expect(
        overview(
          sql,
          as(() => null),
          NOW,
        ).teams,
      ).toEqual([]);
    }));
});

describe("message settings inheritance", () => {
  it("takes the team's own columns over the server's, and the server's for the rest", () =>
    inServer(({ sql, blue, red }) => {
      saveGameSettings(sql, "*", {
        open_days: 5,
        max_pairs: 2,
        roster_publish_minutes: 120,
      });
      saveGameSettings(sql, blue, {
        max_lines: 4,
        nudge: false,
        roster_publish_minutes: 60,
      });
      expect(gameSettings(sql, blue)).toMatchObject({
        open_days: 5,
        max_lines: 4,
        max_pairs: 2,
        nudge: false,
        ping_role: true,
        roster_publish_minutes: 60,
      });
      expect(gameSettings(sql, red)).toMatchObject({
        open_days: 5,
        max_lines: 3,
        nudge: true,
        roster_publish_minutes: 120,
      });
      expect(gameOverrides(sql, blue).sort()).toEqual([
        "max_lines",
        "nudge",
        "roster_publish_minutes",
      ]);
      saveGameSettings(sql, blue, { max_lines: null });
      expect(gameSettings(sql, blue).max_lines).toBe(3);
      saveGameSettings(sql, "*", { max_lines: 2 });
      expect(gameSettings(sql, blue).max_lines).toBe(2);
      clearGameSettings(sql, blue);
      expect(gameOverrides(sql, blue)).toEqual([]);
      expect(gameSettings(sql, blue)).toEqual(gameSettings(sql, red));
    }));

  it("refuses forward lines outside 1 to 4 and other bad values, changing nothing", () =>
    inServer(({ sql, blue }) => {
      for (const bad of [0, 5, -1, 2.5, "3", Number.NaN])
        expect(
          fails(() => saveGameSettings(sql, blue, { max_lines: bad })),
        ).toBe("Forward lines: choose 1–4.");
      for (const lines of [1, 2, 3, 4])
        saveGameSettings(sql, blue, { max_lines: lines });
      expect(fails(() => saveGameSettings(sql, "*", { max_lines: 0 }))).toBe(
        "Forward lines: choose 1–4.",
      );
      expect(fails(() => saveGameSettings(sql, blue, { max_pairs: 4 }))).toBe(
        "Choose one of the options.",
      );
      expect(fails(() => saveGameSettings(sql, blue, { open_days: 4 }))).toBe(
        "Choose one of the options.",
      );
      expect(
        fails(() => saveGameSettings(sql, blue, { gameday: "never" })),
      ).toBe("Choose one of the options.");
      expect(fails(() => saveGameSettings(sql, "*", { open_days: null }))).toBe(
        "Choose a value.",
      );
      expect(
        fails(() => saveGameSettings(sql, "nobody", { max_lines: 2 })),
      ).toBe("Team not found.");
      expect(
        fails(() =>
          saveGameSettings(sql, blue, {
            max_pairs: 3,
            min_dressed: 20,
            max_dressed: 12,
          }),
        ),
      ).toBe("Minimum can't be more than Maximum.");
      expect(gameSettings(sql, blue)).toMatchObject({
        max_lines: 4,
        max_pairs: 3,
        min_dressed: 10,
      });
      expect(gameOverrides(sql, blue)).toEqual(["max_lines"]);
    }));
});

describe("quiet hours", () => {
  const from = NOW;
  it("accepts times that exist on every day of the next 400, across both DST changes", () => {
    expect(validateQuietHours("22:00", "08:00", ZONE, from)).toEqual({
      quietStart: "22:00",
      quietEnd: "08:00",
    });
    // 02:30 is skipped on Mar 14, 2027 and 01:30 happens twice on Nov 7, 2027; both are inside 400 days of Dec 9, 2026.
    expect(fails(() => validateQuietHours("02:30", "08:00", ZONE, from))).toBe(
      "Clocks change at this time. Pick another.",
    );
    expect(fails(() => validateQuietHours("22:00", "01:30", ZONE, from))).toBe(
      "Clocks change at this time. Pick another.",
    );
    expect(fails(() => validateQuietHours("22:00", "7:00", ZONE, from))).toBe(
      "Pick another time.",
    );
    expect(fails(() => validateQuietHours("22:00", 800, ZONE, from))).toBe(
      "Pick another time.",
    );
    // The 401st day is not looked at: from Mar 15, 2027 the next gap is Mar 12, 2028, day 363.
    expect(
      fails(() =>
        validateQuietHours(
          "02:30",
          "08:00",
          ZONE,
          Date.UTC(2027, 2, 15, 12) / 1000,
        ),
      ),
    ).toBe("Clocks change at this time. Pick another.");
    expect(
      fails(() =>
        validateQuietHours(
          "02:30",
          "08:00",
          ZONE,
          Date.UTC(2027, 2, 14, 20) / 1000 + 400 * 86400,
        ),
      ),
    ).toBe("Clocks change at this time. Pick another.");
  });

  it("checks stored quiet hours only when they or the time zone change", () => {
    const utc = { ...DEFAULT_SETTINGS, timeZone: "UTC" };
    const stored = validateSettings({
      ...utc,
      team: { quietStart: "02:30", quietEnd: "08:00" },
    });
    // An unrelated save keeps hours that would fail in another zone, without converting them.
    expect(
      validateSettings(
        { ...utc, slotMinutes: 5, team: {} },
        undefined,
        new Map(),
        stored,
      ).team.quietStart,
    ).toBe("02:30");
    // A zone change that breaks the stored hours names the quiet hours on that field.
    let error: unknown;
    try {
      validateSettings(
        { ...DEFAULT_SETTINGS, team: {} },
        undefined,
        new Map(),
        stored,
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({
      message: expect.stringContaining("Quiet hours"),
      field: "quietStart",
    });
  });

  it("is checked on save in the server zone, with defaults when unset", () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS }).team).toMatchObject({
      quietStart: "22:00",
      quietEnd: "08:00",
    });
    expect(
      fails(() =>
        validateSettings({
          ...DEFAULT_SETTINGS,
          team: { quietStart: "02:30" },
        }),
      ),
    ).toBe("Clocks change at this time. Pick another.");
    const kept = validateSettings({
      ...DEFAULT_SETTINGS,
      team: { quietStart: "21:00", quietEnd: "07:30" },
    });
    expect(kept.team).toMatchObject({ quietStart: "21:00", quietEnd: "07:30" });
    expect(
      validateSettings(
        { ...DEFAULT_SETTINGS, team: {} },
        undefined,
        new Map(),
        kept,
      ).team.quietStart,
    ).toBe("21:00");
  });

  it("moves a post out of quiet hours, or earlier when the end is too late", () => {
    const at = (h: number, m = 0, day = 13) =>
      Date.UTC(2027, 0, day, h, m) / 1000; // 05:00Z = 21:00 PST
    const adjust = (instant: number, latest?: number) =>
      quietAdjust(instant, latest, ZONE, "22:00", "08:00");
    expect(adjust(at(4))).toBe(at(4)); // 20:00 local
    expect(adjust(at(7, 30))).toBe(at(16)); // 23:30 local waits for 08:00 the next day
    expect(adjust(at(11), at(23))).toBe(at(16)); // 03:00 local waits for 08:00
    expect(adjust(at(11), at(14))).toBe(at(5, 30)); // too late: 21:30 the evening before
  });
});

describe("team games API", () => {
  it("is unreachable while teams are off, and readable once on by a manager only", async () => {
    await teamsOff();
    expect(await failure((w) => w.teamGames(admin, {}))).toBe("Teams are off.");
    expect(await failure((w) => w.teamOverview(admin))).toBe("Teams are off.");
    expect(await failure((w) => w.teamGame(admin, "x"))).toBe("Teams are off.");
    await workshop().mutate(admin, "100000000000000002", {
      requestId: crypto.randomUUID(),
      action: "module-state",
      module: "team",
      on: true,
    });
    expect(await failure((w) => w.teamGames(admin, {}))).toBe("");
    expect(await failure((w) => w.teamGame(admin, "missing"))).toBe(
      "Game not found.",
    );
    const player = {
      ...admin,
      id: "100000000000000777",
      roles: [],
      permissions: "0",
    };
    expect(await failure((w) => w.teamGames(player, {}))).toBe(
      "Only a Captain, an Alternate or a manager can see games.",
    );
    expect(await workshop().teamOverview(player)).toMatchObject({
      teams: [],
      manager: false,
      games: false,
      players: false,
    });
  });
});

describe("retrying a failed post", () => {
  const fail = (sql: SqlStorage, id: string, active: number) => {
    if (!sql.exec("SELECT 1 FROM posts WHERE id = ?", id).toArray().length)
      plan(sql, id);
    sql.exec(
      "UPDATE posts SET attempts = 20, active = ?, last_error = 'Discord denied access to the channel.' WHERE id = ?",
      active,
      id,
    );
  };
  it("keeps the original card key and allows only a failed result after the game", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const id = "league:season:division:game";
      sql.exec(
        "UPDATE games SET id = ?, status = 'final', starts_at = 1, ends_at = 2 WHERE id = ?",
        id,
        made.id,
      );
      fail(sql, `game:${id}:card`, 0);
      fail(sql, `game:${id}:result`, 0);
      const time = {
        timeZone: ZONE,
        team: { quietStart: "22:00", quietEnd: "08:00" },
      };
      const read = () => readGame(sql, manager, id, time).posts;
      expect(read()).toMatchObject([
        { key: "card", state: "failed", retryable: false },
        { key: "result", state: "failed", retryable: true },
      ]);
      expect(() => retryGamePost(sql, manager, NOW, id, "card")).toThrow(
        "can no longer be sent",
      );
      retryGamePost(sql, manager, NOW, id, "result");
      expect(read().find((post) => post.key === "result")?.retryable).toBe(
        false,
      );
      sql.exec(
        "UPDATE games SET status = 'scheduled', season_ref = 'future' WHERE id = ?",
        id,
      );
      fail(sql, `game:${id}:result`, 0);
      expect(read().filter((post) => post.label === "Who's in")).toHaveLength(
        1,
      );
      expect(read().find((post) => post.key === "result")?.retryable).toBe(
        false,
      );
      expect(() => retryGamePost(sql, manager, NOW, id, "result")).toThrow(
        "can no longer be sent",
      );
    }));

  it("lists a stopped post as failed and queues it again for its team's Captain or a manager", () =>
    inServer(({ sql, blue, red }) => {
      const { id } = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
      });
      fail(sql, `game:${id}:card`, 0);
      const time = {
        timeZone: ZONE,
        team: { quietStart: "22:00", quietEnd: "08:00" },
      };
      const state = () =>
        readGame(sql, manager, id, time).posts.find(
          (post) => post.key === "card",
        )?.state;
      expect(state()).toBe("failed");
      expect(() =>
        retryGamePost(sql, as(rankOn(red, "captain")), NOW, id, "card"),
      ).toThrow("Only a Captain, an Alternate or a manager");
      expect(() =>
        retryGamePost(sql, as(rankOn(blue, "player")), NOW, id, "card"),
      ).toThrow("Only a Captain, an Alternate or a manager");
      retryGamePost(sql, as(rankOn(blue, "captain")), NOW, id, "card");
      expect(
        sql
          .exec<{
            active: number;
            attempts: number;
            last_error: string | null;
          }>(
            "SELECT active, attempts, last_error FROM posts WHERE id = ?",
            `game:${id}:card`,
          )
          .one(),
      ).toEqual({ active: 1, attempts: 0, last_error: null });
      expect(state()).toBe("planned");
      expect(() => retryGamePost(sql, manager, NOW, id, "card")).toThrow(
        "This post is waiting to be sent.",
      );
      fail(sql, `game:${id}:card`, 1);
      expect(state()).toBe("retrying");
      expect(() => retryGamePost(sql, manager, NOW, id, "card")).toThrow(
        "still retrying",
      );
    }));
});

describe("games page data", () => {
  it("sends each hand-added game with the season games it runs into, as counted", () =>
    inServer(({ sql, blue }) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, started_at, discovered_at) VALUES ('league', 'north', '7', 'North', 1, 1)",
      );
      const insert = (id: string, source: string, at: number) =>
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, provider, league_ref, season_ref, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '2027-01-01', '18:00', '', ?, ?, ?, ?, 0, 0)`,
          id,
          blue,
          at,
          at + 3600,
          ZONE,
          source,
          ...(source === "league"
            ? ["league", "north", "7"]
            : [null, null, null]),
        );
      insert("listed", "league", NOW + 7200);
      insert("over", "manual", NOW + 9000);
      insert("clear", "manual", NOW + 90000);
      insert("listed-past", "league", NOW - 7200);
      insert("played", "manual", NOW - 7200);
      insert("listed-archived", "league", NOW + 180000);
      insert("put-away", "manual", NOW + 180000);
      sql.exec("UPDATE games SET archived_at = 1 WHERE id = 'put-away'");
      insert("listed-gone", "league", NOW + 270000);
      insert("against-archived", "manual", NOW + 270000);
      sql.exec(
        "UPDATE games SET archived_at = 1 WHERE id = 'listed-gone'",
      );
      const view = seasonView(sql, "league:north:7", NOW, false);
      expect(view?.schedule[0]?.overlaps).toBe(1);
      expect(view?.clashes).toMatchObject([
        { teamId: blue, own: { id: "over" }, league: [{ id: "listed" }] },
      ]);
    }));

  it("keeps only games without a goalie when asked, past the first page", () =>
    inServer(({ core, sql, blue }) => {
      for (let i = 0; i < 301; i++)
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, rink, opponent, kind, source, time_by, rink_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '2027-01-01', '18:00', '', 'Narwhals', 'game', 'manual', 'person', 'person', ?, ?)`,
          `many-${i}`,
          blue,
          NOW + 3600 * (i + 1),
          NOW + 3600 * (i + 2),
          ZONE,
          NOW,
          NOW,
        );
      for (const id of ["g", "s"])
        sql.exec(
          "INSERT INTO people (id, name, number, origin) VALUES (?, ?, '', 'manual')",
          id,
          id,
        );
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('g', '', 'goalie', 'self', 'm', 1)",
      );
      // A skater answers for the first and the last game, a goalie for one between.
      for (const [game, person] of [
        ["many-0", "s"],
        ["many-1", "g"],
        ["many-300", "s"],
      ])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at, guest, reconfirm) VALUES (?, ?, 'in', 'web', ?, 1, 1, 0, 0)",
          game,
          person,
          person,
        );
      const view = gamesView(core, manager, NOW, {
        calendar: { page: 1, q: "", goalie: true },
      });
      expect(view.page).toMatchObject({ lacking: 2, upcoming: 2, pages: 1 });
      expect(view.games.map((item) => item.id)).toEqual(["many-0", "many-300"]);
    }));

  const time = {
    timeZone: ZONE,
    team: { quietStart: "22:00", quietEnd: "07:00" },
  };
  it("lists the readable teams, flags a game without a channel or a failed post, and keeps cancelled ones", () =>
    inServer(({ core, sql, blue, red }) => {
      const first = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const second = addGame(sql, manager, ZONE, NOW, {
        teamId: red,
        ...game,
        date: "2027-01-14",
      });
      cancelGame(sql, manager, NOW, second.id);
      plan(sql, `game:${first.id}:whos-in`);
      sql.exec(
        "UPDATE posts SET attempts = 2, last_error = 'x' WHERE id = ?",
        `game:${first.id}:whos-in`,
      );
      sql.exec("UPDATE teams SET channel_id = 'c1' WHERE id = ?", red);
      const view = gamesView(core, manager, NOW, {});
      expect(view.manager).toBe(true);
      expect(view.teams.map((team) => team.name)).toEqual([
        "Blue Team",
        "Red Team",
      ]);
      const byId = new Map(view.games.map((item) => [item.id, item]));
      expect(byId.get(first.id)?.problem).toBe("failed");
      expect(byId.get(second.id)).toMatchObject({
        status: "cancelled",
        problem: null,
      });
      const captain = gamesView(core, as(rankOn(red, "captain")), NOW, {});
      expect(captain.teams.map((team) => team.id)).toEqual([red]);
      expect(captain.games.map((item) => item.id)).toEqual([second.id]);
      expect(captain.manager).toBe(false);
    }));

  it("counts and pages the whole calendar by role, date, season and literal opponent or rink", () =>
    inServer(({ core, sql, blue, red }) => {
      sql.exec(`INSERT INTO league_seasons (provider, league_ref, season_ref, name, started_at, discovered_at)
        VALUES ('league', 'north', '7', 'North', 1, 1), ('league','south','7','South',NULL,2)`);
      sql.exec(
        `WITH RECURSIVE season(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM season WHERE n<660)
        INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, source,
          opponent, rink, provider, league_ref, season_ref, archived_at,created_at, updated_at)
        SELECT 'g'||n, CASE WHEN n IN (5,650) THEN ? ELSE ? END,
          ?+(n-320)*86400-3600, ?+(n-320)*86400, 'America/Los_Angeles', '2026-12-09', '12:00',
          CASE n WHEN 325 THEN 'manual' ELSE 'league' END,
          CASE WHEN n IN (0,660) THEN 'Étoiles' ELSE 'Wolves' END,
          CASE WHEN n IN (5,650) THEN 'Rink %_A' ELSE 'Arena' END,
          CASE n WHEN 325 THEN NULL ELSE 'league' END,
          CASE WHEN n=325 THEN NULL WHEN n IN (3,656) THEN 'south' ELSE 'north' END,
          CASE n WHEN 325 THEN NULL ELSE '7' END,
          CASE n WHEN 2 THEN 1 ELSE NULL END, 0, 0 FROM season`,
        red,
        blue,
        NOW,
        NOW,
      );
      const calendar = { page: 1, q: "" };
      const upcoming = gamesView(core, manager, NOW, { calendar });
      expect(upcoming.page).toEqual({
        lacking: 0,
        number: 1,
        pages: 7,
        upcoming: 340,
        past: 318,
        boundary: NOW + 1,
        chooseSeason: true,
      });
      expect(upcoming.games).toHaveLength(50);
      expect(upcoming.games[0]?.id).toBe("g320");
      expect(upcoming.games[5]?.id).toBe("g325");
      expect(upcoming.season).toBe("league:north:7");
      const all = { calendar, season: "all" };
      const next = gamesView(core, manager, NOW, {
        ...all,
        calendar: { ...calendar, page: 2 },
      });
      expect(next.page).toMatchObject({ number: 2, upcoming: 341, past: 319 });
      expect(next.games[0]?.id).toBe("g370");
      const last = gamesView(core, manager, NOW, {
        ...all,
        calendar: { ...calendar, page: 900 },
      });
      expect(last.page?.number).toBe(7);
      expect(last.games.at(-1)?.id).toBe("g660");
      const past = gamesView(core, manager, NOW, { ...all, when: "past" });
      expect(past.games[0]?.id).toBe("g319");
      const south = gamesView(core, manager, NOW, {
        calendar,
        season: "league:south:7",
      });
      expect(south.games.map((row) => row.id)).toEqual(["g325", "g656"]);
      expect(south.page?.past).toBe(1);
      const after = gamesView(core, manager, NOW + 1, { ...all, when: "past" });
      expect(after.page).toMatchObject({ past: 320, upcoming: 340 });
      expect(after.games[0]?.id).toBe("g320");
      const match = { calendar: { page: 1, q: " étoiles " } };
      expect(
        gamesView(core, manager, NOW, match).games.map((row) => row.id),
      ).toEqual(["g660"]);
      expect(
        gamesView(core, manager, NOW, { ...match, when: "past" }).games.map(
          (row) => row.id,
        ),
      ).toEqual(["g0"]);
      const rink = { calendar: { page: 1, q: "%_" } };
      expect(gamesView(core, manager, NOW, rink).page).toMatchObject({
        upcoming: 1,
        past: 1,
      });
      expect(
        gamesView(core, manager, NOW, { ...all, team: red }).games.map(
          (row) => row.id,
        ),
      ).toEqual(["g650"]);
      const captain = as(rankOn(blue, "captain"));
      expect(gamesView(core, captain, NOW, all).page).toMatchObject({
        upcoming: 340,
        past: 318,
      });
      expect(gamesView(core, captain, NOW, rink).page).toMatchObject({
        upcoming: 0,
        past: 0,
      });
      expect(
        fails(() => gamesView(core, captain, NOW, { ...all, team: red })),
      ).toMatch(/Captain/);
      expect(
        fails(() =>
          gamesView(
            core,
            as(() => null),
            NOW,
            all,
          ),
        ),
      ).toMatch(/Captain/);
      const small = gamesView(core, as(rankOn(red, "alternate")), NOW, all);
      expect(small.page).toBeUndefined();
      expect(small.games.map((row) => row.id)).toEqual(["g5", "g650"]);
      // The unpaged API still uses raw season references and its original 300-row window.
      const original = gamesView(core, manager, NOW, {});
      expect(original.page).toBeUndefined();
      expect(original.games).toHaveLength(300);
      expect(
        gamesView(core, manager, NOW, { season: "" }).games.map(
          (row) => row.id,
        ),
      ).toEqual(["g325"]);
      expect(
        listGames(sql, manager, NOW, { when: "upcoming", season: "7" }),
      ).toHaveLength(300);
    }));

  it("marks a live game whose team has no channel", () =>
    inServer(({ core, sql, blue }) => {
      const { id } = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
      });
      expect(gamesView(core, manager, NOW, {}).games[0]?.problem).toBe(
        "channel",
      );
      const problem = () =>
        gamesView(core, manager, NOW, {}).games.find((item) => item.id === id)
          ?.problem;
      core.storage.kv.put("slot-verified", ["c1", "c2"]);
      sql.exec(
        "UPDATE teams SET channel_id = 'c1', channel_confirmed_at = 1 WHERE id = ?",
        blue,
      );
      expect(problem()).toBeNull();
      // Without its own channel a team's games are posted in the server's.
      sql.exec("UPDATE teams SET channel_id = NULL WHERE id = ?", blue);
      expect(problem()).toBe("channel");
      core.storage.kv.put("settings", { team: { gamesChannelId: "c2" } });
      expect(problem()).toBeNull();
    }));

  it("plans the posts of a game, in order, and none for a cancelled one", () =>
    inServer(({ sql, blue }) => {
      const { id } = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
      });
      const read = readGame(sql, manager, id, time);
      expect(read.posts.map((post) => post.key)).toEqual([
        "whos-in",
        "game-day",
        "result",
      ]);
      expect(read.posts.every((post) => post.state === "planned")).toBe(true);
      expect(read.posts[2]?.at).toBeNull();
      expect(read.deletable).toBe(true);
      expect(read.team?.name).toBe("Blue Team");
      cancelGame(sql, manager, NOW, id);
      expect(readGame(sql, manager, id, time).posts).toEqual([]);
    }));

  it("reports a stored post as posted, with where to open it", () =>
    inServer(({ sql, blue }) => {
      const { id } = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
      });
      plan(sql, `game:${id}:whos-in`, "m1");
      // Posts are stored in milliseconds, games and planned posts in seconds.
      sql.exec("UPDATE posts SET publish_at = ?", NOW * 1000);
      const post = readGame(sql, manager, id, time).posts.find(
        (item) => item.key === "whos-in",
      );
      expect(post).toMatchObject({
        state: "posted",
        channelId: "c",
        messageId: "m1",
        at: NOW,
      });
      expect(readGame(sql, manager, id, time).deletable).toBe(false);
    }));

  it("gives a team's message settings beside the defaults, with the next game's times", () =>
    inServer(({ sql, blue }) => {
      const none = teamMessages(sql, blue, time, NOW);
      expect(none.next).toBeNull();
      expect(none.overrides).toEqual([]);
      const { id } = addGame(sql, manager, ZONE, NOW, {
        teamId: blue,
        ...game,
      });
      saveGameSettings(sql, blue, { open_days: 3, nudge: true });
      const view = teamMessages(sql, blue, time, NOW);
      expect(view.settings.open_days).toBe(3);
      expect(view.defaults.open_days).toBe(7);
      expect(view.overrides).toEqual(["open_days", "nudge"]);
      expect(view.next?.id).toBe(id);
      expect(view.next?.times.map((item) => item.key)).toContain("nudge");
      expect(view.next?.times.map((item) => item.key)).not.toContain("result");
    }));
});

describe("team-0020 final_at backfill", () => {
  it("dates a game that was already final a day back, so the deploy posts nothing", async () => {
    const stub = namespace().getByName(`team-games-backfill-${sequence++}`);
    await runInDurableObject(stub, async (_, state) => {
      const sql = state.storage.sql;
      const at = Math.floor(Date.now() / 1000);
      // The object has migrated on creation; step it back to before team-0020.
      sql.exec("ALTER TABLE games DROP COLUMN final_at");
      sql.exec("DELETE FROM _migrations WHERE name = 'team-0020-final-at'");
      expect(
        sql
          .exec(
            "SELECT 1 FROM pragma_table_info('games') WHERE name = 'final_at'",
          )
          .toArray(),
      ).toHaveLength(0);
      sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
      sql.exec(
        "UPDATE teams SET channel_id = '100000000000000040', channel_confirmed_at = 1 WHERE id = 't1'",
      );
      const insert = (id: string, status: string, endsAt: number) =>
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', ?, 0, 0)`,
          id,
          endsAt - 3600,
          endsAt,
          status,
        );
      insert("recent", "final", at - 3600);
      insert("old", "forfeit", at - 30 * 86400);
      insert("later", "scheduled", at + 86400);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const finalAt = (id: string) =>
        sql
          .exec<{ final_at: number | null }>(
            "SELECT final_at FROM games WHERE id = ?",
            id,
          )
          .one().final_at;
      expect(finalAt("recent")).toBeLessThanOrEqual(at - 86400);
      expect(finalAt("old")).toBe(at - 30 * 86400);
      expect(finalAt("later")).toBeNull();
      state.storage.kv.put("modules", { team: { on: true, at: 0, by: "t" } });
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        team: { quietStart: "00:00", quietEnd: "00:00" },
      });
      expect(planResultPosts({ storage: state.storage } as Core, at + 5)).toBe(
        0,
      );
    });
  });
});

describe("who a change tells", () => {
  it("counts the players in or maybe and says whether the card is out, by the rule the change uses", () =>
    inServer(({ sql, blue }) => {
      const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
      const read = () =>
        toldBy(sql, made.id, NOW, { startsAt: NOW + 30 * 86400 });
      expect(read()).toEqual({ players: 0, channel: false });
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, 'blue-role', 'test', 0)",
        blue,
      );
      for (const [person, status] of [
        ["one", "in"],
        ["two", "maybe"],
        ["three", "out"],
      ]) {
        sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, person);
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
          `d-${person}`,
          person,
          JSON.stringify(["blue-role"]),
        );
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'web', ?, 0, 0)",
          made.id,
          person,
          status,
          person,
        );
      }
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, message_id) VALUES (?, 'game-card', 'c', 1, 1, 1, 'team', 'posted')",
        `game:${made.id}:card`,
      );
      expect(read()).toEqual({ players: 2, channel: true });
      const queued = () => sql.exec("SELECT id FROM notices").toArray().length;
      const before = queued();
      editGame(sql, manager, NOW + 5, made.id, { time: "21:00" });
      expect(queued() - before).toBe(2);
    }));

  /** A game of Blue Team with one player who is in. */
  const answered = (sql: SqlStorage, blue: string) => {
    const made = addGame(sql, manager, ZONE, NOW, { teamId: blue, ...game });
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, 'blue-role', 'test', 0)",
      blue,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('one', 'one')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('d-one', 'one', ?)",
      JSON.stringify(["blue-role"]),
    );
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'one', 'in', 'web', 'one', 0, 0)",
      made.id,
    );
    return made;
  };

  it("judges a move of a started game by the new start, and a cancellation by the old one", () =>
    inServer(({ core, sql, blue }) => {
      core.storage.kv.put("settings", { timeZone: ZONE });
      const made = answered(sql, blue);
      const late = made.starts_at + 600;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(late * 1000);
      const read = readGame(sql, manager, made.id);
      vi.useRealTimers();
      expect(read.told.players).toBe(1);
      expect(read.toldCancel.players).toBe(0);
      const queued = () => sql.exec("SELECT id FROM notices").toArray().length;
      const before = queued();
      editGame(sql, manager, late, made.id, { time: "21:00" });
      expect(queued() - before).toBe(1);
    }));

  it("tells nobody of a held league change to a game that stays called off", () =>
    inServer(({ core, sql, blue }) => {
      const made = answered(sql, blue);
      const held = (id: string, field: string, value: string, key: string) =>
        sql.exec(
          "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES (?, ?, ?, 'edited', ?, ?, ?, 1, 1)",
          id,
          made.id,
          blue,
          id,
          field,
          JSON.stringify({ league: value, yours: "x", key }),
        );
      const later = made.starts_at + 3600;
      held("time", "time", "2026-12-20 20:00", String(later));
      held("status", "status", "cancelled", "cancelled");
      const tells = () =>
        Object.fromEntries(
          leagueView(core as Core, null, true, NOW).held.map((row) => [
            row.id,
            row.tells?.players,
          ]),
        );
      expect(tells()).toEqual({ time: 1, status: 1 });
      cancelGame(sql, manager, NOW + 1, made.id);
      expect(tells()).toEqual({ time: 0, status: 0 });
    }));
});
