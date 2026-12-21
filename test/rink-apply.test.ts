import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { addGame, editGame, type GameRow, type Who } from "../src/team/games";
import {
  decideReview as decideRaw,
  type ReviewRow,
} from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import type { Rank } from "../src/team/ranks";
import { applyRinkGames } from "../src/team/rink/apply";
import { postedRoom } from "../src/team/rink/assignment";
import { rinkCovers } from "../src/team/rink/provenance";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const HOUR = 3600;
/** 2027-01-03 15:00 in Los Angeles (UTC-8). */
const START = Date.UTC(2027, 0, 3, 23) / 1000;
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const ranked = (teamId: string, rank: Rank): Who => ({
  access: { manager: false },
  actorId: "c",
  rank: (id) => (id === teamId ? rank : null),
});
/** An answer carries what its person saw: the question's own marker. */
const decideReview = (
  sql: SqlStorage,
  who: Who,
  now: number,
  id: string,
  decision: "apply" | "keep",
) => {
  const row = sql
    .exec<{ detail: string }>(
      "SELECT detail FROM league_review WHERE id = ?",
      id,
    )
    .toArray()[0];
  return decideRaw(
    sql,
    who,
    now,
    id,
    decision,
    undefined,
    undefined,
    row ? JSON.parse(row.detail).seenAt : undefined,
  );
};
const fails = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
};

type Over = Partial<{
  startsAt: number;
  rink: string;
  sheet: string;
  lockerRoom: string;
  opponent: string;
  changedAt: number;
  fetchedAt: number;
}>;
let sequence = 0;
async function inServer<T>(
  run: (ctx: {
    sql: SqlStorage;
    storage: DurableObjectStorage;
    team: string;
    other: string;
    /** A manual game at START, rink "Home Rink", locker room "Room 1": every field typed by a person. */
    game: (date?: string, time?: string, pick?: string) => GameRow;
    /** A game made by hand, with no league source. */
    manual: (date?: string, time?: string) => GameRow;
    /** The same game as the league's: nothing typed. */
    leagueOwned: (game: GameRow) => void;
    event: (game: GameRow, over?: Over) => void;
    read: (game: GameRow) => GameRow;
    reviews: () => ReviewRow[];
  }) => T,
): Promise<T> {
  const stub = namespace().getByName(`rink-apply-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const profiles = new Profiles(sql);
    const team = profiles.saveTeam({ name: "Blue Team" });
    const other = profiles.saveTeam({ name: "Red Team" });
    sql.exec(
      "INSERT INTO team_rink_teams (team_id, company, rink_team_id, name, season, confirmed_by, confirmed_at) VALUES (?, 'c', 1, 'Blue', 'S', 'm', ?)",
      team,
      NOW,
    );
    return run({
      sql,
      storage: state.storage,
      team,
      other,
      game: (date = "2027-01-03", time = "15:00", pick) => {
        const added = addGame(sql, manager, ZONE, NOW, {
          teamId: team,
          date,
          time,
          pick,
          rink: "Home Rink",
          opponent: "Visitors",
        });
        editGame(sql, manager, NOW, added.id, { lockerRoom: "Room 1" });
        sql.exec("UPDATE games SET source = 'league' WHERE id = ?", added.id);
        return sql
          .exec<GameRow>("SELECT * FROM games WHERE id = ?", added.id)
          .one();
      },
      manual: (date = "2027-01-03", time = "15:00") =>
        addGame(sql, manager, ZONE, NOW, {
          teamId: team,
          date,
          time,
          rink: "Home Rink",
          opponent: "Visitors",
        }),
      leagueOwned: (game) =>
        sql.exec(
          "UPDATE games SET source = 'league', time_by = 'league', rink_by = 'league', locker_by = 'league' WHERE id = ?",
          game.id,
        ),
      event: (game, over = {}) => {
        sql.exec(
          "DELETE FROM game_rink_events WHERE team_id = ? AND event_id = ?",
          team,
          `e-${game.id}`,
        );
        sql.exec(
          "INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, locker_room, changed_at, fetched_at, matched, opponent) VALUES (?, 'c', ?, ?, 'home', ?, ?, ?, ?, ?, ?, ?, 'auto', ?)",
          team,
          `e-${game.id}`,
          game.id,
          over.startsAt ?? game.starts_at + 1800,
          (over.startsAt ?? game.starts_at + 1800) + HOUR,
          over.rink ?? "North",
          over.sheet ?? "Sheet 2",
          over.lockerRoom ?? "Room 4",
          over.changedAt ?? NOW,
          over.fetchedAt ?? NOW,
          over.opponent ?? game.opponent,
        );
      },
      read: (game) =>
        sql.exec<GameRow>("SELECT * FROM games WHERE id = ?", game.id).one(),
      reviews: () =>
        sql
          .exec<ReviewRow>(
            "SELECT * FROM league_review ORDER BY created_at, field",
          )
          .toArray(),
    });
  });
}

describe("a rink schedule sets a game", () => {
  it("takes time, rink and locker room of a game nobody typed, once", async () => {
    await inServer(({ sql, game, leagueOwned, event, read, reviews }) => {
      const mine = game();
      leagueOwned(mine);
      event(mine, { startsAt: START + 1800 });
      applyRinkGames(sql, NOW);
      const after = read(mine);
      expect(after).toMatchObject({
        starts_at: START + 1800,
        local_time: "15:30",
        rink: "North, Sheet 2",
        locker_room: "Room 4",
        time_by: "rink",
        rink_by: "rink",
        locker_by: "rink",
        time_at: NOW,
      });
      // A second delivery of the same rows changes nothing.
      applyRinkGames(sql, NOW + 60);
      expect(read(mine)).toEqual(after);
      expect(reviews()).toEqual([]);
    });
  });

  it("asks once when a person's value differs, naming the rink schedule", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      event(mine, { startsAt: START + 1800 });
      applyRinkGames(sql, NOW);
      applyRinkGames(sql, NOW + 60);
      applyRinkGames(sql, NOW + 120);
      const open = reviews();
      expect(open.map((row) => row.field).sort()).toEqual([
        "locker_room",
        "rink",
        "time",
      ]);
      for (const row of open)
        expect(JSON.parse(row.detail)).toMatchObject({ source: "rink" });
      expect(read(mine)).toMatchObject({
        starts_at: START,
        rink: "Home Rink",
        locker_room: "Room 1",
      });
    });
  });

  it("applies a person's choice, refuses a stale one, and does not ask again after Keep ours", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      event(mine);
      applyRinkGames(sql, NOW);
      const rink = reviews().find((row) => row.field === "rink");
      if (!rink) throw new Error("no review");
      const seenAt = JSON.parse(rink.detail).seenAt as number;
      expect(
        fails(() =>
          decideRaw(
            sql,
            manager,
            NOW + 5,
            rink.id,
            "apply",
            undefined,
            undefined,
            seenAt + 1,
          ),
        ),
      ).toBe("That changed. Look again.");
      expect(read(mine).rink).toBe("Home Rink");
      decideRaw(
        sql,
        manager,
        NOW + 5,
        rink.id,
        "apply",
        undefined,
        undefined,
        seenAt,
      );
      expect(read(mine)).toMatchObject({
        rink: "North, Sheet 2",
        rink_by: "rink",
      });
      const locker = reviews().find((row) => row.field === "locker_room");
      if (!locker) throw new Error("no review");
      decideReview(sql, manager, NOW + 6, locker.id, "keep");
      const count = reviews().length;
      applyRinkGames(sql, NOW + 120);
      expect(reviews()).toHaveLength(count);
      expect(read(mine).locker_room).toBe("Room 1");
      // A new change by the rink is a new question.
      event(mine, { lockerRoom: "Room 9", changedAt: NOW + 200 });
      applyRinkGames(sql, NOW + 300);
      expect(
        reviews().filter((row) => row.field === "locker_room" && !row.decision),
      ).toHaveLength(1);
    });
  });

  it("lets a Captain of the team decide and refuses another team's Captain", async () => {
    await inServer(({ sql, team, other, game, event, read, reviews }) => {
      const mine = game();
      event(mine);
      applyRinkGames(sql, NOW);
      const row = reviews()[0] as ReviewRow;
      expect(
        fails(() =>
          decideReview(sql, ranked(other, "captain"), NOW, row.id, "apply"),
        ),
      ).toBe("Only a manager can decide this.");
      decideReview(sql, ranked(team, "captain"), NOW, row.id, "apply");
      expect(read(mine)[row.field === "time" ? "starts_at" : "rink"]).not.toBe(
        undefined,
      );
      expect(reviews().find((r) => r.id === row.id)?.decision).toBe("apply");
    });
  });

  it("distinguishes Everett venues by the named sheet and leaves unfamiliar aliases alone", () => {
    expect(
      postedRoom("EVT COMM", "Angel of the Winds Arena", "Main Rink", "LL1"),
    ).toBeNull();
    expect(
      postedRoom(
        "EVT COMM",
        "Angel of the Winds Arena",
        "Community Rink",
        "LL1",
      ),
    ).toBe("LL1");
    expect(postedRoom("South arena", "KCI", "Rink 2", "LR15")).toBe("LR15");
  });

  it("refuses an orphaned room decision and closes only that review on withdrawal", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      event(mine);
      applyRinkGames(sql, NOW);
      const room = reviews().find((row) => row.field === "locker_room");
      if (!room) throw new Error("Missing room review");
      sql.exec(
        "UPDATE game_rink_events SET locker_room=NULL WHERE game_id=?",
        mine.id,
      );
      expect(() =>
        decideReview(sql, manager, NOW + 5, room.id, "apply"),
      ).toThrow("That changed");
      applyRinkGames(sql, NOW + 6);
      expect(
        reviews()
          .filter((row) => !row.decision)
          .map((row) => row.field)
          .sort(),
      ).toEqual(["rink", "time"]);
      expect(reviews().find((row) => row.id === room.id)?.decision).toBe(
        "closed",
      );
      expect(read(mine).locker_room).toBe("Room 1");
    });
  });

  it("applies an unanswered value at three hours before the start", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      event(mine, { sheet: "" });
      applyRinkGames(sql, NOW);
      expect(reviews().filter((row) => !row.decision)).toHaveLength(3);
      applyRinkGames(sql, START - 3 * HOUR - 1);
      expect(read(mine).rink).toBe("Home Rink");
      applyRinkGames(sql, START - 3 * HOUR);
      expect(read(mine)).toMatchObject({
        rink: "North",
        locker_room: "Room 4",
        rink_by: "rink",
      });
      const done = reviews();
      expect(done.every((row) => row.decision === "apply")).toBe(true);
      expect(done.every((row) => row.decided_by === "Sharpen")).toBe(true);
    });
  });

  it("applies at once a change that arrives inside the three hours", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      event(mine, { changedAt: START - 2 * HOUR, fetchedAt: START - 2 * HOUR });
      applyRinkGames(sql, START - 2 * HOUR);
      expect(read(mine).rink).toBe("North, Sheet 2");
      expect(reviews().filter((row) => !row.decision)).toEqual([]);
    });
  });

  it("does not sweep a team that removed its rink link", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      event(mine);
      applyRinkGames(sql, NOW);
      sql.exec("DELETE FROM team_rink_teams");
      applyRinkGames(sql, START - 3 * HOUR);
      expect(read(mine).rink).toBe("Home Rink");
      expect(reviews().filter((row) => !row.decision)).toHaveLength(3);
    });
  });

  it("leaves nothing behind when the write fails before it is stored, then asks once", async () => {
    await inServer(({ sql, storage, game, event, reviews }) => {
      const mine = game();
      event(mine);
      expect(() =>
        storage.transactionSync(() => {
          applyRinkGames(sql, NOW);
          throw new Error("restart");
        }),
      ).toThrow("restart");
      expect(reviews()).toEqual([]);
      expect(sql.exec("SELECT 1 FROM game_field_values").toArray()).toEqual([]);
      applyRinkGames(sql, NOW + 30);
      applyRinkGames(sql, NOW + 60);
      expect(reviews()).toHaveLength(3);
    });
  });

  it("compares by instant across the autumn clock change", async () => {
    await inServer(({ sql, game, leagueOwned, event, read, reviews }) => {
      const typed = game("2027-11-07", "01:30", "earlier");
      expect(typed.local_time).toBe("01:30");
      // The rink's 01:30 is the second one, an hour later: same wall clock, another instant.
      event(typed, { startsAt: typed.starts_at + HOUR });
      applyRinkGames(sql, NOW);
      const time = reviews().find((row) => row.field === "time");
      expect(time).toBeTruthy();
      const detail = JSON.parse(time?.detail ?? "{}");
      expect(detail.league).toContain("-08:00");
      expect(detail.yours).toContain("-07:00");
      expect(read(typed).starts_at).toBe(typed.starts_at);

      const league = game("2027-11-14", "01:30");
      leagueOwned(league);
      event(league, { startsAt: league.starts_at + HOUR });
      applyRinkGames(sql, NOW);
      expect(read(league).starts_at).toBe(league.starts_at + HOUR);
    });
  });

  it("refuses a local time that happens twice or not at all", async () => {
    await inServer(({ game }) => {
      expect(fails(() => game("2027-11-07", "01:30"))).not.toBe("");
      expect(fails(() => game("2027-03-14", "02:30"))).not.toBe("");
      expect(game("2027-03-14", "03:30").local_time).toBe("03:30");
    });
  });

  it("covers a game while the feed was read in the last three hours", async () => {
    await inServer(({ sql, game, event }) => {
      const mine = game();
      expect(rinkCovers(sql, mine.id, NOW)).toBe(false);
      event(mine, { fetchedAt: NOW });
      expect(rinkCovers(sql, mine.id, NOW + 3 * HOUR - 1)).toBe(true);
      expect(rinkCovers(sql, mine.id, NOW + 3 * HOUR + 1)).toBe(false);
      sql.exec("UPDATE game_rink_events SET gone_at = ?", NOW);
      expect(rinkCovers(sql, mine.id, NOW)).toBe(false);
    });
  });

  it("answers three hours before the earlier of the two times, and tells of the move at once", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      const sooner = START - 150 * 60;
      event(mine, { startsAt: sooner });
      applyRinkGames(sql, NOW);
      applyRinkGames(sql, sooner - 3 * HOUR - 1);
      expect(read(mine).starts_at).toBe(START);
      applyRinkGames(sql, sooner - 3 * HOUR);
      expect(read(mine)).toMatchObject({
        starts_at: sooner,
        previous_starts_at: START,
        moved_at: sooner - 3 * HOUR,
      });
      expect(
        reviews().filter((row) => !row.decision && row.field === "time"),
      ).toEqual([]);
    });
  });

  it("applies at once an earlier time first seen inside the three hours, and a later time only at the deadline", async () => {
    await inServer(({ sql, game, event, read }) => {
      const earlier = game();
      const now = START - 3.5 * HOUR;
      event(earlier, {
        startsAt: START - HOUR,
        changedAt: now,
        fetchedAt: now,
      });
      applyRinkGames(sql, now);
      expect(read(earlier)).toMatchObject({
        starts_at: START - HOUR,
        moved_at: now,
      });
    });
    await inServer(({ sql, game, event, read }) => {
      const later = game();
      event(later, { startsAt: START + 2 * HOUR });
      applyRinkGames(sql, START - 4 * HOUR);
      expect(read(later).starts_at).toBe(START);
      applyRinkGames(sql, START - 3 * HOUR);
      expect(read(later).starts_at).toBe(START + 2 * HOUR);
    });
  });

  it("never closes a question whose time has already passed", async () => {
    await inServer(({ sql, game, event, read, reviews }) => {
      const mine = game();
      const sooner = START - 150 * 60;
      event(mine, { startsAt: sooner });
      applyRinkGames(sql, NOW);
      applyRinkGames(sql, sooner + 60);
      expect(read(mine).starts_at).toBe(START);
      const time = reviews().find((row) => row.field === "time");
      expect(time?.decision).toBeNull();
    });
  });

  it("moves a league time only for the same opponent within 90 minutes, and asks otherwise", async () => {
    await inServer(({ sql, game, leagueOwned, event, read, reviews }) => {
      const other = game();
      leagueOwned(other);
      event(other, { startsAt: START + 1800, opponent: "Somebody Else" });
      applyRinkGames(sql, NOW);
      expect(read(other)).toMatchObject({
        starts_at: START,
        rink: "North, Sheet 2",
      });
      expect(
        reviews()
          .filter((r) => !r.decision)
          .map((r) => r.field),
      ).toEqual(["time"]);
    });
    await inServer(({ sql, game, leagueOwned, event, read, reviews }) => {
      const same = game();
      leagueOwned(same);
      event(same, { startsAt: START + 1800 });
      applyRinkGames(sql, NOW);
      expect(read(same).starts_at).toBe(START + 1800);
      expect(reviews()).toEqual([]);
    });
    await inServer(({ sql, game, leagueOwned, event, read, reviews }) => {
      const far = game();
      leagueOwned(far);
      event(far, { startsAt: START + 3 * HOUR });
      applyRinkGames(sql, NOW);
      expect(read(far).starts_at).toBe(START);
      expect(
        reviews()
          .filter((r) => !r.decision)
          .map((r) => r.field),
      ).toEqual(["time"]);
    });
  });

  it("does not ask again about the value a person typed over, only about a new one", async () => {
    await inServer(({ sql, game, event, reviews }) => {
      const mine = game();
      event(mine);
      applyRinkGames(sql, NOW);
      expect(reviews().filter((r) => !r.decision)).toHaveLength(3);
      editGame(sql, manager, NOW + 10, mine.id, { rink: "Typed Rink" });
      applyRinkGames(sql, NOW + 60);
      expect(
        reviews().filter((r) => !r.decision && r.field === "rink"),
      ).toEqual([]);
      event(mine, { rink: "Elsewhere", changedAt: NOW + 100 });
      applyRinkGames(sql, NOW + 120);
      applyRinkGames(sql, NOW + 180);
      expect(
        reviews().filter((r) => !r.decision && r.field === "rink"),
      ).toHaveLength(1);
    });
  });

  it("takes the rink of games made by hand without a question each", async () => {
    await inServer(({ sql, manual, event, read, reviews }) => {
      const games = [
        manual("2027-01-03"),
        manual("2027-01-04"),
        manual("2027-01-05"),
      ];
      for (const game of games) event(game, { startsAt: game.starts_at });
      applyRinkGames(sql, NOW);
      expect(reviews()).toEqual([]);
      for (const game of games)
        expect(read(game)).toMatchObject({
          rink: "North, Sheet 2",
          locker_room: "Room 4",
        });
    });
  });

  it("asks about a locker room typed on a hand-made game, and fills an empty one", async () => {
    await inServer(({ sql, manual, event, read, reviews }) => {
      const typed = manual("2027-01-03");
      editGame(sql, manager, NOW, typed.id, { lockerRoom: "Room 1" });
      const bare = manual("2027-01-04");
      event(typed, { startsAt: typed.starts_at });
      event(bare, { startsAt: bare.starts_at });
      applyRinkGames(sql, NOW);
      expect(read(typed)).toMatchObject({
        rink: "North, Sheet 2",
        locker_room: "Room 1",
      });
      expect(read(bare).locker_room).toBe("Room 4");
      expect(
        reviews()
          .filter((row) => !row.decision)
          .map((row) => [row.subject, row.field]),
      ).toEqual([[`game:${typed.id}:rink`, "locker_room"]]);
    });
  });

  it("writes one event's time, rink and locker room as one change", async () => {
    await inServer(({ sql, game, leagueOwned, event, read }) => {
      const mine = game();
      leagueOwned(mine);
      event(mine, { startsAt: START + 1800 });
      const before = read(mine).revision;
      applyRinkGames(sql, NOW);
      expect(read(mine).revision).toBe(before + 1);
    });
  });
});
