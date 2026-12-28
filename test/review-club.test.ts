import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionConfig } from "../src/model";
import type {
  PlayerGame,
  PlayerHome,
  PlayerSchedule,
} from "../src/player/views";
import {
  reviewActor as kim,
  REVIEW_ALTERNATE,
  REVIEW_GUILD,
  REVIEW_USER,
  seedReviewClub,
} from "../src/review/club";
import { namespace } from "./helpers";
import { outbound } from "./setup";

const workshop = () => namespace().getByName(crypto.randomUUID());
type Workshop = ReturnType<typeof workshop>;
const seed = (server: Workshop) =>
  runInDurableObject(server, (_, { storage }) =>
    seedReviewClub(storage, Date.now()),
  );

async function open() {
  const server = workshop();
  await seed(server);
  const home = (await server.player(kim, "home")) as PlayerHome;
  if (!home.hero) throw new Error("No starting game");
  const { id, teamId } = home.hero.game;
  return { server, home, hero: home.hero, id, teamId };
}
const game = async (server: Workshop, id: string) =>
  (await server.player(kim, "game", { id })) as PlayerGame;

describe("Isolated review club", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2027-03-12T17:30:00-08:00"));
  });
  afterEach(() => {
    expect(outbound).not.toHaveBeenCalled();
  });

  it("opens only the two member apps with one captain, an alternate and no delivery targets", async () => {
    const { server, teamId, id, hero, home } = await open();
    const { apps } = await server.apps(kim);
    expect(apps.map((app) => app.id)).toEqual(["player", "gameday"]);
    expect(await server.signInIdentity(kim)).toEqual({
      name: "Hollander",
      number: "24",
    });
    expect(await server.player(kim, "me")).toMatchObject({
      registered: true,
      gameDay: true,
      name: "Hollander",
      numeral: "24",
      positions: ["C"],
    });
    const { view } = await server.gamedayPlayers(kim, teamId);
    expect(view?.count).toBe(16);
    const players = view?.groups.flatMap((group) => group.players) ?? [];
    expect(players.filter((p) => p.rank === "captain")).toMatchObject([
      { name: "Hollander", number: "24", rank: "captain" },
    ]);
    expect(players.some((p) => p.name !== "Hollander" && p.hasContact)).toBe(
      false,
    );
    expect(hero).toMatchObject({
      stage: "day",
      game: { teamName: "Ice Owls", mine: { status: "in" }, duties: ["pucks"] },
      lineup: { goalie: { name: "Goldberg" } },
    });
    expect(hero.lineup?.mates).toHaveLength(2);
    expect(home.lastGame?.result).toMatchObject({
      goalsFor: 4,
      goalsAgainst: 2,
      mvp: "Hollander",
    });
    expect((await server.gamedayToday(kim)).view?.games[0]?.id).toBe(id);
    expect((await server.gamedayToday({ ...kim, roles: [] })).view).toBeNull();
    expect(await server.gamedayHome(kim, teamId)).toMatchObject({
      view: {
        leagueLinked: false,
        today: {
          id,
          standing: {
            in: 12,
            hasGoalie: true,
            noReply: 2,
            lineup: "published",
          },
        },
        upcoming: [
          { standing: { lineup: "draft" } },
          { standing: { lineup: null } },
        ],
        played: [
          { result: { result: "W" }, wrapUp: false },
          { result: { result: "L" }, wrapUp: false },
        ],
      },
    });
    await runInDurableObject(server, (_, { storage: { sql } }) => {
      for (const table of [
        "posts",
        "notices",
        "replies",
        "person_phones",
        "league_jobs",
        "team_league_links",
        "usage_log",
      ])
        expect(sql.exec(`SELECT 1 FROM ${table}`).toArray(), table).toEqual([]);
      expect(
        sql
          .exec("SELECT discord_id FROM profiles ORDER BY discord_id")
          .toArray(),
      ).toEqual([
        { discord_id: REVIEW_USER },
        { discord_id: REVIEW_ALTERNATE },
      ]);
      const session = JSON.parse(
        sql.exec<{ config: string }>("SELECT config FROM sessions").one()
          .config,
      ) as SessionConfig;
      expect(session.guildId).toBe(REVIEW_GUILD);
      for (const value of [
        kim.server.id,
        kim.id,
        REVIEW_ALTERNATE,
        ...kim.roles,
        session.channelId,
        session.creatorId,
      ]) {
        expect(value).toMatch(/^\d{20}$/);
        expect(BigInt(value)).toBeGreaterThan(2n ** 64n);
      }
    });
  });

  it.each([
    [
      "2027-03-12T17:30:00-08:00",
      "2027-03-12T19:45:00-08:00",
      "2027-03-16T20:30:00-07:00",
    ],
    [
      "2027-11-05T20:05:00-07:00",
      "2027-11-05T23:15:00-07:00",
      "2027-11-09T20:30:00-08:00",
    ],
    [
      "2027-12-31T23:59:00-08:00",
      "2028-01-01T19:45:00-08:00",
      "2028-01-05T20:30:00-08:00",
    ],
  ])(
    "keeps the rink’s local dates on both calendars from %s",
    async (start, today, next) => {
      vi.setSystemTime(new Date(start));
      const { server, teamId, hero } = await open();
      const firstAt = Date.parse(today) / 1000;
      const nextAt = Date.parse(next) / 1000;
      expect(hero.game.startsAt).toBe(firstAt);
      const calendar = await server.gamedayCalendar(kim, { team: teamId });
      expect(calendar.view?.games.map((g) => g.startsAt).slice(0, 2)).toEqual([
        firstAt,
        nextAt,
      ]);
      const schedule = (await server.player(kim, "schedule")) as PlayerSchedule;
      expect(schedule.items).toMatchObject([
        {
          type: "event",
          startsAt: firstAt - 2400,
          event: { title: "Team photo" },
        },
        { type: "game", startsAt: firstAt },
        { type: "sharpening", slot: 1, startsAt: nextAt - 3600 },
        { type: "game", startsAt: nextAt, game: { mine: null } },
        { type: "game" },
      ]);
      const booking = schedule.items.find((item) => item.type === "sharpening");
      expect(
        await server.playerAction(kim, {
          action: "cancel-reservation",
          sessionId: booking?.sessionId,
          slot: 1,
          requestId: crypto.randomUUID(),
        }),
      ).toMatchObject({ result: { cancelled: { slot: 1 } } });
    },
  );

  it("lets Hollander answer, run late, hand off pucks and join the photo", async () => {
    const { server, teamId, id, hero, home } = await open();
    const act = (body: Record<string, unknown>) =>
      server.playerAction(kim, { requestId: crypto.randomUUID(), ...body });
    const next = home.stream.find((item) => item.kind === "unanswered")?.game;
    expect(
      await act({
        action: "answer",
        gameId: next?.id,
        status: "in",
        expectedStartsAt: next?.startsAt,
        expectedVersion: null,
      }),
    ).toMatchObject({ result: { answer: { status: "in" } } });
    expect((await game(server, id)).runningLate).toBe(true);
    expect(
      await act({
        action: "running-late",
        gameId: id,
        minutes: 10,
        expectedStartsAt: hero.game.startsAt,
        expectedVersion: hero.game.mine?.version,
      }),
    ).toMatchObject({ result: { answer: { timing: "late" } } });
    expect(
      await act({ action: "cant-do-it", gameId: id, duty: "pucks" }),
    ).toEqual({ result: { passed: true } });
    const duties = await server.gamedayDuties(kim, { team: teamId, game: id });
    expect(
      duties.view?.duties.find((d) => d.duty === "pucks")?.holder?.name,
    ).toBe("Dolo");
    expect(
      await act({
        action: "event-answer",
        eventId: hero.events?.[0]?.id,
        answer: "in",
        expectedVersion: null,
      }),
    ).toHaveProperty("result");
    const updated = await game(server, id);
    expect(updated.hero.events?.[0]).toMatchObject({
      myAnswer: "in",
      counts: { in: 12 },
    });
    expect(updated.game.mine?.runningLate?.minutes).toBe(10);
    const checked = (await server.gamedayGame(kim, id, null)).game;
    if (!checked || "unchanged" in checked) throw new Error("No game");
    expect(
      checked.answers.find((row) => row.personId === duties.viewer?.personId)
        ?.runningLateMinutes,
    ).toBe(10);
  });

  it("stages a lineup change and keeps the announcement across retries, restart and another sign-in", async () => {
    const { server, id, teamId, hero } = await open();
    const original = (await server.gamedayGame(kim, id, null)).game;
    if (!original || "unchanged" in original || !original.roster)
      throw new Error("No lineup");
    const move = {
      action: "roster-move",
      gameId: id,
      opId: crypto.randomUUID(),
      from: original.roster.slots.find((s) => s.slot.startsWith("S"))?.slot,
      to: "L1W1",
      expectedRevision: original.roster.revision,
    };
    const staged = await server.submitGameday(kim, move);
    expect(staged).toMatchObject({ result: { current: { staged: 2 } } });
    const edit = {
      action: "announcement-edit",
      team: teamId,
      gameId: id,
      requestId: crypto.randomUUID(),
      announcementId: hero.announcements?.[0]?.id,
      expectedVersion: 1,
      text: "Meet at the south doors.",
    };
    const saved = await server.gamedayEventAction(kim, edit);
    expect(saved).toMatchObject({
      result: { current: { version: 2, text: edit.text } },
    });
    await evictDurableObject(server);
    await seed(server);
    expect(await server.gamedayEventAction(kim, edit)).toEqual(saved);
    expect(await server.submitGameday(kim, move)).toEqual(staged);
    expect((await game(server, id)).hero.announcements?.[0]?.text).toBe(
      edit.text,
    );
    const other = await open();
    expect(other.teamId).not.toBe(teamId);
    expect(await other.server.player(kim, "game", { id })).toBeNull();
    expect(await other.server.gamedayEventAction(kim, edit)).toHaveProperty(
      "error",
    );
    expect(other.hero.announcements?.[0]?.text).toBe(
      hero.announcements?.[0]?.text,
    );
  });

  it("shows nobody what the team's film used or which credits are left", async () => {
    const { server, teamId } = await open();
    await runInDurableObject(server, (_, { storage: { sql } }) =>
      sql.exec(
        `INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES(?,1,1,1)
         ON CONFLICT(team_id) DO UPDATE SET enabled=1,plus_enabled=1,plus_granted=1`,
        teamId,
      ),
    );
    const seats = [
      [{ ...kim, permissions: "8" }, "team"],
      [kim, "gameday"],
      [kim, "player"],
    ] as const;
    for (const [actor, surface] of seats) {
      const { result } = await server.honePanel(actor, surface, teamId);
      expect(result, surface).toMatchObject({ plus: true });
      for (const kept of ["usage", "credits", "jobs"])
        expect(result, surface).not.toHaveProperty(kept);
    }
  });

  it("ignores local preview's internal object name without admitting application data", async () => {
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS __miniflare_do_name (name TEXT)",
      );
      storage.sql.exec("INSERT INTO __miniflare_do_name VALUES ('preview')");
      seedReviewClub(storage, Date.now());
      expect(storage.kv.get("guild-id")).toBe(REVIEW_GUILD);
    });
  });

  it.each(["guild", "member", "settings", "stock", "lineup", "hone"])(
    "refuses a Workshop with existing %s data without marking or partly populating it",
    async (state) => {
      await runInDurableObject(workshop(), (_, { storage }) => {
        const { kv, sql } = storage;
        if (state === "guild") kv.put("guild-id", "100000000000000002");
        if (state === "settings") kv.put("settings", {});
        if (state === "stock") sql.exec("UPDATE hollows SET enabled=0");
        if (state === "hone")
          sql.exec("INSERT INTO server_hone (id, enabled) VALUES (1, 0)");
        if (state === "lineup")
          sql.exec("UPDATE team_game_settings SET max_pairs=2");
        if (state === "member")
          sql.exec(
            "INSERT INTO members (id,name) VALUES ('100000000000000004','Test')",
          );
        const existing = [...kv.list()];
        expect(() => seedReviewClub(storage, Date.now())).toThrow(
          /new Workshop/,
        );
        expect([...kv.list()]).toEqual(existing);
        expect(sql.exec("SELECT * FROM teams").toArray()).toEqual([]);
      });
    },
  );

  it("rolls back a late seeding error and can retry in the same Workshop", async () => {
    const server = workshop();
    await runInDurableObject(server, (_, { storage }) => {
      const { kv, sql } = storage;
      const existing = [...kv.list()];
      sql.exec(`CREATE TRIGGER stop_reservation BEFORE INSERT ON reservations
        BEGIN SELECT RAISE(ABORT, 'booking stopped'); END`);
      expect(() => seedReviewClub(storage, Date.now())).toThrow(
        /booking stopped/,
      );
      expect([...kv.list()]).toEqual(existing);
      expect(sql.exec("SELECT 1 FROM games").toArray()).toEqual([]);
      sql.exec("DROP TRIGGER stop_reservation");
    });
    await Promise.all([seed(server), seed(server)]);
    expect((await server.gamedayToday(kim)).view?.teams).toHaveLength(1);
  });
});
