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
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { sheetChanges } from "../src/team/captain/sheet";
import type { GamedayCaller } from "../src/team/gameday";
import { applyGamedayOp } from "../src/team/gameday";
import { applySheet } from "../src/team/league/sheet";
import { teamModule } from "../src/team/module";
import {
  enterResult,
  mayEnterResult,
  resultSummary,
  scoreLine,
  setMvp,
} from "../src/team/result";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  askCaptains,
  askWakes,
  finalEdit,
  finalReady,
  finalSent,
} from "../src/team/ticket/captain";
import { finalTicket } from "../src/team/ticket/final";
import { channelId, guildId, interaction, nextId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// By day: at night a message waits for the morning.
beforeEach(() => vi.setSystemTime(new Date("2030-01-01T20:00:00Z")));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const HOUR = 3600;
// The same moment as the clock above: the real hour would decide what "the next morning" is.
const NOW = Date.parse("2030-01-01T20:00:00Z") / 1000;
const role = "100000000000000031";
const captain: GamedayCaller = {
  discordId: "100000000000000001",
  rank: () => "captain",
};
const manager: GamedayCaller = {
  discordId: "100000000000000009",
  rank: () => null,
};
const player: GamedayCaller = {
  discordId: "100000000000000005",
  rank: () => "player",
};

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );
const text = (value: unknown) => JSON.stringify(value);

/** Teams on, Blue Team with a channel, a linked scorer and an unlinked one, and a finished game with a sheet. */
beforeEach(async () => {
  await inServer((core, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
      channelId,
    );
    recordVerified(core.storage, [channelId]);
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    for (const [id, name, discord] of [
      ["ann", "Ann", "100000000000000001"],
      ["bo", "Bo", ""],
      ["cy", "Cy", "100000000000000007"],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, '7')",
        id,
        name,
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', ?, 't', 0)",
        id,
      );
      if (discord)
        sql.exec(
          "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
          discord,
          id,
        );
    }
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('ann', 'p', 'l', 'ref-ann', 't', 0)",
    );
    // Cy is linked and played, but neither scored nor assisted: never mentioned.
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('cy', 'p', 'l', 'ref-cy', 't', 0)",
    );
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'p', 'l', 's', 'mine', 't', 0)",
    );
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, decided_in, result, result_source, provider, league_ref, game_ref, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'final', 3, 2, 'OT', 'W', 'league', 'p', 'l', 'gr', 0, 0)`,
      NOW - 5 * HOUR,
      NOW - 3 * HOUR,
    );
    const goal = (
      seq: number,
      team: string,
      period: string,
      scorer: string,
      assist: string | null,
    ) =>
      sql.exec(
        "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, source) VALUES ('p', 'l', 'gr', ?, ?, ?, '5:00', ?, ?, 'league')",
        seq,
        team,
        period,
        scorer,
        assist,
      );
    goal(1, "mine", "1", "ref-ann", "name:bo");
    goal(2, "theirs", "2", "ref-x", null);
    goal(3, "mine", "OT", "name:bo", null);
    const stat = (
      ref: string,
      team: string,
      name: string,
      pim: number,
      goalie: number,
      ga: number | null,
    ) =>
      sql.exec(
        "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, pim, goals_against, saves, source, sheet_hash, fetched_at) VALUES ('p', 'l', 'gr', ?, ?, ?, '7', ?, ?, ?, 20, 'league', 'h', 0)",
        ref,
        team,
        name,
        goalie,
        pim,
        ga,
      );
    stat("ref-ann", "mine", "Ann", 2, 0, null);
    stat("name:bo", "mine", "Bo", 4, 0, null);
    stat("ref-cy", "mine", "Cy", 0, 0, null);
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    state.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      team: { quietStart: "00:00", quietEnd: "00:00" },
    });
  });
});

describe("game details scoring", () => {
  it("reads our goals in order, preserving exact numbers, OT and unknowns without exposing references", async () => {
    const summary = await inServer((_, sql) => {
      sql.exec(
        "UPDATE game_player_stats SET sheet_number = '00' WHERE player_ref = 'ref-ann'",
      );
      sql.exec(
        "UPDATE game_player_stats SET sheet_number = '0', sheet_name = 'Ann' WHERE player_ref = 'name:bo'",
      );
      sql.exec(
        "UPDATE game_player_stats SET league_team_ref = 'theirs' WHERE player_ref = 'ref-cy'",
      );
      sql.exec(
        "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, scorer_ref, assist1_ref, assist2_ref, source) VALUES ('p','l','gr',4,'mine','','no-such-ref','ref-cy','missing','league')",
      );
      return resultSummary(sql, "g1", "ann");
    });
    expect(summary.goalRows).toEqual([
      {
        period: 1,
        time: "5:00",
        scorer: "Ann",
        numeral: "00",
        scorerId: "ann",
        mine: true,
        assists: ["Ann"],
        assistNumerals: ["0"],
      },
      {
        period: null,
        overtime: true,
        time: "5:00",
        scorer: "Ann",
        numeral: "0",
        assists: [],
      },
      {
        period: null,
        time: null,
        scorer: "Unknown",
        assists: ["Unknown", "Unknown"],
      },
    ]);
    expect(summary.goals).toEqual([
      "1st period 5:00 Ann (Ann)",
      "Overtime 5:00 Ann",
      "Unknown (Unknown, Unknown)",
    ]);
  });

  it("places their goals between ours without naming anyone", async () => {
    const summary = await inServer((_, sql) => resultSummary(sql, "g1"));
    expect(summary.against).toEqual([{ period: 2, time: "5:00", after: 1 }]);
  });

  it("withholds sheet goals before a result", async () => {
    const summary = await inServer((_, sql) => {
      sql.exec("UPDATE games SET status = 'scheduled' WHERE id = 'g1'");
      return resultSummary(sql, "g1");
    });
    expect(summary.goals).toEqual([]);
    expect(summary.goalRows).toEqual([]);
    expect(summary.against).toEqual([]);
  });
});

describe("a finished game", () => {
  it("the finished card shows the team's penalty minutes and the MVP without a mention", async () => {
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at, version) VALUES ('g1', 'mvp', 'ann', 'x', 0, 0)",
      );
    });
    const card = await inServer((core, sql) =>
      finalTicket(
        core,
        sql
          .exec(
            "SELECT games.*, 'Blue Team' AS team_name, NULL AS logo_emoji_id, NULL AS logo_emoji_name FROM games WHERE id = 'g1'",
          )
          .one() as never,
      ),
    );
    const out = text(card);
    expect(out).toMatch(/Penalties[^"]*6 minutes/);
    expect(out).toContain("MVP");
    expect(out).not.toContain("<@");
  });

  const finalOf = (id = "g1") =>
    inServer((core, sql) =>
      text(
        finalTicket(
          core,
          sql
            .exec(
              "SELECT games.*, 'Blue Team' AS team_name, NULL AS logo_emoji_id, NULL AS logo_emoji_name FROM games WHERE id = ?",
              id,
            )
            .one() as never,
        ),
      ),
    );

  it("the final redraws for a corrected score and stays put when the score comes twice", async () => {
    const first = await finalOf();
    expect(await finalOf()).toBe(first);
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET goals_for = 9, goals_against = 1 WHERE id = 'g1'",
      );
    });
    const fixed = await finalOf();
    expect(fixed).not.toBe(first);
    expect(fixed).toContain("Won 9\u20131");
  });

  it("a final without a score says so and draws no score", async () => {
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET goals_for = NULL, goals_against = NULL WHERE id = 'g1'",
      );
    });
    const out = await finalOf();
    expect(out).toContain("Final:");
    expect(out).not.toContain("Won ");
    expect(out).not.toContain("Lost ");
  });

  it("marks an unofficial score", async () => {
    const line = await inServer((_, sql) => {
      sql.exec("UPDATE games SET result_source = 'ca' WHERE id = 'g1'");
      return scoreLine(
        sql.exec("SELECT * FROM games WHERE id = 'g1'").one() as never,
      );
    });
    expect(line).toContain("unofficial");
  });
});

describe("one post for a final", () => {
  it("plans no separate result post and drops the ones stored before, sent or waiting", async () => {
    await runDurableObjectAlarm(workshop());
    const left = () =>
      inServer((_, sql) =>
        sql
          .exec<{ id: string }>(
            "SELECT id FROM posts WHERE kind = 'game-result'",
          )
          .toArray(),
      );
    expect(await left()).toEqual([]);
    const step = TEAM_SCHEMA_MIGRATIONS.find(
      (m) => m.name === "team-0083-one-final-post",
    );
    await runInDurableObject(workshop(), (_, state) => {
      for (const [id, message] of [
        ["game:g1:result", "555"],
        ["game:g2:result", null],
      ])
        state.storage.sql.exec(
          "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module) VALUES (?, 'game-result', ?, ?, 1, 1, 0, 'team')",
          id,
          channelId,
          message,
        );
      step?.run(state.storage.sql);
    });
    expect(await left()).toEqual([]);
  });
});

describe("Enter Result and MVP", () => {
  const unplayed = () =>
    inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET status = 'scheduled', goals_for = NULL, goals_against = NULL, decided_in = NULL, result = NULL, result_source = NULL WHERE id = 'g1'",
      ),
    );

  it("a Captain saves an unofficial result and the same score again writes nothing", async () => {
    await unplayed();
    const rows = await inServer((_, sql) => {
      expect(
        enterResult(sql, captain, NOW, {
          gameId: "g1",
          goalsFor: "4",
          goalsAgainst: "2",
        }),
      ).toEqual({ changed: true });
      const again = enterResult(sql, captain, NOW + 5, {
        gameId: "g1",
        goalsFor: "4",
        goalsAgainst: "2",
      });
      return {
        again,
        game: sql
          .exec(
            "SELECT status, result, result_source, result_by FROM games WHERE id = 'g1'",
          )
          .one(),
        changes: sql
          .exec(
            "SELECT COUNT(*) AS n FROM game_changes WHERE game_id = 'g1' AND field = 'result'",
          )
          .one().n,
      };
    });
    expect(rows.again).toEqual({ changed: false });
    expect(rows.game).toEqual({
      status: "final",
      result: "W",
      result_source: "ca",
      result_by: captain.discordId,
    });
    expect(rows.changes).toBe(1);
  });

  it("is refused to managers and players, and never replaces the league's result", async () => {
    await inServer((_, sql) => {
      const input = { gameId: "g1", goalsFor: "1", goalsAgainst: "0" };
      expect(() => enterResult(sql, manager, NOW, input)).toThrow();
      expect(() => enterResult(sql, player, NOW, input)).toThrow();
      expect(() => enterResult(sql, captain, NOW, input)).toThrow("league");
      expect(() => setMvp(sql, manager, NOW, "g1", "ann", null)).toThrow();
    });
  });

  it("a manager acting for the team may enter a result; the dashboard offers it", async () => {
    await unplayed();
    await inServer((_, sql) => {
      const acting: GamedayCaller = { ...manager, manager: true };
      const input = { gameId: "g1", goalsFor: "2", goalsAgainst: "1" };
      expect(mayEnterResult(sql, acting, NOW, "g1")).toBe(true);
      expect(mayEnterResult(sql, manager, NOW, "g1")).toBe(false);
      expect(() => enterResult(sql, manager, NOW, input)).toThrow();
      expect(enterResult(sql, acting, NOW, input)).toEqual({ changed: true });
      expect(
        sql
          .exec("SELECT result_source, result_by FROM games WHERE id = 'g1'")
          .one(),
      ).toEqual({ result_source: "ca", result_by: manager.discordId });
    });
  });

  it("a held league result compares with the score entered last, through a repeat and a restart", async () => {
    await unplayed();
    const league = { for: 4, against: 1, decidedIn: "REG", result: "W" };
    await inServer((_, sql) => {
      enterResult(sql, captain, NOW, {
        gameId: "g1",
        goalsFor: "1",
        goalsAgainst: "0",
      });
      sql.exec(
        "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', 'g1', 't1', 'result', 'game:g1', '', ?, 0, 0)",
        JSON.stringify({
          league,
          yours: { for: 1, against: 0, decidedIn: "REG", result: "W" },
        }),
      );
    });
    const yours = () =>
      inServer((_, sql) => {
        const row = sql
          .exec<{ detail: string }>(
            "SELECT detail FROM league_review WHERE id = 'r1'",
          )
          .one();
        return JSON.parse(row.detail) as { league: unknown; yours: unknown };
      });
    const entered = { gameId: "g1", goalsFor: "2", goalsAgainst: "3" };
    await inServer((_, sql) => {
      expect(enterResult(sql, captain, NOW, entered)).toEqual({
        changed: true,
      });
    });
    const after = await yours();
    expect(after.league).toEqual(league);
    expect(after.yours).toEqual({
      for: 2,
      against: 3,
      decidedIn: "REG",
      result: "L",
    });
    await evictDurableObject(workshop());
    await inServer((_, sql) => {
      expect(enterResult(sql, captain, NOW, entered)).toEqual({
        changed: false,
      });
    });
    expect(await yours()).toEqual(after);
  });

  it("rejects scores that are not whole numbers from 0 to 99", async () => {
    await unplayed();
    await inServer((_, sql) => {
      for (const bad of ["-1", "100", "x", "1.5", ""])
        expect(() =>
          enterResult(sql, captain, NOW, {
            gameId: "g1",
            goalsFor: bad,
            goalsAgainst: "0",
          }),
        ).toThrow();
    });
  });

  it("the MVP compare-and-set refuses a stale version with who set it", async () => {
    const out = await inServer((_, sql) => {
      const first = setMvp(sql, captain, NOW, "g1", "ann", null);
      const second = setMvp(
        sql,
        { ...captain, discordId: "other" },
        NOW,
        "g1",
        "bo",
        99,
      );
      const same = setMvp(sql, captain, NOW, "g1", "ann", null);
      return { first, second, same };
    });
    expect(out.first).toMatchObject({ saved: true, changed: true });
    expect(out.second).toMatchObject({ conflict: expect.anything() });
    expect(out.same).toMatchObject({ changed: false });
  });

  const mark = (sql: Sql, person: string, status: string) =>
    sql.exec(
      "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, version) VALUES ('g1', ?, ?, 'roll-call', 'cap', 0, 0)",
      person,
      status,
    );

  it("a no-show is never MVP", async () => {
    await inServer((_, sql) => {
      mark(sql, "ann", "here");
      mark(sql, "bo", "no_show");
      expect(() => setMvp(sql, captain, NOW, "g1", "bo", null)).toThrow(
        "played",
      );
      expect(setMvp(sql, captain, NOW, "g1", "ann", null)).toMatchObject({
        saved: true,
      });
    });
  });

  it("attendance is confirmed only with every lineup player marked", async () => {
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, first_set_at, set_at, set_by) VALUES ('g1', 'ann', 'in', 'card', 0, 0, 'x'), ('g1', 'bo', 'in', 'card', 0, 0, 'x')",
      );
      mark(sql, "ann", "here");
      const op = { action: "attendance-confirm", gameId: "g1" };
      expect(() => applyGamedayOp(sql, captain, NOW, op)).toThrow("Mark");
      mark(sql, "bo", "late");
      expect(applyGamedayOp(sql, captain, NOW, op)).toMatchObject({
        saved: true,
      });
    });
  });
});

describe("what a final asks of the Captain", () => {
  const CA = "100000000000000001";
  const ask = (at = NOW) =>
    inServer(async (core, sql) => {
      core.storage.kv.put("guild-id", guildId);
      await askCaptains(core, at);
      return sql
        .exec<{ user_id: string; message: string }>(
          "SELECT user_id, message FROM notices ORDER BY id",
        )
        .toArray();
    });
  const press = (
    who: string,
    custom_id: string,
    values?: string[],
    score?: [string, string],
  ) =>
    workshop().handleDm(
      interaction({
        id: nextId(),
        type: 3,
        guild_id: undefined,
        member: undefined,
        user: { id: who, username: "x" },
        data: {
          custom_id: `tm:dm:${guildId}:${custom_id}`,
          values,
          components: score?.map((value, at) => ({
            type: 1,
            components: [
              { custom_id: at ? "goalsAgainst" : "goalsFor", value },
            ],
          })),
        },
      } as never),
    );
  const unplayed = () =>
    inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET status = 'scheduled', goals_for = NULL, goals_against = NULL, decided_in = NULL, result = NULL, result_source = NULL WHERE id = 'g1'",
      ),
    );
  beforeEach(async () => {
    // Whoever presses is a member of the server with no roles.
    outbound.mockImplementation(async () => Response.json({ roles: [] }));
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'ann', 'captain', 'test', 0)",
      );
    });
  });

  it("asks once for a score that has not come in, with the way to enter it", async () => {
    await unplayed();
    const first = await ask();
    expect(first.map((one) => one.user_id)).toEqual([CA]);
    expect(first[0]?.message).toContain("how did it end against Wolves?");
    expect(first[0]?.message).toContain("g1:score");
    expect(await ask()).toEqual(first);
    expect(text(await press(CA, "g1:score"))).toContain("g1:score-submit");
  });

  it("takes the MVP pick from a Captain and from nobody else", async () => {
    const [asked] = await ask();
    expect(asked?.message).toContain("won 3–2. Who was the MVP?");
    expect(
      text(await press("100000000000000007", "g1:mvp-pick", ["bo"])),
    ).toContain("Captains and Alternates only");
    expect(text(await press(CA, "g1:mvp-pick", ["bo"]))).toContain("Bo is MVP");
    expect(text(await press(CA, "g1:mvp-pick", ["cy"]))).toContain("Cy is MVP");
  });

  it("settles another score from the league once, whichever press lands first", async () => {
    await unplayed();
    await inServer((_, sql) => {
      enterResult(sql, captain, NOW, {
        gameId: "g1",
        goalsFor: "4",
        goalsAgainst: "2",
      });
      sql.exec(
        "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', 'g1', 't1', 'result', 'game:g1', '', ?, 0, 0)",
        JSON.stringify({
          league: { for: 4, against: 3, decidedIn: "REG", result: "W" },
          yours: { for: 4, against: 2, decidedIn: "REG", result: "W" },
        }),
      );
    });
    const notices = text(await ask());
    expect(notices).toContain("Use 4–3");
    expect(notices).toContain("Keep 4–2");
    const replies = (
      await Promise.all([
        press(CA, "r1:result-use:4-3-4-2"),
        press(CA, "r1:result-keep:4-3-4-2"),
      ])
    ).map(text);
    expect(
      replies.filter((one) => one.includes("Already decided")),
    ).toHaveLength(1);
  });

  it("asks again the next morning, loudly, when the score is still not in", async () => {
    await unplayed();
    const rings = () =>
      inServer((_, sql) =>
        sql
          .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
          .toArray()
          .map((one) => one.id.split(":")[1]),
      );
    await ask();
    expect(await rings()).toEqual(["score"]);
    await ask(NOW + 86400);
    expect(await rings()).toContain("again");
  });

  it("edits a question somebody else answered to say who and what", async () => {
    await unplayed();
    await ask();
    const id = `final:score:g1:${CA}`;
    await inServer(async (core, sql) => {
      finalSent(core, id, { channelId: "1", messageId: "2" });
      enterResult(sql, captain, NOW, {
        gameId: "g1",
        goalsFor: "4",
        goalsAgainst: "2",
      });
      expect(finalReady(core, id)).toBe("drop");
      await askCaptains(core, NOW);
      expect(finalEdit(core, `final:edit:${id}`)).toMatchObject({
        messageId: "2",
      });
      const [edit] = sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id = ?",
          `final:edit:${id}`,
        )
        .toArray();
      expect(edit?.message).toContain("entered 4–2");
    });
  });

  it("names the league's goal only where it can be no other", async () => {
    const held = (id: string, ours: number) =>
      inServer(async (core, sql) => {
        sql.exec("DELETE FROM league_review");
        sql.exec("DELETE FROM notices");
        sql.exec(
          "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES (?, 'g1', 't1', 'result', 'game:g1', '', ?, 0, 0)",
          id,
          JSON.stringify({
            league: { for: 3, against: ours + 1 },
            yours: { for: 3, against: ours },
          }),
        );
        core.storage.kv.put("guild-id", guildId);
        await askCaptains(core, NOW);
        return text(sql.exec("SELECT message FROM notices").toArray());
      });
    expect(await held("r1", 0)).toContain("Wolves, second period, 5:00");
    expect(await held("r2", 2)).not.toContain("Not on ours");
  });

  const disputed = async () => {
    await unplayed();
    await inServer((_, sql) => {
      enterResult(sql, captain, NOW, {
        gameId: "g1",
        goalsFor: "4",
        goalsAgainst: "2",
      });
      sql.exec(
        "INSERT INTO league_review (id, game_id, team_id, kind, subject, field, detail, created_at, updated_at) VALUES ('r1', 'g1', 't1', 'result', 'game:g1', '', ?, 0, 0)",
        JSON.stringify({
          league: { for: 4, against: 3, decidedIn: "REG", result: "W" },
          yours: { for: 4, against: 2, decidedIn: "REG", result: "W" },
        }),
      );
    });
  };

  it("saves no score but the one the button named", async () => {
    await disputed();
    const use = /r1:result-use:[\d-]+/.exec(text(await ask()))?.[0] ?? "";
    expect(use).toBe("r1:result-use:4-3-4-2");
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE league_review SET detail = json_set(detail, '$.league.for', 9)",
      ),
    );
    expect(text(await press(CA, use))).toContain("That changed. Look again.");
    await inServer((_, sql) => {
      expect(
        sql.exec("SELECT goals_for FROM games WHERE id = 'g1'").one(),
      ).toEqual({ goals_for: 4 });
    });
  });

  it("opens no score form for somebody whose letter is gone", async () => {
    await unplayed();
    await ask();
    await inServer((_, sql) =>
      sql.exec("DELETE FROM team_rank_overrides WHERE person_id = 'ann'"),
    );
    const reply = text(await press(CA, "g1:score"));
    expect(reply).toContain("Only a Captain or Alternate can.");
    expect(reply).not.toContain("score-submit");
  });

  it("writes the MVP's name as a name", async () => {
    await ask();
    await inServer((_, sql) =>
      sql.exec("UPDATE people SET name = '**Bo**' WHERE id = 'bo'"),
    );
    const reply = text(await press(CA, "g1:mvp-pick", ["bo"]));
    expect(reply).toContain("is MVP");
    expect(reply).not.toContain("**Bo**");
  });

  it("looks no further ahead than the next game to end", async () => {
    await unplayed();
    await inServer((core, sql) => {
      for (const [id, days] of [
        ["g2", 1],
        ["g3", 3],
      ] as const)
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
          id,
          NOW + days * 86400,
          NOW + days * 86400 + 3600,
        );
      // The next game asks again at 9 AM the day after it, at whatever hour this runs.
      const far = (NOW + 3 * 86400) * 1000;
      const wakes = askWakes(core, NOW);
      expect(wakes.length).toBeGreaterThan(0);
      expect(wakes.filter((at) => at >= far)).toEqual([]);
    });
  });

  it("wakes for the next game of a team with a Captain, past a sooner one without", async () => {
    await unplayed();
    await inServer((core, sql) => {
      core.storage.kv.put("guild-id", guildId);
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'No Captain')");
      sql.exec("DELETE FROM games");
      for (const [id, team, days] of [
        ["sooner", "t2", 1],
        ["later", "t1", 3],
      ] as const)
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
          id,
          team,
          NOW + days * 86400,
          NOW + days * 86400 + HOUR,
        );
      const wakes = askWakes(core, NOW);
      expect(wakes.length).toBeGreaterThan(0);
      expect(Math.min(...wakes)).toBeGreaterThanOrEqual(
        (NOW + 3 * 86400 + HOUR) * 1000,
      );
    });
  });

  /** The league's sheet for g1, as a sync brings it in. */
  const sheetSays = (home: number, away: number, at = NOW) =>
    inServer((core) => {
      applySheet(
        core,
        {
          id: "g1",
          team_id: "t1",
          provider: "p",
          league_ref: "l",
          season_ref: "s",
          game_ref: "gr",
          home: 1,
          opponent_ref: "theirs",
          roll_call_confirmed_at: null,
        },
        {
          gameRef: "gr",
          complete: true,
          sections: {
            dressed: false,
            goals: false,
            stats: false,
            penalties: false,
          },
          teams: [],
          dressed: [],
          goalies: [],
          goals: [],
          penalties: [],
          players: [],
          score: { home, away },
        },
        "league",
        at,
      );
    });

  it("asks which score when the league's sheet comes in later and disagrees", async () => {
    await unplayed();
    await inServer((_, sql) => {
      enterResult(sql, captain, NOW, {
        gameId: "g1",
        goalsFor: "4",
        goalsAgainst: "2",
      });
    });
    await sheetSays(4, 2);
    expect(text(await ask())).not.toContain("Which one?");
    await sheetSays(4, 3);
    const notices = text(await ask());
    expect(notices).toContain("Use 4–3");
    expect(notices).toContain("Keep 4–2");
  });

  it("leaves one score and tells both Captains the same when the sheet lands on a press", async () => {
    await disputed();
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'cy', 'captain', 'test', 0)",
      ),
    );
    await ask();
    const asked = ["100000000000000001", "100000000000000007"].map(
      (who) => `final:review:r1:4–3:4–2:${who}`,
    );
    await inServer((core) => {
      for (const [at, id] of asked.entries())
        finalSent(core, id, { channelId: "1", messageId: `${at}` });
    });
    await Promise.all([sheetSays(4, 3), press(CA, "r1:result-keep:4-3-4-2")]);
    await ask();
    await inServer((_, sql) => {
      expect(
        sql
          .exec(
            "SELECT goals_for, goals_against, result_source FROM games WHERE id = 'g1'",
          )
          .toArray(),
      ).toEqual([{ goals_for: 4, goals_against: 2, result_source: "ca" }]);
      const edits = sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id LIKE 'final:edit:%'",
        )
        .toArray();
      expect(edits).toHaveLength(2);
      expect(edits[0]?.message).toContain("kept 4–2");
      expect(edits[1]?.message).toBe(edits[0]?.message);
    });
  });

  /** A game to come, its card up in the channel, and every call made for it. */
  async function carded() {
    const calls: { method: string; path: string; body: string }[] = [];
    outbound.mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname.replace("/api/v10", "");
      const method = init?.method ?? "GET";
      const sent = init?.body;
      const body =
        sent instanceof FormData ? sent.get("payload_json") : (sent ?? "");
      calls.push({ method, path, body: String(body) });
      return Response.json({
        id: method === "POST" ? "200000000000000001" : "1",
        roles: [],
      });
    });
    await unplayed();
    await inServer((core, sql) => {
      core.storage.kv.put("guild-id", guildId);
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = 'g1'",
        NOW + 2 * 86400,
        NOW + 2 * 86400 + HOUR,
      );
    });
    const later = async (seconds: number) => {
      vi.setSystemTime(new Date(seconds * 1000));
      await runInDurableObject(workshop(), (_, state) =>
        state.storage.setAlarm(Date.now()),
      );
      await runDurableObjectAlarm(workshop());
    };
    // The system clock of this file is years ahead of the game's: the card goes out on the game's.
    await later(NOW);
    await later(NOW + 60);
    const inChannel = (method: string) =>
      calls.filter(
        (call) =>
          call.method === method &&
          call.path.startsWith(`/channels/${channelId}/messages`),
      );
    return { later, inChannel };
  }
  /** After the game, at an hour a message may go out. */
  const AFTER = NOW + 3 * 86400;

  it("turns the only ticket into the final where the game never had a Tonight message", async () => {
    const { later, inChannel } = await carded();
    expect(inChannel("POST")).toHaveLength(1);
    vi.setSystemTime(new Date(AFTER * 1000));
    await press(CA, "g1:score-submit", undefined, ["4", "2"]);
    await later(AFTER);
    expect(inChannel("POST")).toHaveLength(1);
    expect(inChannel("PATCH").at(-1)?.body).toContain("Won 4\u20132");
    await inServer((_, sql) =>
      expect(
        sql.exec("SELECT id FROM posts WHERE kind = 'game-week'").toArray(),
      ).toEqual([]),
    );
  });

  it("shows one score on one ticket when the result and the sheet come in the same second", async () => {
    const { later, inChannel } = await carded();
    vi.setSystemTime(new Date(AFTER * 1000));
    await Promise.all([
      press(CA, "g1:score-submit", undefined, ["4", "2"]),
      sheetSays(4, 3, AFTER),
    ]);
    await later(AFTER);
    const stored = await inServer((_, sql) =>
      sql
        .exec<{ goals_for: number; goals_against: number }>(
          "SELECT goals_for, goals_against FROM games WHERE id = 'g1'",
        )
        .one(),
    );
    const score = `${stored.goals_for}\u2013${stored.goals_against}`;
    expect(inChannel("POST")).toHaveLength(1);
    expect(inChannel("PATCH").at(-1)?.body).toContain(`Won ${score}`);
    expect(inChannel("PATCH")).toHaveLength(1);
  });
});

describe("what a changed sheet asks of the Captain", () => {
  it("names each line the league changes, with what we had", () => {
    const changes = sheetChanges({
      league: ["1 4:12 germaine hollander", "jonesy 0 G 1 A 6 PIM"],
      yours: ["1 4:12 jonesy", "jonesy 0 G 1 A 8 PIM"],
      sheet: {
        players: [
          { name: "Germaine" },
          { name: "Jonesy" },
          { name: "Hollander" },
        ],
        goalies: [],
      } as never,
    });
    expect(changes.map((one) => `${one.label}: ${one.value}`)).toEqual([
      "Goal, period 1 4:12: Germaine from Hollander, was Jonesy",
      "Jonesy: 6 penalty minutes, was 8 penalty minutes",
    ]);
  });
});
