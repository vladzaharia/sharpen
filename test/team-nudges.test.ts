import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { REMINDER_LEVELS, RUNNING_LATE_GAME_DAY } from "../src/copy";
import { enqueueNotice } from "../src/core/delivery";
import type { Core } from "../src/core/module";
import type { Message } from "../src/protocol";
import {
  answeredForMessage,
  type DmGame,
  movedMessage,
} from "../src/team/dm-messages";
import { onChanged, onGameChanged, removeTeamGames } from "../src/team/games";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { nightMessage, planOf } from "../src/team/night-dm";
import {
  forgetUnsent,
  gameDayDueAt,
  gameDayNoticeId,
  lastNudges,
  lineupNoticeId,
  noticeReady,
  noticeWakes,
  nudgeDueAt,
  nudgeNoticeId,
  nudgeReach,
  planNotices,
  prunePicks,
  queueAnsweredFor,
  queueLineupChanged,
  queueNudge,
} from "../src/team/nudges";
import { quietTimes } from "../src/team/posts";
import { levelSends } from "../src/team/reminders";
import { refreshRoom } from "../src/team/rink/room";
import { saveGameSettings } from "../src/team/settings";
import { dayClock } from "../src/team/ticket/times";
import type { Workshop } from "../src/workshop";
import { guildId, interaction, nextId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { fakeDrawing, PICTURE } from "./support/drawing";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const text = (response: unknown) => JSON.stringify(response);
const utc = (iso: string) => Date.parse(iso) / 1000;
/** A message with a picture goes as a form. */
const sentBody = (body: BodyInit) =>
  JSON.parse(
    body instanceof FormData ? String(body.get("payload_json")) : String(body),
  );
const nowSeconds = () => Math.floor(Date.now() / 1000);
// Four players: no reply, Maybe, In and Out.
const players = [
  { id: "pa", discord: "100000000000000041", status: undefined },
  { id: "pb", discord: "100000000000000042", status: "maybe" },
  { id: "pc", discord: "100000000000000043", status: "in" },
  { id: "pd", discord: "100000000000000044", status: "out" },
] as const;
const [pa, pb, pc, pd] = players;

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

const seed = (zone = "America/Los_Angeles") =>
  inServer((_, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    for (const p of players) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", p.id, p.id);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        p.discord,
        p.id,
        JSON.stringify([role]),
      );
    }
  }).then(() =>
    runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("settings", {
        timeZone: zone,
        captainRoleId: "",
        alternateRoleId: "",
        team: { quietStart: "22:00", quietEnd: "08:00" },
      });
    }),
  );

let games = 0;
/** A game with its local date and time derived from the start in the zone. */
afterEach(() => {
  vi.useRealTimers();
});
/** A game at 3 pm in its zone with the clock at noon there: game day. */
const gameDay = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  return game(Date.parse("2030-01-01T23:00:00Z") / 1000, {
    date: "2030-01-01",
  });
};
const game = (
  startsAt: number,
  extra: { date?: string; zone?: string; status?: string } = {},
) =>
  inServer((_, sql) => {
    const id = `g${++games}`;
    const zone = extra.zone ?? "America/Los_Angeles";
    const date =
      extra.date ??
      new Date(startsAt * 1000 - 8 * 3600_000).toISOString().slice(0, 10);
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, ?, ?, '12:00', 'Wolves', 'manual', ?, 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
      zone,
      date,
      extra.status ?? "scheduled",
    );
    return id;
  });

const answer = (gameId: string, person: string, status: string) =>
  inServer((_, sql) =>
    sql.exec(
      `INSERT OR REPLACE INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
       VALUES (?, ?, ?, 'web', 'test', 0, 0)`,
      gameId,
      person,
      status,
    ),
  );
const answerAll = async (gameId: string) => {
  for (const p of players) if (p.status) await answer(gameId, p.id, p.status);
};
const level = (person: string, value: string) =>
  inServer((_, sql) =>
    sql.exec(
      "UPDATE profiles SET reminders = ? WHERE person_id = ?",
      value,
      person,
    ),
  );
const notices = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
      .toArray()
      .map((r) => r.id),
  );
/** A sub from outside the team who took a spot in the game; their yes is their own unless it was noted for them. */
const guest = { id: "ps", discord: "100000000000000045" };
const subIn = (gameId: string, noted = false) =>
  inServer((_, sql) => {
    const ask = crypto.randomUUID();
    sql.exec(
      "INSERT OR IGNORE INTO people (id, name) VALUES (?1, ?1)",
      guest.id,
    );
    sql.exec(
      "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
      guest.discord,
      guest.id,
    );
    sql.exec(
      "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at, ended_at) VALUES (?, ?, 'skater', 'all', 'filled', 'pc', 1, 2)",
      ask,
      gameId,
    );
    sql.exec(
      "INSERT INTO sub_ask_people (ask_id, person_id, seq, state, asked_at, answered_at, answered_by) VALUES (?, ?, 1, 'accepted', 1, 2, ?)",
      ask,
      guest.id,
      noted ? "pc" : null,
    );
    sql.exec(
      `INSERT INTO availability (game_id, person_id, status, guest, source, set_by, set_at, first_set_at)
       VALUES (?, ?, 'in', 1, 'dm', ?, 0, 0)`,
      gameId,
      guest.id,
      noted ? "pc" : guest.id,
    );
    return ask;
  });
const messageOf = (id: string) =>
  inServer(
    (_, sql) =>
      sql
        .exec<{ message: string }>(
          "SELECT message FROM notices WHERE id = ?",
          id,
        )
        .one().message,
  );
const plan = (now = nowSeconds()) => inServer((core) => planNotices(core, now));
const nudgeId = (g: string, startsAt: number, p: { discord: string }) =>
  nudgeNoticeId(g, startsAt, p.discord);

const GAME = utc("2030-01-03T20:00:00Z"); // noon in Los Angeles, two days out
const AFTER = utc("2030-01-03T18:30:00Z"); // after the nudge and game-day times, before the game

describe("nudge and game-day planning", () => {
  it("queues one nudge per player and start time, and one again after a move", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    expect(await plan(AFTER)).toBe(3); // pa and pb nudged; pc gets the game-day DM
    expect(await notices()).toEqual(
      [
        nudgeId(g, GAME, pa),
        nudgeId(g, GAME, pb),
        gameDayNoticeId(g, GAME, pc.discord),
      ].sort(),
    );
    // A second pass, even after the notices are gone, queues nothing for the same start time.
    await inServer((_, sql) => sql.exec("DELETE FROM notices"));
    expect(await plan(AFTER)).toBe(0);
    expect(await notices()).toEqual([]);
    // A move starts afresh.
    const moved = GAME + 3600;
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, moved_at = ? WHERE id = ?",
        moved,
        AFTER + 1,
        g,
      ),
    );
    expect(await plan(AFTER + 2)).toBeGreaterThan(0);
    expect(await notices()).toContain(nudgeId(g, moved, pa));
  });

  it("sends each level exactly what 8.4 lists", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    const got = async (value: string) => {
      await inServer((_, sql) => {
        sql.exec("DELETE FROM notices");
        sql.exec("DELETE FROM nudges");
      });
      for (const p of players) await level(p.id, value);
      await plan(AFTER);
      // A published lineup that moves the In player tells them at every level.
      await inServer((core) =>
        queueLineupChanged(core, g, [{ personId: pc.id, after: null }], AFTER),
      );
      return notices();
    };
    const lineup = lineupNoticeId(g, GAME, pc.discord);
    expect(await got("all")).toEqual(
      [
        nudgeId(g, GAME, pa),
        nudgeId(g, GAME, pb),
        gameDayNoticeId(g, GAME, pc.discord),
        lineup,
      ].sort(),
    );
    expect(await got("gameday")).toEqual(
      [gameDayNoticeId(g, GAME, pc.discord), lineup].sort(),
    );
    expect(await got("essentials")).toEqual([lineup]);
  });

  it("times a player's night ninety minutes before, and never at night", async () => {
    await seed();
    const due = async (startsAt: number) => {
      const g = await game(startsAt);
      return inServer((core, sql) => {
        const time = quietTimes(core);
        const row = sql
          .exec<{
            team_id: string;
            starts_at: number;
            time_zone: string;
            local_date: string;
          }>(
            "SELECT team_id, starts_at, time_zone, local_date FROM games WHERE id = ?",
            g,
          )
          .one();
        return time && gameDayDueAt(sql, row, time, startsAt - 4 * 86400);
      });
    };
    expect(await due(GAME)).toBe(GAME - 90 * 60);
    // Half past six in the morning in Los Angeles: it goes the evening before.
    const early = utc("2030-01-03T14:30:00Z");
    expect(await due(early)).toBeLessThan(utc("2030-01-03T07:00:00Z"));
  });

  it("skips a player whose DMs are blocked, and a cancelled game", async () => {
    await seed();
    const g = await game(GAME);
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        pa.discord,
      ),
    );
    await plan(AFTER);
    expect(await notices()).toContain(nudgeId(g, GAME, pb));
    expect(await notices()).not.toContain(nudgeId(g, GAME, pa));
    const cancelled = await game(GAME + 86400, { status: "cancelled" });
    await plan(AFTER);
    expect((await notices()).some((id) => id.includes(cancelled))).toBe(false);
  });

  it("wakes at the next due time only", async () => {
    await seed();
    await game(GAME);
    const early = utc("2030-01-01T12:00:00Z");
    const wakes = await inServer((core) => noticeWakes(core, early));
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toBeGreaterThan(early * 1000);
    expect(await inServer((core) => noticeWakes(core, GAME))).toEqual([]);
  });

  it("queues nothing through the alarm while Teams is off, and loses nothing for turning on", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    const setTeams = (on: boolean) =>
      inServer((core) =>
        core.storage.kv.put("modules", { team: { on, at: 0, by: "test" } }),
      );
    await setTeams(false);
    vi.setSystemTime(AFTER * 1000);
    await inServer((core) => core.storage.setAlarm(Date.now()));
    await runDurableObjectAlarm(workshop());
    expect(await notices()).toEqual([]);
    expect(outbound).not.toHaveBeenCalled();
    await setTeams(true);
    expect(await plan(AFTER)).toBe(3);
  });
});

describe("a game with a long id", () => {
  const long = `league:${"season-2143-division-5033-".repeat(3)}game_100%`;

  it("takes back an unsent nudge and moves queued notices to the survivor", async () => {
    await seed();
    const keep = await game(Date.parse("2030-01-02T23:00:00Z") / 1000);
    await inServer((_, sql) => {
      const notice = (id: string) =>
        sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt) VALUES (?, ?, '{}', 1)",
          id,
          pa.discord,
        );
      notice(`game:${long}:nudge:1:${pa.discord}`);
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, ?, 1, 'm')",
        long,
        pa.id,
      );
      forgetUnsent(sql, long);
      expect(sql.exec("SELECT 1 FROM nudges").toArray()).toHaveLength(0);
      sql.exec("DELETE FROM notices");
      for (const id of [
        `game:${long}:moved:1:r:u`,
        `lineup:${long}:u`,
        "game:other:moved:1:r:u",
      ])
        notice(id);
      runGameMerged(sql, long, keep, 0);
      expect(
        sql
          .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
          .toArray()
          .map((row) => row.id),
      ).toEqual([
        `game:${keep}:moved:1:r:u`,
        "game:other:moved:1:r:u",
        `lineup:${keep}:u`,
      ]);
    });
  });
});

describe("quiet hours", () => {
  it("never schedules a nudge inside quiet hours, on the DST nights", async () => {
    await seed();
    for (const [iso, date] of [
      ["2026-03-08T08:30:00Z", "2026-03-08"], // spring forward night
      ["2026-11-01T08:30:00Z", "2026-11-01"], // fall back night
    ] as const) {
      const startsAt = utc(iso);
      const g = await game(startsAt, { date });
      const due = await inServer((core, sql) => {
        const time = quietTimes(core);
        const row = sql
          .exec<{ team_id: string; starts_at: number }>(
            "SELECT team_id, starts_at FROM games WHERE id = ?",
            g,
          )
          .one();
        return time && nudgeDueAt(sql, row, time, startsAt - 3 * 86400);
      });
      expect(due).toBeDefined();
      const hour = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Los_Angeles",
          hour: "numeric",
          hourCycle: "h23",
        }).format((due ?? 0) * 1000),
      );
      expect(hour >= 8 && hour < 22).toBe(true);
    }
  });
});

describe("quiet hours and a manual nudge", () => {
  const nextAttempt = () =>
    inServer((_, sql) =>
      sql
        .exec<{ next_attempt: number }>("SELECT next_attempt FROM notices")
        .toArray()
        .map((r) => r.next_attempt),
    );

  it("holds a manual nudge until quiet hours end, and says when", async () => {
    await seed();
    const g = await game(utc("2030-01-04T20:00:00Z")); // noon in Los Angeles
    await answerAll(g);
    const now = utc("2030-01-04T07:30:00Z"); // 23:30 in Los Angeles
    const result = await inServer((core) =>
      queueNudge(core, g, "cap", undefined, now),
    );
    expect(result).toEqual({
      queued: 2,
      at: utc("2030-01-04T16:00:00Z"), // 08:00
      quiet: false,
    });
    expect(await nextAttempt()).toEqual([result.at * 1000, result.at * 1000]);
  });

  it("sends nothing when quiet hours leave no time before the game, and says so", async () => {
    await seed();
    const g = await game(utc("2030-01-04T15:00:00Z")); // 07:00, before quiet hours end
    await answerAll(g);
    const now = utc("2030-01-04T07:30:00Z");
    const result = await inServer((core) =>
      queueNudge(core, g, "cap", undefined, now),
    );
    expect(result).toEqual({ queued: 0, at: now, quiet: true });
    expect(await notices()).toEqual([]);
    // Nobody is marked as nudged, so a later try is not blocked.
    expect(
      await inServer((_, sql) => sql.exec("SELECT * FROM nudges").toArray()),
    ).toEqual([]);
  });

  it("skips an automatic nudge and game-day DM that quiet hours leave no time for", async () => {
    await seed();
    const g = await game(utc("2030-01-04T15:00:00Z"));
    await answerAll(g);
    const now = utc("2030-01-04T12:00:00Z"); // 04:00, quiet
    const due = await inServer((core, sql) => {
      const time = quietTimes(core);
      const row = sql
        .exec<{
          team_id: string;
          starts_at: number;
          time_zone: string;
          local_date: string;
        }>(
          "SELECT team_id, starts_at, time_zone, local_date FROM games WHERE id = ?",
          g,
        )
        .one();
      return (
        time && [
          nudgeDueAt(sql, row, time, now),
          gameDayDueAt(sql, row, time, now),
        ]
      );
    });
    expect(due).toEqual([undefined, undefined]);
    expect(await plan(now)).toBe(0);
    expect(await notices()).toEqual([]);
  });
});

describe("a moved game", () => {
  it("drops a queued game-day DM for the old start time and queues one for the new", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await plan(GAME - 5000);
    const old = gameDayNoticeId(g, GAME, pc.discord);
    expect(await notices()).toContain(old);
    const moved = GAME + 3600;
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE games SET starts_at = ?, moved_at = ? WHERE id = ?",
        moved,
        GAME - 4000,
        g,
      ),
    );
    expect(
      await inServer((core) => noticeReady(core, old, (GAME - 5000) * 1000)),
    ).toBe("drop");
    await plan(GAME - 1000);
    expect(await notices()).toContain(gameDayNoticeId(g, moved, pc.discord));
  });
});

describe("Answered for you", () => {
  const by = { name: "Cap", rank: "captain" as const };
  const send = (g: string, p: { id: string }) =>
    inServer((core) => queueAnsweredFor(core, g, p.id, "in", by, AFTER));

  it("keeps one waiting message however often the answer changes, and sends a few a day", async () => {
    await seed();
    const g = await game(GAME);
    for (let n = 0; n < 6; n++) expect(await send(g, pa)).toBe(true);
    expect(await notices()).toHaveLength(1);
    // A correction is a new notice: the one a send may be holding takes neither its row nor its nonce.
    const [before] = await notices();
    await send(g, pa);
    const after = await notices();
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before);
    const sent = () =>
      inServer((_, sql) => sql.exec("DELETE FROM notices").rowsWritten);
    const results: boolean[] = [];
    for (let n = 0; n < 4; n++) {
      await sent();
      results.push(await send(g, pa));
    }
    expect(results).toEqual([true, true, false, false]);
  });

  it("goes to a player on level Everything or Your night, never to a blocked one or one on Changes only", async () => {
    await seed();
    const g = await game(GAME);
    expect(await send(g, pa)).toBe(true);
    expect(await notices()).toEqual([
      expect.stringMatching(
        new RegExp(`^game:${g}:answered:[^:]+:${pa.discord}$`),
      ),
    ]);
    await level(pb.id, "gameday");
    expect(await send(g, pb)).toBe(true);
    await level(pc.id, "essentials");
    expect(await send(g, pc)).toBe(false);
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        pd.discord,
      ),
    );
    expect(await send(g, pd)).toBe(false);
    expect(await notices()).toHaveLength(2);
    const message = await inServer(
      (_, sql) =>
        sql
          .exec<{ message: string }>(
            "SELECT message FROM notices WHERE user_id = ?",
            pa.discord,
          )
          .one().message,
    );
    expect(message).toContain("marked you in");
  });

  const wait = async () => (await notices())[0] ?? "";
  const ready = (id: string, at = AFTER) =>
    inServer((core) => noticeReady(core, id, at * 1000));
  const change = (g: string, set: string) =>
    inServer((_, sql) => sql.exec(`UPDATE games SET ${set} WHERE id = ?`, g));

  it.each([
    ["a player", pa, false],
    ["a sub", guest, true],
  ])(
    "tells %s the start as it stands when it goes out",
    async (_, who, isGuest) => {
      await seed();
      const g = await game(GAME);
      if (isGuest) await subIn(g, true);
      await send(g, who);
      const id = await wait();
      await change(g, `starts_at = ${GAME + 1800}`);
      expect(await ready(id)).toBe("send");
      const first = await messageOf(id);
      expect(first).toContain(dayClock(GAME + 1800, "America/Los_Angeles"));
      expect(first).not.toContain(dayClock(GAME, "America/Los_Angeles"));
      expect(first).toContain("marked you in");
      expect(first.includes("sub-decline")).toBe(isGuest);
      // Moved once more before a second try.
      await change(g, `starts_at = ${GAME + 3600}`);
      expect(await ready(id)).toBe("send");
      expect(await messageOf(id)).toContain(
        dayClock(GAME + 3600, "America/Los_Angeles"),
      );
    },
  );

  it.each(["status = 'cancelled'", "status = 'postponed'"])(
    "says nothing about a game with %s",
    async (set) => {
      await seed();
      const g = await game(GAME);
      await send(g, pa);
      await change(g, set);
      expect(await ready(await wait())).toBe("drop");
    },
  );

  it("says nothing once the game has started", async () => {
    await seed();
    const g = await game(GAME);
    await send(g, pa);
    expect(await ready(await wait(), GAME)).toBe("drop");
  });

  it("keeps the words through a merge of two games", async () => {
    await seed();
    const g = await game(GAME);
    const into = await game(GAME + 900);
    await send(g, pa);
    await inServer((_, sql) => runGameMerged(sql, g, into, AFTER));
    const id = await wait();
    expect(id).toContain(`game:${into}:answered:`);
    expect(await ready(id)).toBe("send");
    expect(await messageOf(id)).toContain(
      dayClock(GAME + 900, "America/Los_Angeles"),
    );
  });

  it("keeps nothing for a message that is gone", async () => {
    await seed();
    const g = await game(GAME);
    const kept = () =>
      inServer(
        (core) => [...core.storage.kv.list({ prefix: "answered-for:" })].length,
      );
    await send(g, pa);
    await send(g, pa);
    expect(await kept()).toBe(1);
    await inServer((core) => {
      core.storage.sql.exec("DELETE FROM notices");
      prunePicks(core, AFTER);
    });
    expect(await kept()).toBe(0);
  });

  it("keeps none of the picks that nothing reads any more", async () => {
    await seed();
    const left = await inServer((core) => {
      core.storage.kv.put("tm-pick:g1:pa", ["pb"]);
      prunePicks(core, AFTER);
      return [...core.storage.kv.list({ prefix: "tm-pick:" })].length;
    });
    expect(left).toBe(0);
  });
});

describe("re-check before send", () => {
  const queued = async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await plan(AFTER);
    return g;
  };
  const ready = (id: string, at = AFTER) =>
    inServer((core) => noticeReady(core, id, at * 1000));

  it("sends what is still due and rewrites a Maybe nudge to the current answer", async () => {
    const g = await queued();
    expect(await ready(nudgeId(g, GAME, pb))).toBe("send");
    const message = await inServer(
      (_, sql) =>
        sql
          .exec<{ message: string }>(
            "SELECT message FROM notices WHERE id = ?",
            nudgeId(g, GAME, pb),
          )
          .one().message,
    );
    expect(message).toContain("1 game to answer");
  });

  it("drops it once the player answered, left the team, changed level or the game changed", async () => {
    const g = await queued();
    await answer(g, pa.id, "in");
    expect(await ready(nudgeId(g, GAME, pa))).toBe("drop");
    await level(pb.id, "gameday");
    expect(await ready(nudgeId(g, GAME, pb))).toBe("drop");
    await level(pc.id, "essentials");
    expect(await ready(gameDayNoticeId(g, GAME, pc.discord))).toBe("drop");
    await level(pc.id, "all");
    expect(await ready(gameDayNoticeId(g, GAME, pc.discord))).toBe("send");
    await inServer((_, sql) =>
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", pc.id),
    );
    expect(await ready(gameDayNoticeId(g, GAME, pc.discord))).toBe("drop");
    // Moved: the queued nudge names the old start time.
    expect(await ready(nudgeId(g, GAME - 60, pb))).toBe("drop");
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", g),
    );
    await level(pb.id, "all");
    expect(await ready(nudgeId(g, GAME, pb))).toBe("drop");
  });

  it("drops after the game started and ignores other notices", async () => {
    const g = await queued();
    expect(await ready(nudgeId(g, GAME, pa), GAME + 1)).toBe("drop");
    expect(await ready("sharpen:user:1")).toBe("send");
  });
});

describe("delivery", () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const discord = (blockSends = false) => {
    calls.length = 0;
    outbound.mockImplementation(async (url, init) => {
      const call = {
        url: String(url),
        body: init?.body ? sentBody(init.body) : {},
      };
      calls.push(call);
      if (blockSends && call.url.endsWith("/messages"))
        return new Response("{}", { status: 403 });
      return Response.json({ id: nextId() });
    });
  };
  const schedule = () =>
    runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
  const sends = () => calls.filter((c) => c.url.endsWith("/messages"));

  it("honors a new block while a personal nudge is waiting for its DM channel", async () => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    await seed();
    const g = await game(nowSeconds() + 3 * 3600);
    const requested: string[] = [];
    await runInDurableObject(workshop(), async (instance, state) => {
      const core = { storage: state.storage } as Core;
      expect(queueNudge(core, g, pc.id, [pa.id])).toHaveProperty("queued", 1);
      outbound.mockImplementation(async (url) => {
        requested.push(String(url));
        if (String(url).endsWith("/users/@me/channels")) {
          state.storage.sql.exec(
            "INSERT INTO person_blocks VALUES(?,?,?,'player',?)",
            crypto.randomUUID(),
            pa.discord,
            pc.discord,
            nowSeconds(),
          );
        }
        return Response.json({ id: nextId() });
      });
      await (
        instance as unknown as { deliverNotices(): Promise<void> }
      ).deliverNotices();
    });
    expect(requested).toEqual([expect.stringMatching(/users\/@me\/channels$/)]);
    expect(await notices()).toEqual([]);
  });

  it("delivers a due nudge through the alarm, once, even after a restart", async () => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z")); // nine in the morning in Los Angeles, a game at noon
    await seed();
    const g = await game(nowSeconds() + 3 * 3600);
    await answerAll(g);
    await inServer((core) => queueNudge(core, g, "captain"));
    discord();
    await schedule();
    await evictDurableObject(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sends().length).toBe(2);
    expect((await notices()).filter((id) => id.includes(":nudge:"))).toEqual(
      [],
    );
    // Ninety minutes before noon: his night, never a second nudge.
    vi.setSystemTime(new Date("2030-01-01T18:30:00Z"));
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    expect(sends().length).toBe(3);
    await runDurableObjectAlarm(workshop());
    expect(sends().length).toBe(3);
  });

  it("tells a sub of the new start once when the game moves before their answer is told", async () => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    await seed();
    const start = nowSeconds() + 3 * 3600;
    const g = await game(start);
    await subIn(g, true);
    await inServer((core) =>
      queueAnsweredFor(
        core,
        g,
        guest.id,
        "in",
        { name: "Cap", rank: "captain" },
        nowSeconds(),
      ),
    );
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET starts_at = ? WHERE id = ?", start + 1800, g),
    );
    vi.setSystemTime(new Date("2030-01-01T17:02:00Z"));
    discord();
    await schedule();
    await evictDurableObject(workshop());
    await runDurableObjectAlarm(workshop());
    await runDurableObjectAlarm(workshop());
    const told = sends().filter((c) =>
      JSON.stringify(c.body).includes("marked you in"),
    );
    expect(told).toHaveLength(1);
    expect(JSON.stringify(told[0]?.body)).toContain(
      dayClock(start + 1800, "America/Los_Angeles"),
    );
    expect(
      await inServer(
        (core) => [...core.storage.kv.list({ prefix: "answered-for:" })].length,
      ),
    ).toBe(0);
  });

  it("rewrites the start of a noted answer when the game moves while the DM channel opens", async () => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    await seed();
    const start = nowSeconds() + 3 * 3600;
    const g = await game(start);
    await inServer((core) =>
      queueAnsweredFor(
        core,
        g,
        pa.id,
        "in",
        { name: "Cap", rank: "captain" },
        nowSeconds(),
      ),
    );
    vi.setSystemTime(new Date("2030-01-01T17:02:00Z"));
    const bodies: string[] = [];
    await runInDurableObject(workshop(), async (instance, state) => {
      outbound.mockImplementation(async (url, init) => {
        if (String(url).endsWith("/users/@me/channels"))
          state.storage.sql.exec(
            "UPDATE games SET starts_at = ? WHERE id = ?",
            start + 1800,
            g,
          );
        else bodies.push(String(init?.body));
        return Response.json({ id: nextId() });
      });
      await (
        instance as unknown as { deliverNotices(): Promise<void> }
      ).deliverNotices();
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(dayClock(start + 1800, "America/Los_Angeles"));
  });

  it("drops a blocked DM without retrying and skips the player afterwards", async () => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    await seed();
    const g = await game(nowSeconds() + 3 * 3600);
    for (const p of [pb, pc, pd]) await answer(g, p.id, "out");
    await inServer((core) => queueNudge(core, g, "captain", [pa.id]));
    discord(true);
    await schedule();
    await runDurableObjectAlarm(workshop());
    expect(sends()).toHaveLength(1);
    expect(await notices()).toEqual([]);
    const blocked = await inServer((_, sql) =>
      sql
        .exec<{ blocked_at: number }>(
          "SELECT blocked_at FROM dm_channels WHERE user_id = ?",
          pa.discord,
        )
        .toArray(),
    );
    expect(blocked[0]?.blocked_at).toBeTruthy();
    // Nothing queues for a blocked player again.
    expect(
      (await inServer((core) => queueNudge(core, g, "captain", [pa.id])))
        .queued,
    ).toBe(0);
  });

  it("does not queue a notice twice for a repeated id", async () => {
    await seed();
    const g = await game(GAME);
    await inServer((core) => {
      for (let n = 0; n < 2; n++)
        enqueueNotice(core.storage, {
          id: nudgeNoticeId(g, GAME, pa.discord),
          userId: pa.discord,
          ring: "dm.toAnswer",
          startsAt: null,
          module: "team",
          at: 1,
          message: { flags: 0, content: "x" } as never,
        });
    });
    expect(await notices()).toHaveLength(1);
  });
});

describe("queueNudge", () => {
  it("returns how many were queued and never nudges the same player twice for a start time", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    expect(
      (await inServer((core) => queueNudge(core, g, "cap", undefined, AFTER)))
        .queued,
    ).toBe(2);
    expect(
      (await inServer((core) => queueNudge(core, g, "cap", undefined, AFTER)))
        .queued,
    ).toBe(0);
    // Players on a lower level, a started game and unknown games queue nothing.
    expect(
      (
        await inServer((core) =>
          queueNudge(core, g, "cap", undefined, GAME + 1),
        )
      ).queued,
    ).toBe(0);
    expect(
      (await inServer((core) => queueNudge(core, "nope", "cap"))).queued,
    ).toBe(0);
  });

  it("nudges only the chosen players and skips levels that get no nudge", async () => {
    await seed();
    const g = await game(GAME);
    await level(pa.id, "gameday");
    expect(
      (
        await inServer((core) =>
          queueNudge(core, g, "cap", [pa.id, pb.id], AFTER),
        )
      ).queued,
    ).toBe(1);
    expect(await notices()).toEqual([nudgeId(g, GAME, pb)]);
  });
});

const dmGame = {
  id: "g",
  starts_at: GAME,
  previous_starts_at: GAME - 86400,
  time_zone: "America/Los_Angeles",
  opponent: "wolves",
  team_name: "Hogs",
  rink: "",
  locker_room: "",
} as Parameters<typeof movedMessage>[0];
const _waiting = {
  status: "in",
  timing: "on_time",
  note: "",
  running_late_minutes: null,
  place: 1,
} as const;

describe("DM answer buttons", () => {
  const press = (
    action: string,
    g: string,
    user: string = pa.discord,
    server = guildId,
  ) => {
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 3,
      data: { custom_id: `tm:dm:${server}:${g}:${action}` },
    });
    return { ...rest, user: { id: user, username: "Skater" } };
  };
  const member = (roles: string[]) =>
    outbound.mockImplementation(async () => Response.json({ roles }));
  const status = (g: string, p: string) =>
    inServer(
      (_, sql) =>
        sql
          .exec<{
            status: string;
            timing: string;
            version: number;
            running_late_minutes: number | null;
          }>(
            "SELECT status, timing, version, running_late_minutes FROM availability WHERE game_id = ? AND person_id = ?",
            g,
            p,
          )
          .toArray()[0],
    );

  it("answers for the presser only, in place, and is idempotent", async () => {
    await seed();
    const g = await game(nowSeconds() + 86400);
    member([role]);
    const one = press("in", g);
    const reply = (await workshop().handleDm(one)) as unknown as {
      type: number;
    };
    expect(reply.type).toBe(7);
    expect(text(reply)).toContain(`:gd:${g}:late`);
    expect((await status(g, pa.id))?.status).toBe("in");
    expect(await status(g, pb.id)).toBeUndefined();
    const again = await workshop().handleDm(press("in", g));
    expect((again as unknown as { type: number }).type).toBe(7);
    expect((await status(g, pa.id))?.version).toBe(0);
    // The same delivery repeated is answered from the ledger.
    await workshop().handleDm(one);
    expect((await status(g, pa.id))?.version).toBe(0);
  });

  it("records what each Moved DM button says, and In for Confirm I’m in on a Maybe", async () => {
    await seed();
    const g = await game(nowSeconds() + 86400);
    member([role]);
    for (const [action, stored] of [
      ["in", "in"],
      ["maybe", "maybe"],
      ["out", "out"],
      ["still-in", "in"],
    ] as const) {
      await workshop().handleDm(press("maybe", g));
      await workshop().handleDm(press(action, `mr:${g}`));
      expect((await status(g, pa.id))?.status, action).toBe(stored);
    }
  });

  it("never says You're in for a yes on the waitlist", async () => {
    await seed();
    const g = await game(nowSeconds() + 86400);
    member([role]);
    await inServer((_, sql) => saveGameSettings(sql, "t1", { max_skaters: 1 }));
    await workshop().handleDm(press("in", g, pb.discord));
    await workshop().handleDm(press("maybe", g));
    for (const subject of [g, `mr:${g}`]) {
      const reply = text(await workshop().handleDm(press("in", subject)));
      expect(reply, subject).toContain("1st on the waitlist");
      expect(reply, subject).not.toContain("You’re in");
    }
    for (const message of [
      movedMessage(dmGame, "1", true, {
        status: "in",
        reconfirm: 0,
        place: 1,
      }),
      answeredForMessage(dmGame, "1", "in", undefined, undefined, 1),
      answeredForMessage(
        dmGame,
        "1",
        "in",
        { name: "Kim", rank: "captain" },
        undefined,
        1,
      ),
    ]) {
      expect(text(message)).toContain("1st on the waitlist");
      expect(text(message)).not.toContain("You’re in");
    }
  });

  it("forgets the league counts of an earlier button before it runs", async () => {
    await seed();
    const g = await game(nowSeconds() + 86400);
    member([role]);
    const left = await runInDurableObject(workshop(), async (instance) => {
      const held = instance as unknown as { syncStatus: unknown };
      held.syncStatus = { stale: true };
      await (instance as unknown as Workshop).handleDm(press("in", g));
      return held.syncStatus;
    });
    expect(left).toBeNull();
  });

  it("accepts a DM attendance change only after screening and timeouts clear", async () => {
    expectLogs("dm_interaction_refused");
    await seed();
    const g = await game(nowSeconds() + 86400);
    for (const state of [
      { pending: true },
      {
        communication_disabled_until: new Date(
          Date.now() + 60000,
        ).toISOString(),
      },
    ]) {
      outbound.mockImplementation(async () =>
        Response.json({ roles: [role], ...state }),
      );
      expect(text(await workshop().handleDm(press("in", g)))).toContain(
        "Discord server access required",
      );
      expect(await status(g, pa.id)).toBeUndefined();
    }
    outbound.mockImplementation(async () =>
      Response.json({
        roles: [role],
        communication_disabled_until: new Date(Date.now() - 1000).toISOString(),
      }),
    );
    await workshop().handleDm(press("in", g));
    expect((await status(g, pa.id))?.status).toBe("in");
  });

  it("refuses someone who is not on the team and a game from another server", async () => {
    expectLogs("dm_interaction_refused");
    await seed();
    const g = await game(nowSeconds() + 86400);
    member([]);
    const stranger = press("in", g, "100000000000000099");
    expect(text(await workshop().handleDm(stranger))).not.toContain(
      "You’re in",
    );
    expect(
      await inServer((_, sql) =>
        sql.exec("SELECT 1 FROM availability").toArray(),
      ),
    ).toEqual([]);
    expect(
      text(
        await workshop().handleDm(
          press("in", g, pa.discord, "100000000000000099"),
        ),
      ),
    ).toContain("Use Sharpen in a server channel");
    expect(await status(g, pa.id)).toBeUndefined();
  });

  it("refuses an answer once the game is cancelled", async () => {
    await seed();
    const g = await game(nowSeconds() + 86400, { status: "cancelled" });
    member([role]);
    await workshop().handleDm(press("in", g));
    expect(await status(g, pa.id)).toBeUndefined();
  });

  it("allows Running late only after In", async () => {
    await seed();
    const g = await gameDay();
    member([role]);
    await workshop().handleDm(press("late", g));
    expect(await status(g, pa.id)).toBeUndefined();
    await workshop().handleDm(press("in", g));
    // Someone holds the captain role, so there is someone to tell.
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        ...state.storage.kv.get<object>("settings"),
        captainRoleId: role,
      });
    });
    const modal = text(await workshop().handleDm(press("late", g)));
    expect(modal).toContain(`tm:dm:${guildId}:${g}:late-submit`);
    for (const label of [
      "5 minutes",
      "10 minutes",
      "15 minutes",
      "20 minutes",
      "30 minutes or more",
    ])
      expect(modal).toContain(label);
    expect(modal).not.toContain("On time");
    expect((await status(g, pa.id))?.timing).toBe("on_time");
    const submit = (minutes: string) => {
      const {
        guild_id: _g,
        member: _m,
        ...rest
      } = interaction({
        type: 5,
        data: {
          custom_id: `tm:dm:${guildId}:${g}:late-submit`,
          components: [
            {
              type: 18,
              component: { type: 3, custom_id: "minutes", values: [minutes] },
            },
          ],
        },
      } as never);
      return { ...rest, user: { id: pa.discord, username: "Skater" } };
    };
    await workshop().handleDm(submit("20"));
    expect(await status(g, pa.id)).toMatchObject({
      timing: "late",
      running_late_minutes: 20,
    });
    const confirmed = text(await workshop().handleDm(submit("20")));
    expect(confirmed).toContain("20 minutes late");
    const told = await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec("SELECT id FROM notices WHERE id LIKE 'late:%'")
        .toArray(),
    );
    expect(told.length).toBeGreaterThan(0);
    expect(text(await workshop().handleDm(press("late", g)))).toContain(
      "On time",
    );
    await workshop().handleDm(submit("0"));
    expect(await status(g, pa.id)).toMatchObject({
      timing: "on_time",
      running_late_minutes: null,
    });
    // A value outside the choices writes nothing.
    expect(text(await workshop().handleDm(submit("7")))).toContain(
      "Choose how late",
    );
    expect((await status(g, pa.id))?.timing).toBe("on_time");
  });

  it("a replayed Running late submit writes once", async () => {
    await seed();
    const g = await gameDay();
    await answer(g, pa.id, "in");
    member([role]);
    const submit = (minutes: string) => {
      const {
        guild_id: _g,
        member: _m,
        ...rest
      } = interaction({
        id: "late-replay",
        type: 5,
        data: {
          custom_id: `tm:dm:${guildId}:${g}:late-submit`,
          components: [
            {
              type: 18,
              component: { type: 3, custom_id: "minutes", values: [minutes] },
            },
          ],
        },
      } as never);
      return { ...rest, user: { id: pa.discord, username: "Skater" } };
    };
    await workshop().handleDm(submit("10"));
    const first = await status(g, pa.id);
    await workshop().handleDm(submit("30"));
    expect(await status(g, pa.id)).toEqual(first);
    expect(first?.running_late_minutes).toBe(10);
  });

  it("refuses the Running late form to a player who is not In", async () => {
    await seed();
    const g = await gameDay();
    await answer(g, pa.id, "maybe");
    member([role]);
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 5,
      data: {
        custom_id: `tm:dm:${guildId}:${g}:late-submit`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "minutes", values: ["10"] },
          },
        ],
      },
    } as never);
    const refused = text(
      await workshop().handleDm({
        ...rest,
        user: { id: pa.discord, username: "Skater" },
      }),
    );
    expect(refused).toContain(
      "You are not in for that game. Nothing was saved",
    );
    expect((await status(g, pa.id))?.timing).toBe("on_time");
  });

  it("opens Running late on game day only", async () => {
    await seed();
    const before = await game(nowSeconds() + 86400);
    await answer(before, pa.id, "in");
    member([role]);
    expect(text(await workshop().handleDm(press("late", before)))).toContain(
      RUNNING_LATE_GAME_DAY,
    );
    const today = await gameDay();
    await answer(today, pa.id, "in");
    expect(text(await workshop().handleDm(press("late", today)))).toContain(
      `tm:dm:${guildId}:${today}:late-submit`,
    );
  });

  it("tells Out players to answer In first, with the In button on the refusal", async () => {
    await seed();
    const g = await game(nowSeconds() + 86400);
    member([role]);
    await workshop().handleDm(press("out", g));
    const refused = text(await workshop().handleDm(press("late", g)));
    expect(refused).toContain(
      "You are not in for that game. Nothing was saved",
    );
    expect(refused).toContain(`tm:dm:${guildId}:${g}:in`);
    expect(refused).not.toContain("Open Sharpen");
  });

  it("keeps the game-day DM as it was when its buttons are pressed", async () => {
    await seed();
    const g = await gameDay();
    await answer(g, pa.id, "in");
    member([role]);
    const lateModal = text(await workshop().handleDm(press(`late`, `gd:${g}`)));
    expect(lateModal).toContain(`tm:dm:${guildId}:gd:${g}:late-submit`);
    const {
      guild_id: _g,
      member: _m,
      ...picked
    } = interaction({
      type: 5,
      data: {
        custom_id: `tm:dm:${guildId}:gd:${g}:late-submit`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "minutes", values: ["10"] },
          },
        ],
      },
    } as never);
    const late = text(
      await workshop().handleDm({
        ...picked,
        user: { id: pa.discord, username: "Skater" },
      }),
    );
    for (const kept of ["dressed by", "10 minutes late"])
      expect(late).toContain(kept);
    expect(late).not.toContain("You haven’t answered");
    expect(late).toContain(`tm:dm:${guildId}:gd:${g}:out`);
    const out = text(await workshop().handleDm(press(`out`, `gd:${g}`)));
    expect(out).toContain("you are out");
    expect(out).toContain(`tm:dm:${guildId}:gd:${g}:in`);
    expect((await status(g, pa.id))?.status).toBe("out");
  });

  it("answers a saved Reminders level privately and leaves the DM alone", async () => {
    await seed();
    member([role]);
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 5,
      data: {
        custom_id: `tm:dm:${guildId}:-:reminders-submit`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "level", values: ["essentials"] },
          },
        ],
      },
    });
    const saved = (await workshop().handleDm({
      ...rest,
      user: { id: pa.discord, username: "Skater" },
    } as never)) as unknown as { type: number; data: { flags: number } };
    expect(saved.type).toBe(4);
    expect(saved.data.flags & 64).toBe(64);
  });

  it("opens the Reminders chooser with each level's description and saves the choice", async () => {
    await seed();
    member([role]);
    const open = text(await workshop().handleDm(press("reminders", "-")));
    for (const words of [
      "Your night",
      "Changes only",
      "Lineup, moves and cancelled games",
    ])
      expect(open).toContain(words);
    // A level's description names the lineup exactly when that level is sent it.
    for (const level of REMINDER_LEVELS)
      expect(level.description.toLowerCase().includes("lineup")).toBe(
        levelSends(level.value, "lineup"),
      );
    const {
      guild_id: _g,
      member: _m,
      ...rest
    } = interaction({
      type: 5,
      data: {
        custom_id: `tm:dm:${guildId}:-:reminders-submit`,
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "level", values: ["gameday"] },
          },
        ],
      },
    });
    const saved = await workshop().handleDm({
      ...rest,
      user: { id: pa.discord, username: "Skater" },
    } as never);
    expect(text(saved)).toContain("**Your night**");
    const stored = await inServer(
      (_, sql) =>
        sql
          .exec<{ reminders: string }>(
            "SELECT reminders FROM profiles WHERE person_id = ?",
            pa.id,
          )
          .one().reminders,
    );
    expect(stored).toBe("gameday");
  });
});

describe("a season that has not started", () => {
  const league = async (startsAt: number) => {
    const id = await game(startsAt);
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7', source = 'league' WHERE id = ?",
        id,
      );
    });
    return id;
  };
  const start = () =>
    inServer((_, sql) =>
      sql.exec(
        "UPDATE league_seasons SET started_at = 1 WHERE season_ref = '7'",
      ),
    );

  it("queues no nudge or game-day DM until it starts", async () => {
    await seed();
    await league(GAME);
    expect(await plan(AFTER)).toBe(0);
    expect(await notices()).toEqual([]);
    await start();
    expect(await plan(AFTER)).toBeGreaterThan(0);
  });

  it("sends no manual nudge until it starts", async () => {
    await seed();
    const id = await league(GAME);
    expect(
      await inServer((core) => queueNudge(core, id, "m", undefined, AFTER)),
    ).toMatchObject({
      queued: 0,
    });
    await start();
    expect(
      (await inServer((core) => queueNudge(core, id, "m", undefined, AFTER)))
        .queued,
    ).toBeGreaterThan(0);
  });

  it("sends no Answered for you DM until it starts, and drops a queued one", async () => {
    await seed();
    const id = await league(GAME);
    const by = { name: "Cap", rank: "captain" as const };
    expect(
      await inServer((core) =>
        queueAnsweredFor(core, id, pa.id, "in", by, AFTER),
      ),
    ).toBe(false);
    expect(await notices()).toEqual([]);
    const queued = `game:${id}:answered:${pa.discord}`;
    expect(
      await inServer((core) => noticeReady(core, queued, AFTER * 1000)),
    ).toBe("drop");
    await start();
    expect(
      await inServer((core) =>
        queueAnsweredFor(core, id, pa.id, "in", by, AFTER),
      ),
    ).toBe(true);
    expect(
      await inServer((core) => noticeReady(core, queued, AFTER * 1000)),
    ).toBe("send");
  });

  it("re-checks a game-day DM at send time: dropped before the start, sent after, dropped once the player is out", async () => {
    await seed();
    const id = await league(GAME);
    await answerAll(id);
    const notice = gameDayNoticeId(id, GAME, pc.discord);
    const ready = () =>
      inServer((core) => noticeReady(core, notice, AFTER * 1000));
    expect(await ready()).toBe("drop");
    await start();
    expect(await ready()).toBe("send");
    await answer(id, pc.id, "out");
    expect(await ready()).toBe("drop");
  });

  it("does not nudge the roster with the card when the season starts inside the nudge window", async () => {
    await seed();
    const id = await league(GAME);
    const now = GAME - 30 * 3600; // the default nudge lead is 48 hours
    await inServer((_, sql) =>
      sql.exec("UPDATE league_seasons SET started_at = ?", now),
    );
    expect(await plan(now + 60)).toBe(0);
    expect(await plan(now + 3 * 3600)).toBe(0);
    expect(await notices()).toEqual([]);
    // The manual Nudge still works for a Captain.
    expect(
      (
        await inServer((core) =>
          queueNudge(core, id, "m", undefined, GAME - 20 * 3600),
        )
      ).queued,
    ).toBeGreaterThan(0);
  });

  it("nudges at its normal time when the season started before the nudge window", async () => {
    await seed();
    await league(GAME);
    const started = GAME - 60 * 3600;
    await inServer((_, sql) =>
      sql.exec("UPDATE league_seasons SET started_at = ?", started),
    );
    expect(await plan(GAME - 40 * 3600)).toBeGreaterThan(0);
  });

  it("sends nothing in quiet hours after a start, and nothing at the start inside the window", async () => {
    await seed();
    await league(utc("2030-01-05T20:00:00Z"));
    const night = utc("2030-01-04T07:30:00Z"); // 23:30 in Los Angeles, 36 hours before the game
    await inServer((_, sql) =>
      sql.exec("UPDATE league_seasons SET started_at = ?", night),
    );
    expect(await plan(night)).toBe(0);
    expect(await notices()).toEqual([]);
  });

  it("drops a queued notice for a season that is not started", async () => {
    await seed();
    const id = await league(GAME);
    const notice = nudgeNoticeId(id, GAME, pa.discord);
    expect(
      await inServer((core) => noticeReady(core, notice, AFTER * 1000)),
    ).toBe("drop");
    await start();
    expect(
      await inServer((core) => noticeReady(core, notice, AFTER * 1000)),
    ).toBe("send");
  });
});

describe("moves and cancellations", () => {
  const moveTo = (g: string, startsAt: number, date: string, now = AFTER) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? + 3600, local_date = ?, previous_starts_at = ?, moved_at = ?, revision = revision + 1 WHERE id = ?",
        startsAt,
        startsAt,
        date,
        GAME,
        now,
        g,
      );
      onChanged(sql, g, before, now);
    });
  const callOff = (g: string, status = "cancelled", now = AFTER) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET status = ?, revision = revision + 1 WHERE id = ?",
        status,
        g,
      );
      onChanged(sql, g, before, now);
    });
  const reconfirm = (g: string) =>
    inServer((_, sql) =>
      sql
        .exec<{ person_id: string; reconfirm: number }>(
          "SELECT person_id, reconfirm FROM availability WHERE game_id = ? ORDER BY person_id",
          g,
        )
        .toArray()
        .map((r) => r.reconfirm),
    );
  const dms = async () =>
    (await notices()).filter((id) => /:(moved|cancelled):/.test(id));
  const planned = (g: string) =>
    inServer((_, sql) =>
      sql
        .exec<{ id: string }>(
          "SELECT id FROM posts WHERE id LIKE ?",
          `game:${g}:%`,
        )
        .toArray()
        .map((r) => r.id),
    );
  const insertCard = (g: string, messageId: string | null) =>
    inServer((_, sql) =>
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, message_id) VALUES (?, 'game-card', 'c', 1, 1, 1, 'team', ?)",
        `game:${g}:card`,
        messageId,
      ),
    );

  it("drops an unposted card so it is planned again for the new time, and keeps a posted one", async () => {
    await seed();
    const g = await game(GAME);
    await insertCard(g, null);
    await moveTo(g, GAME + 3600, "2030-01-03");
    expect(await planned(g)).toEqual([]);
    const posted = await game(GAME);
    await insertCard(posted, "m1");
    await moveTo(posted, GAME + 3600, "2030-01-03");
    expect(await planned(posted)).toEqual([`game:${posted}:card`]);
    const revision = await inServer((_, sql) =>
      sql
        .exec<{ revision: number; expires_at: number }>(
          "SELECT revision, expires_at FROM posts WHERE id = ?",
          `game:${posted}:card`,
        )
        .one(),
    );
    expect(revision.revision).toBe(1);
    expect(revision.expires_at).toBe((GAME + 3600) * 1000);
  });

  it("asks again after a date change and keeps answers after a time change on the same day", async () => {
    await seed();
    const same = await game(GAME);
    await answerAll(same);
    await moveTo(same, GAME + 3600, "2030-01-03");
    expect(await reconfirm(same)).toEqual([0, 0, 0]);
    expect(await dms()).toEqual(
      [pb, pc]
        .map((p) => `game:${same}:moved:${GAME + 3600}:s:${p.discord}`)
        .sort(),
    );
    const other = await game(GAME);
    await answerAll(other);
    await moveTo(other, GAME + 86400, "2030-01-04");
    expect(await reconfirm(other)).toEqual([1, 1, 1]);
    expect(await notices()).toContain(
      `game:${other}:moved:${GAME + 86400}:r:${pc.discord}`,
    );
  });

  it("queues each moved DM once however often the change is delivered", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await moveTo(g, GAME + 86400, "2030-01-04");
    const first = await dms();
    // The same change delivered again, as after a restart before the DMs went out.
    await inServer((_, sql) => {
      const row = sql.exec<never>("SELECT * FROM games WHERE id = ?", g).one();
      onChanged(
        sql,
        g,
        {
          ...(row as object),
          local_date: "2030-01-03",
          starts_at: GAME,
        } as never,
        AFTER,
      );
    });
    expect(await dms()).toEqual(first);
    expect(first).toHaveLength(2);
    await evictDurableObject(workshop());
    expect(await dms()).toEqual(first);
  });

  it("stops every pending post and DM of a cancelled game and tells the players who answered", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await plan(AFTER);
    await insertCard(g, null);
    expect((await notices()).some((id) => id.startsWith(`game:${g}:`))).toBe(
      true,
    );
    await callOff(g);
    expect(
      await inServer((_, sql) =>
        sql
          .exec(
            "SELECT 1 FROM posts WHERE id = ? AND active = 1",
            `game:${g}:card`,
          )
          .toArray(),
      ),
    ).toEqual([]);
    expect(await notices()).toEqual(
      [pb, pc].map((p) => `game:${g}:cancelled:1:${p.discord}`).sort(),
    );
  });

  it("calls a postponed game off like a cancelled one", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await callOff(g, "postponed");
    expect((await dms()).length).toBe(2);
  });

  it("takes back the Cancelled DM when the game is restored", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await callOff(g);
    await inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET status = 'scheduled', revision = revision + 1 WHERE id = ?",
        g,
      );
      onChanged(sql, g, before, AFTER);
    });
    expect(await dms()).toEqual([]);
  });

  it("sends moved and cancelled DMs on every level, and none to a player who did not answer", async () => {
    await seed();
    for (const value of ["all", "gameday", "essentials"]) {
      await inServer((_, sql) => sql.exec("DELETE FROM notices"));
      for (const p of players) await level(p.id, value);
      const g = await game(GAME);
      await answerAll(g);
      await callOff(g);
      expect(await dms()).toHaveLength(2);
    }
  });

  it("asks a Maybe for I’m in or Still maybe, with these ids", () => {
    const buttons = (status: "in" | "maybe") =>
      [
        ...JSON.stringify(
          movedMessage(
            {
              id: "g",
              starts_at: GAME,
              previous_starts_at: GAME - 86400,
              time_zone: "America/Los_Angeles",
              opponent: "wolves",
              team_name: "Hogs",
            } as Parameters<typeof movedMessage>[0],
            "1",
            true,
            { status, reconfirm: 1 },
          ),
        ).matchAll(/"label":"([^"]+)","custom_id":"[^"]*:([a-z-]+)"/g),
      ].map(([, label, action]) => [label, action]);
    expect(buttons("maybe")).toEqual([
      ["I’m in", "in"],
      ["Still maybe", "maybe"],
      ["Out", "out"],
      ["Calendar", "calendar"],
    ]);
    expect(buttons("in")).toEqual([
      ["Confirm I’m in", "still-in"],
      ["Out", "out"],
      ["Calendar", "calendar"],
    ]);
  });

  it("tells a sub who is in that the game moved or was called off, with the request's own buttons", async () => {
    await seed();
    const ready = (id: string) =>
      inServer((core) => noticeReady(core, id, AFTER * 1000));
    const mine = async () =>
      (await dms()).filter((id) => id.endsWith(guest.discord));
    const g = await game(GAME);
    const ask = await subIn(g);
    await moveTo(g, GAME + 3600, "2030-01-03");
    const same = `game:${g}:moved:${GAME + 3600}:s:${guest.discord}`;
    expect(await mine()).toEqual([same]);
    expect(await ready(same)).toBe("send");
    const first = await messageOf(same);
    expect(first).toContain("You are in until you say otherwise");
    expect(first).toContain(`${ask}:sub-decline`);
    expect(first).not.toContain("sub-accept");
    await moveTo(g, GAME + 86400, "2030-01-04");
    const asked = `game:${g}:moved:${GAME + 86400}:r:${guest.discord}`;
    expect(await ready(same)).toBe("drop");
    expect(await ready(asked)).toBe("send");
    const second = await messageOf(asked);
    expect(second).toContain(`${ask}:sub-accept`);
    expect(second).toContain("Confirm I’m in");
    expect(second).toContain(`${ask}:sub-decline`);
    // A sub who gave the spot back has nothing to hear.
    await inServer((_, sql) => {
      sql.exec("UPDATE sub_ask_people SET state = 'declined'");
      sql.exec("UPDATE availability SET status = 'out'");
    });
    expect(await ready(asked)).toBe("drop");
    const off = await game(GAME);
    await subIn(off);
    await callOff(off);
    const cancelled = `game:${off}:cancelled:1:${guest.discord}`;
    expect(await mine()).toContain(cancelled);
    expect(await ready(cancelled)).toBe("send");
  });

  it("names the team's next game under a cancelled one to a player, never to a sub", async () => {
    await seed();
    const off = await game(GAME);
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET opponent = 'Northshore' WHERE id = ?", off),
    );
    const later = await game(GAME + 7 * 86400);
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET opponent = 'Fog Hawks' WHERE id = ?", later),
    );
    await answer(off, pb.id, "in");
    await subIn(off);
    await callOff(off);
    const said = async (who: { discord: string }) => {
      const id = `game:${off}:cancelled:1:${who.discord}`;
      expect(
        await inServer((core) => noticeReady(core, id, AFTER * 1000)),
      ).toBe("send");
      return messageOf(id);
    };
    expect(await said(pb)).toContain("Fog Hawks");
    const sub = await said(guest);
    expect(sub).toContain("Northshore");
    expect(sub).not.toContain("Fog Hawks");
  });

  const held = (id: string) =>
    inServer((core) => noticeReady(core, id, AFTER * 1000));
  const movedId = (
    g: string,
    at: number,
    kind: "r" | "s",
    who: { discord: string },
  ) => `game:${g}:moved:${at}:${kind}:${who.discord}`;

  it.each([
    ["a player", pc, "mr:"],
    ["a sub", guest, ":sub-accept"],
  ])(
    "still asks %s about the new date when the time is corrected before the DM goes",
    async (_, who, ask) => {
      await seed();
      const g = await game(GAME);
      await answerAll(g);
      await subIn(g);
      await moveTo(g, GAME + 86400, "2030-01-04");
      await moveTo(g, GAME + 90000, "2030-01-04");
      expect(await held(movedId(g, GAME + 86400, "r", who))).toBe("drop");
      const id = movedId(g, GAME + 90000, "s", who);
      expect(await held(id)).toBe("send");
      const message = await messageOf(id);
      expect(message).toContain("Confirm I’m in");
      expect(message).toContain(ask);
    },
  );

  it.each([
    ["a player", pc],
    ["a sub", guest],
  ])(
    "tells %s who noted them in the moved DM, in place of the noted one",
    async (_, who) => {
      await seed();
      const g = await game(GAME);
      await answerAll(g);
      await subIn(g, true);
      await inServer((_, sql) =>
        sql.exec(
          "UPDATE availability SET set_by = 'pb' WHERE game_id = ? AND person_id = ?",
          g,
          who.id,
        ),
      );
      await inServer((core) =>
        queueAnsweredFor(
          core,
          g,
          who.id,
          "in",
          { name: "pb", rank: "captain" },
          AFTER,
        ),
      );
      const answered = (await notices()).find((id) =>
        id.includes(":answered:"),
      );
      await moveTo(g, GAME + 86400, "2030-01-04");
      expect(await held(answered ?? "")).toBe("drop");
      const id = movedId(g, GAME + 86400, "r", who);
      expect(await held(id)).toBe("send");
      expect(await messageOf(id)).toContain("pb marked you In. Still in?");
    },
  );

  it("names nobody in the moved DM of a player's own answer", async () => {
    await seed();
    const g = await game(GAME);
    await answer(g, pc.id, "in");
    await inServer((_, sql) =>
      sql.exec("UPDATE availability SET set_by = person_id"),
    );
    await moveTo(g, GAME + 86400, "2030-01-04");
    const id = movedId(g, GAME + 86400, "r", pc);
    expect(await held(id)).toBe("send");
    expect(await messageOf(id)).not.toContain("marked you");
  });

  it("links no channel from the moved message", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await subIn(g);
    await insertCard(g, "555");
    await moveTo(g, GAME + 3600, "2030-01-03");
    const link = `https://discord.com/channels/${guildId}/c/555`;
    for (const who of [pc, guest]) {
      const id = movedId(g, GAME + 3600, "s", who);
      expect(await held(id)).toBe("send");
      expect(await messageOf(id)).not.toContain(link);
    }
  });

  it.each([
    [
      "moved",
      "UPDATE games SET starts_at = starts_at + 900 WHERE id = ?",
      (g: string) => moveTo(g, GAME + 3600, "2030-01-03"),
    ],
    [
      "cancelled",
      "UPDATE games SET status = 'scheduled' WHERE id = ?",
      (g: string) => callOff(g),
    ],
  ])(
    "drops a %s DM that stops holding while the channel opens",
    async (_, undo, change) => {
      await seed();
      const g = await game(GAME);
      await answer(g, pc.id, "in");
      await change(g);
      expect(await dms()).toHaveLength(1);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(AFTER * 1000));
      await plan(AFTER);
      let opened = 0;
      const bodies: string[] = [];
      await runInDurableObject(workshop(), async (instance, state) => {
        outbound.mockImplementation(async (url, init) => {
          if (String(url).endsWith("/users/@me/channels")) {
            opened += 1;
            state.storage.sql.exec(undo, g);
          } else bodies.push(String(init?.body));
          return Response.json({ id: nextId() });
        });
        await (
          instance as unknown as { deliverNotices(): Promise<void> }
        ).deliverNotices();
      });
      expect(opened).toBe(1);
      expect(bodies).toEqual([]);
    },
  );

  it("drops a moved DM when the game moved again or the player answered, and a cancelled one after a restore", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await moveTo(g, GAME + 86400, "2030-01-04");
    const id = `game:${g}:moved:${GAME + 86400}:r:${pc.discord}`;
    const ready = (notice: string) =>
      inServer((core) => noticeReady(core, notice, AFTER * 1000));
    expect(await ready(id)).toBe("send");
    await answer(g, pc.id, "in");
    expect(await ready(id)).toBe("drop");
    await moveTo(g, GAME + 2 * 86400, "2030-01-05");
    expect(await ready(`game:${g}:moved:${GAME + 86400}:r:${pb.discord}`)).toBe(
      "drop",
    );
  });

  const restore = (g: string, startsAt?: number, date?: string, now = AFTER) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET status = 'scheduled', starts_at = COALESCE(?, starts_at), local_date = COALESCE(?, local_date), moved_at = ?, revision = revision + 1 WHERE id = ?",
        startsAt ?? null,
        date ?? null,
        startsAt ? now : null,
        g,
      );
      onChanged(sql, g, before, now);
    });

  it("nudges again after a cancel and restore when the first nudge never went out", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await inServer((core) => planNotices(core, utc("2030-01-02T00:00:00Z")));
    expect((await notices()).some((id) => id.includes(":nudge:"))).toBe(true);
    await callOff(g);
    await restore(g);
    await inServer((core) => planNotices(core, utc("2030-01-02T00:00:00Z")));
    expect(
      (await notices()).filter((id) => id.includes(":nudge:")),
    ).toHaveLength(2);
  });

  it("treats a postponed game that returns on another date as a move", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await insertCard(g, null);
    await callOff(g, "postponed");
    await restore(g, GAME + 86400 * 20, "2030-01-23");
    expect(await reconfirm(g)).toEqual([1, 1, 1]);
    // The channel's new message asks the team for the new date; nobody gets a second one.
    expect((await dms()).filter((id) => id.includes(":moved:"))).toEqual([]);
    // The stopped card is planned again for the new date, not re-activated with its old time.
    expect(await planned(g)).toEqual([]);
  });

  it("flags a published lineup when a postponed game returns at a new time", async () => {
    await seed();
    const g = await game(GAME);
    await callOff(g, "postponed");
    const seen: string[] = [];
    const undo = onGameChanged(({ kind }) => seen.push(kind));
    await restore(g, GAME + 3600, "2030-01-03");
    undo();
    expect(seen).toEqual(["moved"]);
  });

  it("tells a player who has not answered again about a second move and a cancellation", async () => {
    await seed();
    const g = await game(GAME);
    await answerAll(g);
    await moveTo(g, GAME + 86400, "2030-01-04");
    await inServer((_, sql) => sql.exec("DELETE FROM notices"));
    await inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET starts_at = ?, local_date = '2030-01-05', moved_at = ?, revision = revision + 1 WHERE id = ?",
        GAME + 2 * 86400,
        AFTER,
        g,
      );
      onChanged(sql, g, before, AFTER);
    });
    expect(await dms()).toHaveLength(2);
    await inServer((_, sql) => sql.exec("DELETE FROM notices"));
    await callOff(g);
    expect(await dms()).toEqual(
      [pb, pc].map((p) => `game:${g}:cancelled:3:${p.discord}`).sort(),
    );
  });

  it("keeps a skipped game skipped across a date move", async () => {
    await seed();
    const g = await game(GAME);
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at)
         VALUES (?, ?, 'out', 'away', 'test', 0, 0)`,
        g,
        pa.id,
      ),
    );
    await moveTo(g, GAME + 86400, "2030-01-04");
    expect(await reconfirm(g)).toEqual([0]);
  });

  it("releases a moved DM queued in quiet hours at once, for the ring table to time", async () => {
    await seed();
    // 23:40 in Los Angeles; quiet hours end at 08:00 the next morning.
    const night = utc("2030-01-04T07:40:00Z");
    const morning = utc("2030-01-04T16:00:00Z");
    const later = await game(morning + 86400);
    await answerAll(later);
    const soon = await game(morning - 3600);
    await answerAll(soon);
    await inServer((_, sql) => {
      for (const [g, to] of [
        [later, morning + 86400 * 2],
        [soon, morning - 1800],
      ] as const) {
        const before = sql
          .exec<never>("SELECT * FROM games WHERE id = ?", g)
          .one();
        sql.exec(
          "UPDATE games SET starts_at = ?, moved_at = ?, revision = revision + 1 WHERE id = ?",
          to,
          night,
          g,
        );
        onChanged(sql, g, before, night);
      }
    });
    await inServer((core) => planNotices(core, night));
    const due = (g: string) =>
      inServer((_, sql) =>
        sql
          .exec<{ next_attempt: number }>(
            "SELECT DISTINCT next_attempt FROM notices WHERE id LIKE ?",
            `game:${g}:moved:%`,
          )
          .toArray()
          .map((r) => r.next_attempt),
      );
    expect(await due(later)).toEqual([night * 1000]);
    expect(await due(soon)).toEqual([night * 1000]);
  });

  it("keeps the DMs of a move across a DST night on the new local day", async () => {
    await seed();
    // 2030-03-10 02:00 is the spring-forward night in Los Angeles; the date changes, so players are asked again.
    const before = utc("2030-03-10T09:00:00Z");
    const after = utc("2030-03-11T09:00:00Z");
    const g = await game(before, { date: "2030-03-10" });
    await answerAll(g);
    await moveTo(g, after, "2030-03-11", before - 3 * 86400);
    expect(await reconfirm(g)).toEqual([1, 1, 1]);
    const [id] = await dms();
    expect(id).toContain(`:moved:${after}:r:`);
  });
});

describe("moves, cancellations and lineups before the season starts", () => {
  const unstarted = async () => {
    await seed();
    const id = await game(GAME);
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', '1', '7', 0)",
      );
      sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '7', source = 'league' WHERE id = ?",
        id,
      );
    });
    await answerAll(id);
    return id;
  };
  const change = (g: string, set: string, ...values: (string | number)[]) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        `UPDATE games SET ${set}, revision = revision + 1 WHERE id = ?`,
        ...values,
        g,
      );
      onChanged(sql, g, before, AFTER);
    });
  const reconfirm = (g: string) =>
    inServer((_, sql) =>
      sql
        .exec<{ reconfirm: number }>(
          "SELECT reconfirm FROM availability WHERE game_id = ?",
          g,
        )
        .toArray()
        .map((r) => r.reconfirm),
    );

  it("tells nobody of a move or a reconfirm request, and the move still happens", async () => {
    const g = await unstarted();
    await change(
      g,
      "starts_at = ?, ends_at = ? + 3600, local_date = '2030-01-05'",
      GAME + 2 * 86400,
      GAME + 2 * 86400,
    );
    expect(await notices()).toEqual([]);
    expect((await reconfirm(g)).every((r) => r === 1)).toBe(true);
    const row = await inServer((_, sql) =>
      sql
        .exec<{ starts_at: number }>(
          "SELECT starts_at FROM games WHERE id = ?",
          g,
        )
        .one(),
    );
    expect(row.starts_at).toBe(GAME + 2 * 86400);
  });

  it("tells nobody of a cancellation, and the cancel still happens", async () => {
    const g = await unstarted();
    await change(g, "status = ?", "cancelled");
    expect(await notices()).toEqual([]);
    const row = await inServer((_, sql) =>
      sql
        .exec<{ status: string }>("SELECT status FROM games WHERE id = ?", g)
        .one(),
    );
    expect(row.status).toBe("cancelled");
  });

  it("queues no Lineup changed DM, and drops one that was queued", async () => {
    const g = await unstarted();
    expect(
      await inServer((core) =>
        queueLineupChanged(core, g, [{ personId: pc.id, after: null }], AFTER),
      ),
    ).toBe(0);
    expect(await notices()).toEqual([]);
    const queued = lineupNoticeId(g, GAME, pc.discord);
    expect(
      await inServer((core) => noticeReady(core, queued, AFTER * 1000)),
    ).toBe("drop");
  });
});

describe("game-day DM edits", () => {
  const calls: {
    method: string;
    url: string;
    body: Record<string, unknown>;
  }[] = [];
  const discord = (editStatus = 200) => {
    calls.length = 0;
    outbound.mockImplementation(async (url, init) => {
      const call = {
        method: init?.method ?? "GET",
        url: String(url),
        body: init?.body ? sentBody(init.body) : {},
      };
      calls.push(call);
      if (call.method === "PATCH" && editStatus !== 200)
        return new Response("{}", { status: editStatus });
      return Response.json({ id: "900000000000000001" });
    });
  };
  const edits = () => calls.filter((c) => c.method === "PATCH");
  const posts = () => calls.filter((c) => c.url.endsWith("/messages"));
  const alarm = async () => {
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
    await runDurableObjectAlarm(workshop());
  };
  const due = () =>
    inServer((_, sql) => sql.exec("UPDATE notices SET next_attempt = 0"));
  const queued = () =>
    inServer((_, sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM notices")
        .toArray()
        .map((r) => r.id),
    );
  const setLocker = (g: string, value: string, at = Date.now()) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET locker_room = ?, revision = revision + 1 WHERE id = ?",
        value,
        g,
      );
      onChanged(sql, g, before, Math.floor(at / 1000));
    });
  /** A game three hours out whose game-day DM to the In player was delivered. */
  const sentGame = async (locker = "") => {
    vi.setSystemTime(new Date("2030-01-01T17:00:00Z"));
    await seed();
    const startsAt = nowSeconds() + 3 * 3600;
    const g = await game(startsAt);
    await answerAll(g);
    // Only the In player is sent anything.
    for (const p of [pa, pb, pd]) await level(p.id, "essentials");
    if (locker)
      await inServer((_, sql) =>
        sql.exec("UPDATE games SET locker_room = ? WHERE id = ?", locker, g),
      );
    discord();
    await inServer((core, sql) => {
      enqueueNotice(core.storage, {
        id: gameDayNoticeId(g, startsAt, pc.discord),
        userId: pc.discord,
        ring: "dm.night",
        startsAt: null,
        module: "team",
        message: { flags: 0, content: "x" } as never,
      });
      // As the planner records it, so it does not queue the DM again.
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES (?, ?, 0, 'gameday')",
        g,
        pc.id,
      );
    });
    await alarm();
    expect(posts()).toHaveLength(1);
    return g;
  };

  it("edits the sent DM in place once the locker room is set", async () => {
    const g = await sentGame();
    expect(JSON.stringify(posts()[0]?.body)).not.toContain("room 5");
    await setLocker(g, "LR5");
    await due();
    await alarm();
    expect(posts()).toHaveLength(1);
    expect(edits()).toHaveLength(1);
    expect(edits()[0]?.url).toContain("/messages/900000000000000001");
    expect(JSON.stringify(edits()[0]?.body)).toContain("room 5");
    expect(await queued()).toEqual([]);
    // A repeated tick edits nothing more.
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
  });

  it("edits the sent DM in place when the game's time changes", async () => {
    const g = await sentGame();
    const moved = nowSeconds() + 4 * 3600;
    await inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET starts_at = ?, revision = revision + 1 WHERE id = ?",
        moved,
        g,
      );
      onChanged(sql, g, before, nowSeconds());
    });
    await due();
    await alarm();
    // The moved notice goes out as before; no second game-day DM does.
    expect(
      posts().filter((c) => JSON.stringify(c.body).includes("dressed by")),
    ).toHaveLength(1);
    expect(edits()).toHaveLength(1);
    expect(JSON.stringify(edits()[0]?.body)).toContain("dressed by 12:50 PM");
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
  });

  const waiting = async () =>
    (await queued()).filter((id) => id.includes(":gdedit:"));
  const setTime = (g: string, startsAt: number) =>
    inServer((_, sql) => {
      const before = sql
        .exec<never>("SELECT * FROM games WHERE id = ?", g)
        .one();
      sql.exec(
        "UPDATE games SET starts_at = ?, revision = revision + 1 WHERE id = ?",
        startsAt,
        g,
      );
      onChanged(sql, g, before, nowSeconds());
    });

  it("does not call a game on another day today after a move", async () => {
    const g = await sentGame();
    const moved = nowSeconds() + 30 * 3600;
    await setTime(g, moved);
    await due();
    await alarm();
    // The ticket's picture carries the new day; the words never say today.
    const body = JSON.stringify(edits()[0]?.body);
    expect(body).not.toMatch(/today/i);
  });

  it("sends no edit to a player who opted out or blocked DMs since", async () => {
    const g = await sentGame();
    await level(pc.id, "essentials");
    await setTime(g, nowSeconds() + 4 * 3600);
    await due();
    await alarm();
    expect(edits()).toHaveLength(0);
    await level(pc.id, "all");
    await inServer((_, sql) =>
      sql.exec(
        "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        pc.discord,
      ),
    );
    // A teammate who was told of the first move has that message edited; theirs is not the matter here.
    await inServer((_, sql) =>
      sql.exec(
        "DELETE FROM person_messages WHERE kind = 'change' AND user_id != ?",
        pc.discord,
      ),
    );
    await setTime(g, nowSeconds() + 5 * 3600);
    await due();
    await alarm();
    expect(edits()).toHaveLength(0);
  });

  it("edits nothing for a cancelled game or a DM that never went out", async () => {
    const g = await sentGame();
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = ?", g),
    );
    await setTime(g, nowSeconds() + 4 * 3600);
    expect(await waiting()).toEqual([]);
    await inServer((_, sql) =>
      sql.exec("DELETE FROM person_messages WHERE game_id = ?", g),
    );
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'scheduled' WHERE id = ?", g),
    );
    await setTime(g, nowSeconds() + 5 * 3600);
    expect(await waiting()).toEqual([]);
    await due();
    await alarm();
    expect(edits()).toHaveLength(0);
  });

  it("keeps a queued edit until it is sent and does not repeat it", async () => {
    const g = await sentGame();
    const moved = nowSeconds() + 4 * 3600;
    await setTime(g, moved);
    // Nothing has been delivered yet, as after a restart: the edit waits in storage.
    expect(await waiting()).toHaveLength(1);
    await setTime(g, moved);
    expect(await waiting()).toHaveLength(1);
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
    await setTime(g, moved);
    expect(await waiting()).toEqual([]);
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
  });

  it("edits nothing when the locker room was set before the DM", async () => {
    const g = await sentGame("LR5");
    expect(JSON.stringify(posts()[0]?.body)).toContain("room 5");
    await setLocker(g, "LR5");
    expect(await queued()).toEqual([]);
  });

  it("makes one edit with the last value for changes in a burst", async () => {
    const g = await sentGame();
    await setLocker(g, "LR5");
    await setLocker(g, "LR6");
    expect(await queued()).toHaveLength(1);
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
    expect(JSON.stringify(edits()[0]?.body)).toContain("room 6");
  });

  it("takes the buttons off once at puck drop", async () => {
    const g = await sentGame();
    vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
    await alarm();
    await alarm();
    expect(edits()).toHaveLength(1);
    expect(JSON.stringify(edits()[0]?.body)).not.toContain(`gd:${g}:`);
    await alarm();
    expect(edits()).toHaveLength(1);
    expect(await queued()).toEqual([]);
  });

  it("says the room changed in a new message", async () => {
    const g = await sentGame("LR3");
    await setLocker(g, "LR5");
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
    expect(posts()).toHaveLength(2);
    expect(JSON.stringify(posts()[1]?.body)).toContain("room 5 now, not 3");
    expect(JSON.stringify(posts()[1]?.body)).toContain("attachment://");
  });

  it("drops the edit when the DM is gone, without retrying or sending a new DM", async () => {
    const g = await sentGame();
    await setLocker(g, "LR5");
    discord(404);
    await due();
    await alarm();
    expect(edits()).toHaveLength(1);
    expect(posts()).toHaveLength(0);
    expect(await queued()).toEqual([]);
  });

  it("forgets the sent DM when its team's games are removed", async () => {
    const g = await sentGame();
    const left = await inServer((_, sql) => {
      const team = sql
        .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", g)
        .one().team_id;
      const before = sql
        .exec("SELECT 1 FROM person_messages WHERE kind = 'night'")
        .toArray().length;
      sql.exec("UPDATE games SET status = 'cancelled' WHERE team_id = ?", team);
      removeTeamGames(sql, team);
      return {
        before,
        after: sql
          .exec("SELECT 1 FROM person_messages WHERE kind = 'night'")
          .toArray().length,
      };
    });
    expect(left).toEqual({ before: 1, after: 0 });
  });

  it("does not mark DMs blocked when Discord refuses the edit", async () => {
    const g = await sentGame();
    await setLocker(g, "LR5");
    discord(403);
    await due();
    await alarm();
    const blocked = await inServer(
      (_, sql) =>
        sql
          .exec("SELECT 1 FROM dm_channels WHERE blocked_at IS NOT NULL")
          .toArray().length,
    );
    expect(blocked).toBe(0);
    expect(await queued()).toEqual([]);
  });

  it("holds the edit while the server is paused and applies it after the resume", async () => {
    const g = await sentGame();
    await setLocker(g, "LR5");
    await due();
    await inServer((core) => core.storage.kv.put("suspended", { at: 0 }));
    await alarm();
    expect(edits()).toHaveLength(0);
    expect(await queued()).toHaveLength(1);
    await inServer((core) => core.storage.kv.delete("suspended"));
    await alarm();
    expect(edits()).toHaveLength(1);
  });
});

describe("games to answer, all in one message", () => {
  const sent: { method: string; url: string; body: string }[] = [];
  const discord = () => {
    sent.length = 0;
    outbound.mockImplementation(async (url, init) => {
      sent.push({
        method: init?.method ?? "GET",
        url: String(url),
        body: String(init?.body ?? ""),
      });
      return Response.json({ id: "900000000000000001" });
    });
  };
  const posts = () => sent.filter((c) => c.url.endsWith("/messages"));
  const edits = () => sent.filter((c) => c.method === "PATCH");
  const tick = async () => {
    await inServer((_, sql) => sql.exec("UPDATE notices SET next_attempt = 0"));
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
    await runDurableObjectAlarm(workshop());
  };
  /** Noon in Los Angeles, four games starting `apart` days apart, only the player without an answer being asked. */
  const fourGames = async (apart = 1) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
    await seed();
    for (const p of [pb, pc, pd]) await level(p.id, "essentials");
    const ids: string[] = [];
    // The first is a day out, so it is due at once.
    for (let n = 0; n < 4; n++)
      ids.push(await game(nowSeconds() + (1 + n * apart) * 86_400));
    discord();
    return ids;
  };

  it("asks about four games in one message, once, through a restart", async () => {
    await fourGames();
    await plan();
    expect(await notices()).toHaveLength(1);
    await tick();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toContain("4 games to answer");
    await evictDurableObject(workshop());
    vi.setSystemTime(new Date(Date.now() + 86_400_000));
    await tick();
    expect(posts()).toHaveLength(1);
  });

  it("still reminds for a listed game when that game falls due", async () => {
    await fourGames(7);
    await plan();
    await tick();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toContain("4 games to answer");
    // The second game, eight days out at first, is now two days out.
    vi.setSystemTime(new Date(Date.now() + 6 * 86_400_000));
    await plan();
    await tick();
    expect(posts()).toHaveLength(2);
    expect(posts()[1]?.body).toContain("3 games to answer");
    await plan();
    await tick();
    expect(posts()).toHaveLength(2);
  });

  it("sends no listed game once the team's reminder is turned off", async () => {
    await fourGames(7);
    await plan();
    await inServer((_, sql) => saveGameSettings(sql, "t1", { nudge: false }));
    await tick();
    expect(posts()).toHaveLength(0);
  });

  it("edits the message when a game is answered elsewhere, then says all answered", async () => {
    const [first = "", ...rest] = await fourGames();
    await plan();
    await tick();
    await answer(first, pa.id, "in");
    await plan();
    await tick();
    expect(posts()).toHaveLength(1);
    expect(edits()).toHaveLength(1);
    expect(edits()[0]?.url).toContain("/messages/900000000000000001");
    expect(edits()[0]?.body).toContain("3 games to answer");
    for (const id of rest) await answer(id, pa.id, "out");
    await plan();
    await tick();
    expect(edits()).toHaveLength(2);
    expect(edits()[1]?.body).toContain("All answered");
    await tick();
    expect(edits()).toHaveLength(2);
  });

  it("leaves out what was answered while the message was waiting", async () => {
    const [first = ""] = await fourGames();
    await plan();
    await answer(first, pa.id, "in");
    await tick();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toContain("3 games to answer");
  });

  it("sends nothing to closed direct messages", async () => {
    await fourGames();
    await inServer((_, sql) =>
      sql.exec(
        "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        pa.discord,
      ),
    );
    await plan();
    await tick();
    expect(posts()).toHaveLength(0);
  });

  it("waits out the night", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 11 pm in Los Angeles.
    vi.setSystemTime(new Date("2030-01-02T07:00:00Z"));
    await seed();
    for (const p of [pb, pc, pd]) await level(p.id, "essentials");
    await game(nowSeconds() + 2 * 86_400);
    discord();
    await plan();
    await tick();
    expect(posts()).toHaveLength(0);
  });
});

describe("a game's own reminder", () => {
  const DAY = 86_400;
  /** When the reminder for `GAME` is due: two days before, noon in Los Angeles. */
  const DUE = GAME - 2 * DAY;
  /** Who was asked: the reminders queued since the last look. */
  const asked = () =>
    inServer((_, sql) =>
      sql
        .exec<{ id: string }>(
          "DELETE FROM notices WHERE id LIKE '%:nudge:%' RETURNING id",
        )
        .toArray()
        .map((row) => row.id)
        .sort(),
    );
  const both = (g: string, startsAt: number) =>
    [nudgeId(g, startsAt, pa), nudgeId(g, startsAt, pb)].sort();
  const reach = (g: string, now: number) =>
    inServer((_, sql) => nudgeReach(sql, g, now).sort());
  const reminded = (g: string) =>
    inServer((_, sql) => [...lastNudges(sql, g).keys()].sort());
  const remind = (g: string, now: number) =>
    inServer((core) => queueNudge(core, g, "pc", undefined, now).queued);
  const unanswered = async (...starts: number[]) => {
    await seed();
    const ids: string[] = [];
    for (const startsAt of starts) {
      const g = await game(startsAt);
      await answerAll(g);
      ids.push(g);
    }
    return ids;
  };

  it("is the shared message for games due within a day, once", async () => {
    const [g = ""] = await unanswered(GAME, GAME + DAY, GAME + 2 * DAY + 1);
    await plan(DUE);
    expect(await asked()).toEqual(both(g, GAME));
    await plan(DUE);
    await evictDurableObject(workshop());
    // The second game falls due: its reminder was the shared message.
    await plan(DUE + DAY);
    expect(await asked()).toEqual([]);
    // The third was listed more than a day before it was due.
    await plan(DUE + 2 * DAY + 1);
    expect(await asked()).toHaveLength(2);
  });

  it("is not doubled by quiet hours that hold the second game back", async () => {
    // Half past nine and half past eleven at night in Los Angeles.
    const first = utc("2030-01-04T05:30:00Z");
    const [g = ""] = await unanswered(first, first + 2 * 3600);
    await plan(first - 2 * DAY);
    expect(await asked()).toEqual(both(g, first));
    await plan(utc("2030-01-02T16:00:00Z"));
    expect(await asked()).toEqual([]);
  });

  it("is not doubled by quiet hours that bring the second game forward", async () => {
    // 11 pm, then 7:30 the next morning, reminded two hours before.
    const first = utc("2030-01-04T07:00:00Z");
    const [g = ""] = await unanswered(first, utc("2030-01-04T15:30:00Z"));
    await inServer((_, sql) =>
      saveGameSettings(sql, "t1", { nudge_minutes: 120 }),
    );
    await plan(first - 2 * 3600);
    expect(await asked()).toEqual(both(g, first));
    // Due half past five in the morning, so half past nine the evening before.
    await plan(utc("2030-01-04T05:30:00Z"));
    expect(await asked()).toEqual([]);
  });

  it("stays open to a Captain for a game that was only listed", async () => {
    const later = GAME + 7 * DAY;
    const [first = "", g = ""] = await unanswered(GAME, later);
    await plan(DUE);
    await asked();
    expect(await reach(first, DUE)).toEqual([]);
    expect(await reminded(first)).toEqual([pa.id, pb.id]);
    expect(await remind(first, DUE)).toBe(0);
    expect(await reach(g, DUE)).toEqual([pa.id, pb.id]);
    expect(await reminded(g)).toEqual([]);
    // In the same second as the listing.
    expect(await remind(g, DUE)).toBe(2);
    expect(await asked()).toEqual(both(g, later));
    expect(await reach(g, DUE)).toEqual([]);
    expect(await reminded(g)).toEqual([pa.id, pb.id]);
    expect(await remind(g, DUE)).toBe(0);
    await plan(later - 2 * DAY);
    expect(await asked()).toEqual([]);
  });

  it("counts for the Captain once the schedule has sent it", async () => {
    const later = GAME + 7 * DAY;
    const [, g = ""] = await unanswered(GAME, later);
    await plan(DUE);
    await asked();
    await plan(later - 2 * DAY);
    expect(await asked()).toEqual(both(g, later));
    expect(await reach(g, later - 2 * DAY)).toEqual([]);
    expect(await reminded(g)).toEqual([pa.id, pb.id]);
    expect(await remind(g, later - 2 * DAY)).toBe(0);
  });
});

describe("his night at practice", () => {
  const starts = utc("2030-01-02T04:15:00Z");
  let id = "";
  const practice = () =>
    ({
      id,
      team_id: "t1",
      team_name: "Owls",
      kind: "practice",
      starts_at: starts,
      time_zone: "America/Los_Angeles",
      rink: "Harbor Ice, Rink 1",
      opponent: "",
    }) as DmGame;
  const read = () =>
    inServer((core) => text(nightMessage(core, practice(), pa.id)));

  it("names the rink, and a Captain's plan only when one is set", async () => {
    await seed();
    id = await game(starts);
    expect(await read()).toContain("Harbor Ice, Rink 1");
    expect(await read()).not.toContain("plan");
    await inServer((_, sql) => {
      sql.exec("UPDATE people SET name='Kim Hollander' WHERE id=?", pb.id);
      sql.exec(
        `INSERT INTO hone_skates (id,team_id,owner,owner_person,staff,plan,at)
         VALUES ('s1','t1',?,?,1,?,0)`,
        pb.discord,
        pb.id,
        JSON.stringify({ on: starts, drills: [0, 1] }),
      );
      sql.exec("INSERT INTO hone_skaters VALUES ('s1',?)", pa.id);
    });
    const said = await read();
    expect(said).toContain("Kim’s plan");
    expect(said).toMatch(/\d+ minutes/);
    // The plan opens from More, so the evening's answers stay on one line.
    expect(said).not.toContain("section=shared");
    expect(said).toContain(`${id}:more`);
    expect(
      JSON.stringify(await inServer((core) => planOf(core, practice(), pa.id))),
    ).toContain("section=shared");
  });
});

describe("the send check and the drawing", () => {
  it("sends nothing to a player who turned messages off while the picture was drawn", async () => {
    await seed();
    const g = await gameDay();
    await answer(g, pa.id, "in");
    await inServer((core, sql) => {
      sql.exec(
        "UPDATE games SET locker_room = '5', locker_by = 'person' WHERE id = ?",
        g,
      );
      refreshRoom(sql, g);
      enqueueNotice(core.storage, {
        id: `game:${g}:newroom:3:${pa.discord}`,
        userId: pa.discord,
        ring: "dm.newRoom",
        startsAt: null,
        module: "team",
        at: Date.now() - 1,
        message: {} as Message,
      });
    });
    const calls: string[] = [];
    outbound.mockImplementation(async (url) => {
      calls.push(String(url));
      return Response.json({ id: nextId() });
    });
    // The player turns messages down while the picture is being painted.
    const draw = fakeDrawing().mockImplementation(async () => {
      await level(pa.id, "essentials");
      return PICTURE;
    });
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
    await runDurableObjectAlarm(workshop());
    expect(draw).toHaveBeenCalled();
    expect(calls.filter((url) => url.endsWith("/messages"))).toEqual([]);
    expect((await notices()).join()).not.toContain(":newroom:");
    draw.mockRestore();
  });
});
