import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { runMutation } from "../src/core/ledger";
import type { Core } from "../src/core/module";
import { deleteGame } from "../src/team/games";
import { uploadFile } from "../src/team/league/jobs";
import { uploadForTeam } from "../src/team/league/upload-team";
import { teamModule } from "../src/team/module";
import { noticeReady } from "../src/team/nudges";
import schedule from "./fixtures/khl/schedule_export.sample.csv?raw";
import { admin, guildId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = Date.UTC(2030, 0, 1, 20);
const SCHEDULE = "date,time,rink,opponent,home\n";
const ROSTER = "number,name,position,id\n";
const file = (kind: string, text: string, requestId = crypto.randomUUID()) => ({
  requestId,
  teamId: "t1",
  kind,
  text,
});
const upload = (kind: string, text: string, requestId?: string) =>
  workshop().teamUpload(admin, file(kind, text, requestId));
const rows = (sql: string) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec<Record<string, SqlStorageValue>>(sql).toArray(),
  );

beforeEach(async () => {
  vi.setSystemTime(NOW);
  // Nothing here may reach the network.
  outbound.mockImplementation(async () => {
    throw new Error("Unexpected network request in test");
  });
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec("DELETE FROM games");
    sql.exec("DELETE FROM team_players");
    sql.exec("DELETE FROM team_league_links");
    sql.exec("DELETE FROM people WHERE origin = 'manual'");
    sql.exec("DELETE FROM mutations");
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Ice Owls')",
    );
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
});

const result = (outcome: Awaited<ReturnType<typeof upload>>) => {
  if (!("result" in outcome)) throw new Error(outcome.error);
  return outcome.result as {
    inserted: string[];
    changed: string[];
    people: string[];
    summary: string;
    added: number;
    updated: number;
    already: number;
    skipped: number;
    rows: number;
    adds: string[];
    moves: string[];
    told: number;
    pending: { gameId: string; from: number; to: number }[];
    warnings: string[];
  };
};

describe("an upload for a team with no league link", () => {
  it("keeps schedule rows as manual games marked with their origin, in words with counts", async () => {
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n2030-01-16,8:00 PM,South Rink,Northshore of the northern valley,no\n`,
      ),
    );
    expect(out).toMatchObject({
      added: 2,
      updated: 0,
      skipped: 0,
      summary: "2 games added",
    });
    expect(out.adds).toHaveLength(2);
    expect(
      await rows(
        "SELECT source, provider, game_ref, home, opponent, time_zone, local_time FROM games ORDER BY starts_at",
      ),
    ).toEqual([
      expect.objectContaining({
        source: "manual",
        provider: null,
        game_ref: "upload:2030-01-09T19:00:wolves",
        home: 1,
        time_zone: "America/Los_Angeles",
      }),
      expect.objectContaining({
        home: 0,
        opponent: "Northshore of the northern valley",
        local_time: "20:00",
      }),
    ]);
  });

  it("keeps a rink and an opponent as long as a form takes, and finds the game again", async () => {
    const file = `${SCHEDULE}2030-01-09,7:00 PM,${"R".repeat(300)},${"W".repeat(300)},yes\n`;
    await upload("schedule", file);
    expect(result(await upload("schedule", file))).toMatchObject({
      added: 0,
      already: 1,
    });
    expect(await rows("SELECT rink, opponent FROM games")).toEqual([
      { rink: "R".repeat(120), opponent: "W".repeat(120) },
    ]);
  });

  it("records a person as the source of an uploaded game's time and rink", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n`,
    );
    expect(await rows("SELECT time_by, rink_by FROM games")).toEqual([
      { time_by: "person", rink_by: "person" },
    ]);
  });

  it("adds nothing the second time, and nothing for a repeated request", async () => {
    const text = `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n`;
    const requestId = crypto.randomUUID();
    const first = result(await upload("schedule", text, requestId));
    expect(result(await upload("schedule", text, requestId))).toEqual(first);
    const again = result(await upload("schedule", text));
    expect(again).toMatchObject({
      added: 0,
      already: 1,
      summary: "1 already there",
    });
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
  });

  it("follows the file for a game it created, and leaves a hand-edited game alone", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n2030-01-16,8:00 PM,South Rink,Northshore of the northern valley,no\n`,
    );
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const [edited] = sql
        .exec<{ id: string }>(
          "SELECT id FROM games WHERE opponent = 'Northshore of the northern valley'",
        )
        .toArray();
      sql.exec("UPDATE games SET rink = 'Mine' WHERE id = ?", edited?.id);
      sql.exec(
        "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, 1, 'person', 'rink', 'South Rink', 'Mine', 'x')",
        edited?.id,
      );
    });
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}2030-01-09,7:30 PM,East Rink,Wolves,yes\n2030-01-16,8:00 PM,Other Rink,Northshore of the northern valley,no\n`,
      ),
    );
    expect(out).toMatchObject({
      added: 0,
      updated: 1,
      already: 1,
      summary: "1 game updated, 1 already there",
    });
    expect(
      await rows(
        "SELECT opponent, rink, local_time FROM games ORDER BY starts_at",
      ),
    ).toEqual([
      { opponent: "Wolves", rink: "East Rink", local_time: "19:30" },
      {
        opponent: "Northshore of the northern valley",
        rink: "Mine",
        local_time: "20:00",
      },
    ]);
  });

  it("rejects a time that does not exist or happens twice, naming the row", async () => {
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}2030-03-10,2:30 AM,North Rink,Wolves,yes\n2030-11-03,1:30 AM,North Rink,Northshore of the northern valley,yes\n2030-03-11,7:00 PM,North Rink,Wolves,yes\n`,
      ),
    );
    expect(out).toMatchObject({ added: 1, skipped: 2 });
    expect(out.warnings).toEqual([
      expect.stringContaining("Sun Mar 10, 2:30 AM vs Wolves"),
      expect.stringContaining(
        "Sun Nov 3, 2030, 1:30 AM vs Northshore of the northern valley",
      ),
    ]);
  });

  it("skips the league export's rows that are not the team's", async () => {
    const out = result(await upload("schedule", schedule));
    expect(out).toMatchObject({ added: 0, skipped: 0, already: 0 });
    expect(out.warnings).toEqual(["No rows for Ice Owls in that file."]);
    expect(await rows("SELECT id FROM games")).toEqual([]);
  });

  it("refuses the same files as the linked upload", async () => {
    const refused = async (kind: string, text: string) =>
      ((await upload(kind, text)) as { error: string }).error;
    expect(await refused("schedule", ROSTER)).toBe(
      "That file isn't a schedule.",
    );
    expect(
      await refused("roster", `${SCHEDULE}2030-01-09,7:00 PM,r,o,yes\n`),
    ).toBe("That file isn't a roster.");
    expect(await refused("schedule", " ")).toBe("Choose a file.");
    const many = Array.from(
      { length: 501 },
      (_, i) => `2031-01-01,7:00 PM,r,Opp ${i},yes`,
    ).join("\n");
    expect(await refused("schedule", `${SCHEDULE}${many}\n`)).toBe(
      "That file has too many rows.",
    );
    expect(await rows("SELECT id FROM games")).toEqual([]);
  });

  it("keeps players as the team's people and updates only the ones it made", async () => {
    const first = result(
      await upload(
        "roster",
        `${ROSTER}9,Ada Pine,Skater,\n31,Bo Fern,Goalie,\n`,
      ),
    );
    expect(first).toMatchObject({ added: 2, summary: "2 players added" });
    expect(
      await rows(
        "SELECT name, number, origin FROM people WHERE origin = 'manual' ORDER BY name",
      ),
    ).toEqual([
      { name: "Ada Pine", number: "9", origin: "manual" },
      { name: "Bo Fern", number: "31", origin: "manual" },
    ]);
    expect(await rows("SELECT added_by FROM team_players")).toEqual([
      { added_by: "upload" },
      { added_by: "upload" },
    ]);
    // The same name matches the same person: a new number is an update, never a second person.
    const second = result(
      await upload(
        "roster",
        `${ROSTER}19,Ada Pine,Skater,\n31,Bo Fern,Goalie,\n`,
      ),
    );
    expect(second).toMatchObject({
      added: 0,
      updated: 1,
      already: 1,
      summary: "1 player updated, 1 already there",
    });
    expect(
      await rows("SELECT number FROM people WHERE name = 'Ada Pine'"),
    ).toEqual([{ number: "19" }]);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE team_players SET added_by = 'someone' WHERE person_id = (SELECT id FROM people WHERE name = 'Ada Pine')",
      ),
    );
    expect(
      result(await upload("roster", `${ROSTER}4,Ada Pine,Skater,\n`)).already,
    ).toBe(1);
    expect(
      await rows("SELECT number FROM people WHERE name = 'Ada Pine'"),
    ).toEqual([{ number: "19" }]);
  });

  it("shows an uploaded player on Players and lets the manager remove just their team membership", async () => {
    const [personId] = result(
      await upload("roster", `${ROSTER}9,Ada Pine,Skater,\n`),
    ).people;
    const players = async () =>
      (await workshop().teamPlayers(admin, { team: "t1" }))?.players;
    expect(await players()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          personId,
          name: "Ada Pine",
          removable: [{ id: "t1", name: "Ice Owls" }],
        }),
      ]),
    );
    const change = {
      action: "player-remove",
      requestId: crypto.randomUUID(),
      teamId: "t1",
      personId,
    };
    const first = await workshop().submitTeam(admin, change);
    expect(first).toHaveProperty("result");
    expect(await workshop().submitTeam(admin, change)).toEqual(first);
    expect(await players()).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ personId })]),
    );
    expect(
      await rows("SELECT name FROM people WHERE name = 'Ada Pine'"),
    ).toEqual([{ name: "Ada Pine" }]);
  });

  it("two uploads of one file add each game once", async () => {
    const text = `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n2030-01-16,8:00 PM,South Rink,Northshore of the northern valley,no\n`;
    const [a, b] = await Promise.all([
      upload("schedule", text),
      upload("schedule", text),
    ]);
    expect(result(a).added + result(b).added).toBe(2);
    expect(await rows("SELECT id FROM games")).toHaveLength(2);
  });

  it("is all or nothing when the upload fails part-way", async () => {
    const failed = await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "CREATE TRIGGER stop_second BEFORE INSERT ON games WHEN NEW.opponent = 'Northshore of the northern valley' BEGIN SELECT RAISE(ABORT, 'restart'); END",
      );
      try {
        runMutation(state.storage, "mutations", "team-upload:x:r", () =>
          uploadFile(
            { storage: state.storage },
            { access: { manager: true }, actorId: "m", rank: () => null },
            file(
              "schedule",
              `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n2030-01-16,8:00 PM,South Rink,Northshore of the northern valley,no\n`,
            ),
            NOW,
          ),
        );
        return false;
      } catch {
        return true;
      } finally {
        sql.exec("DROP TRIGGER stop_second");
      }
    });
    expect(failed).toBe(true);
    expect(await rows("SELECT id FROM games")).toEqual([]);
    expect(
      await rows("SELECT id FROM mutations WHERE id = 'team-upload:x:r'"),
    ).toEqual([]);
  });

  it("is refused while Teams are off", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      }),
    );
    expect(
      await upload("schedule", `${SCHEDULE}2030-01-09,7:00 PM,r,Wolves,yes\n`),
    ).toEqual({ error: "Teams are off." });
    expect(await rows("SELECT id FROM games")).toEqual([]);
  });

  it("refuses inside uploadForTeam too when Teams are off", async () => {
    const message = await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("modules", {
        team: { on: false, at: 0, by: "test" },
      });
      try {
        uploadForTeam(
          { storage: state.storage } as unknown as Core,
          "t1",
          "Ice Owls",
          "schedule",
          {
            coverage: { complete: true, confirmed: true },
            warnings: [],
            games: [],
          } as never,
          Math.floor(NOW / 1000),
        );
        return "";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
    expect(message).toBe("Teams are off.");
  });

  it("posts nothing at upload: 30 games wait for the planner like 30 games added by hand", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => {
      const day = new Date(Date.UTC(2030, 0, 9 + i * 7))
        .toISOString()
        .slice(0, 10);
      return `${day},7:00 PM,North Rink,Opp ${i},yes`;
    }).join("\n");
    expect(
      result(await upload("schedule", `${SCHEDULE}${lines}\n`)).added,
    ).toBe(30);
    expect(await rows("SELECT id FROM posts")).toEqual([]);
    expect(await rows("SELECT id FROM notices")).toEqual([]);
    expect(await rows("SELECT DISTINCT season_ref FROM games")).toEqual([
      { season_ref: null },
    ]);
  });

  it("goes through the ledger with its request id", async () => {
    const requestId = crypto.randomUUID();
    await upload(
      "schedule",
      `${SCHEDULE}2030-01-09,7:00 PM,r,Wolves,yes\n`,
      requestId,
    );
    expect(
      await rows("SELECT id FROM mutations WHERE id LIKE 'team-upload:%'"),
    ).toEqual([{ id: expect.stringContaining(requestId) }]);
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
    const again = result(
      await upload(
        "schedule",
        `${SCHEDULE}2030-01-09,7:00 PM,r,Wolves,yes\n`,
        requestId,
      ),
    );
    expect(again.added).toBe(1);
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
  });
});

/** The manager sees the preview, then confirms exactly the moves it listed. */
const confirm = async (text: string, shown?: unknown) => {
  const preview = result(await upload("schedule", text));
  return result(
    await workshop().teamUpload(admin, {
      ...file("schedule", text),
      confirmMoves: shown ?? preview.pending,
    }),
  );
};

const GAME = (date: string, time: string, opponent: string) =>
  `${date},${time},North Rink,${opponent},yes\n`;

describe("matching rows to games", () => {
  it("keeps both games of a doubleheader against one opponent, on every upload", async () => {
    const text = `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}${GAME("2030-01-09", "8:00 PM", "Wolves")}`;
    expect(result(await upload("schedule", text)).added).toBe(2);
    const again = result(await upload("schedule", text));
    expect(again).toMatchObject({ added: 0, updated: 0, already: 2 });
    expect(
      await rows("SELECT local_time FROM games ORDER BY starts_at"),
    ).toEqual([{ local_time: "19:00" }, { local_time: "20:00" }]);
  });

  it("lets a game with no opponent absorb one row only, the closest", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, created_at, updated_at)
         VALUES ('hand', 't1', ?, ?, 'America/Los_Angeles', '2030-01-09', '19:00', '', 'manual', 1, 1)`,
        Date.UTC(2030, 0, 10, 3) / 1000,
        Date.UTC(2030, 0, 10, 4) / 1000,
      ),
    );
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}${GAME("2030-01-09", "8:15 PM", "Northshore of the northern valley")}`,
      ),
    );
    expect(out).toMatchObject({ added: 1, already: 1, skipped: 0 });
    expect(await rows("SELECT opponent FROM games ORDER BY starts_at")).toEqual(
      [{ opponent: "" }, { opponent: "Northshore of the northern valley" }],
    );
  });

  it("tells apart two games of one opponent even when the file moves both close together", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}${GAME("2030-01-09", "7:10 PM", "Wolves")}`,
    );
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "7:30 PM", "Wolves")}${GAME("2030-01-09", "7:35 PM", "Wolves")}`,
      ),
    );
    expect(out).toMatchObject({ added: 0, updated: 2 });
    expect(
      await rows("SELECT local_time FROM games ORDER BY starts_at"),
    ).toEqual([{ local_time: "19:30" }, { local_time: "19:35" }]);
  });

  it("does not let a near game of another opponent absorb a row", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Northshore of the northern valley")}`,
    );
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "7:30 PM", "Wolves")}`,
      ),
    );
    expect(out).toMatchObject({ added: 1, updated: 0 });
    expect(out.warnings).toEqual([
      "Wed Jan 9, 7:00 PM vs Northshore of the northern valley: Not in the file.",
    ]);
    expect(await rows("SELECT opponent FROM games ORDER BY starts_at")).toEqual(
      [
        { opponent: "Northshore of the northern valley" },
        { opponent: "Wolves" },
      ],
    );
  });

  it("keeps a game that is over, whatever the file says", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}`,
    );
    vi.setSystemTime(Date.UTC(2030, 0, 10, 12));
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "8:00 PM", "Wolves")}`,
      ),
    );
    expect(out.updated).toBe(0);
    expect(out.warnings).toEqual([
      "Wed Jan 9, 7:00 PM vs Wolves: The file has another time. This game keeps its time.",
    ]);
    expect(await rows("SELECT local_time FROM games")).toEqual([
      { local_time: "19:00" },
    ]);
  });

  it("names a game whose row moved beyond the match range, and keeps it", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}`,
    );
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "10:00 PM", "Wolves")}`,
      ),
    );
    expect(out.added).toBe(1);
    expect(out.warnings).toEqual([
      "Wed Jan 9, 7:00 PM vs Wolves: Not in the file.",
    ]);
    expect(await rows("SELECT id FROM games")).toHaveLength(2);
  });

  it("names a game outside the file's span too", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-02-09", "7:00 PM", "Northshore of the northern valley")}${GAME("2030-01-09", "7:00 PM", "Wolves")}`,
    );
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}`,
      ),
    );
    expect(out.warnings).toEqual([
      "Sat Feb 9, 7:00 PM vs Northshore of the northern valley: Not in the file.",
    ]);
    expect(await rows("SELECT id FROM games")).toHaveLength(2);
  });

  it("does not bring back an uploaded game that was deleted", async () => {
    const text = `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}`;
    await upload("schedule", text);
    await runInDurableObject(workshop(), (_, state) =>
      deleteGame(
        state.storage.sql,
        { access: { manager: true }, actorId: "m", rank: () => null },
        (
          state.storage.sql
            .exec<{ id: string }>("SELECT id FROM games")
            .toArray()[0] as { id: string }
        ).id,
      ),
    );
    expect(
      await rows("SELECT id FROM games WHERE archived_at IS NULL"),
    ).toEqual([]);
    expect(result(await upload("schedule", text))).toMatchObject({
      added: 0,
      already: 1,
    });
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
  });

  it("names a game the file no longer has, and keeps it", async () => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}${GAME("2030-01-16", "7:00 PM", "Northshore of the northern valley")}${GAME("2030-01-23", "7:00 PM", "Owls")}`,
    );
    const out = result(
      await upload(
        "schedule",
        `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}${GAME("2030-01-23", "7:00 PM", "Owls")}`,
      ),
    );
    expect(out.warnings).toEqual([
      "Wed Jan 16, 7:00 PM vs Northshore of the northern valley: Not in the file.",
    ]);
    expect(await rows("SELECT id FROM games")).toHaveLength(3);
  });
});

describe("a game people have answered", () => {
  const answered = async (first = "7:00 PM") => {
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", first, "Wolves")}${GAME("2030-01-16", "7:00 PM", "Northshore of the northern valley")}`,
    );
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number, origin) VALUES ('p1', 'Zed Zee', '1', 'manual')",
      );
      sql.exec(
        "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'p1', 'x', 1)",
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000064', 'p1', '[]')",
      );
      for (const game of sql
        .exec<{ id: string }>("SELECT id FROM games")
        .toArray())
        sql.exec(
          `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
           VALUES (?, 'p1', 'in', 'web', 'p1', 1, 1)`,
          game.id,
        );
    });
  };
  const moved = `${SCHEDULE}${GAME("2030-01-09", "8:00 PM", "Wolves")}${GAME("2030-01-16", "8:00 PM", "Northshore of the northern valley")}`;

  it("is listed for the manager and not moved until they confirm", async () => {
    await answered();
    const out = result(await upload("schedule", moved));
    expect(out.moves).toEqual([
      "Wed Jan 9, 7:00 PM vs Wolves moves to Wed Jan 9, 8:00 PM vs Wolves",
      "Wed Jan 16, 7:00 PM vs Northshore of the northern valley moves to Wed Jan 16, 8:00 PM vs Northshore of the northern valley",
    ]);
    expect(out.updated).toBe(0);
    // One person answered both games: one player hears of the moves.
    expect(out.told).toBe(1);
    expect(
      await rows("SELECT local_time FROM games ORDER BY starts_at"),
    ).toEqual([{ local_time: "19:00" }, { local_time: "19:00" }]);
    expect(await rows("SELECT id FROM notices")).toEqual([]);
  });

  it("moves on confirmation and tells each person once for the upload", async () => {
    await answered();
    const out = await confirm(moved);
    expect(out).toMatchObject({ updated: 2, moves: [] });
    expect(
      await rows("SELECT local_time FROM games ORDER BY starts_at"),
    ).toEqual([{ local_time: "20:00" }, { local_time: "20:00" }]);
    expect(
      await rows("SELECT id FROM notices WHERE id LIKE '%:moved:%'"),
    ).toHaveLength(1);
  });

  it("tells a person once for moved games whose ids are longer than 60 characters", async () => {
    await answered();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.transactionSync(() => {
        const sql = state.storage.sql;
        sql.exec("PRAGMA defer_foreign_keys = ON");
        for (const { id } of sql
          .exec<{ id: string }>("SELECT id FROM games")
          .toArray()) {
          const long = `league:${"season-2143-division-5033-".repeat(3)}${id}`;
          for (const table of ["availability", "game_changes"])
            sql.exec(
              `UPDATE ${table} SET game_id = ? WHERE game_id = ?`,
              long,
              id,
            );
          sql.exec("UPDATE games SET id = ? WHERE id = ?", long, id);
        }
      }),
    );
    await confirm(moved);
    expect(
      await rows("SELECT id FROM notices WHERE id LIKE '%:moved:%'"),
    ).toHaveLength(1);
  });

  it("tells a person who answered several moved games in one message that names every one", async () => {
    await answered();
    await confirm(moved);
    const [notice] = await rows("SELECT id, message FROM notices");
    expect(await rows("SELECT id FROM notices")).toHaveLength(1);
    const sent = await runInDurableObject(workshop(), (_, state) => {
      const core = { storage: state.storage } as Core;
      const ready = noticeReady(core, String(notice?.id), NOW);
      const message = state.storage.sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id = ?",
          String(notice?.id),
        )
        .one().message;
      return { ready, message };
    });
    expect(sent.ready).toBe("send");
    for (const text of [
      "Ice Owls: 2 games moved",
      "You are in both until you say otherwise",
      "**Wed Jan 9, 8:00 PM vs Wolves**\\nWas 7:00 PM",
      "**Wed Jan 16, 8:00 PM vs Northshore of the north…**\\nWas 7:00 PM",
    ])
      expect(sent.message).toContain(text);
  });

  const ready = () =>
    runInDurableObject(workshop(), (_, state) => {
      const core = { storage: state.storage } as Core;
      return state.storage.sql
        .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
        .toArray()
        .map(({ id }) => ({
          ready: noticeReady(core, id, NOW),
          message: state.storage.sql
            .exec<{ message: string }>(
              "SELECT message FROM notices WHERE id = ?",
              id,
            )
            .toArray()[0]?.message,
        }));
    });

  it("names both games when one moves to another date and one within its day", async () => {
    await answered("11:30 PM");
    await confirm(
      `${SCHEDULE}${GAME("2030-01-10", "12:30 AM", "Wolves")}${GAME("2030-01-16", "8:00 PM", "Northshore of the northern valley")}`,
    );
    const [sent, ...rest] = await ready();
    expect(rest).toEqual([]);
    expect(sent?.message).toContain(
      "**Thu Jan 10, 12:30 AM vs Wolves**\\nWas 11:30 PM",
    );
    expect(sent?.message).toContain(
      "**Wed Jan 16, 8:00 PM vs Northshore of the north…**\\nWas 7:00 PM",
    );
  });

  it("sends a sub one message for each moved game, with that game's own buttons", async () => {
    await answered();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("DELETE FROM team_players WHERE person_id = 'p1'");
      sql
        .exec<{ id: string }>("SELECT id FROM games ORDER BY starts_at")
        .toArray()
        .forEach(({ id }, n) => {
          sql.exec(
            "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at, ended_at) VALUES (?, ?, 'skater', 'all', 'filled', 'x', 1, 2)",
            `ask-${n}`,
            id,
          );
          sql.exec(
            "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, answered_at) VALUES (?, 'p1', 1, 'accepted', 1, 2)",
            `ask-${n}`,
          );
        });
    });
    await confirm(moved);
    const sent = await ready();
    expect(sent.map((one) => one.ready)).toEqual(["send", "send"]);
    const asks = sent.map(
      (one) => /ask-\d:sub-decline/.exec(one.message ?? "")?.[0],
    );
    expect(asks.sort()).toEqual(["ask-0:sub-decline", "ask-1:sub-decline"]);
  });

  it("sends the combined message once after a restart, and keeps nothing afterwards", async () => {
    await answered();
    await confirm(moved);
    const keys = () =>
      runInDurableObject(
        workshop(),
        (_, state) =>
          [...state.storage.kv.list({ prefix: "upload-moved:" })].length,
      );
    expect(await keys()).toBe(1);
    const sends: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      if (String(url).endsWith("/messages")) sends.push(String(init?.body));
      return Response.json({ id: "1", channel_id: "1" });
    });
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
    await evictDurableObject(workshop());
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sends).toHaveLength(1);
    expect(sends[0]).toContain("2 games moved");
    expect(await rows("SELECT id FROM notices")).toEqual([]);
    expect(await keys()).toBe(0);
  });

  it("keeps nothing when every moved game is gone before the message is sent", async () => {
    await answered();
    await confirm(moved);
    const left = await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec("UPDATE games SET status = 'cancelled'");
      const core = { storage: state.storage } as Core;
      const [notice] = state.storage.sql
        .exec<{ id: string }>("SELECT id FROM notices")
        .toArray();
      return {
        ready: noticeReady(core, String(notice?.id), NOW),
        keys: [...state.storage.kv.list({ prefix: "upload-moved:" })].length,
      };
    });
    expect(left).toEqual({ ready: "drop", keys: 0 });
  });

  it("leaves out a game that moved again after the upload", async () => {
    await answered();
    await confirm(moved);
    const message = await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE games SET starts_at = starts_at + 900 WHERE opponent = 'Wolves'",
      );
      const [notice] = state.storage.sql
        .exec<{ id: string }>("SELECT id FROM notices")
        .toArray();
      noticeReady({ storage: state.storage } as Core, String(notice?.id), NOW);
      return state.storage.sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id = ?",
          String(notice?.id),
        )
        .one().message;
    });
    expect(message).toContain("1 game moved");
    expect(message).toContain("You are in until you say otherwise");
    expect(message).toContain("Northshore of the north…");
    expect(message).not.toContain("Wolves");
  });

  it("returns the summary, every skipped row, and the moves with what confirms them", async () => {
    await answered();
    const out = result(
      await upload(
        "schedule",
        `${moved}${GAME("2030-03-10", "2:30 AM", "Owls")}${GAME("2030-11-03", "1:30 AM", "Hawks")}`,
      ),
    );
    expect(out.summary).toBe("2 games not added");
    expect(out.warnings).toHaveLength(2);
    expect(out.moves).toHaveLength(2);
    expect(out.pending).toEqual([
      expect.objectContaining({
        from: expect.any(Number),
        to: expect.any(Number),
      }),
      expect.objectContaining({
        from: expect.any(Number),
        to: expect.any(Number),
      }),
    ]);
  });

  it("moves only what the manager was shown", async () => {
    await answered();
    const preview = result(await upload("schedule", moved));
    expect(preview.pending).toHaveLength(2);
    // Nothing was confirmed: nothing moves.
    expect((await confirm(moved, [])).updated).toBe(0);
    // One game moved by someone else after the preview: it is skipped and named, the other moves.
    const first = preview.pending[0];
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE games SET starts_at = starts_at + 1800 WHERE id = ?",
        first?.gameId,
      ),
    );
    const out = result(
      await workshop().teamUpload(admin, {
        ...file("schedule", moved),
        confirmMoves: preview.pending,
      }),
    );
    expect(out.updated).toBe(1);
    expect(out.warnings).toContainEqual(
      expect.stringContaining("This changed since you checked"),
    );
  });

  it("never moves a game with a lineup", async () => {
    await answered();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO rosters (game_id, updated_at) SELECT id, 1 FROM games WHERE opponent = 'Wolves'",
      ),
    );
    const out = await confirm(moved);
    expect(out.warnings).toEqual([
      "Wed Jan 9, 7:00 PM vs Wolves: The file has another time. This game keeps its time.",
    ]);
    expect(
      await rows("SELECT local_time FROM games ORDER BY starts_at"),
    ).toEqual([{ local_time: "19:00" }, { local_time: "20:00" }]);
  });
});

describe("zone, links and people", () => {
  it("reads times in the server's zone", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("settings", {
        ...(state.storage.kv.get<object>("settings") ?? {}),
        timeZone: "America/Denver",
      }),
    );
    await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}`,
    );
    expect(await rows("SELECT starts_at, time_zone FROM games")).toEqual([
      {
        starts_at: Date.UTC(2030, 0, 10, 2) / 1000,
        time_zone: "America/Denver",
      },
    ]);
  });

  it("refuses a linked team whose link is in conflict instead of keeping manual games", async () => {
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        `INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_at, confirmed_by, conflict)
         VALUES ('t1', 'khl', 'l', 's', 'x', 1, 'm', 'taken')`,
      ),
    );
    const out = await upload(
      "schedule",
      `${SCHEDULE}${GAME("2030-01-09", "7:00 PM", "Wolves")}`,
    );
    expect(out).toHaveProperty("error");
    expect(await rows("SELECT id FROM games")).toEqual([]);
  });

  it("adds a person who is on another team instead of making them again", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Ice Hawks')",
      );
      sql.exec(
        "INSERT INTO people (id, name, number, origin) VALUES ('ada', 'Ada Pine', '9', 'manual')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 'ada', 'x', 1)",
      );
    });
    const out = result(
      await upload("roster", `${ROSTER}12,Ada Pine,Skater,\n`),
    );
    expect(out.added).toBe(1);
    expect(
      await rows("SELECT id FROM people WHERE name = 'Ada Pine'"),
    ).toHaveLength(1);
    expect(
      await rows(
        "SELECT team_id FROM team_players WHERE person_id = 'ada' ORDER BY team_id",
      ),
    ).toEqual([{ team_id: "t1" }, { team_id: "t2" }]);
    expect(await rows("SELECT number FROM people WHERE id = 'ada'")).toEqual([
      { number: "9" },
    ]);
  });

  it("writes the file's number for a player who wears another on a second team", async () => {
    await upload("roster", `${ROSTER}8,Bo Fern,Skater,\n`);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const { id } = sql
        .exec<{ id: string }>("SELECT id FROM people WHERE name = 'Bo Fern'")
        .one();
      sql.exec(
        "INSERT OR IGNORE INTO teams (id, name) VALUES ('t2', 'Owls B')",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t2', 'khl', 'M', 'S', 'B', 'test', 0)",
      );
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('khl', 'M', 'S', 'B', 'bo', '88', 0, 0)",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'M', 'bo', 'test', 0)",
        id,
      );
      // The second team plays next, so its number is the one worn off team pages.
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES ('next', 't2', ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        NOW / 1000 + 86400,
        NOW / 1000 + 90000,
      );
    });
    expect(
      result(await upload("roster", `${ROSTER}9,Bo Fern,Skater,\n`)).updated,
    ).toBe(1);
    expect(
      await rows("SELECT number FROM people WHERE name = 'Bo Fern'"),
    ).toEqual([{ number: "9" }]);
  });

  it("keeps a number someone changed", async () => {
    await upload("roster", `${ROSTER}12,Bo Fern,Skater,\n`);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE people SET number = '21' WHERE name = 'Bo Fern'",
      ),
    );
    await upload("roster", `${ROSTER}13,Bo Fern,Skater,\n`);
    expect(
      await rows("SELECT number FROM people WHERE name = 'Bo Fern'"),
    ).toEqual([{ number: "21" }]);
  });
});

describe("looking at a file before adding it", () => {
  const text = `${SCHEDULE}2030-01-09,7:00 PM,North Rink,Wolves,yes\n2030-03-10,2:30 AM,North Rink,Owls,yes\n`;
  const look = async () =>
    result(
      await workshop().teamUpload(admin, {
        ...file("schedule", text),
        check: true,
      }),
    );

  it("says what the file holds and why a row is bad, and keeps nothing", async () => {
    const out = await look();
    expect(out).toMatchObject({ rows: 2, added: 1, updated: 0, skipped: 1 });
    expect(out.warnings).toHaveLength(1);
    expect(await rows("SELECT id FROM games")).toEqual([]);
    expect(await rows("SELECT * FROM mutations")).toEqual([]);
  });

  it("counts a file already added as already there", async () => {
    await upload("schedule", text);
    expect(await look()).toMatchObject({ rows: 2, added: 0, already: 1 });
    expect(await rows("SELECT id FROM games")).toHaveLength(1);
  });

  it("shows a file with only bad rows as rows, each with why, and nothing to add", async () => {
    const out = result(
      await workshop().teamUpload(admin, {
        ...file(
          "schedule",
          `${SCHEDULE}2030-03-10,2:30 AM,North Rink,Wolves,yes\nsoon,7:00 PM,North Rink,Owls,yes\n`,
        ),
        check: true,
      }),
    );
    expect(out).toMatchObject({ rows: 2, added: 0, updated: 0, skipped: 2 });
    expect(out.warnings).toHaveLength(2);
    expect(out.moves ?? []).toEqual([]);
  });
});
