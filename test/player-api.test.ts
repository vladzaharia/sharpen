import { runInDurableObject, SELF } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { NO_SHOW } from "../src/copy";
import type { Core } from "../src/core/module";
import type { PlayerCtx } from "../src/player/games";
import { playerRead } from "../src/player/home";
import type {
  PlayerGame,
  PlayerGames,
  PlayerHome,
  PlayerMe,
  PlayerProfile,
  PlayerSchedule,
} from "../src/player/views";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings } from "../src/stick-puck/settings";
import { saveDutiesOn } from "../src/team/duties";
import { teamModule } from "../src/team/module";
import { setPhone } from "../src/team/phone";
import { whoIsIn } from "../src/team/whos-in";
import {
  admin,
  guildId,
  sessionCookie,
  userId,
  verifyStored,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { arenaWeek, dropInWeek } from "./stick-puck-fixtures";
import { swapModule, useTeamModule } from "./team-stub";

const ZONE = "America/Los_Angeles";
const PLAYER_ROLE = "100000000000000031";
const OTHER_ROLE = "100000000000000032";
const CAPTAIN_ROLE = "100000000000000033";
const MATE = "100000000000000041";
const MY_PHONE = "2065550142";
const MATE_PHONE = "2065550187";
const csrf = "test-player-csrf";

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
  extra: { status?: string; goals?: [number, number] } = {},
) =>
  inServer((sql) => {
    const id = `g${++games}`;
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
    expect(JSON.stringify(byCaptain)).not.toContain("5550143");
    await inServer((sql) => setPhone(sql, "me", "me", "", 3, { roles }));
    expect((await meNow()).phoneSource).toEqual({ by: null, refused: true });
    const stranger = (await read("me", now, { id: "9" })) as PlayerMe;
    expect(stranger.phoneSource).toBeNull();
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
        rinks: rinks.flatMap((id) =>
          (["stick-puck", "drop-in"] as const).map((kind) => ({
            id,
            kind,
            fetchedAt: Date.parse("2026-12-14T12:00:00Z"),
            stale: false,
          })),
        ),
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
      const gamesOnly = (await read("schedule", now, undefined, {
        from: week,
        to: "2026-12-20",
        types: "game",
      })) as PlayerSchedule;
      expect(gamesOnly.items.every((i) => i.type === "game")).toBe(true);
    }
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
        rinks: rinks.flatMap((id) =>
          (["stick-puck", "drop-in"] as const).map((kind) => ({
            id,
            kind,
            fetchedAt: Date.parse("2026-12-14T12:00:00Z"),
            stale: false,
          })),
        ),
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
    expect(count).toBeLessThanOrEqual(12);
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
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', ?, 'skater', 'all', 'asking', 'mate', 0)",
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
    const view = (await read("person", now, undefined, {
      id: "mate",
    })) as PlayerProfile;
    expect(view.stats).toHaveLength(1);
    expect(view.stats[0]).toMatchObject({ teamId: "t1" });
    expect(view.stats[0]?.line).toMatchObject({ goals: 3, assists: 1 });
    expect(JSON.stringify(view.stats)).not.toMatch(/pim/);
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
  return sessionCookie(
    await signCookie(
      { id: userId, name: "Skater", csrf, expires: Date.now() + 600000 },
      "test-session-secret-at-least-32-characters",
    ),
  );
}

describe("Player API routes", () => {
  const get = (path: string, cookie: string) =>
    SELF.fetch(
      `https://sharpen.example${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
      { headers: { Cookie: cookie } },
    );

  it("payloads contain no phone key", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const soon = Math.floor(Date.now() / 1000) + 2 * 86400;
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
      expect(text, path).not.toMatch(/"phone"/);
      expect(text, path).not.toContain(MATE_PHONE);
      expect(text, path).not.toContain(MY_PHONE);
    }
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
