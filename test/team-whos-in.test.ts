import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { answer } from "../src/team/availability";
import { cardMessage, GAME_SQL } from "../src/team/card";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { teamProfileSection } from "../src/team/profile";
import { finalCard } from "../src/team/result";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { gameSettings, saveGameSettings } from "../src/team/settings";
import { benchCount } from "../src/team/waitlist";
import { whoIsIn } from "../src/team/whos-in";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const member = (id: string, name: string, captain = false) => ({
  user: { id, username: name },
  roles: captain ? [teamRole, captainRole] : [teamRole],
  permissions: "0",
});
const captain = member(userId, "Skater", true);
const text = (response: unknown) => JSON.stringify(response);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );
const discordOf = (id: string) =>
  `1000000000000002${String(Number(id.slice(1))).padStart(2, "0")}`;

let people = 0;
let games = 0;

async function seed() {
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('cap', 'Skater')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'cap', ?)",
      userId,
      JSON.stringify([teamRole, captainRole]),
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
    });
  });
}

/** A person on the team with a first choice; not yet answered. */
const person = (kind: "skater" | "goalie" = "skater") =>
  inServer((sql) => {
    const id = `p${++people}`;
    sql.exec(
      "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
      id,
      `Player ${people}`,
      String(people),
    );
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
      discordOf(id),
      id,
      JSON.stringify([teamRole]),
    );
    savePositions(
      sql,
      id,
      kind === "goalie"
        ? { kind, C: null, W: null, D: null, G: 1 }
        : { kind, C: 1, W: null, D: null },
      "self",
      id,
    );
    return id;
  });

/** One answer through the real answer path, so the waitlist hears it. */
const reply = (gameId: string, personId: string, status: "in" | "out") =>
  inServer((sql) =>
    answer(
      sql,
      { personId, rank: () => "player", onTeam: () => true },
      nowSeconds(),
      { gameId, status },
    ),
  );

const game = (provider = false) =>
  inServer((sql) => {
    const id = `g${++games}`;
    const startsAt = nowSeconds() + DAY;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at${provider ? ", provider, league_ref, season_ref, game_ref" : ""})
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', ?, 0, 0${provider ? ", 'khl', 'L1', 'S1', ?" : ""})`,
      id,
      startsAt,
      startsAt + 3600,
      provider ? "final" : "scheduled",
      ...(provider ? [id] : []),
    );
    return id;
  });

const card = (gameId: string) =>
  inServer((sql, core) =>
    text(
      cardMessage(
        core,
        sql.exec(`${GAME_SQL} WHERE games.id = ?`, gameId).one() as never,
        nowSeconds(),
      ),
    ),
  );

const click = (customId: string, who = captain) =>
  interaction({
    member: who,
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId },
  });

describe("who is in", () => {
  it("card counts match benchCount", async () => {
    await seed();
    await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 2 }));
    const g = await game();
    const ids = [await person(), await person(), await person()];
    for (const id of ids) await reply(g, id, "in");
    const bench = await inServer((sql) => benchCount(sql, g));
    const shown = await card(g);
    expect(shown).toContain(
      `Skaters ${bench.skaters.in} of ${bench.skaters.max}`,
    );
    expect(shown).toContain(`Waitlist ${bench.waitlist.skaters}`);
    expect(bench).toMatchObject({
      skaters: { in: 2, max: 2 },
      waitlist: { skaters: 1 },
    });
  });

  it("waitlist rows 1st, 2nd", async () => {
    await seed();
    await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 1 }));
    const g = await game();
    const ids = [await person(), await person(), await person()];
    for (const id of ids) await reply(g, id, "in");
    const who = await inServer((sql) => whoIsIn(sql, g, ""));
    const waiting = who.groups.find((group) => group.key === "waitlist");
    expect(waiting?.rows.map((row) => [row.personId, row.place])).toEqual([
      [ids[1], 1],
      [ids[2], 2],
    ]);
    const shown = await card(g);
    expect(shown).toContain("1st");
    expect(shown).toContain("2nd");
  });

  it("skater and goalie waitlists each count their places from 1", async () => {
    await seed();
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { max_skaters: 1, max_goalies: 1 }),
    );
    const g = await game();
    const skaters = [await person(), await person(), await person()];
    const goalies = [
      await person("goalie"),
      await person("goalie"),
      await person("goalie"),
    ];
    for (const id of [...skaters, ...goalies]) await reply(g, id, "in");
    const who = await inServer((sql) => whoIsIn(sql, g, ""));
    const places = (key: string) =>
      who.groups
        .find((group) => group.key === key)
        ?.rows.map((row) => [row.personId, row.place]);
    expect(places("waitlist")).toEqual([
      [skaters[1], 1],
      [skaters[2], 2],
    ]);
    expect(places("goalieWaitlist")).toEqual([
      [goalies[1], 1],
      [goalies[2], 2],
    ]);
    const shown = await card(g);
    expect(shown).toContain("Goalie waitlist 2");
    expect(shown).toContain("Waitlist 2");
  });

  it("with no goalie in the header leaves out the goalie count", async () => {
    await seed();
    const g = await game();
    await reply(g, await person(), "in");
    const empty = await card(g);
    expect(empty).toContain("No goalie");
    expect(empty).not.toContain("0 goalies");
    const goalie = await person("goalie");
    await reply(g, goalie, "in");
    expect(await card(g)).toContain("1 goalie");
  });

  it("the In reply names the waitlist place: Next one out for 1st, Bag by the door for 2nd, nothing beyond", async () => {
    await seed();
    await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 1 }));
    const g = await game();
    const ids = [];
    for (let n = 0; n < 4; n++) ids.push(await person());
    const press = async (id: string) =>
      text(
        await workshop().handle(
          click(`tm:game:${g}:in`, member(discordOf(id), id)),
        ),
      );
    expect(await press(ids[0] as string)).not.toContain("waitlist");
    const first = await press(ids[1] as string);
    expect(first).toContain("1st on the skater waitlist");
    expect(first).toContain("Next one out, you're in");
    const second = await press(ids[2] as string);
    expect(second).toContain("2nd on the skater waitlist");
    expect(second).toContain("Bag by the door");
    const third = await press(ids[3] as string);
    expect(third).toContain("3rd on the skater waitlist");
    expect(third).not.toContain("Next one out");
    expect(third).not.toContain("Bag by the door");
  });

  it("a profile carries a Player stats button for its player", async () => {
    await seed();
    const id = await person();
    const section = await inServer((_, core) => teamProfileSection(core, id));
    expect(text(section.buttons)).toContain(`tm:me:${id}:stats`);
  });

  it("groups goalies first, names the gap, and gives a sub counts only", async () => {
    await seed();
    const g = await game();
    const skater = await person();
    const maybeGoalie = await person("goalie");
    await reply(g, skater, "in");
    await inServer((sql) =>
      answer(
        sql,
        { personId: maybeGoalie, rank: () => "player", onTeam: () => true },
        nowSeconds(),
        { gameId: g, status: "maybe" },
      ),
    );
    const who = await inServer((sql) => whoIsIn(sql, g, ""));
    expect(who.gap).toEqual({ maybe: maybeGoalie });
    expect(who.groups.map((group) => group.key)).toEqual([
      "C",
      "maybe",
      "none",
    ]);
    const shown = await card(g);
    expect(shown).toContain("No goalie");
    const stranger = await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('sub', 'Sub')");
      return whoIsIn(sql, g, "sub");
    });
    expect(stranger.viewerIsSub).toBe(true);
    expect(stranger.groups).toEqual([]);
    expect(stranger.header.skaters.in).toBe(1);
  });
});

describe("game stats", () => {
  const sheet = async (g: string) => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', 'L1', 'S1', 0, 1)",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', 'L1', 'S1', 'ours', 't', 1)",
      );
      sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, source, sheet_hash, fetched_at, sheet_name, league_team_ref, goalie, goals, assists, pim)
         VALUES ('khl', 'L1', ?, 's1', 'league', 'h', 0, 'Kim Skater', 'ours', 0, 2, 1, 4)`,
        g,
      );
    });
  };

  it("Game stats ephemeral omits PIM for players", async () => {
    await seed();
    const g = await game(true);
    const p = await person();
    await sheet(g);
    const asPlayer = await workshop().handle(
      click(`tm:game:${g}:game-stats`, member(discordOf(p), "Player")),
    );
    expect(asPlayer).toMatchObject({ type: 4, data: { flags: 32832 } });
    expect(text(asPlayer)).toContain("Kim Skater");
    expect(text(asPlayer)).toContain("2 goals");
    expect(text(asPlayer)).not.toContain("penalty minute");
    const asCaptain = text(
      await workshop().handle(click(`tm:game:${g}:game-stats`)),
    );
    expect(asCaptain).toContain("4 penalty minutes");
  });

  /** A sheet with a linked line for each person: their goals and penalty minutes. */
  const linked = async (g: string, lines: [string, number, number][]) => {
    await sheet(g);
    await inServer((sql) => {
      for (const [id, goals, pim] of lines) {
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, source, sheet_hash, fetched_at, sheet_name, league_team_ref, goalie, goals, assists, pim)
           VALUES ('khl', 'L1', ?, ?, 'league', 'h', 0, ?, 'ours', 0, ?, 0, ?)`,
          g,
          `r-${id}`,
          `Sheet ${id}`,
          goals,
          pim,
        );
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', ?, 't', 1)",
          id,
          `r-${id}`,
        );
      }
    });
  };

  it("Game stats shows a player their own penalty minutes, Captains everyone's, nobody else any", async () => {
    await seed();
    const g = await game(true);
    const [a, b] = [await person(), await person()];
    await linked(g, [
      [a, 1, 3],
      [b, 1, 5],
    ]);
    const view = async (who: ReturnType<typeof member>) =>
      text(await workshop().handle(click(`tm:game:${g}:game-stats`, who)));
    const asA = await view(member(discordOf(a), "A"));
    expect(asA).toContain("3 penalty minutes");
    expect(asA).not.toContain("5 penalty minutes");
    const asCaptain = await view(captain);
    expect(asCaptain).toContain("3 penalty minutes");
    expect(asCaptain).toContain("5 penalty minutes");
    const asStranger = await view({
      user: { id: "100000000000000999", username: "Nobody" },
      roles: [],
      permissions: "0",
    });
    expect(asStranger).not.toContain("penalty minute");
    expect(asStranger).toContain("Not on");
  });

  it("Player stats hides penalty minutes and reliability from a teammate", async () => {
    await seed();
    const g = await game(true);
    const [a, b] = [await person(), await person()];
    await linked(g, [
      [a, 1, 3],
      [b, 2, 5],
    ]);
    const asTeammate = text(
      await workshop().handle(
        click(`tm:me:${b}:stats`, member(discordOf(a), "A")),
      ),
    );
    expect(asTeammate).toContain("2 goals");
    expect(asTeammate).not.toContain("penalty minute");
    expect(asTeammate).not.toContain("Answered");
    const asCaptain = text(await workshop().handle(click(`tm:me:${b}:stats`)));
    expect(asCaptain).toContain("5 penalty minutes");
    expect(asCaptain).toContain("Answered");
    // The same through the Game stats select, which replaces the message.
    const picked = await workshop().handle(
      interaction({
        member: member(discordOf(a), "A"),
        channel_id: channelId,
        type: 3,
        message: { id: "100000000000000050", flags: 64 },
        data: { custom_id: "tm:me:-:stats", values: [b] },
      }),
    );
    expect(picked).toMatchObject({ type: 7 });
    expect(text(picked)).toContain("2 goals");
    expect(text(picked)).not.toContain("penalty minute");
    expect(text(picked)).not.toContain("Answered");
  });

  it("the finished card offers Game stats only when the game has sheet lines", async () => {
    await seed();
    const g = await game(true);
    const withoutSheet = await inServer((sql, core) =>
      text(
        finalCard(
          core,
          sql.exec(`${GAME_SQL} WHERE games.id = ?`, g).one() as never,
        ),
      ),
    );
    expect(withoutSheet).not.toContain("game-stats");
    expect(withoutSheet).toContain("my-games");
    await sheet(g);
    const withSheet = await inServer((sql, core) =>
      text(
        finalCard(
          core,
          sql.exec(`${GAME_SQL} WHERE games.id = ?`, g).one() as never,
        ),
      ),
    );
    expect(withSheet).toContain(`tm:game:${g}:game-stats`);
  });

  it("My stats is private and refuses a stranger", async () => {
    await seed();
    const mine = await workshop().handle(click("tm:me:-:stats"));
    expect(mine).toMatchObject({ type: 4, data: { flags: 32832 } });
    expect(text(mine)).toContain("My stats");
    const stranger = await workshop().handle(
      click("tm:me:-:stats", {
        user: { id: "100000000000000999", username: "Nobody" },
        roles: [],
        permissions: "0",
      }),
    );
    expect(text(stranger)).toContain("Not on a team");
  });
});

describe("max skaters conversion", () => {
  const migration = TEAM_SCHEMA_MIGRATIONS.find(
    (m) => m.name === "team-0024-max-skaters",
  );

  it("conversion keeps teams without maximum untouched", async () => {
    expect(migration).toBeDefined();
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
      sql.exec("INSERT INTO teams (id, name) VALUES ('t3', 'Green Team')");
      sql.exec("INSERT INTO teams (id, name) VALUES ('t4', 'Gold Team')");
      sql.exec(
        "INSERT INTO team_game_settings (team_id, max_dressed, goalies) VALUES ('t1', 16, 1)",
      );
      sql.exec(
        "INSERT INTO team_game_settings (team_id, max_dressed, goalies, max_skaters) VALUES ('t3', 12, 2, 9)",
      );
      sql.exec(
        "INSERT INTO team_game_settings (team_id, max_dressed, goalies) VALUES ('t4', 1, 1)",
      );
      sql.exec("INSERT INTO team_game_settings (team_id) VALUES ('t2')");
      migration?.run(sql);
      const skaters = (id: string) => gameSettings(sql, id).max_skaters;
      expect(skaters("t1")).toBe(15);
      expect(skaters("t3")).toBe(9);
      expect(skaters("t4")).toBe(1);
      expect(skaters("t2")).toBeNull();
      expect(gameSettings(sql, "t2").max_goalies).toBeNull();
    });
  });

  it("a team with its own goalies converts the server maximum with them", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t5', 'Own Goalies')");
      sql.exec("INSERT INTO teams (id, name) VALUES ('t6', 'Server Goalies')");
      sql.exec("DELETE FROM team_game_settings WHERE team_id = '*'");
      sql.exec(
        "INSERT INTO team_game_settings (team_id, max_dressed, goalies) VALUES ('*', 16, 1)",
      );
      sql.exec(
        "INSERT INTO team_game_settings (team_id, goalies) VALUES ('t5', 2)",
      );
      sql.exec("INSERT INTO team_game_settings (team_id) VALUES ('t6')");
      migration?.run(sql);
      expect(gameSettings(sql, "t5").max_skaters).toBe(14);
      expect(gameSettings(sql, "t6").max_skaters).toBe(15);
    });
  });
});
