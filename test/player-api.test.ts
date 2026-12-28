import { runInDurableObject, SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityMember,
  activitySession,
  endSession,
  readSession,
} from "../src/accounts/session";
import { NO_SHOW } from "../src/copy";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import type { Agenda, Snapshot } from "../src/mobile/model";
import { defaults, refreshOptions } from "../src/mobile/planner";
import type { PlayerCtx } from "../src/player/games";
import { playerRead } from "../src/player/home";
import type {
  PlayerGame,
  PlayerGames,
  PlayerHome,
  PlayerIce,
  PlayerMe,
  PlayerProfile,
  PlayerSchedule,
} from "../src/player/views";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE, VANCOUVER } from "../src/stick-puck/packs";
import { saveSpSettings } from "../src/stick-puck/settings";
import { localDate, mondayOf } from "../src/stick-puck/time";
import { type Session, sessionKey } from "../src/stick-puck/types";
import { type CardGame, GAME_SQL } from "../src/team/card";
import { saveDutiesOn } from "../src/team/duties";
import { answerRowView } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import { clashWith } from "../src/team/my-games";
import { setPhone } from "../src/team/phone";
import { saveTeamKind } from "../src/team/positions";
import { effectiveRank } from "../src/team/ranks";
import { whoIsIn } from "../src/team/whos-in";
import {
  admin,
  guildId,
  teamsOff,
  userId,
  verifyStored,
  workshop,
} from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { arenaWeek, dropInWeek, seattleStatuses } from "./stick-puck-fixtures";
import { swapModule, useTeamModule } from "./team-stub";

const ZONE = "America/Los_Angeles";
const PLAYER_ROLE = "100000000000000031";
const OTHER_ROLE = "100000000000000032";
const CAPTAIN_ROLE = "100000000000000033";
const MATE = "100000000000000041";
const MY_PHONE = "2065550142";
const MATE_PHONE = "2065550187";

let restoreTeam = () => {};
let restoreIce = () => {};
beforeAll(() => {
  restoreTeam = useTeamModule(teamModule);
  restoreIce = swapModule(stickPuckModule);
});
afterAll(() => {
  restoreIce();
  restoreTeam();
});

/** Epoch seconds of a wall-clock time in Los Angeles. */
const la = (date: string, time: string) =>
  Math.floor(
    Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(ZONE)
      .epochMilliseconds / 1000,
  );

type Sql = SqlStorage;
const inServer = <T>(run: (sql: Sql, core: Core) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

let games = 0;
const addGame = (
  startsAt: number,
  teamId = "t1",
  extra: { id?: string; status?: string; goals?: [number, number] } = {},
) =>
  inServer((sql) => {
    const id = extra.id ?? `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '2030-01-01', '12:00', 'Wolves', 'manual', ?, ?, ?, 0, 0)`,
      id,
      teamId,
      startsAt,
      startsAt + 3600,
      ZONE,
      extra.status ?? "scheduled",
      extra.goals?.[0] ?? null,
      extra.goals?.[1] ?? null,
    );
    return id;
  });

const seed = () =>
  inServer((sql, core) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Purple Team')");
    for (const [team, role] of [
      ["t1", PLAYER_ROLE],
      ["t2", OTHER_ROLE],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [id, name, discord, roles] of [
      ["me", "Skater", userId, [PLAYER_ROLE, OTHER_ROLE]],
      ["mate", "Mate", MATE, [PLAYER_ROLE]],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
    sql.exec("INSERT INTO people (id, name) VALUES ('ghost', 'Ghost')");
    for (const [person, phone] of [
      ["me", MY_PHONE],
      ["mate", MATE_PHONE],
    ])
      sql.exec(
        "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, ?, 'test', 0)",
        person,
        phone,
      );
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", {
      timeZone: ZONE,
      captainRoleId: CAPTAIN_ROLE,
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });

/** A read as the person with this Discord id would get it, with the clock at `now`. */
const read = (
  view: Parameters<typeof playerRead>[1],
  now: number,
  who: {
    id: string;
    person?: string;
    sharpeningOn?: boolean;
    teamOn?: boolean;
    iceOn?: boolean;
    guildId?: string;
    ranks?: Record<string, "captain" | "alternate" | "player">;
  } = {
    id: userId,
    person: "me",
    ranks: { t1: "player", t2: "player" },
  },
  params: Record<string, string | undefined> = {},
) =>
  inServer((sql, core) => {
    const ctx: PlayerCtx = {
      core,
      sql,
      actorId: who.id,
      actorName: "Skater",
      personId: who.person,
      sharpeningOn: who.sharpeningOn,
      teamOn: who.teamOn,
      iceOn: who.iceOn,
      guildId: who.guildId,
      rank: (team) => who.ranks?.[team] ?? null,
      now,
      zone: ZONE,
    };
    return playerRead(ctx, view, params);
  });
const home = async (now: number, who?: Parameters<typeof read>[2]) =>
  (await read("home", now, who)) as PlayerHome;

describe("Player API reads", () => {
  it("hero states at 5:59 AM vs 6:00 AM LA", async () => {
    await seed();
    await addGame(la("2026-12-19", "19:00"));
    expect((await home(la("2026-12-19", "05:59"))).hero?.stage).toBe("week");
    expect((await home(la("2026-12-19", "06:00"))).hero?.stage).toBe("day");
    expect((await home(la("2026-12-12", "06:00"))).hero?.stage).toBe("week");
    expect((await home(la("2026-12-10", "20:00"))).hero?.stage).toBe("far");
    expect((await home(la("2026-12-19", "19:30"))).hero?.stage).toBe("started");
  });

  it("final hero ends noon next day", async () => {
    await seed();
    await addGame(la("2026-12-19", "19:00"), "t1", {
      status: "final",
      goals: [5, 3],
    });
    const at = async (time: string, date = "2026-12-20") =>
      (await home(la(date, time))).hero;
    const hero = await at("11:59");
    expect(hero?.stage).toBe("final");
    expect(hero?.until).toBe(la("2026-12-20", "12:00"));
    expect(await at("12:00")).toBeNull();
  });

  it("player on two teams sees soonest hero", async () => {
    await seed();
    await addGame(la("2026-12-22", "19:00"), "t1");
    const sooner = await addGame(la("2026-12-21", "19:00"), "t2");
    const hero = (await home(la("2026-12-15", "09:00"))).hero;
    expect(hero?.game.id).toBe(sooner);
    expect(hero?.game.teamId).toBe("t2");
  });

  it("breaks equal game-day starts with my confirmed seat, keeping the other team reachable", async () => {
    await seed();
    const start = la("2026-12-19", "19:00");
    const first = await addGame(start, "t1", { id: "a-game" });
    const second = await addGame(start, "t2", { id: "z-game" });
    const day = start - 38 * 60;
    expect((await home(day)).hero?.game.id).toBe(first);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'web', 'me', 0, 0)",
        second,
      );
    });
    const view = await home(day);
    expect(view.hero?.game.id).toBe(second);
    expect(view.stream).toContainEqual(
      expect.objectContaining({
        kind: "unanswered",
        game: expect.objectContaining({ id: first }),
      }),
    );
    expect((await home(start)).hero?.game.id).toBe(second);
    expect((await home(day - 86400)).hero?.game.id).toBe(first);
    for (const [reconfirm, wait] of [
      [1, null],
      [0, 1],
    ] as const) {
      await inServer((sql) => {
        sql.exec(
          "UPDATE availability SET reconfirm = ?, wait_seq = ? WHERE game_id = ?",
          reconfirm,
          wait,
          second,
        );
      });
      expect((await home(day)).hero?.game.id).toBe(first);
    }
    await inServer((sql) => {
      sql.exec(
        "UPDATE availability SET wait_seq = NULL WHERE game_id = ?",
        second,
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'web', 'me', 0, 0)",
        first,
      );
    });
    expect((await home(day)).hero?.game.id).toBe(first);
    await inServer((sql) => {
      sql.exec("DELETE FROM availability WHERE game_id = ?", first);
      sql.exec(
        "UPDATE games SET starts_at = starts_at + 1 WHERE id = ?",
        second,
      );
    });
    expect((await home(day)).hero?.game.id).toBe(first);
  });

  it("prefers an accepted sub seat to an unanswered simultaneous game without granting membership", async () => {
    await seed();
    const start = la("2026-12-19", "19:00");
    const first = await addGame(start, "t1", { id: "a-game" });
    const seat = await addGame(start, "t2", { id: "z-game" });
    const viewer = {
      id: userId,
      person: "me",
      ranks: { t1: "player" },
    } as const;
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('seat', ?, 'goalie', 'all', 'filled', 'mate', 0)",
        seat,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at) VALUES ('seat', 'me', 0, 'accepted', 0)",
      );
    });
    const view = await home(start - 38 * 60, viewer);
    expect(view.hero?.game).toMatchObject({
      id: seat,
      guest: { state: "accepted" },
    });
    expect(view.hero?.announcements ?? []).toEqual([]);
    expect(view.hero?.events ?? []).toEqual([]);
    expect(view.teams.map((team) => team.id)).toEqual(["t1"]);
    expect(view.stream).toContainEqual(
      expect.objectContaining({
        kind: "unanswered",
        game: expect.objectContaining({ id: first }),
      }),
    );
    expect((await home(start, viewer)).hero?.game.id).toBe(seat);
  });

  it("member on no team", async () => {
    await seed();
    await addGame(la("2026-12-21", "19:00"), "t1");
    const view = await home(la("2026-12-15", "09:00"), {
      id: MATE,
      person: "ghost",
    });
    expect(view.hero).toBeNull();
    expect(view.stream).toEqual([]);
    expect(view.lastGame).toBeNull();
    expect(view.teams).toEqual([]);
    const me = await read("me", la("2026-12-15", "09:00"), {
      id: "100000000000000099",
    });
    expect(me).toMatchObject({ personId: null, teams: [] });
  });

  it("a Captain's payload equals a player's except one top-level gameDay", async () => {
    await seed();
    const upcoming = await addGame(la("2026-12-21", "19:00"), "t1");
    await addGame(la("2026-12-18", "19:00"), "t1", {
      status: "final",
      goals: [2, 1],
    });
    const now = la("2026-12-15", "09:00");
    const asPlayer = {
      id: userId,
      person: "me",
      ranks: { t1: "player", t2: "player" },
    } as const;
    for (const rank of ["captain", "alternate"] as const) {
      const asLead = {
        id: userId,
        person: "me",
        ranks: { t1: rank, t2: "player" },
      } as const;
      for (const [view, params] of [
        ["home", {}],
        ["games", { segment: "upcoming" }],
        ["games", { segment: "results" }],
        ["games", { segment: "leaders" }],
        ["game", { id: upcoming }],
        ["person", { id: "mate" }],
        ["me", {}],
        ["schedule", { from: "2026-12-14", to: "2026-12-27" }],
      ] as const) {
        const a = (await read(view, now, asPlayer, params)) as Record<
          string,
          unknown
        >;
        const b = (await read(view, now, asLead, params)) as Record<
          string,
          unknown
        >;
        expect(a, view).not.toBeNull();
        expect(a.gameDay, view).toBeUndefined();
        expect(b.gameDay, view).toBe(true);
        const { gameDay: _, ...rest } = b;
        // My own role on a team is mine to read on `me`; nothing else differs.
        if (view === "me")
          for (const team of (rest as unknown as PlayerMe).teams)
            team.role = null;
        expect(rest, view).toEqual(a);
        expect(JSON.stringify(a)).not.toMatch(/gameDay|captain|alternate/i);
      }
    }
  });

  it("a teammate's profile has no penalty minutes and no phone", async () => {
    await seed();
    await addGame(la("2026-12-21", "19:00"), "t1");
    const now = la("2026-12-15", "09:00");
    const asCaptain = {
      id: userId,
      person: "me",
      ranks: { t1: "captain", t2: "player" },
    } as const;
    const profile = JSON.stringify(
      await read("person", now, asCaptain, { id: "mate" }),
    );
    expect(profile).toContain("gameDay");
    expect(profile).not.toMatch(/pim|penalt|phone|reliab/i);
    expect(profile).not.toContain(MATE_PHONE);
    expect(await read("person", now, asCaptain, { id: "ghost" })).toBeNull();
  });

  it("me says who set my number, by role, and never the number", async () => {
    await seed();
    const now = la("2026-12-15", "09:00");
    const roles = { captainRoleId: CAPTAIN_ROLE, alternateRoleId: "" };
    const meNow = async () => (await read("me", now)) as PlayerMe;
    // A number held with no recorded setter.
    expect((await meNow()).phoneSource).toEqual({ by: null, refused: false });
    await inServer((sql) =>
      setPhone(sql, "me", "me", "206 555 0142", 1, { roles }),
    );
    expect((await meNow()).phoneSource).toEqual({ by: "self", refused: false });
    await inServer((sql) =>
      setPhone(sql, "mate", "me", "206 555 0143", 2, {
        roles,
        manager: true,
        role: "captain",
      }),
    );
    const byCaptain = await meNow();
    expect(byCaptain.phoneSource).toEqual({ by: "captain", refused: false });
    // My own number is mine to read in `phone`; nothing else on `me` carries it.
    const { phone, ...others } = byCaptain;
    expect(phone).toBe("+12065550143");
    expect(JSON.stringify(others)).not.toContain("5550143");
    await inServer((sql) => setPhone(sql, "me", "me", "", 3, { roles }));
    expect((await meNow()).phoneSource).toEqual({ by: null, refused: true });
    const stranger = (await read("me", now, { id: "9" })) as PlayerMe;
    expect(stranger.phoneSource).toBeNull();
  });

  it("the join page names the newest linked season, and none that is over", async () => {
    await seed();
    const now = la("2026-12-15", "09:00");
    const season = async () =>
      ((await read("me", now)) as PlayerMe).registration.season;
    const link = (ref: string, name: string, first: number, last: number) =>
      inServer((sql) => {
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at, first_game_at, last_game_at) VALUES ('khl', 'L1', ?, ?, 0, ?, ?, ?)",
          ref,
          name,
          first < now ? first : null,
          first,
          last,
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', 'L1', ?, 'ours', 't', 1)",
          ref,
        );
      });
    await link("S0", "Fall", now - 90 * 86400, now - 7 * 86400);
    expect(await season()).toBeUndefined();
    await link("S1", "Winter", now + 14 * 86400, now + 90 * 86400);
    expect(await season()).toBe("Winter");
  });

  it("keeps the preceding night until the scheduled game ends", async () => {
    await seed();
    const start = la("2026-12-14", "23:30");
    const id = await addGame(start);
    await addGame(start, "t2", { status: "cancelled" });
    const calendar = (now: number) =>
      read("schedule", now, undefined, {
        types: "game",
      }) as Promise<PlayerSchedule>;
    expect((await calendar(start + 3599)).items).toMatchObject([
      { game: { id, state: "started" } },
    ]);
    expect((await calendar(start + 3600)).items).toEqual([]);
  });

  it("lists only granted calendar teams and suppresses team reads while off", async () => {
    await seed();
    const now = la("2026-12-14", "07:00");
    await addGame(now + 3600, "t1");
    const member = {
      id: userId,
      person: "me",
      ranks: { t1: "captain" as const },
    };
    const selection = { types: "game,event" };
    const active = (await read(
      "schedule",
      now,
      member,
      selection,
    )) as PlayerSchedule;
    expect(active.teams.map((team) => team.id)).toEqual(["t1"]);
    expect(active.gameDay).toBe(true);
    expect(active.items.map((item) => item.type)).toEqual(["game"]);
    for (const [who, params] of [
      [{ ...member, teamOn: false }, selection],
      [member, { types: "sharpening" }],
    ] as const) {
      const safe = (await read("schedule", now, who, params)) as PlayerSchedule;
      expect(safe.teams).toEqual([]);
      expect(safe.items).toEqual([]);
      expect(safe.gameDay).toBeUndefined();
    }
  });

  it("schedule merges games and ice times in order and survives Ice times being off", async () => {
    await seed();
    const week = "2026-12-14";
    await addGame(la("2026-12-16", "20:00"), "t1");
    const now = la("2026-12-14", "07:00");
    const off = (await read("schedule", now, undefined, {
      from: week,
      to: "2026-12-20",
    })) as PlayerSchedule;
    expect(off.items.map((i) => i.type)).toEqual(["game"]);
    expect(off.arenas).toEqual([]);
    expect(off.iceTimeZone).toBeNull();
    await inServer((sql, core) => {
      saveSpSettings(
        sql,
        {
          area: "seattle",
          channelId: "100000000000000777",
          dropInChannelId: "100000000000000778",
        },
        admin.id,
        Date.now(),
      );
      const rinks = SEATTLE.rinks.map((r) => r.id);
      const sessions = rinks.flatMap((id) => [
        ...arenaWeek(id, 0).sessions,
        ...dropInWeek(id, 0).sessions,
      ]);
      const snapshot = {
        from: week,
        sessions,
        version: `${week}:1`,
        rinks: seattleStatuses(Date.parse("2026-12-14T12:00:00Z")),
      };
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
        week,
        JSON.stringify(snapshot),
        snapshot.version,
        Date.parse("2026-12-14T12:00:00Z"),
      );
    });
    await verifyStored();
    {
      const on = (await read("schedule", now, undefined, {
        from: week,
        to: "2026-12-20",
      })) as PlayerSchedule;
      const starts = on.items.map((i) => i.startsAt);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(on.items.some((i) => i.type === "game")).toBe(true);
      expect(on.items.some((i) => i.type === "ice")).toBe(true);
      expect(on.arenas.length).toBeGreaterThan(0);
      expect(on.regions).toEqual([]);
      expect(on.arenas.every((a) => !("region" in a))).toBe(true);
      const ice = (await read("ice", now, undefined, {
        from: week,
        to: "2026-12-20",
      })) as PlayerIce;
      expect(
        ice.arenas
          .find((a) => a.rinkId === "kent-valley")
          ?.listings.map((source) => source.kind),
      ).toEqual(["stick-puck"]);
      expect(
        ice.sessions
          .filter((s) => s.rinkId === "kent-valley")
          .map((s) => s.kind),
      ).toEqual(["stick-puck"]);
      const gamesOnly = (await read("schedule", now, undefined, {
        from: week,
        to: "2026-12-20",
        types: "game",
      })) as PlayerSchedule;
      expect(gamesOnly.items.every((i) => i.type === "game")).toBe(true);
    }
  });

  it("omits Kent Valley from Find Ice and the schedule when the club posts only drop-ins", async () => {
    await seed();
    await inServer((sql) => {
      saveSpSettings(
        sql,
        {
          area: "seattle",
          follow: {
            all: false,
            regions: [],
            rinks: ["everett", "kent-valley"],
          },
          dropInChannelId: "100000000000000778",
        },
        admin.id,
        Date.now(),
      );
    });
    await verifyStored();
    const now = la("2026-12-14", "07:00");
    const range = { from: "2026-12-14", to: "2026-12-20" };
    const ice = (await read("ice", now, undefined, range)) as PlayerIce;
    expect(ice.types).toEqual(["drop-in"]);
    expect(ice.arenas.map((arena) => arena.rinkId)).toEqual(["everett"]);
    const schedule = (await read(
      "schedule",
      now,
      undefined,
      range,
    )) as PlayerSchedule;
    expect(schedule.arenas.map((arena) => arena.rinkId)).toEqual(["everett"]);
  });

  it("schedule returns the area's regions in order with each arena's region", async () => {
    await seed();
    const now = la("2026-12-14", "07:00");
    await inServer((sql) => {
      saveSpSettings(
        sql,
        {
          area: "vancouver",
          follow: { all: true, regions: [], rinks: [] },
          channelId: "100000000000000777",
          dropInChannelId: "100000000000000778",
        },
        admin.id,
        Date.now(),
      );
    });
    await verifyStored();
    const got = (await read("schedule", now, undefined, {
      from: "2026-12-14",
      to: "2026-12-20",
    })) as PlayerSchedule;
    expect(got.regions).toEqual(
      (VANCOUVER.regions ?? []).map((r) => ({ id: r.id, name: r.name })),
    );
    expect(got.regions.length).toBeGreaterThan(1);
    expect(got.arenas.length).toBe(VANCOUVER.rinks.length);
    for (const rink of VANCOUVER.rinks)
      expect(got.arenas.find((a) => a.rinkId === rink.id)?.region).toBe(
        rink.region,
      );
  });

  const answerIn = (game: string, person = "me") =>
    inServer((sql) =>
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, 'in', 'web', ?, 0, 0)",
        game,
        person,
        person,
      ),
    );

  it("only the player who moved up learns it; the one behind sees who is ahead, and a sub sees no names", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    const at = la("2026-12-18", "09:00");
    await answerIn(id, "me");
    await answerIn(id, "mate");
    await inServer((sql) =>
      sql.exec(
        "UPDATE availability SET moved_up_at = ? WHERE person_id = 'me'",
        at,
      ),
    );
    const view = async (who?: Parameters<typeof read>[2]) =>
      (await read("game", at + 60, who, { id })) as PlayerGame;
    const mate = { id: MATE, person: "mate", ranks: { t1: "player" as const } };
    expect((await view()).game.mine).toMatchObject({ movedUpAt: at });
    expect(JSON.stringify(await view(mate))).not.toContain("movedUp");
    // Back on the waitlist, the news is gone.
    await inServer((sql) =>
      sql.exec("UPDATE availability SET wait_seq = 1 WHERE person_id = 'me'"),
    );
    expect((await view()).game.mine).not.toHaveProperty("movedUpAt");
  });

  it("the game view carries whoIsIn exactly as the shared reader returns it", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    await answerIn(id, "me");
    await answerIn(id, "mate");
    const now = la("2026-12-15", "09:00");
    const view = (await read("game", now, undefined, { id })) as PlayerGame;
    const direct = await inServer((sql) => whoIsIn(sql, id, "me"));
    expect(view.whoIsIn).toEqual(direct);
  });

  it("team events join Home and the Schedule, cancelled ones flagged", async () => {
    await seed();
    await inServer((sql) => {
      for (const [id, team, at, cancelled] of [
        ["e1", "t1", la("2026-12-16", "18:00"), null],
        ["e2", "t2", la("2026-12-17", "18:00"), 5],
        ["e3", "t3", la("2026-12-17", "19:00"), null],
      ] as const)
        sql.exec(
          "INSERT INTO team_events (id, team_id, title, starts_at, ends_at, place, note, cancelled_at, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, 'Rink', '', ?, 'x', 0, 'x', 0)",
          id,
          team,
          `Event ${id}`,
          at,
          at + 3600,
          cancelled,
        );
    });
    const now = la("2026-12-15", "09:00");
    const stream = (await home(now)).stream.flatMap((i) =>
      i.kind === "event" ? [i.event] : [],
    );
    expect(stream.map((e) => [e.id, e.cancelled])).toEqual([
      ["e1", false],
      ["e2", true],
    ]);
    const schedule = (await read("schedule", now, undefined, {
      from: "2026-12-14",
      to: "2026-12-20",
    })) as PlayerSchedule;
    expect(
      schedule.items.flatMap((i) => (i.type === "event" ? [i.event.id] : [])),
    ).toEqual(["e1", "e2"]);
  });

  it("keeps Home openings separate from picks and skips busy, elapsed, full and stale ice", async () => {
    await seed();
    const week = "2026-12-14";
    const now = la(week, "07:00");
    const at = (hour: number) => now + hour * 3600;
    const session = (hour: number, extra: Partial<Session> = {}): Session => ({
      rinkId: "kraken",
      kind: "stick-puck",
      ref: String(hour),
      startsAt: at(hour),
      endsAt: at(hour + 1),
      ...extra,
    });
    const mine = session(2);
    const first = session(4, { surface: "Rink 1" });
    const sessions = [
      session(7),
      session(6, { kind: "drop-in" }),
      session(5),
      first,
      session(4, { surface: "Rink 2" }),
      session(3.5, { rinkId: "lynnwood" }),
      session(3, { spots: { left: 0, capacity: 10 } }),
      mine,
      session(2.5),
      session(1.25),
      session(0.25, {
        endsAt: at(1),
        kind: "drop-in",
        spots: { left: 0, capacity: 20 },
        goalies: { left: 0, capacity: 2 },
      }),
      session(0.5, {
        endsAt: at(1),
        kind: "drop-in",
        spots: { left: 0, capacity: 20 },
        goalies: { left: 1, capacity: 2 },
      }),
      session(0),
    ];
    await addGame(at(1));
    await inServer((sql) => {
      saveSpSettings(
        sql,
        {
          area: "seattle",
          channelId: "100000000000000777",
          dropInChannelId: "100000000000000778",
        },
        admin.id,
        now * 1000,
      );
      const snapshot = {
        from: week,
        sessions,
        version: `${week}:1`,
        rinks: seattleStatuses(now * 1000).map((r) => ({
          ...r,
          stale: r.id === "lynnwood",
        })),
      };
      sql.exec(
        "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
        week,
        JSON.stringify(snapshot),
        snapshot.version,
        now * 1000,
      );
      for (const [user, s] of [
        [userId, mine],
        [MATE, first],
      ] as const)
        sql.exec(
          "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES ('seattle', ?, 'kraken', ?, ?, ?)",
          week,
          sessionKey(s),
          user,
          now,
        );
    });
    expect((await home(now)).availableIce).toBeUndefined();
    await verifyStored();
    const page = await home(now);
    expect(page.stream.filter((s) => s.kind === "ice")).toMatchObject([
      { session: { mine: true, startsAt: mine.startsAt } },
    ]);
    expect(page.availableIce?.map((s) => s.startsAt)).toEqual([
      at(4),
      at(5),
      at(6),
    ]);
    expect(page.availableIce?.[0]).toStrictEqual({
      key: sessionKey(first),
      kind: "stick-puck",
      kindName: expect.any(String),
      rinkId: "kraken",
      rinkName: expect.any(String),
      surface: "Rink 1",
      group: null,
      startsAt: at(4),
      endsAt: at(5),
    });
    expect((await home(at(4))).availableIce?.map((s) => s.startsAt)).toEqual([
      at(5),
      at(6),
      at(7),
    ]);
    await inServer((sql) =>
      saveTeamKind(sql, "me", "", "goalie", "self", "me", now),
    );
    expect((await home(now)).availableIce?.map((s) => s.startsAt)).toEqual([
      at(0.5),
      at(4),
      at(5),
    ]);
    const off = await home(now, { id: userId, person: "me", iceOn: false });
    expect(off.availableIce).toBeUndefined();
    expect(off.stream.some((s) => s.kind === "ice")).toBe(false);
  });

  it("Ice times sessions say who is going and what Going may offer", async () => {
    await seed();
    const week = "2026-12-14";
    await inServer((sql, core) => {
      saveSpSettings(
        sql,
        {
          area: "seattle",
          channelId: "100000000000000777",
          dropInChannelId: "100000000000000778",
        },
        admin.id,
        Date.now(),
      );
      const rinks = SEATTLE.rinks.map((r) => r.id);
      const sessions = rinks.flatMap((id) => [
        ...arenaWeek(id, 0).sessions,
        ...dropInWeek(id, 0).sessions,
      ]);
      const snapshot = {
        from: week,
        sessions,
        version: `${week}:1`,
        rinks: seattleStatuses(Date.parse("2026-12-14T12:00:00Z")),
      };
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
        week,
        JSON.stringify(snapshot),
        snapshot.version,
        Date.parse("2026-12-14T12:00:00Z"),
      );
    });
    await verifyStored();
    const now = la("2026-12-14", "07:00");
    const schedule = (await read("schedule", now, undefined, {
      from: week,
      to: "2026-12-20",
    })) as PlayerSchedule;
    const ice = schedule.items.flatMap((i) =>
      i.type === "ice" ? [i.session] : [],
    );
    expect(ice.length).toBeGreaterThan(0);
    for (const session of ice) {
      expect(session.canGo).toBe(session.state !== "started");
      expect(session.goingAs).toEqual(
        session.kind === "drop-in" && session.canGo ? ["skater", "goalie"] : [],
      );
      expect(session.goingGoalies + session.goingSkaters).toBe(
        session.goingCount,
      );
      expect(session.as).toBeNull();
    }
    expect(ice.some((s) => s.kind === "drop-in")).toBe(true);
    expect(ice.some((s) => s.kind === "stick-puck")).toBe(true);
    // A session that already started is never offered.
    const late = (await read("schedule", la("2026-12-20", "23:00"), undefined, {
      from: week,
      to: "2026-12-20",
    })) as PlayerSchedule;
    for (const i of late.items)
      if (i.type === "ice" && i.session.state === "started")
        expect(i.session.canGo).toBe(false);
  });

  it("Home and the game view carry my open sharpening offer, and nobody else's", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    const now = la("2026-12-15", "09:00");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sessions (id, config) VALUES ('s1', ?)",
        JSON.stringify({
          id: "s1",
          description: "Pre-game edge",
          startsAt: la("2026-12-21", "17:00"),
          capacity: 4,
          slotMinutes: 5,
        }),
      );
      for (const [user, outcome] of [
        [userId, null],
        [MATE, null],
      ] as const)
        sql.exec(
          "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at, outcome) VALUES ('s1', ?, 't1', ?, 1, 'dm', ?, ?, ?)",
          user,
          id,
          now - 60,
          now + 3600,
          outcome,
        );
    });
    const mine = (await home(now)).sharpening;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      sessionId: "s1",
      gameId: id,
      description: "Pre-game edge",
      free: 4,
    });
    const game = (await read("game", now, undefined, { id })) as PlayerGame;
    expect(game.sharpening).toEqual(mine[0]);
    // An offer that ran out, or was decided, is not offered.
    const later = (await home(now + 7200)).sharpening;
    expect(later).toEqual([]);
    const other = (
      await home(now, { id: MATE, person: "mate", ranks: { t1: "player" } })
    ).sharpening;
    expect(other).toHaveLength(1);
    expect(
      (await home(now, { id: "100000000000000098", person: "ghost" }))
        .sharpening,
    ).toEqual([]);
  });

  it("my results mark a game I was a no-show for", async () => {
    await seed();
    const miss = await addGame(la("2026-12-10", "19:00"), "t1", {
      status: "final",
      goals: [3, 2],
    });
    const played = await addGame(la("2026-12-08", "19:00"), "t1", {
      status: "final",
      goals: [1, 2],
    });
    await answerIn(miss);
    await answerIn(played);
    await inServer((sql) => {
      for (const [game, status] of [
        [miss, "no_show"],
        [played, "here"],
      ])
        sql.exec(
          "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, 'me', ?, 'roll-call', 'x', 0)",
          game,
          status,
        );
    });
    const rows = (
      (await read("games", la("2026-12-15", "09:00"), undefined, {
        segment: "results",
      })) as PlayerGames
    ).games;
    expect(rows.find((g) => g.id === miss)?.mark).toBe(NO_SHOW);
    expect(rows.find((g) => g.id === played)?.mark).toBeNull();
  });

  it("a game ahead says that roll call has me, late or not", async () => {
    await seed();
    const [here, late, excused, open] = await Promise.all(
      ["here", "late", "excused", null].map(async (status, day) => {
        const id = await addGame(la(`2026-12-2${day}`, "19:00"), "t1");
        await answerIn(id);
        if (status)
          await inServer((sql) =>
            sql.exec(
              "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, 'me', ?, 'roll-call', 'x', 0)",
              id,
              status,
            ),
          );
        return id;
      }),
    );
    const { games } = (await read(
      "games",
      la("2026-12-15", "09:00"),
      undefined,
      {},
    )) as PlayerGames;
    const has = (id?: string) => games.find((g) => g.id === id)?.here;
    expect([here, late, excused, open].map(has)).toEqual([
      true,
      true,
      undefined,
      undefined,
    ]);
  });

  it("lists a game that was called off among the results once its night is over", async () => {
    await seed();
    const NOW = la("2026-12-15", "09:00");
    const postponed = await addGame(la("2026-12-10", "19:00"), "t1", {
      status: "postponed",
    });
    const cancelled = await addGame(la("2026-12-08", "19:00"), "t1", {
      status: "cancelled",
    });
    await addGame(la("2026-12-20", "19:00"), "t1", { status: "cancelled" });
    expect(
      (
        (await read("games", NOW, undefined, {
          segment: "results",
        })) as PlayerGames
      ).games.map(({ id, state, result }) => ({ id, state, result })),
    ).toEqual([
      { id: postponed, state: "postponed", result: null },
      { id: cancelled, state: "cancelled", result: null },
    ]);
  });

  it("keeps ongoing games and practices in Upcoming without treating the expected end as a result", async () => {
    await seed();
    const NOW = la("2026-12-17", "19:30");
    const game = await addGame(NOW - 1);
    const practice = await addGame(NOW, "t2");
    await inServer((sql) =>
      sql.exec("UPDATE games SET kind = 'practice' WHERE id = ?", practice),
    );
    const upcoming = (now: number, team?: string) =>
      read("games", now, undefined, {
        segment: "upcoming",
        team,
      }) as Promise<PlayerGames>;
    expect((await upcoming(NOW)).games).toMatchObject([
      { id: game, state: "started", result: null },
      { id: practice, state: "started", result: null },
    ]);
    expect((await upcoming(NOW, "t2")).games.map((row) => row.id)).toEqual([
      practice,
    ]);
    expect((await upcoming(NOW + 3600)).games).toEqual([]);
    expect(
      await read("games", NOW + 3600, undefined, { segment: "results" }),
    ).toMatchObject({ games: [] });
    expect(
      await read("game", NOW + 3600, undefined, { id: game }),
    ).toMatchObject({ game: { state: "started", result: null } });
  });

  it("the Games divider is local midnight 30 days on, across a clock change", async () => {
    await seed();
    const upcoming = async (now: number) =>
      (
        (await read("games", now, undefined, {
          segment: "upcoming",
        })) as PlayerGames
      ).divider;
    expect(await upcoming(la("2026-12-15", "23:30"))).toBe(
      la("2027-01-14", "00:00"),
    );
    expect(await upcoming(la("2027-03-01", "09:00"))).toBe(
      la("2027-03-31", "00:00"),
    );
  });

  it("a 60-game Results list reads the database a fixed number of times", async () => {
    await seed();
    for (let n = 0; n < 60; n++)
      await addGame(la("2026-10-01", "19:00") + n * 3600, "t1", {
        status: "final",
        goals: [3, 2],
      });
    const queries = (now: number) =>
      inServer((sql, core) => {
        let count = 0;
        const counted = new Proxy(sql, {
          get: (target, key) =>
            key === "exec"
              ? (...args: Parameters<typeof sql.exec>) => {
                  count++;
                  return target.exec(...args);
                }
              : Reflect.get(target, key),
        });
        const list = playerRead(
          {
            core,
            sql: counted,
            actorId: userId,
            actorName: "Skater",
            personId: "me",
            rank: () => "player",
            now,
            zone: ZONE,
          },
          "games",
          { segment: "results" },
        ) as PlayerGames;
        return { count, rows: list.games.length };
      });
    const { count, rows } = await queries(la("2026-12-15", "09:00"));
    expect(rows).toBe(60);
    // Two of them ask whether a Captain named any goals and one which season is on, however many games there are.
    expect(count).toBeLessThanOrEqual(15);
  });

  it("the game view lists duties with holders and lets the holder pass their own", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["beer", "pucks"], 0);
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'beer', 'me', 'rotation', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'pucks', 'mate', 'rotation', 0)",
        id,
      );
    });
    const view = (await read("game", la("2026-12-15", "09:00"), undefined, {
      id,
    })) as PlayerGame;
    expect(
      view.duties.map((d) => [d.duty, d.holder, d.mine, d.mayPass]),
    ).toEqual([
      ["beer", "Skater", true, true],
      ["pucks", "Mate", false, false],
    ]);
    const started = (await read("game", la("2026-12-21", "19:30"), undefined, {
      id,
    })) as PlayerGame;
    expect(started.duties.every((d) => !d.mayPass)).toBe(true);
  });

  it("a non-member with a sub ask gets counts, no names and no duties", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    await answerIn(id, "mate");
    await inServer((sql) => {
      sql.exec("INSERT INTO team_duties (team_id, duty) VALUES ('t1', 'beer')");
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'beer', 'mate', 'rotation', 0)",
        id,
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('sub', 'Sub')");
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', ?, 'skater', 'all', 'asking', 'ghost', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('a1', 'sub', 0, 'asked', 0, ?)",
        la("2026-12-20", "09:00"),
      );
    });
    const view = (await read(
      "game",
      la("2026-12-15", "09:00"),
      { id: "100000000000000099", person: "sub" },
      { id },
    )) as PlayerGame;
    expect(view.whoIsIn.viewerIsSub).toBe(true);
    expect(view.whoIsIn.groups).toEqual([]);
    expect(view.whoIsIn.header.skaters.in).toBe(1);
    expect(view.duties).toEqual([]);
    // Who asks is named; nobody else is.
    expect(view.ask?.asker).toBe("Ghost");
    expect(JSON.stringify(view)).not.toContain("Mate");
  });

  it("another player's view carries their stats without penalty minutes", async () => {
    await seed();
    const now = la("2026-12-15", "09:00");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', 'L1', 'S1', 0, 1)",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', 'L1', 'S1', 'ours', 't', 1)",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('mate', 'khl', 'L1', 'm1', 't', 1)",
      );
      for (const [n, goals, assists, pim] of [
        [1, 2, 1, 4],
        [2, 1, 0, 2],
      ] as const) {
        sql.exec(
          `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES (?, 't1', 'khl', 'L1', 'S1', ?, ?, ?, ?, '2030-01-01', '12:00', 'Wolves', 'league', 'final', 0, 0)`,
          `sg${n}`,
          `sg${n}`,
          now - n * 86400,
          now - n * 86400 + 3600,
          ZONE,
        );
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, source, sheet_hash, fetched_at, sheet_name, league_team_ref, goalie, goals, assists, pim)
           VALUES ('khl', 'L1', ?, 'm1', 'league', 'h', 0, 'Mate', 'ours', 0, ?, ?, ?)`,
          `sg${n}`,
          goals,
          assists,
          pim,
        );
      }
    });
    await inServer((sql) =>
      sql.exec("UPDATE people SET number = '12' WHERE id = 'mate'"),
    );
    const view = (await read("person", now, undefined, {
      id: "mate",
    })) as PlayerProfile;
    expect(view.stats).toHaveLength(1);
    expect(view.stats[0]).toMatchObject({ teamId: "t1" });
    expect(view.stats[0]?.line).toMatchObject({ goals: 3, assists: 1 });
    expect(JSON.stringify(view.stats)).not.toMatch(/pim/);
    // Each team of the page says the number worn there.
    expect(view.teams).toEqual([
      { id: "t1", name: expect.any(String), numeral: "12" },
    ]);
  });

  it("a final game links its stats and the Me view reads the stats lines", async () => {
    await seed();
    const final = await addGame(la("2026-12-10", "19:00"), "t1", {
      status: "final",
      goals: [3, 2],
    });
    const next = await addGame(la("2026-12-21", "19:00"), "t1");
    const now = la("2026-12-15", "09:00");
    const done = (await read("game", now, undefined, {
      id: final,
    })) as PlayerGame;
    expect(done.statsFor).toBe(final);
    const open = (await read("game", now, undefined, {
      id: next,
    })) as PlayerGame;
    expect(open.statsFor).toBeNull();
    const me = (await read("me", now)) as PlayerMe;
    expect(me.stats.map((t) => t.teamId)).toContain("t1");
  });

  it("links a final game's message in Discord for the team alone", async () => {
    await seed();
    const id = await addGame(la("2026-12-10", "19:00"), "t1", {
      status: "final",
      goals: [3, 2],
    });
    const now = la("2026-12-11", "09:00");
    const teammate = {
      id: userId,
      person: "me",
      guildId,
      ranks: { t1: "player" as const },
    };
    const linkFor = async (who: Parameters<typeof read>[2], at = now) => {
      const view = (await read("game", at, who, { id })) as PlayerGame;
      expect(view).not.toBeNull();
      return "resultUrl" in view ? view.resultUrl : "no field";
    };
    const post = (set: string) =>
      inServer((sql) => {
        sql.exec(`UPDATE posts SET ${set} WHERE id = ?`, `game:${id}:card`);
      });
    expect(await linkFor(teammate)).toBe("no field");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO posts (id, kind, module, channel_id, message_id, expires_at, publish_at, published_phase, next_attempt) VALUES (?, 'team:game', 'team', '200', '300', 0, 0, 'room:night', 0)",
        `game:${id}:card`,
      );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('s', ?, 'skater', 'all', 'filled', 'mate', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('s', 'ghost', 0, 'accepted', 0, ?)",
        now,
      );
    });
    // Not edited into the result yet.
    expect(await linkFor(teammate)).toBe("no field");
    const address = `https://discord.com/channels/${guildId}/200/300`;
    for (const phase of ["final", "sheet"]) {
      await post(`published_phase = '${phase}'`);
      expect(await linkFor(teammate)).toBe(address);
    }
    // Somebody off the team, asked to sub.
    const off = { id: "100000000000000077", person: "ghost", guildId };
    expect(await linkFor({ ...off, ranks: {} })).toBe("no field");
    // A sub is one whatever rank their roles give them.
    expect(await linkFor({ ...off, ranks: { t1: "player" } })).toBe("no field");
    // And with no ask there is no game to read at all.
    expect(
      await read("game", now, { ...off, person: "mate", ranks: {} }, { id }),
    ).toBeNull();
    // Retired after two weeks: the message stays where it was.
    await post("active = 0");
    expect(await linkFor(teammate, la("2026-12-28", "09:00"))).toBe(address);
    await post("lost = 2");
    expect(await linkFor(teammate)).toBe("no field");
  });
});

describe("Player app fields", () => {
  it("carries the result decision, forfeit and actual home ice independently of the viewer’s answer", async () => {
    await seed();
    const id = await addGame(NOW - 3600, "t1", {
      status: "final",
      goals: [3, 2],
    });
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET home = 1, decided_in = 'OT', result_source = 'ca' WHERE id = ?",
        id,
      );
    });
    const fixture = async () =>
      ((await read("game", NOW, undefined, { id })) as PlayerGame).game;
    expect(await fixture()).toMatchObject({
      home: true,
      result: {
        decidedIn: "OT",
        forfeit: false,
        unofficial: true,
        score: "Won 3–2 OT",
      },
    });
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET home = NULL, status = 'forfeit', decided_in = NULL, goals_for = NULL, goals_against = NULL WHERE id = ?",
        id,
      );
    });
    expect(await fixture()).toMatchObject({
      home: null,
      state: "final",
      result: { decidedIn: null, forfeit: true, score: null },
    });
  });

  const NOW = la("2026-12-15", "09:00");
  const insertGame = (
    id: string,
    startsAt: number,
    extra: { season?: string; status?: string; opponentTeam?: string } = {},
  ) =>
    inServer((sql) =>
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_team_id, source, status, goals_for, goals_against, created_at, updated_at)
         VALUES (?, 't1', 'khl', 'L1', ?, ?, ?, ?, ?, '2030-01-01', '12:00', 'Wolves', ?, 'league', ?, 5, 3, 0, 0)`,
        id,
        extra.season ?? "S1",
        id,
        startsAt,
        startsAt + 3600,
        ZONE,
        extra.opponentTeam ?? null,
        extra.status ?? "final",
      ),
    );
  const sheet = (
    game: string,
    ref: string,
    name: string,
    line: {
      goalie?: number;
      goals?: number;
      assists?: number;
      pim?: number;
      shots?: number;
      saves?: number;
      against?: number;
    },
  ) =>
    inServer((sql) =>
      sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, source, sheet_hash, fetched_at, sheet_name, league_team_ref, goalie, goals, assists, pim, shots_against, saves, goals_against)
         VALUES ('khl', 'L1', ?, ?, 'league', 'h', 0, ?, 'ours', ?, ?, ?, ?, ?, ?, ?)`,
        game,
        ref,
        name,
        line.goalie ?? 0,
        line.goals ?? 0,
        line.assists ?? 0,
        line.pim ?? 0,
        line.shots ?? null,
        line.saves ?? null,
        line.against ?? null,
      ),
    );
  /** Two seasons, me and a goalie linked to the league, and final games with lines. */
  const stats = async () => {
    await seed();
    await inServer((sql) => {
      for (const [ref, name, first] of [
        ["S0", "Fall 2026", 100],
        ["S1", "Winter 2026", 200],
      ] as const) {
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at, first_game_at) VALUES ('khl', 'L1', ?, ?, 0, 1, ?)",
          ref,
          name,
          first,
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', 'L1', ?, ?, 't', 1)",
          ref,
          "ours",
        );
      }
      sql.exec("UPDATE people SET number = '17' WHERE id = 'me'");
      sql.exec(
        "UPDATE people SET number = '30', name = 'Remy' WHERE id = 'mate'",
      );
      for (const [person, ref] of [
        ["me", "pme"],
        ["mate", "pmate"],
      ])
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', ?, 't', 1)",
          person,
          ref,
        );
    });
    await insertGame("sg1", NOW - 5 * 86400);
    await insertGame("sg0", NOW - 40 * 86400, { season: "S0" });
    for (const game of ["sg1", "sg0"]) {
      await sheet(game, "pme", "Skater", { goals: 1, assists: 2, pim: 4 });
      await sheet(game, "pmate", "Remy", {
        goalie: 1,
        shots: 20,
        saves: 20,
        against: 0,
      });
    }
  };

  it("rows carry my team's logo and colour, and a server opponent's", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "UPDATE teams SET logo_emoji_id = '123456789012345678', label_color = '#112233' WHERE id = 't1'",
      );
      sql.exec("UPDATE teams SET label_color = '#445566' WHERE id = 't2'");
    });
    await insertGame("lg1", la("2026-12-18", "19:00"), {
      status: "scheduled",
      opponentTeam: "t2",
    });
    const row = (await home(NOW)).hero?.game;
    expect(row).toMatchObject({
      teamLogo: "/team-logos/123456789012345678.png",
      teamColor: "#112233",
      opponentTeamLogo: null,
      opponentColor: "#445566",
    });
  });

  it("a final row carries my own line, and Home's last game too", async () => {
    await stats();
    const line = {
      goalie: false,
      goals: 1,
      assists: 2,
      points: 3,
      pim: 4,
      saves: 0,
      goalsAgainst: 0,
    };
    expect((await home(NOW)).lastGame?.myLine).toEqual(line);
    const results = (await read("games", NOW, undefined, {
      segment: "results",
      season: "all",
    })) as PlayerGames;
    expect(results.games.map((g) => g.myLine?.points)).toEqual([3, 3]);
    const me = (await read("me", NOW)) as PlayerMe;
    expect(me.stats[0]?.line).toMatchObject({ games: 2, goals: 2, pim: 8 });
  });

  it("distinguishes a late In without a published spot from a scratch, spare and waitlist", async () => {
    await seed();
    const now = la("2026-12-18", "18:22");
    const id = await addGame(now + 38 * 60);
    const publish = (slot?: string) =>
      inServer((sql) => {
        const slots = [{ slot: "L1C", personId: "mate", rankUsed: 1 }];
        if (slot) slots.push({ slot, personId: "me", rankUsed: 1 });
        sql.exec(
          "INSERT OR REPLACE INTO rosters (game_id,state,published_slots,updated_at) VALUES (?, 'published', ?, 0)",
          id,
          JSON.stringify(slots),
        );
      });
    const game = async () => (await home(now)).hero?.game;
    await publish();
    expect(await game()).toMatchObject({
      mine: null,
      spot: null,
      waitlist: null,
    });
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO availability (game_id,person_id,status,set_by,set_at,first_set_at,source) VALUES (?, 'me', 'in', 'me', 1, 1, 'web')",
        id,
      );
    });
    expect(await game()).toMatchObject({
      mine: { status: "in" },
      spot: "No published spot",
      waitlist: null,
    });
    expect(await read("game", now, undefined, { id })).toMatchObject({
      game: { spot: "No published spot" },
      hero: { lineup: null },
      runningLate: true,
    });
    for (const [slot, word] of [
      ["SC1", "You’re out of the lineup"],
      ["S1", "You’re a spare, not on a line yet"],
      ["UN1", "Your spot is not set yet"],
      ["L1W1", "You’re on Line 1, wing"],
    ] as const) {
      await publish(slot);
      expect((await game())?.spot).toBe(word);
    }
    await inServer((sql) => {
      sql.exec("UPDATE availability SET wait_seq = 1 WHERE game_id = ?", id);
    });
    expect(await game()).toMatchObject({ spot: null, waitlist: { place: 1 } });
  });

  it("the hero shows my line, line mates and goalie from a published lineup only", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec("UPDATE people SET number = '17' WHERE id = 'me'");
      sql.exec("UPDATE people SET number = '9' WHERE id = 'mate'");
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('rem', 'Remy', '30')",
      );
    });
    const id = await addGame(la("2026-12-18", "19:00"));
    const roster = (state: string, slots: string | null) =>
      inServer((sql) =>
        sql.exec(
          "INSERT OR REPLACE INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, ?, ?, 0)",
          id,
          state,
          slots,
        ),
      );
    const told = JSON.stringify([
      { slot: "L2C", personId: "me", rankUsed: 1 },
      { slot: "L2W1", personId: "mate", rankUsed: 1 },
      { slot: "G1", personId: "rem", rankUsed: 1 },
    ]);
    await roster("draft", null);
    expect((await home(NOW)).hero?.lineup ?? null).toBeNull();
    await roster("draft", told);
    expect((await home(NOW)).hero?.lineup ?? null).toBeNull();
    await roster("published", told);
    expect((await home(NOW)).hero?.lineup).toBeNull();
    await inServer((sql) => {
      for (const person of ["me", "mate", "rem"])
        sql.exec(
          "INSERT INTO availability (game_id,person_id,status,set_by,set_at,first_set_at,source) VALUES (?,?,'in',?,0,0,'web')",
          id,
          person,
          person,
        );
    });
    const hero = (await home(NOW)).hero;
    expect(hero?.lineup).toEqual({
      slot: "L2C",
      label: "L2",
      mates: [
        {
          personId: "mate",
          name: "Mate",
          numeral: "9",
          position: "W",
          slot: "L2W1",
        },
      ],
      goalie: { personId: "rem", name: "Remy", numeral: "30" },
    });
    const view = (await read("game", NOW, undefined, { id })) as PlayerGame;
    expect(view.hero.lineup).toEqual(hero?.lineup);
    await roster(
      "published",
      JSON.stringify([
        { slot: "L2S1", personId: "me", rankUsed: null },
        { slot: "L2S2", personId: "mate", rankUsed: null },
        { slot: "G1", personId: "rem", rankUsed: 1 },
      ]),
    );
    const numbered = (await read("game", NOW, undefined, { id })) as PlayerGame;
    expect(numbered.game.spot).toBe("You’re on Line 2");
    expect(numbered.hero.lineup?.mates).toEqual([
      expect.objectContaining({ personId: "mate", position: null }),
    ]);
    expect(numbered.lineup?.lines[0]?.slots.map((s) => s.position)).toEqual([
      null,
      null,
    ]);
    expect((await home(NOW)).hero?.lineup).toEqual(numbered.hero.lineup);
    await inServer((sql) => {
      sql.exec("UPDATE availability SET wait_seq = 1 WHERE person_id = 'me'");
      sql.exec(
        "UPDATE availability SET reconfirm = 1 WHERE person_id = 'mate'",
      );
    });
    expect(await read("game", NOW, undefined, { id })).toMatchObject({
      game: { spot: null },
      hero: { lineup: null },
      lineup: { lines: [], goalies: [{ slot: "G1" }] },
    });
  });

  it("the game view carries the published lineup, the rink, who played with numerals, goals as rows, the MVP's id and the goalie gap's name", async () => {
    await stats();
    await inServer((sql) => {
      sql.exec("UPDATE games SET rink = 'Rink A Sheet 2' WHERE id = 'sg1'");
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('rem', 'Remy G', '30')",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('rem', 'khl', 'L1', 'prem', 't', 1)",
      );
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('me', 'C', 1, 'ca', 'x', 0)",
      );
      for (const [seq, ref, period, clock, a1] of [
        [1, "pme", "1", "05:10", "pmate"],
        [2, "pme", "OT", "01:00", null],
      ] as const)
        sql.exec(
          "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, source) VALUES ('khl', 'L1', 'sg1', ?, 'ours', ?, ?, ?, ?, 'league')",
          seq,
          period,
          clock,
          ref,
          a1,
        );
      sql.exec(
        "INSERT INTO game_awards (game_id, award, person_id, set_by, set_at) VALUES ('sg1', 'mvp', 'me', 't', 0)",
      );
      const slots = JSON.stringify([
        { slot: "L1C", personId: "me", rankUsed: 1 },
        { slot: "L1W1", personId: "mate", rankUsed: 1 },
        { slot: "P1L", personId: "ghost", rankUsed: 1 },
        { slot: "G1", personId: "rem", rankUsed: 1 },
        { slot: "S1", personId: "ghost", rankUsed: 1 },
      ]);
      sql.exec(
        "INSERT INTO rosters (game_id, state, published_slots, updated_at) VALUES ('sg1', 'draft', ?, 0)",
        slots,
      );
    });
    const view = () =>
      read("game", NOW, undefined, { id: "sg1" }) as Promise<PlayerGame>;
    expect((await view()).lineup).toBeNull();
    await inServer((sql) =>
      sql.exec("UPDATE rosters SET state = 'published' WHERE game_id = 'sg1'"),
    );
    const v = await view();
    expect(v.lineup).toEqual({
      lines: [
        {
          label: "L1",
          slots: [
            {
              personId: "mate",
              slot: "L1W1",
              name: "Remy",
              numeral: "30",
              position: "W",
              mine: false,
            },
            {
              personId: "me",
              slot: "L1C",
              name: "Skater",
              numeral: "17",
              position: "C",
              mine: true,
            },
          ],
        },
        {
          label: "D1",
          slots: [
            {
              personId: "ghost",
              slot: "P1L",
              name: "Ghost",
              numeral: null,
              position: "D",
              mine: false,
            },
          ],
        },
      ],
      goalies: [
        {
          personId: "rem",
          slot: "G1",
          name: "Remy G",
          numeral: "30",
          position: "G",
          mine: false,
        },
      ],
    });
    expect(v.rink).toBe("Rink A Sheet 2");
    expect(v.game.place).toContain("Rink A Sheet 2");
    expect(v.played?.skaters[0]).toMatchObject({
      personId: "me",
      numeral: "17",
      position: "C",
    });
    expect(v.played?.goalies[0]).toMatchObject({
      personId: "mate",
      numeral: "30",
      position: "G",
    });
    expect(v.played?.goalRows).toEqual([
      {
        period: 1,
        time: "05:10",
        scorer: "Skater",
        mine: true,
        assists: ["Remy"],
        scorerId: "me",
        assistIds: ["mate"],
      },
      {
        period: null,
        overtime: true,
        time: "01:00",
        scorer: "Skater",
        mine: true,
        assists: [],
        scorerId: "me",
      },
    ]);
    expect(v.played?.goals).toHaveLength(2);
    expect(v.game.result).toMatchObject({
      mvp: "Skater",
      mvpPersonId: "me",
      mvpNumeral: "17",
    });
    // Every row of a final names its MVP by id, so no screen looks for a name.
    const results = JSON.stringify(
      await read("games", NOW, undefined, { segment: "results" }),
    );
    expect(results).toContain('"mvp":"Skater","mvpPersonId":"me"');
  });

  it("omits inferred skater positions from the final stats for numbered lines", async () => {
    await stats();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES ('me', 'D', 1, 'ca', 'x', 0)",
      );
      sql.exec(
        "INSERT INTO rosters (game_id, state, published_slots, updated_at) VALUES ('sg1', 'published', ?, 0)",
        JSON.stringify([{ slot: "L1S1", personId: "me", rankUsed: null }]),
      );
    });
    const view = (await read("game", NOW, undefined, {
      id: "sg1",
    })) as PlayerGame;
    expect(view.played?.skaters[0]).toMatchObject({
      personId: "me",
      position: null,
    });
  });

  it("the goalie gap names the Maybe goalie", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    await inServer((sql) => {
      sql.exec("UPDATE people SET number = '9' WHERE id = 'mate'");
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('mate', '', 'goalie', 'self', 'mate', 0)",
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, 'mate', 'maybe', 'mate', 0, 0, 'web')",
        id,
      );
    });
    const view = (await read("game", NOW, undefined, { id })) as PlayerGame;
    expect(view.whoIsIn.gap).toEqual({ maybe: "mate", maybeName: "Mate" });
    expect(view.lineup).toBeNull();
  });

  it("a game row counts covered duties of duties on, and no names", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"));
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["beer", "pucks"], 0);
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, 'beer', 'mate', 'rotation', 0)",
        id,
      );
    });
    const list = (await read("games", NOW, undefined, {})) as PlayerGames;
    expect(list.games[0]?.dutyCount).toEqual({ covered: 1, total: 2 });
    expect(JSON.stringify(list.games[0]?.dutyCount)).not.toContain("Mate");

    // A skipped duty is not one to cover.
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, counted, set_by, set_at, skipped) VALUES (?, 'pucks', NULL, 0, 'cap', 0, 1)",
        id,
      ),
    );
    const after = (await read("games", NOW, undefined, {})) as PlayerGames;
    expect(after.games[0]?.dutyCount).toEqual({ covered: 1, total: 1 });
  });

  it("someone only asked to sub gets none of the new names or counts", async () => {
    await seed();
    const id = await addGame(la("2026-12-21", "19:00"), "t1");
    await inServer((sql) => {
      sql.exec("UPDATE people SET number = '9' WHERE id = 'mate'");
      saveDutiesOn(sql, "t1", ["beer"], 0);
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('sub', 'Sub', '77')",
      );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', ?, 'skater', 'all', 'asking', 'ghost', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('a1', 'sub', 0, 'asked', 0, ?)",
        la("2026-12-20", "09:00"),
      );
      sql.exec(
        "INSERT INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', ?, 0)",
        id,
        JSON.stringify([
          { slot: "L1C", personId: "sub", rankUsed: 1 },
          { slot: "L1W1", personId: "mate", rankUsed: 1 },
          { slot: "L1W2", personId: "me", rankUsed: 1 },
        ]),
      );
    });
    const view = (await read(
      "game",
      NOW,
      { id: "100000000000000099", person: "sub" },
      { id },
    )) as PlayerGame;
    expect(view.hero.lineup).toBeNull();
    expect(view.game.dutyCount).toBeNull();
    expect(view.ask?.asker).toBe("Ghost");
    expect(JSON.stringify(view)).not.toContain("Mate");
    await inServer((sql) => {
      sql.exec(
        "UPDATE sub_ask_people SET state = 'accepted' WHERE ask_id = 'a1'",
      );
      for (const person of ["me", "mate", "sub"])
        sql.exec(
          "INSERT INTO availability (game_id,person_id,status,set_by,set_at,first_set_at,source,guest) VALUES (?,?,'in',?,0,0,'web',?)",
          id,
          person,
          person,
          Number(person === "sub"),
        );
    });
    const member = (await read("game", NOW, undefined, { id })) as PlayerGame;
    expect(member.hero.lineup?.slot).toBe("L1W2");
    expect(member.hero.lineup?.mates.map((m) => m.name)).toEqual([
      "Mate",
      "Sub",
    ]);
  });

  it("leaders carry jersey numbers, which row is mine, and goalie shutouts", async () => {
    await stats();
    const view = (await read("games", NOW, undefined, {
      segment: "leaders",
      team: "t1",
    })) as PlayerGames;
    expect(view.leaders?.points[0]).toMatchObject({
      personId: "me",
      numeral: "17",
      mine: true,
    });
    expect(view.leaders?.goalies[0]).toMatchObject({
      personId: "mate",
      numeral: "30",
      mine: false,
      shutouts: 1,
    });
  });

  it("seasons are listed newest first and Results and Leaders take one", async () => {
    await stats();
    const results = (await read("games", NOW, undefined, {
      segment: "results",
      season: "khl:L1:S0",
    })) as PlayerGames;
    expect(results.seasons).toEqual([
      { id: "khl:L1:S1", name: "Winter 2026" },
      { id: "khl:L1:S0", name: "Fall 2026" },
    ]);
    expect(results.season).toBe("khl:L1:S0");
    expect(results.games.map((g) => g.id)).toEqual(["sg0"]);
    const leaders = (await read("games", NOW, undefined, {
      segment: "leaders",
      team: "t1",
      season: "khl:L1:S0",
    })) as PlayerGames;
    expect(leaders.leaders?.goalies[0]?.shutouts).toBe(1);
    const obsolete = { team: "t1", season: "khl:L1:retired" };
    expect(
      await read("games", NOW, undefined, { segment: "results", ...obsolete }),
    ).toMatchObject({ season: "khl:L1:S1", games: [{ id: "sg1" }] });
    expect(
      await read("games", NOW, undefined, { segment: "leaders", ...obsolete }),
    ).toMatchObject({
      season: "khl:L1:S1",
    });
  });

  it("Results start with the season of now, and say every season only when asked", async () => {
    await stats();
    const results = async (more: Record<string, string>) => {
      const { season, games } = (await read("games", NOW, undefined, {
        segment: "results",
        ...more,
      })) as PlayerGames;
      return [season, games.map(({ id }) => id)];
    };
    expect(await results({})).toEqual(["khl:L1:S1", ["sg1"]]);
    expect(await results({ season: "all" })).toEqual([null, ["sg1", "sg0"]]);
    expect(await results({ surface: "gameday" })).toEqual([
      null,
      ["sg1", "sg0"],
    ]);
    // A game outside a league counts from the day the season began.
    await addGame(NOW - 3600, "t1", { status: "final", goals: [3, 2] });
    expect((await results({}))[1]).toHaveLength(2);
  });

  it("a game that clashes names the other game and the button that answers Out there, as Discord does", async () => {
    await seed();
    const first = await addGame(la("2026-12-21", "19:00"), "t1");
    const second = await addGame(la("2026-12-21", "20:00"), "t2");
    const far = await addGame(la("2026-12-21", "23:00"), "t1");
    await inServer((sql) => {
      for (const id of [first, second, far])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, timing, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'on_time', 'web', 'me', 0, 0)",
          id,
        );
    });
    const list = (await read("games", NOW, undefined, {})) as PlayerGames;
    const row = (id: string) => list.games.find((game) => game.id === id);
    expect(row(second)?.clash).toBe(true);
    expect(row(second)?.clashWith).toEqual({
      id: first,
      name: "Blue Team vs Wolves",
      startsAt: la("2026-12-21", "19:00"),
      out: "Out of other game",
    });
    expect(row(first)?.clashWith?.id).toBe(second);
    expect(row(far)?.clashWith).toBeNull();
    // Out of the other game removes the clash from both.
    await inServer((sql) =>
      sql.exec(
        "UPDATE availability SET status = 'out' WHERE game_id = ?",
        first,
      ),
    );
    const after = (await read("games", NOW, undefined, {})) as PlayerGames;
    expect(
      after.games.find((game) => game.id === second)?.clashWith,
    ).toBeNull();
  });

  it("Discord and the Player name the same clashing game, and never one of a team the player has left", async () => {
    await seed();
    const target = await addGame(la("2026-12-21", "20:00"), "t1");
    const near = await addGame(la("2026-12-21", "20:30"), "t2");
    const farther = await addGame(la("2026-12-21", "18:30"), "t1");
    await inServer((sql) => {
      for (const id of [target, near, farther])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, timing, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'on_time', 'web', 'me', 0, 0)",
          id,
        );
    });
    const named = async (ranks: Record<string, "player">) => {
      const web = (
        (await read(
          "games",
          NOW,
          { id: userId, person: "me", ranks },
          {},
        )) as PlayerGames
      ).games.find((game) => game.id === target)?.clashWith?.id;
      const discord = await inServer((sql) => {
        const rank = (teamId: string) =>
          effectiveRank(
            sql,
            { captainRoleId: CAPTAIN_ROLE, alternateRoleId: "" },
            "me",
            teamId,
          );
        const game = sql
          .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, target)
          .one();
        return clashWith(sql, "me", game, NOW, rank)?.id;
      });
      return { web, discord };
    };
    expect(await named({ t1: "player", t2: "player" })).toEqual({
      web: near,
      discord: near,
    });
    // The player leaves the second team: its game is named on neither surface.
    await inServer((sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'me'",
        JSON.stringify([PLAYER_ROLE]),
      ),
    );
    expect(await named({ t1: "player" })).toEqual({
      web: farther,
      discord: farther,
    });
  });

  it("running late is the answer's own late flag", async () => {
    await seed();
    const id = await addGame(la("2026-12-15", "19:00"));
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, timing, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'late', 'web', 'me', 0, 0)",
        id,
      ),
    );
    expect((await home(NOW)).hero?.game.mine?.late).toBe(true);
  });

  it("my running late carries when and how late; others see minutes only where they see late", async () => {
    await seed();
    const id = await addGame(la("2026-12-15", "19:00"));
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, timing, running_late_at, running_late_minutes, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'late', 77, 10, 'web', 'me', 0, 0)",
        id,
      );
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, 'mate', 'in', 'web', 'mate', 0, 0)",
        id,
      );
    });
    const now = la("2026-12-15", "09:00");
    expect((await home(now)).hero?.game.mine?.runningLate).toEqual({
      at: 77,
      minutes: 10,
    });
    const mateHome = await home(now, {
      id: MATE,
      person: "mate",
      ranks: { t1: "player" },
    });
    expect(mateHome.hero?.game.mine?.runningLate).toBeNull();
    const mateView = (await read(
      "game",
      now,
      { id: MATE, person: "mate", ranks: { t1: "player" } },
      { id },
    )) as PlayerGame;
    const rows = mateView.whoIsIn.groups.flatMap((g) => g.rows);
    expect(rows.find((r) => r.personId === "me")).toMatchObject({
      late: true,
      lateMinutes: 10,
    });
    expect(
      rows.find((r) => r.personId === "mate")?.lateMinutes,
    ).toBeUndefined();
    expect(JSON.stringify(mateView)).not.toContain('"at":77');
    // On time again: nobody sees a time.
    await inServer((sql) =>
      sql.exec(
        "UPDATE availability SET timing = 'on_time', running_late_at = NULL, running_late_minutes = NULL WHERE person_id = 'me'",
      ),
    );
    expect((await home(now)).hero?.game.mine?.runningLate).toBeNull();
    const after = (await read(
      "game",
      now,
      { id: MATE, person: "mate", ranks: { t1: "player" } },
      { id },
    )) as PlayerGame;
    expect(JSON.stringify(after.whoIsIn)).not.toContain("lateMinutes");
  });

  it("Game Day's answer view carries runningLateMinutes beside runningLateAt", async () => {
    await seed();
    const id = await addGame(la("2026-12-15", "19:00"));
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, timing, running_late_at, running_late_minutes, source, set_by, set_at, first_set_at) VALUES (?, 'me', 'in', 'late', 77, 30, 'web', 'me', 0, 0)",
        id,
      ),
    );
    expect(await inServer((sql) => answerRowView(sql, id, "me"))).toMatchObject(
      {
        runningLateAt: 77,
        runningLateMinutes: 30,
      },
    );
  });

  it("a 60-row list of distinct teams stays within the bound-value cap", async () => {
    await seed();
    await inServer((sql) => {
      for (let n = 0; n < 60; n++) {
        sql.exec(
          "INSERT INTO teams (id, name) VALUES (?, ?)",
          `dt${n}`,
          `Team ${n}`,
        );
        sql.exec(
          "INSERT INTO teams (id, name) VALUES (?, ?)",
          `do${n}`,
          `Other ${n}`,
        );
        sql.exec(
          `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_team_id, source, status, goals_for, goals_against, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '2030-01-01', '12:00', 'Wolves', ?, 'manual', 'final', 5, 3, 0, 0)`,
          `dg${n}`,
          `dt${n}`,
          NOW - (n + 1) * 86400,
          NOW - (n + 1) * 86400 + 3600,
          ZONE,
          `do${n}`,
        );
      }
    });
    const ranks = Object.fromEntries(
      Array.from({ length: 60 }, (_, n) => [`dt${n}`, "player" as const]),
    );
    const list = (await read(
      "games",
      NOW,
      { id: userId, person: "me", ranks },
      { segment: "results" },
    )) as PlayerGames;
    expect(list.games).toHaveLength(60);
  });

  it("the game read carries the server's instant", async () => {
    await seed();
    const id = await addGame(NOW + 86400);
    const view = (await read("game", NOW, undefined, { id })) as PlayerGame;
    expect(view.now).toBe(NOW);
  });

  it("a 60-game Results list with lines, seasons and logos stays within its query cap", async () => {
    await stats();
    for (let n = 0; n < 58; n++)
      await insertGame(`bulk${n}`, NOW - (50 + n) * 86400);
    const count = await inServer((sql, core) => {
      let calls = 0;
      const counted = new Proxy(sql, {
        get: (target, key) =>
          key === "exec"
            ? (...args: Parameters<typeof sql.exec>) => {
                calls++;
                return target.exec(...args);
              }
            : Reflect.get(target, key),
      });
      const list = playerRead(
        {
          core,
          sql: counted,
          actorId: userId,
          actorName: "Skater",
          personId: "me",
          rank: () => "player",
          now: NOW,
          zone: ZONE,
        },
        "games",
        { segment: "results", season: "all" },
      ) as PlayerGames;
      expect(list.games).toHaveLength(60);
      return calls;
    });
    expect(count).toBeLessThanOrEqual(14);
  });
});

async function login(roles: string[]) {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request");
  });
  return (await signedIn({ id: userId, name: "Skater" })).cookie;
}

describe("Player API routes", () => {
  const get = (path: string, cookie: string) =>
    SELF.fetch(
      `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );

  it.each([
    {
      zone: "America/New_York",
      day: "2027-03-14",
      outsideBefore: "2027-03-14T04:59:59Z",
      start: "2027-03-14T05:00:00Z",
      last: "2027-03-15T03:59:59Z",
      outsideAfter: "2027-03-15T04:00:00Z",
    },
    {
      zone: "Pacific/Honolulu",
      day: "2027-11-07",
      outsideBefore: "2027-11-07T09:59:59Z",
      start: "2027-11-07T10:00:00Z",
      last: "2027-11-08T09:59:59Z",
      outsideAfter: "2027-11-08T10:00:00Z",
    },
    {
      zone: "America/New_York",
      day: "2027-11-07",
      outsideBefore: "2027-11-07T03:59:59Z",
      start: "2027-11-07T04:00:00Z",
      last: "2027-11-08T04:59:59Z",
      outsideAfter: "2027-11-08T05:00:00Z",
    },
  ])("fits the entire $day calendar day in $zone", async (boundary) => {
    vi.setSystemTime(Date.parse(boundary.start));
    await workshop().bootstrap(guildId);
    await seed();
    const { zone, day, outsideBefore, start, last, outsideAfter } = boundary;
    const starts = [outsideBefore, start, last, outsideAfter].map(
      (iso) => Date.parse(iso) / 1000,
    );
    await inServer((sql, core) => {
      core.storage.kv.put("settings", { timeZone: zone });
      saveSpSettings(
        sql,
        { area: "seattle", channelId: "100000000000000777" },
        admin.id,
        Date.now(),
      );
      const byWeek = new Map<string, Session[]>();
      for (const startsAt of starts) {
        const week = mondayOf(localDate(startsAt, SEATTLE.timeZone));
        const sessions = byWeek.get(week) ?? [];
        sessions.push({
          ref: String(startsAt),
          rinkId: "kraken",
          kind: "stick-puck",
          startsAt,
          endsAt: startsAt + 3600,
        });
        byWeek.set(week, sessions);
      }
      const fetchedAt = Date.parse(outsideBefore);
      for (const [week, sessions] of byWeek) {
        const snapshot = {
          from: week,
          sessions,
          version: `${week}:boundary`,
          rinks: [
            { id: "kraken", kind: "stick-puck", fetchedAt, stale: false },
          ],
        };
        sql.exec(
          "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
          week,
          JSON.stringify(snapshot),
          snapshot.version,
          fetchedAt,
        );
      }
    });
    await verifyStored();
    const cookie = await login([PLAYER_ROLE]);
    const response = await get(
      `/api/player/schedule?types=stick-puck&from=${day}&to=${day}`,
      cookie,
    );
    expect(response.status).toBe(200);
    const schedule = (await response.json()) as PlayerSchedule;
    expect(schedule).toMatchObject({
      from: day,
      to: day,
      timeZone: zone,
      iceTimeZone: SEATTLE.timeZone,
    });
    expect(schedule.items.map(({ startsAt }) => startsAt)).toEqual(
      starts.slice(1, 3),
    );
    expect(
      schedule.arenas.find(({ rinkId }) => rinkId === "kraken")?.count,
    ).toBe(2);

    const lastDay = Temporal.PlainDate.from(day).add({ days: 55 });
    expectLogs("request_failed:input");
    for (const [to, status] of [
      [lastDay, 200],
      [lastDay.add({ days: 1 }), 400],
    ] as const)
      expect(
        (await get(`/api/player/schedule?from=${day}&to=${to}`, cookie)).status,
      ).toBe(status);
  });

  it("applies the viewer's team and sub access before limiting games", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const now = Math.floor(Date.now() / 1000);
    const tomorrow = now + 86400;
    const upcoming = await addGame(tomorrow + 3600, "t1");
    const last = await addGame(now - 7 * 86400, "t1", {
      status: "final",
      goals: [3, 2],
    });
    const sub = await addGame(tomorrow + 1800, "t2");
    await inServer((sql) => {
      sql.exec("UPDATE profiles SET registered_at = 1 WHERE person_id = 'me'");
      // More than one page of earlier upcoming games and newer results on another team.
      for (const [status, start] of [
        ["scheduled", tomorrow],
        ["final", now - 3 * 86400],
      ] as const)
        sql.exec(
          `WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM nums WHERE n < 61)
           INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           SELECT ? || n, 't2', ? + n, ? + n + 3600, ?, '2030-01-01', '12:00', 'Wolves', 'manual', ?, 0, 0 FROM nums`,
          status,
          start,
          start,
          ZONE,
          status,
        );
      sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id, sheet_name, goals, assists, source, sheet_hash, fetched_at)
         SELECT 'team', team_id, id, 'mate', team_id, 'mate', 'Mate', 1, 0, 'upload', 'h', 0 FROM games WHERE status = 'final'`,
      );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('s', ?, 'skater', 'all', 'asking', 'mate', 0)",
        sub,
      );
      sql.exec(
        "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, until) VALUES ('s', 'me', 0, 'asked', 0, ?)",
        tomorrow,
      );
    });
    const cookie = await login([PLAYER_ROLE]);
    const upcomingGames = async (signed: string) => {
      const response = await get("/api/player/games?segment=upcoming", signed);
      expect(response.status).toBe(200);
      return ((await response.json()) as PlayerGames).games.map((g) => g.id);
    };
    expect(await upcomingGames(cookie)).toEqual([sub, upcoming]);
    const results = await get("/api/player/games?segment=results", cookie);
    expect(
      ((await results.json()) as PlayerGames).games.map((g) => g.id),
    ).toEqual([last]);
    const home = (await (
      await get("/api/player", cookie)
    ).json()) as PlayerHome;
    expect(home.hero?.game.id).toBe(upcoming);
    expect(home.lastGame?.id).toBe(last);
    const me = (await (await get("/api/player/me", cookie)).json()) as PlayerMe;
    expect(me.nextGame?.id).toBe(upcoming);
    const other = (await (
      await get("/api/player/players/mate", cookie)
    ).json()) as PlayerProfile;
    expect(other.nextTogether?.game.id).toBe(upcoming);
    expect(other.lastGames.map((game) => game.gameId)).toEqual([last]);
    const noRoles = await login([]);
    expect(await upcomingGames(noRoles)).toEqual([sub]);
    // A game of a team the reader is not on and one that never was answer the same.
    for (const id of [upcoming, "never"]) {
      const unseen = await get(`/api/player/games/${id}`, noRoles);
      expect(unseen.status).toBe(404);
      expect(await unseen.json()).toEqual({
        error: "Not found.",
        code: "unknown-game",
      });
    }
    expect((await get(`/api/player/games/${sub}`, noRoles)).status).toBe(200);
    await inServer((sql) =>
      sql
        .exec("UPDATE sub_ask_people SET state = 'declined' WHERE ask_id = 's'")
        .toArray(),
    );
    expect(await upcomingGames(noRoles)).toEqual([]);
    expect((await get(`/api/player/games/${sub}`, noRoles)).status).toBe(404);
  });

  it("answers teams-off to every team read, and still serves skates and ice", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const cookie = await login([PLAYER_ROLE]);
    await teamsOff();
    const team = [
      "",
      "/me",
      "/games",
      "/games/g1",
      "/players/mate",
      "/rules",
      "/schedule",
      "/schedule?types=game,sharpening",
    ];
    for (const path of team) {
      const response = await get(`/api/player${path}`, cookie);
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toMatchObject({ code: "teams-off" });
    }
    for (const path of ["/ice", "/sharpening", "/schedule?types=sharpening"]) {
      const response = await get(`/api/player${path}`, cookie);
      expect(await response.text(), path).not.toContain("teams-off");
    }
  });

  it("returns the same private scope after opt-in background refresh and refuses requests for another account", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const cookie = await login([PLAYER_ROLE]);
    const response = await get("/api/player/device", cookie);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const agenda = (await response.json()) as Agenda;
    expect(agenda.guild).toBe(guildId);
    expect(agenda.app).toBe("player");
    expect(agenda).not.toHaveProperty("csrf");
    // The plan never outlives the signed-in session that fetched it.
    expect(agenda.expires).toBeLessThanOrEqual(agenda.at + 36 * 3600 * 1000);
    const rally = await get("/api/gameday/device", cookie);
    expect(rally.status).toBe(403);
    expect(await rally.json()).toMatchObject({ code: "rally-seat" });
    expect((await get("/api/player/device", "")).status).toBe(401);
    const refresh = refreshOptions(defaults("player"));
    const forecast = (scope: string, options = refresh, header = "1") =>
      SELF.fetch("https://sharpen.example/api/player/device", {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
          "X-Sharpen-Guild": guildId,
          "X-Sharpen-Refresh": header,
        },
        body: JSON.stringify({ scope, refresh: options }),
      });
    const plan = await forecast(agenda.scope);
    expect(plan.status).toBe(200);
    expect((await plan.json()) as Snapshot).toMatchObject({
      scope: agenda.scope,
      guild: guildId,
      refresh,
    });
    const denied = "Calendar unavailable.";
    const elsewhere = await forecast("0".repeat(32));
    expect(elsewhere.status).toBe(403);
    expect(await elsewhere.json()).toEqual({
      error: denied,
      code: "not-yours",
    });
    expect((await forecast(agenda.scope, "{}")).status).toBe(400);
    // A request made wrong says nothing about whose plan it is.
    const malformed = await forecast(agenda.scope, refresh, "");
    expect(malformed.status).toBe(403);
    expect(await malformed.json()).toEqual({ error: denied });
    const wrongHost = await SELF.fetch(
      `https://rally.sharpen.here/api/player/device?guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );
    expect(wrongHost.status).toBe(403);
    expect(await wrongHost.json()).toEqual({ error: denied });
    const activity = await signedIn({ id: userId }, { audience: "activity" });
    const embedded = await SELF.fetch(
      `https://sharpen.example/api/player/device?guild=${guildId}`,
      { headers: { Authorization: activity.authorization ?? "" } },
    );
    expect(embedded.status).toBe(403);
    expect(await embedded.json()).toMatchObject({ code: "not-yours" });
  });

  it.each(["off", "broken"])(
    "says that Teams is %s before it says anything about a seat",
    async (state) => {
      await workshop().bootstrap(guildId);
      await seed();
      const cookie = await login([PLAYER_ROLE]);
      if (state === "off") await teamsOff();
      else
        await runInDurableObject(workshop(), (_, { storage }) =>
          storage.kv.put("module-broken:team", "test"),
        );
      const today = await get("/api/gameday/today", cookie);
      const plan = await get("/api/gameday/device", cookie);
      expect(plan.status).toBe(403);
      expect(await plan.json()).toEqual(await today.json());
      expect(today.status).toBe(403);
      // Stride has a plan without Teams: its ice, and the choices made for it.
      const stride = await get("/api/player/device", cookie);
      expect(stride.status).toBe(200);
      expect(await stride.json()).toMatchObject({
        guild: guildId,
        app: "player",
      });
    },
  );

  it("binds Live Activities to an active native sign-in and refuses web or foreign stops", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const cookie = await login([PLAYER_ROLE]);
    const agenda = await (
      await get("/api/player/device", cookie)
    ).json<Agenda>();
    const endpoint = "https://sharpen.example/api/player/device";
    const request = (
      scope = agenda.scope,
      action = "stop",
      headers: Record<string, string> = {},
    ) =>
      new Request(endpoint, {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
          "X-Sharpen-Guild": guildId,
          "X-Sharpen-Refresh": "1",
          "X-Sharpen-Activity": action,
          ...headers,
        },
        body: JSON.stringify({ scope, activity: "one-trip" }),
      });
    expect((await SELF.fetch(request())).status).toBe(204);
    expect((await SELF.fetch(request("0".repeat(32)))).status).toBe(403);
    expect((await SELF.fetch(request(agenda.scope, "follow"))).status).toBe(
      400,
    );
    expect(
      (
        await SELF.fetch(
          request(agenda.scope, "stop", { Origin: "https://sharpen.example" }),
        )
      ).status,
    ).toBe(403);
    const post = request();
    const bindings = env as unknown as Env;
    const session = await readSession(post, bindings, true);
    const row = activitySession(post);
    if (!session || !row) throw new Error("Missing native session");
    expect(await activityMember(bindings, userId, row)).toBe(true);
    expect(await activityMember(bindings, "100000000000000321", row)).toBe(
      false,
    );
    await endSession(post, bindings);
    expect(await activityMember(bindings, userId, row)).toBe(false);
    expect((await SELF.fetch(request())).status).toBe(401);
  });

  it("phone and skate details appear only in the authenticated player's own read", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const soon = Math.floor(Date.now() / 1000) + 2 * 86400;
    await inServer((sql) => {
      sql.exec(
        "UPDATE profiles SET registered_at = 1, current_hollow = 'radius-1_2', preferred_hollow = 'radius-5_8' WHERE person_id = 'me'",
      );
      sql.exec(
        "UPDATE profiles SET registered_at = 1, current_hollow = 'private-teammate-hollow' WHERE person_id = 'mate'",
      );
    });
    const upcoming = await addGame(soon, "t1");
    await addGame(soon - 5 * 86400, "t1", { status: "final", goals: [4, 2] });
    const cookie = await login([PLAYER_ROLE, OTHER_ROLE]);
    const paths = [
      "/api/player",
      "/api/player/games?segment=upcoming",
      "/api/player/games?segment=results",
      "/api/player/games?segment=leaders&team=t1",
      `/api/player/games/${upcoming}`,
      "/api/player/players/mate",
      "/api/player/players/me",
      "/api/player/schedule",
      "/api/player/me",
    ];
    for (const path of paths) {
      const response = await get(path, cookie);
      expect(response.status, path).toBe(200);
      const text = await response.text();
      // Only my own read carries a number, and only mine.
      if (path !== "/api/player/me") {
        expect(text, path).not.toMatch(/"phone"/);
        expect(text, path).not.toContain(MY_PHONE);
        expect(text, path).not.toMatch(/"skates"/);
      } else {
        expect(JSON.parse(text).skates).toEqual({
          current: "1/2″",
          preferred: "5/8″",
        });
      }
      expect(text, path).not.toContain(MATE_PHONE);
      expect(text, path).not.toContain("private-teammate-hollow");
    }
    const withoutSharpening = (await read("me", soon, {
      id: userId,
      person: "me",
      ranks: { t1: "player", t2: "player" },
      sharpeningOn: false,
    })) as PlayerMe;
    expect(withoutSharpening.skates).toBeUndefined();
  });

  it("refuses without a session or with the wrong method, never takes me from the query", async () => {
    await workshop().bootstrap(guildId);
    expect((await get("/api/player", "")).status).toBe(401);
    const cookie = await login([PLAYER_ROLE]);
    const post = await SELF.fetch(
      `https://sharpen.example/api/player?guild=${guildId}`,
      {
        method: "POST",
        headers: { Cookie: cookie },
      },
    );
    expect(post.status).toBe(405);
  });
});

// Player app profile fields
describe("Player app profile fields", () => {
  const NOW = la("2026-12-15", "09:00");
  const asLead = {
    id: userId,
    person: "me",
    ranks: { t1: "captain", t2: "player" },
  } as const;
  const insertFinal = (id: string, startsAt: number, goals: [number, number]) =>
    inServer((sql) =>
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, created_at, updated_at)
         VALUES (?, 't1', 'khl', 'L1', 'S1', ?, ?, ?, ?, '2030-01-01', '12:00', 'Wolves', 'league', 'final', ?, ?, 0, 0)`,
        id,
        id,
        startsAt,
        startsAt + 3600,
        ZONE,
        goals[0],
        goals[1],
      ),
    );
  /** Me linked to the league, with a sheet line in each of these final games. */
  const withLines = async (games: [string, number, [number, number]][]) => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at, first_game_at) VALUES ('khl', 'L1', 'S1', 'Winter', 0, 1, 1)",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', 'L1', 'S1', 'ours', 't', 1)",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('me', 'khl', 'L1', 'pme', 't', 1)",
      );
    });
    for (const [id, at, goals] of games) {
      await insertFinal(id, at, goals);
      await inServer((sql) =>
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, source, sheet_hash, fetched_at, sheet_name, league_team_ref, goalie, goals, assists, pim)
           VALUES ('khl', 'L1', ?, 'pme', 'league', 'h', 0, 'Skater', 'ours', 0, 1, 0, 0)`,
          id,
        ),
      );
    }
  };

  it("me carries my own phone, and no other read carries one", async () => {
    await seed();
    const me = (await read("me", NOW)) as PlayerMe;
    expect(me.phone).toBe(MY_PHONE);
    await inServer((sql) =>
      sql.exec("DELETE FROM person_phones WHERE person_id = 'me'"),
    );
    expect(((await read("me", NOW)) as PlayerMe).phone).toBeNull();
    const none = (await read("me", NOW, {
      id: "100000000000000099",
    })) as PlayerMe;
    expect(none.phone).toBeNull();
    const mate = JSON.stringify(
      await read("person", NOW, undefined, { id: "mate" }),
    );
    expect(mate).not.toMatch(/phone/);
    expect(mate).not.toContain(MATE_PHONE);
    expect(JSON.stringify(await read("me", NOW))).not.toContain(MATE_PHONE);
  });

  it("prefs start on the defaults and carry what is saved", async () => {
    await seed();
    expect(((await read("me", NOW)) as PlayerMe).prefs).toEqual({
      subRequests: "teams",
      subPositions: [],
      reminders: "all",
      discordMessages: true,
    });
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO player_prefs (person_id, sub_requests, sub_positions) VALUES ('me', 'any', '[\"C\",\"D\"]')",
      );
      sql.exec(
        "UPDATE profiles SET reminders = 'gameday' WHERE person_id = 'me'",
      );
    });
    expect(((await read("me", NOW)) as PlayerMe).prefs).toEqual({
      subRequests: "any",
      subPositions: ["C", "D"],
      reminders: "gameday",
      discordMessages: true,
    });
  });

  it("nextGame is my next scheduled game as a row, or null", async () => {
    await seed();
    expect(((await read("me", NOW)) as PlayerMe).nextGame).toBeNull();
    await addGame(la("2026-12-20", "19:00"), "t1");
    const sooner = await addGame(la("2026-12-18", "19:00"), "t2");
    await addGame(la("2026-12-10", "19:00"), "t1", { status: "final" });
    const next = ((await read("me", NOW)) as PlayerMe).nextGame;
    expect(next?.id).toBe(sooner);
    expect(next?.opponent).toBe("Wolves");
  });

  it("teams carry my role and number, and both profiles carry the time zone", async () => {
    await seed();
    await inServer((sql) =>
      sql.exec("UPDATE people SET number = '17' WHERE id = 'me'"),
    );
    await inServer((sql) =>
      sql.exec(
        "UPDATE teams SET logo_emoji_id = '123456789012345678' WHERE id = 't1'",
      ),
    );
    const me = (await read("me", NOW, asLead)) as PlayerMe;
    expect(me.teams).toEqual([
      {
        id: "t1",
        name: "Blue Team",
        role: "captain",
        numeral: "17",
        color: "#C3E8DE",
        logo: "/team-logos/123456789012345678.png",
      },
      {
        id: "t2",
        name: "Purple Team",
        role: null,
        numeral: "17",
        color: "#C3E8DE",
        logo: null,
      },
    ]);
    expect(me.timeZone).toBe(ZONE);
    const mate = (await read("person", NOW, undefined, {
      id: "mate",
    })) as PlayerProfile;
    expect(mate.timeZone).toBe(ZONE);
    expect(JSON.stringify(mate)).not.toMatch(/"role"/);
  });

  it("last games carry the score, the result and the opponent logo", async () => {
    await withLines([
      ["lw", la("2026-12-10", "19:00"), [5, 3]],
      ["ll", la("2026-12-09", "19:00"), [1, 2]],
      ["lt", la("2026-12-08", "19:00"), [2, 2]],
    ]);
    const me = (await read("me", NOW)) as PlayerMe;
    expect(
      me.lastGames.map((g) => [g.gameId, g.score, g.result, g.opponentLogo]),
    ).toEqual([
      ["lw", "Won 5–3", "won", null],
      ["ll", "Lost 1–2", "lost", null],
      ["lt", "Tied 2–2", "tied", null],
    ]);
  });

  it("a person's last games are limited per shared team", async () => {
    await seed();
    await inServer((sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'mate'",
        JSON.stringify([PLAYER_ROLE, OTHER_ROLE]),
      );
    });
    const ids = [await addGame(NOW - 30 * 86400, "t1", { status: "final" })];
    for (let day = 1; day <= 11; day++)
      ids.push(await addGame(NOW - day * 86400, "t2", { status: "final" }));
    await inServer((sql) => {
      sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id, sheet_name, goals, assists, source, sheet_hash, fetched_at)
         SELECT 'team', team_id, id, 'mate', team_id, 'mate', 'Mate', 1, 0, 'upload', 'h', 0 FROM games WHERE status = 'final'`,
      );
    });
    const mate = (await read("person", NOW, undefined, {
      id: "mate",
    })) as PlayerProfile;
    expect(mate.lastGames.map((game) => game.gameId)).toEqual([
      // The eleventh-newest of that team is left out.
      ...ids.slice(1, 11),
      ids[0],
    ]);
  });

  it("schedule carries the server instant", async () => {
    await seed();
    const view = (await read("schedule", NOW)) as PlayerSchedule;
    expect(view.now).toBe(NOW);
  });

  it("schedule lists my own reservations, one-based, and nobody else's", async () => {
    await seed();
    const start = la("2026-12-17", "19:00");
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sessions (id, config) VALUES ('sh1', ?)",
        JSON.stringify({
          id: "sh1",
          description: "Thursday night",
          startsAt: start,
          capacity: 5,
          slotMinutes: 5,
          channelId: "100000000000000500",
        }),
      );
      sql.exec(
        "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('sh1', 0, ?, 'radius-1_2')",
        MATE,
      );
      sql.exec(
        "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('sh1', 1, ?, 'radius-1_2')",
        userId,
      );
    });
    const view = (await read("schedule", NOW)) as PlayerSchedule;
    const rows = view.items.filter((i) => i.type === "sharpening");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "sharpening",
      startsAt: la("2026-12-17", "19:05"),
      sessionId: "sh1",
      slot: 2,
      hollow: expect.any(String),
    });
    const games = (await read("schedule", NOW, undefined, {
      types: "game",
    })) as PlayerSchedule;
    expect(games.items.some((i) => i.type === "sharpening")).toBe(false);
  });
});
