import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { webUrl } from "../src/discord-layout";
import { answer, requestReconfirm } from "../src/team/availability";
import { cardMessage, GAME_SQL } from "../src/team/card";
import { applyDisciplineAction } from "../src/team/discipline";
import { dutiesOf, saveDutiesOn, setDuty } from "../src/team/duties";
import { confirmation } from "../src/team/game-discord";
import type { Who } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { savePositions } from "../src/team/positions";
import { teamProfileSection } from "../src/team/profile";
import { finalCard } from "../src/team/result";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { gameSettings, saveGameSettings } from "../src/team/settings";
import { currentSeason, leaders } from "../src/team/stats";
import { benchCount } from "../src/team/waitlist";
import { whoIsIn } from "../src/team/whos-in";
import { whosInLines } from "../src/team/whos-in-discord";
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
// A fixed instant (2030-01-01 12:00 UTC), so nothing here reads the clock.
const NOW = 1_893_499_200;
const nowSeconds = () => NOW;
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
  it("a person who holds two duties is listed with both, in duty order", async () => {
    await seed();
    const g = await game();
    const p = await person();
    await reply(g, p, "in");
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["beer", "pucks"], 0);
      for (const duty of ["pucks", "beer"])
        sql.exec(
          "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, ?, ?, 'rotation', 0)",
          g,
          duty,
          p,
        );
    });
    const rows = await inServer((sql) =>
      whoIsIn(sql, g, "cap").groups.flatMap((x) => x.rows),
    );
    expect(rows.find((r) => r.personId === p)?.duties).toEqual([
      "beer",
      "pucks",
    ]);
    expect(await inServer((sql) => dutiesOf(sql, g, p))).toEqual([
      "beer",
      "pucks",
    ]);
  });

  it("a late row says how late, in words, and only while it is late", async () => {
    await seed();
    const g = await game();
    const p = await person();
    await reply(g, p, "in");
    const set = (late: boolean, lateMinutes?: number) =>
      inServer((sql) => {
        answer(
          sql,
          { personId: p, rank: () => "player", onTeam: () => true },
          NOW,
          { gameId: g, status: "in", late, lateMinutes, source: "card" },
        );
        const who = whoIsIn(sql, g, "cap");
        const row = who.groups
          .flatMap((x) => x.rows)
          .find((r) => r.personId === p);
        return {
          row,
          lines: whosInLines(who, (id) => id).join("\n"),
        };
      });
    const late = await set(true, 30);
    expect(late.row).toMatchObject({ late: true, lateMinutes: 30 });
    expect(late.lines).toContain("30 minutes or more late");
    const on = await set(false);
    expect(on.row?.late).toBe(false);
    expect(on.row?.lateMinutes).toBeUndefined();
    expect(on.lines).not.toContain("late");
  });

  it("a suspended In is listed Out, so the groups sum to the header", async () => {
    await seed();
    const g = await game();
    // A suspension from today covers games on later dates.
    await inServer((sql) =>
      sql.exec("UPDATE games SET local_date = '2030-01-02' WHERE id = ?", g),
    );
    const ids = [await person(), await person(), await person()];
    for (const id of ids) await reply(g, id, "in");
    await inServer((sql) =>
      applyDisciplineAction(
        {
          sql,
          who: {
            access: { manager: true },
            actorId: "m",
            rank: () => null,
          } as Who,
          personId: undefined,
          now: nowSeconds(),
          zone: "America/Los_Angeles",
        },
        { action: "susp-add", teamId: "t1", personId: ids[0], games: 2 },
      ),
    );
    const who = await inServer((sql) => whoIsIn(sql, g, ""));
    const inGroups = who.groups
      .filter((group) => group.key !== "out" && group.key !== "none")
      .flatMap((group) => group.rows);
    expect(inGroups.length).toBe(who.header.skaters.in + who.header.goalies);
    expect(inGroups.map((row) => row.personId)).not.toContain(ids[0]);
    expect(
      who.groups
        .find((group) => group.key === "out")
        ?.rows.map((row) => row.personId),
    ).toContain(ids[0]);
  });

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

  it("confirms a seat or the current waitlist place when a player answers In", async () => {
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
    const seated = await press(ids[0] as string);
    expect(seated).toContain("You're in");
    expect(seated).not.toContain("Waitlist");
    for (const [index, place] of ["first", "second", "third"].entries()) {
      const receipt = await press(ids[index + 1] as string);
      expect(receipt).toContain(`You are ${place} on the waitlist`);
      expect(receipt).not.toContain("You're in");
      expect(receipt).toContain(`tm:game:${g}:out`);
    }
  });

  it("a reconfirming In keeps its group and place, and the groups sum to the header", async () => {
    await seed();
    await inServer((sql) => saveGameSettings(sql, "t1", { max_skaters: 1 }));
    const g = await game();
    expect(await card(g)).toContain("No answers yet");
    const ids = [await person(), await person(), await person()];
    for (const id of ids) await reply(g, id, "in");
    await inServer((sql) => requestReconfirm(sql, g));
    const who = await inServer((sql) => whoIsIn(sql, g, ""));
    const rows = (key: string) =>
      who.groups.find((group) => group.key === key)?.rows ?? [];
    expect(rows("C").map((r) => [r.personId, r.reconfirm])).toEqual([
      [ids[0], true],
    ]);
    expect(rows("waitlist").map((r) => [r.personId, r.place])).toEqual([
      [ids[1], 1],
      [ids[2], 2],
    ]);
    expect(rows("none").some((r) => ids.includes(r.personId))).toBe(false);
    const listed = ["C", "waitlist"].flatMap((key) => rows(key)).length;
    const bench = await inServer((sql) => benchCount(sql, g));
    expect(listed).toBe(
      bench.skaters.in + bench.waitlist.skaters + bench.goalies.in,
    );
    const shown = await card(g);
    expect(shown).not.toContain("No answers yet");
    expect(shown).toContain("Skaters 1 of 1");
    expect(shown).toContain("Waitlist 2");
  });

  it("a sub who accepted a goalie ask is listed with the goalies", async () => {
    await seed();
    const g = await game();
    const sub = await person();
    await reply(g, sub, "in");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at) VALUES ('ga', ?, 'goalie', NULL, 'order', 'filled', 'cap', ?)",
        g,
        NOW,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, answered_at) VALUES ('ga', ?, 1, 'accepted', ?)",
        sub,
        NOW,
      );
      sql.exec(
        "UPDATE availability SET guest = 1 WHERE game_id = ? AND person_id = ?",
        g,
        sub,
      );
    });
    const who = await inServer((sql) => whoIsIn(sql, g, ""));
    expect(who.header.goalies).toBe(1);
    expect(
      who.groups.find((group) => group.key === "goalies")?.rows[0]?.personId,
    ).toBe(sub);
    expect(who.groups.some((group) => group.key === "C")).toBe(false);
  });

  it("the Maybe goalie's name is escaped", async () => {
    await seed();
    const g = await game();
    const maybeGoalie = await person("goalie");
    await inServer((sql) => {
      sql.exec(
        "UPDATE people SET name = 'Gus *the* wall' WHERE id = ?",
        maybeGoalie,
      );
      answer(
        sql,
        { personId: maybeGoalie, rank: () => "player", onTeam: () => true },
        nowSeconds(),
        { gameId: g, status: "maybe" },
      );
    });
    const shown = await card(g);
    expect(shown).toContain("Gus \\\\*the\\\\* wall is a maybe");
    expect(shown).not.toContain("Gus *the* wall is a maybe");
  });

  it("a goalie past the last goalie spot is told their place on the waitlist", async () => {
    await seed();
    await inServer((sql) => saveGameSettings(sql, "t1", { max_goalies: 1 }));
    const g = await game();
    const goalies = [await person("goalie"), await person("goalie")];
    const press = async (id: string) =>
      text(
        await workshop().handle(
          click(`tm:game:${g}:in`, member(discordOf(id), id)),
        ),
      );
    await press(goalies[0] as string);
    expect(await press(goalies[1] as string)).toContain(
      "You are first on the waitlist",
    );
  });

  it("a profile carries My stats on its own card and Player stats on another's", async () => {
    await seed();
    const id = await person();
    const other = await person();
    const own = await inServer((_, core) => teamProfileSection(core, id, id));
    expect(text(own.buttons)).toContain("tm:me:-:stats");
    expect(text(own.buttons)).not.toContain("Player stats");
    const seen = await inServer((_, core) =>
      teamProfileSection(core, id, other),
    );
    expect(text(seen.buttons)).toContain(`tm:me:${id}:stats`);
    expect(text(seen.buttons)).toContain("Player stats");
    expect(text(seen.buttons)).not.toContain("My stats");
  });

  it("the /profile card the member opens carries My stats and never Player stats", async () => {
    await seed();
    const shown = text(
      await workshop().handle(
        interaction({
          member: captain,
          channel_id: channelId,
          type: 2,
          data: { name: "profile" },
        }),
      ),
    );
    expect(shown).toContain("tm:me:-:stats");
    expect(shown).toContain("My stats");
    expect(shown).not.toContain("Player stats");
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
    expect(who.gap).toEqual({
      maybe: maybeGoalie,
      maybeName: `Player ${maybeGoalie.slice(1)}`,
    });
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
    expect(stranger.gap).toEqual({ maybe: null, maybeName: null });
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

  it("Leaders shows the Player app's leaders, privately, and the same again on a duplicate delivery", async () => {
    await seed();
    const empty = text(await workshop().handle(click("tm:me:-:leaders")));
    expect(empty).toContain("No stats yet");
    expect(empty).toContain("tm:me:-:stats");
    const g = await game(true);
    const [a, b] = [await person(), await person()];
    await linked(g, [
      [a, 1, 3],
      [b, 4, 5],
    ]);
    const expected = await inServer((sql) =>
      leaders(sql, "t1", currentSeason(sql, "t1")),
    );
    const first = await workshop().handle(click("tm:me:-:leaders"));
    const shown = text(first);
    expect(first).toMatchObject({ data: { flags: expect.any(Number) } });
    expect(shown).toContain("Skaters");
    for (const line of expected.points)
      expect(shown).toContain(`${line.name} · 1 game`);
    expect(expected.points[0]?.goals).toBe(4);
    expect(shown.indexOf(expected.points[0]?.name ?? "")).toBeLessThan(
      shown.indexOf(expected.points[1]?.name ?? ""),
    );
    expect(text(await workshop().handle(click("tm:me:-:leaders")))).toBe(shown);
    const stranger = text(
      await workshop().handle(
        click("tm:me:-:leaders", {
          user: { id: "100000000000000999", username: "Nobody" },
          roles: [],
          permissions: "0",
        }),
      ),
    );
    expect(stranger).toContain("Not on");
  });

  it("Leaders on many teams shows one at a time, within Discord's limits, and a pick replaces the message", async () => {
    await seed();
    await inServer((sql) => {
      for (let n = 0; n < 40; n++) {
        const name = `Team ${"x".repeat(80)} ${n}`;
        sql.exec(
          "INSERT INTO teams (id, name) VALUES (?, ?)",
          `many${n}`,
          name,
        );
        sql.exec(
          "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
          `many${n}`,
          `3000000000000${String(n).padStart(5, "0")}`,
        );
      }
    });
    const everywhere = {
      ...captain,
      roles: [
        ...captain.roles,
        ...Array.from(
          { length: 40 },
          (_, n) => `3000000000000${String(n).padStart(5, "0")}`,
        ),
      ],
    };
    const shown = await workshop().handle(click("tm:me:-:leaders", everywhere));
    const body = JSON.stringify(shown);
    const content = [...body.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)]
      .map((m) => m[1] ?? "")
      .join("");
    expect(content.length).toBeLessThan(4000);
    const select = JSON.parse(body).data.components[0].components.find(
      (c: { type: number }) => c.type === 1,
    ).components[0];
    expect(select.options.length).toBeLessThanOrEqual(25);
    const picked = await workshop().handle(
      interaction({
        member: everywhere,
        channel_id: channelId,
        type: 3,
        message: { id: "100000000000000051", flags: 64 },
        data: { custom_id: "tm:me:-:leaders", values: ["many3"] },
      }),
    );
    expect(picked).toMatchObject({ type: 7 });
    expect(text(picked)).toContain(" 3");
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

  it("Game stats and the private answer carry Open Sharpen to the game page; the public cards do not", async () => {
    await seed();
    const g = await game(true);
    const p = await person();
    await sheet(g);
    const url = webUrl(`/apps/player/games/${g}`, guildId);
    expect(url).toMatch(
      new RegExp(`/apps/player/games/${g}\\?guild=${guildId}&sig=`),
    );
    const stats = JSON.stringify(
      await workshop().handle(
        click(`tm:game:${g}:game-stats`, member(discordOf(p), "Player")),
      ),
    );
    expect(stats).toContain(JSON.stringify(url).slice(1, -1));
    expect(stats).toContain('"label":"Open Sharpen"');
    expect(stats).toContain("tm:me:-:my-games");
    const open = await game(false);
    const answered = JSON.stringify(
      await workshop().handle(click(`tm:game:${open}:in`, captain)),
    );
    expect(answered).toContain(
      JSON.stringify(webUrl(`/apps/player/games/${open}`, guildId)).slice(
        1,
        -1,
      ),
    );
    expect(answered).toContain('"label":"Open Sharpen"');
    expect(answered).toContain(`tm:game:${open}:out`);
    const cards = await inServer((sql, core) => [
      text(
        cardMessage(
          core,
          sql.exec(`${GAME_SQL} WHERE games.id = ?`, open).one() as never,
          NOW,
        ),
      ),
      text(
        finalCard(
          core,
          sql.exec(`${GAME_SQL} WHERE games.id = ?`, g).one() as never,
        ),
      ),
    ]);
    for (const card of cards) expect(card).not.toContain("apps/player");
  });

  it("the private answer never has a row over five buttons and loses no control", async () => {
    await seed();
    const first = await game();
    const second = await game();
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks", "water"], NOW);
      for (const gameId of [first, second])
        answer(
          sql,
          { personId: "cap", rank: () => "captain", onTeam: () => true },
          nowSeconds(),
          { gameId, status: "in" },
        );
      for (const duty of ["pucks", "water"] as const)
        setDuty(
          sql,
          { personId: "cap", rank: () => "captain" },
          second,
          duty,
          "cap",
          nowSeconds(),
        );
    });
    const response = await workshop().handle(click(`tm:game:${second}:in`));
    const rows: { type: number; components?: { custom_id?: string }[] }[] = [];
    const walk = (node: unknown) => {
      const part = node as { type?: number; components?: unknown[] };
      if (part.type === 1) rows.push(part as never);
      part.components?.forEach(walk);
    };
    walk((response as unknown as { data: unknown }).data);
    for (const row of rows)
      expect(row.components?.length).toBeLessThanOrEqual(5);
    const ids = rows.flatMap(
      (r) => r.components?.map((c) => c.custom_id) ?? [],
    );
    expect(ids).toEqual(
      expect.arrayContaining([
        `tm:game:${second}:note`,
        `tm:game:${second}:out`,
        `tm:game:${first}:out-other`,
        `tm:game:${second}:manage`,
      ]),
    );
    expect(ids.filter((id) => id?.includes(":cant-do-it:"))).toHaveLength(2);
  });

  it("the private answer has no Open Sharpen link without a server id", async () => {
    await seed();
    const g = await game();
    const answered = await inServer((sql) =>
      JSON.stringify(
        confirmation(
          sql,
          sql.exec(`${GAME_SQL} WHERE games.id = ?`, g).one() as never,
          "cap",
          "in",
          NOW,
          () => "captain",
          true,
          undefined,
        ),
      ),
    );
    expect(answered).toContain(`tm:game:${g}:out`);
    expect(answered).not.toContain("Open Sharpen");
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

describe("private training from My stats", () => {
  it("shows only the viewer's reviews, newest first, and keeps public clicks private", async () => {
    await seed();
    const other = await person();
    const older = await game();
    const newer = await game();
    expect(text(await workshop().handle(click("tm:me:-:stats")))).not.toContain(
      "My training",
    );
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_hone(team_id, plus_enabled,plus_granted) VALUES ('t1',1,1)",
      );
      sql.exec(
        "UPDATE games SET starts_at = CASE WHEN id=? THEN 200 ELSE 100 END, status='final'",
        newer,
      );
      for (const [gameId, id, focus] of [
        [older, "cap", "Old cue"],
        [newer, "cap", "Latest cue"],
        [newer, other, "Private cue"],
      ] as const) {
        sql.exec(
          "INSERT INTO game_film(game_id,person_id,report) VALUES (?,?,?)",
          gameId,
          id,
          JSON.stringify({
            number: 12,
            role: "skater",
            seconds: 130,
            shifts: 3,
            longest: 50,
            goalsFor: 1,
            goalsAgainst: 0,
            partners: [],
            url: "",
            focus,
          }),
        );
      }
    });
    expect(text(await workshop().handle(click("tm:me:-:stats")))).toContain(
      "My training",
    );
    expect(
      text(await workshop().handle(click(`tm:me:${other}:stats`))),
    ).not.toContain("My training");
    const latest = await workshop().handle({
      ...click("tm:me:-:film"),
      message: { id: "100000000000000050", flags: 0 },
    });
    expect(latest).toMatchObject({ type: 4, data: { flags: 32832 } });
    expect(text(latest)).toContain("Latest cue");
    expect(text(latest)).not.toContain("Private cue");
    expect(text(latest)).toContain("tm:me:t1:film:1");
    const previous = await workshop().handle(click("tm:me:t1:film:1"));
    expect(previous).toMatchObject({ type: 7 });
    expect(text(previous)).toContain("Old cue");
    expect(text(previous)).not.toContain("Latest cue");
  });

  it("checks the selected team and both Hone switches again on stale controls", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id,name) VALUES ('t2','Other team')");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t1',1,1),('t2',1,1)",
      );
    });
    const open = async (id: string) =>
      text(await workshop().handle(click(`tm:me:${id}:film`)));
    expect(await open("t1")).toContain("No reviews yet");
    expect(await open("t2")).toContain("Training unavailable");
    await inServer((sql) => {
      sql.exec("UPDATE team_hone SET enabled=0 WHERE team_id='t1'");
    });
    expect(await open("t1")).toContain("Training unavailable");
    await inServer((sql) => {
      sql.exec("UPDATE team_hone SET enabled=1");
      sql.exec("INSERT OR REPLACE INTO server_hone(id,enabled) VALUES (1,0)");
    });
    expect(await open("t1")).toContain("Training unavailable");
  });
});
