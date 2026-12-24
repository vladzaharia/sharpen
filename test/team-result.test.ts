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
import { jerseyEmoji, scoreEmoji } from "../src/emojis";
import { Profiles } from "../src/profiles";
import { cardMessage } from "../src/team/card";
import type { GamedayCaller } from "../src/team/gameday";
import { applyGamedayOp } from "../src/team/gameday";
import { type GameRow, onChanged } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { cardPostId } from "../src/team/posts";
import {
  enterResult,
  finishedRow,
  gameResult,
  mayEnterResult,
  planResultPosts,
  RESULT_WAIT,
  resultMessage,
  resultPostId,
  resultSummary,
  scoreLine,
  setMvp,
} from "../src/team/result";
import { finalTicket } from "../src/team/ticket/final";
import { channelId, nextId, workshop } from "./helpers";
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
const NOW = Math.floor(Date.now() / 1000);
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
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, decided_in, result, result_source, provider, league_ref, game_ref, final_at, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'final', 3, 2, 'OT', 'W', 'league', 'p', 'l', 'gr', ?, 0, 0)`,
      NOW - 5 * HOUR,
      NOW - 3 * HOUR,
      NOW,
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

const posts = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string; publish_at: number; revision: number }>(
        "SELECT id, publish_at, revision FROM posts WHERE id LIKE 'game:%:result'",
      )
      .toArray(),
  );
type Node = { components?: Node[] };
const components = (message: unknown): Node[] => {
  const walk = (node: Node): Node[] =>
    (node.components ?? []).flatMap((child) => [child, ...walk(child)]);
  return walk(message as Node);
};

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

describe("result post", () => {
  it("lists our goal lines from the sheet, with period counts and the shutout left out when there is none", async () => {
    const built = await inServer((core) => resultMessage(core, "g1"));
    const out = text(built?.message);
    expect(out).toContain("1st period");
    expect(out).toContain("Overtime");
    expect(out).toContain("<@100000000000000001>");
    expect(out).not.toContain("ref-x");
    expect(out).toContain(" OT");
    expect(out).not.toContain("Shutout");
    expect(out).not.toContain("unofficial");
  });

  it("mentions only the linked players it names, never roles or everyone", async () => {
    const built = await inServer((core) => resultMessage(core, "g1"));
    expect(built?.users).toEqual(["100000000000000001"]);
    const mentions = await inServer((core) =>
      gameResult.mentions?.(core, { id: resultPostId("g1") } as never),
    );
    expect(mentions).toEqual({ parse: [], users: ["100000000000000001"] });
  });

  it("a linked player who left the server is named, not mentioned", async () => {
    const built = await inServer((core, sql) => {
      sql.exec(
        "INSERT OR REPLACE INTO members (id, name, left_at) VALUES ('100000000000000001', 'Ann', 5)",
      );
      return resultMessage(core, "g1");
    });
    expect(built?.users).toEqual([]);
    expect(text(built?.message)).not.toContain("<@100000000000000001>");
    expect(text(built?.message)).toContain("Ann");
  });

  it("a member pass marks who it did not list as left, and a returning member is mentioned again", async () => {
    const mentioned = () =>
      inServer((core) => resultMessage(core, "g1")?.users ?? []);
    await inServer((_, sql) => {
      for (const id of ["100000000000000001", "100000000000000007"])
        sql.exec(
          "INSERT OR IGNORE INTO members (id, name) VALUES (?, ?)",
          id,
          id,
        );
      const profiles = new Profiles(sql);
      profiles.beginMemberPass();
      sql.exec(
        "INSERT INTO member_sync_seen (discord_id) VALUES ('100000000000000007')",
      );
      profiles.finishMemberPass(true);
    });
    expect(await mentioned()).toEqual([]);
    // A dashboard action from an old web session does not bring them back.
    await inServer((_, sql) => {
      new Profiles(sql).ensure({
        id: "100000000000000001",
        name: "Ann",
        roles: [],
        permissions: "0",
      });
    });
    expect(await mentioned()).toEqual([]);
    await inServer((_, sql) => {
      new Profiles(sql).importMembers([
        { user: { id: "100000000000000001", username: "Ann" }, roles: [] },
      ]);
    });
    expect(await mentioned()).toEqual(["100000000000000001"]);
  });

  it("a player, team or opponent name that looks like a mention or @everyone pings nobody", async () => {
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE people SET name = '<@123> @everyone' WHERE id IN ('ann', 'bo')",
      );
      sql.exec("UPDATE teams SET name = '<@456> @here' WHERE id = 't1'");
      sql.exec(
        "UPDATE games SET opponent = '<@789> @everyone' WHERE id = 'g1'",
      );
    });
    const built = await inServer((core) => resultMessage(core, "g1"));
    const out = text(built?.message);
    // Only the linked scorer's own mention survives; every name's opener is escaped.
    expect(out.replaceAll("<@100000000000000001>", "")).not.toMatch(
      /(^|[^\\])<@/,
    );
    expect(out).toContain("\\\\<@\u200b456");
    expect(
      ((built?.message ?? {}) as { allowed_mentions?: unknown })
        .allowed_mentions,
    ).toEqual({ parse: [] });
    expect(built?.users).toEqual(["100000000000000001"]);
    const mentions = await inServer((core) =>
      gameResult.mentions?.(core, { id: resultPostId("g1") } as never),
    );
    expect(mentions).toEqual({ parse: [], users: ["100000000000000001"] });
  });

  it("keeps to six components and the finished row", async () => {
    // Game stats is offered once the season's sheet lines are in; without them the button is left off.
    const bare = await inServer((core) => resultMessage(core, "g1"));
    expect(text(bare?.message)).not.toContain("game-stats");
    await inServer((_, sql) => {
      sql.exec("UPDATE games SET season_ref = 's'");
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('p', 'l', 's', 0, 1)",
      );
    });
    const built = await inServer((core) => resultMessage(core, "g1"));
    const top = ((built?.message ?? {}) as Node).components ?? [];
    expect(components(built?.message).length).toBeLessThanOrEqual(6);
    expect(top.length).toBe(1);
    expect(text(built?.message)).toContain("tm:me:-:my-games");
    expect(text(built?.message)).toContain("tm:me:-:stats");
    expect(finishedRow()).toHaveLength(1);
    expect(text(built?.message)).toContain("tm:game:g1:game-stats");
  });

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

  it("scheduled games have no result post and the scheduled card is untouched", async () => {
    const built = await inServer((core, sql) => {
      sql.exec("UPDATE games SET status = 'scheduled' WHERE id = 'g1'");
      return resultMessage(core, "g1");
    });
    expect(built).toBeNull();
    expect(typeof cardMessage).toBe("function");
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

  it("writes the outcome in words, never a code", async () => {
    const out = text(
      (await inServer((core) => resultMessage(core, "g1")))?.message,
    );
    expect(out).toContain("Won **3–2** OT");
    expect(out).toContain("Goal 5:00");
    expect(out).toContain(jerseyEmoji("7"));
    expect(out).not.toContain(scoreEmoji(7));
    expect(out).not.toMatch(/\b(OTL|SOL)\b/);
  });
});

type Call = { method: string; body: Record<string, unknown> };
const calls: Call[] = [];
const discord = () => {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    if (!String(url).includes("/channels/")) return Response.json({});
    calls.push({
      method: String(init?.method),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    return Response.json({ id: nextId() });
  });
};
const alarm = async () => {
  await inServer((core) => core.storage.setAlarm(Date.now()));
  await runDurableObjectAlarm(workshop());
};
const resultCalls = () =>
  calls.filter((call) => text(call.body).includes("Wolves"));

describe("result post through the alarm", () => {
  it("names the linked players and pings nobody, not on a duplicate alarm, a restart or an MVP edit either", async () => {
    // The object's clock, which the alarm reads.
    const at = await inServer(() => Math.floor(Date.now() / 1000));
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, final_at = ? WHERE id = 'g1'",
        at - 5 * HOUR,
        at - 3 * HOUR,
        at,
      );
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, updated_at) VALUES ('game-sheet:g1:h3:summary', 'game-sheet', 0, 'done', 0)",
      );
    });
    discord();
    await alarm();
    // The league tick plans the sheet fetch; three hours on, the post is due.
    await inServer((_, sql) => {
      sql.exec("UPDATE posts SET publish_at = 0 WHERE id = 'game:g1:result'");
    });
    await alarm();
    const first = resultCalls();
    expect(first.map((call) => call.method)).toEqual(["POST"]);
    // A result is read, not answered: linked players are named, and nobody's phone rings.
    expect(first[0]?.body.allowed_mentions).toEqual({ parse: [] });
    expect(text(first[0]?.body)).toContain("100000000000000001");
    expect(text(first[0]?.body)).not.toContain("100000000000000007");
    calls.length = 0;
    await alarm();
    await evictDurableObject(workshop());
    await alarm();
    expect(resultCalls()).toEqual([]);
    await inServer((_, sql) => {
      setMvp(sql, captain, at, "g1", "cy", null);
      sql.exec("UPDATE posts SET next_attempt = 0");
    });
    await alarm();
    const edits = resultCalls();
    expect(edits.map((call) => call.method)).toEqual(["PATCH"]);
    for (const call of edits)
      expect(call.body.allowed_mentions).toEqual({ parse: [] });
  });

  it("a planned post a league correction retired comes back when the game is final again, once, through duplicate alarms and a restart", async () => {
    const at = await inServer(() => Math.floor(Date.now() / 1000));
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, final_at = ? WHERE id = 'g1'",
        at - 5 * HOUR,
        at - 3 * HOUR,
        at,
      );
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, updated_at) VALUES ('game-sheet:g1:h3:summary', 'game-sheet', 0, 'done', 0)",
      );
    });
    discord();
    await alarm();
    const state = () =>
      inServer((_, sql) =>
        sql
          .exec<{ active: number; message_id: string | null }>(
            "SELECT active, message_id FROM posts WHERE id = 'game:g1:result'",
          )
          .one(),
      );
    expect(await state()).toMatchObject({ active: 1, message_id: null });
    // A correction takes the result back: the post renders nothing and is retired.
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET status = 'scheduled', goals_for = NULL, goals_against = NULL, decided_in = NULL, result = NULL, result_source = NULL WHERE id = 'g1'",
      );
      sql.exec(
        "UPDATE posts SET publish_at = 0, revision = revision + 1 WHERE id = 'game:g1:result'",
      );
    });
    await alarm();
    // An earlier failed attempt leaves the retired post revivable too.
    await inServer((_, sql) =>
      sql.exec("UPDATE posts SET attempts = 2 WHERE id = 'game:g1:result'"),
    );
    expect(await state()).toMatchObject({ active: 0, message_id: null });
    expect(resultCalls()).toEqual([]);
    // The league makes it final again.
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = 3, goals_against = 2, decided_in = 'OT', result = 'W', result_source = 'league' WHERE id = 'g1'",
      );
      planResultPosts(core, at);
      planResultPosts(core, at);
    });
    expect(await state()).toMatchObject({ active: 1, message_id: null });
    await alarm();
    await alarm();
    await evictDurableObject(workshop());
    await alarm();
    expect(resultCalls().map((call) => call.method)).toEqual(["POST"]);
    expect(await state()).toMatchObject({ active: 1 });
  });

  it("posts nothing and pings no one for a game that turned final ten days ago (a deploy, a late channel)", async () => {
    discord();
    const at = await inServer(() => Math.floor(Date.now() / 1000));
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, final_at = ? WHERE id = 'g1'",
        at - 240 * HOUR,
        at - 238 * HOUR,
        at - 238 * HOUR,
      );
    });
    await alarm();
    await alarm();
    expect(resultCalls()).toEqual([]);
    expect(await posts()).toHaveLength(0);
  });

  it("a result entered or imported days after the game is dated at the game's end and posts nothing", async () => {
    discord();
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET status = 'scheduled', goals_for = NULL, goals_against = NULL, decided_in = NULL, result = NULL, result_source = NULL, final_at = NULL, starts_at = ?, ends_at = ? WHERE id = 'g1'",
        NOW - 50 * HOUR,
        NOW - 48 * HOUR,
      );
      enterResult(sql, captain, NOW, {
        gameId: "g1",
        goalsFor: "2",
        goalsAgainst: "1",
      });
      expect(
        sql.exec("SELECT final_at FROM games WHERE id = 'g1'").one().final_at,
      ).toBe(NOW - 48 * HOUR);
    });
    await alarm();
    expect(resultCalls()).toEqual([]);
  });

  it("a result entered just after the game is dated now and the wait counts from it", async () => {
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE games SET status = 'scheduled', goals_for = NULL, goals_against = NULL, decided_in = NULL, result = NULL, result_source = NULL, final_at = NULL WHERE id = 'g1'",
      );
      enterResult(sql, captain, NOW - 2 * HOUR, {
        gameId: "g1",
        goalsFor: "2",
        goalsAgainst: "1",
      });
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, updated_at) VALUES ('game-sheet:g1:h3:summary', 'game-sheet', 0, 'due', 0)",
      );
      planResultPosts(core, NOW);
    });
    expect((await posts())[0]?.publish_at).toBe(
      (NOW - 2 * HOUR + RESULT_WAIT) * 1000,
    );
  });
});

describe("a game that is already final and posted", () => {
  it("edits the original published message once when a withdrawn result returns, even after a day", async () => {
    const message = nextId();
    const newChannel = nextId();
    await inServer((core, sql) => {
      recordVerified(core.storage, [channelId, newChannel]);
      sql.exec("UPDATE teams SET channel_id = ? WHERE id = 't1'", newChannel);
      sql.exec(
        "UPDATE games SET status = 'scheduled', final_at = ? WHERE id = 'g1'",
        NOW - 2 * 86400,
      );
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, revision, published_revision, published_phase, next_attempt, module, subject) VALUES (?, 'game-result', ?, ?, 0, 0, 1, 0, 'final', 0, 'team', 'g1')",
        resultPostId("g1"),
        channelId,
        message,
      );
    });
    const edits: Array<{ path: string; method: string; mentions: unknown }> =
      [];
    outbound.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.includes("/channels/") && init?.body) {
        edits.push({
          path,
          method: String(init.method),
          mentions: JSON.parse(String(init.body)).allowed_mentions,
        });
      }
      return Response.json({ id: message });
    });
    await alarm();
    expect(
      await inServer(
        (_, sql) =>
          sql
            .exec("SELECT active FROM posts WHERE id = ?", resultPostId("g1"))
            .one().active,
      ),
    ).toBe(0);
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = 4 WHERE id = 'g1'",
      ),
    );
    await evictDurableObject(workshop());
    await alarm();
    await alarm();
    expect(edits).toEqual([
      {
        path: expect.stringContaining(
          `/channels/${channelId}/messages/${message}`,
        ),
        method: "PATCH",
        mentions: { parse: [] },
      },
    ]);
    // A permanent Discord error (including deletion) stays retired.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE posts SET active = 0, last_error = 'Announcement was deleted.' WHERE id = ?",
        resultPostId("g1"),
      ),
    );
    await alarm();
    expect(edits).toHaveLength(1);
  });

  it("keeps its final_at and sends no second post when a league re-sync changes it", async () => {
    const at = await inServer(() => Math.floor(Date.now() / 1000));
    const stamped = at - 2 * HOUR;
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, final_at = ? WHERE id = 'g1'",
        at - 5 * HOUR,
        at - 3 * HOUR,
        stamped,
      );
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, revision, published_revision, next_attempt, module, subject) VALUES (?, 'game-result', ?, '555', ?, 0, 0, 0, 0, 'team', 'g1')",
        resultPostId("g1"),
        channelId,
        (at + 7 * 86400) * 1000,
      );
      const before = sql
        .exec("SELECT * FROM games WHERE id = 'g1'")
        .one() as unknown as GameRow;
      sql.exec("UPDATE games SET opponent = 'Wolves II' WHERE id = 'g1'");
      onChanged(sql, "g1", before, at);
      planResultPosts(core, at);
    });
    discord();
    await alarm();
    await alarm();
    const row = await inServer((_, sql) =>
      sql.exec("SELECT final_at FROM games WHERE id = 'g1'").one(),
    );
    expect(row.final_at).toBe(stamped);
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(await posts()).toHaveLength(1);
  });
});

describe("result post timing", () => {
  it("waits up to three hours for the first sheet attempt", async () => {
    await inServer((core, sql) => {
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, updated_at) VALUES ('game-sheet:g1:h3:summary', 'game-sheet', 0, 'due', 0)",
      );
      planResultPosts(core, NOW);
    });
    expect((await posts())[0]?.publish_at).toBe((NOW + RESULT_WAIT) * 1000);
  });

  it("waits for the first sheet attempt of a game with a long id", async () => {
    const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;
    await inServer((core, sql) => {
      sql.exec("UPDATE games SET id = ? WHERE id = 'g1'", long);
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, updated_at) VALUES (?, 'game-sheet', 0, 'due', 0)",
        `game-sheet:${long}:h3:summary`,
      );
      planResultPosts(core, NOW);
    });
    expect((await posts())[0]?.publish_at).toBe((NOW + RESULT_WAIT) * 1000);
  });

  it("a failed first attempt ends the wait", async () => {
    await inServer((core, sql) => {
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, attempts, last_error, updated_at) VALUES ('game-sheet:g1:h3:summary', 'game-sheet', 0, 'due', 1, 'timeout', 0)",
      );
      planResultPosts(core, NOW);
    });
    expect((await posts())[0]?.publish_at).toBe(NOW * 1000);
  });

  it("goes out at once when the first attempt has ended, and once only", async () => {
    await inServer((core, sql) => {
      sql.exec(
        "INSERT INTO league_jobs (id, kind, due_at, state, updated_at) VALUES ('game-sheet:g1:h3:summary', 'game-sheet', 0, 'due', 0)",
      );
      planResultPosts(core, NOW);
      sql.exec("UPDATE league_jobs SET state = 'done'");
      expect(planResultPosts(core, NOW + 60)).toBe(0);
      planResultPosts(core, NOW + 60);
    });
    const rows = await posts();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.publish_at).toBe((NOW + 60) * 1000);
  });

  it("publishes at once when the sheet is never fetched", async () => {
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE games SET provider = NULL, league_ref = NULL, game_ref = NULL",
      );
      planResultPosts(core, NOW);
    });
    expect((await posts())[0]?.publish_at).toBe(NOW * 1000);
  });

  it("plans nothing before the season starts or without a confirmed channel", async () => {
    await inServer((core, sql) => {
      sql.exec("UPDATE games SET season_ref = 's'");
      expect(planResultPosts(core, NOW)).toBe(0);
      sql.exec("UPDATE games SET season_ref = NULL");
      sql.exec("UPDATE teams SET channel_confirmed_at = NULL");
      expect(planResultPosts(core, NOW)).toBe(0);
    });
    expect(await posts()).toHaveLength(0);
  });

  it("plans nothing for a stored team channel that was never verified", async () => {
    await inServer((core, sql) => {
      core.storage.kv.delete("slot-verified");
      expect(planResultPosts(core, NOW)).toBe(0);
      recordVerified(core.storage, [channelId]);
      expect(planResultPosts(core, NOW)).toBe(1);
      expect(sql.exec("SELECT channel_id FROM posts").one().channel_id).toBe(
        channelId,
      );
    });
  });

  it("a sheet or an MVP edits the posted result in place", async () => {
    await inServer((core, sql) => {
      planResultPosts(core, NOW);
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES (?, 'game-card', ?, 0, 0, 0, 'team', 'g1')",
        cardPostId("g1"),
        channelId,
      );
    });
    const before = (await posts())[0]?.revision ?? 0;
    await inServer((_, sql) => {
      setMvp(sql, captain, NOW, "g1", "ann", null);
    });
    expect((await posts())[0]?.revision).toBe(before + 1);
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
