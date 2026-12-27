import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  ICE_DATE_RANGE,
  MODULE_OFF,
  SERVER_PAUSED,
  STICK_PUCK_UNAVAILABLE,
} from "../src/copy";
import { setModule } from "../src/core/module-registry";
import { iceSession } from "../src/player/schedule";
import type { PlayerIce, PlayerSchedule } from "../src/player/views";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings } from "../src/stick-puck/settings";
import { type Session, sessionKey } from "../src/stick-puck/types";
import {
  admin,
  channelId,
  creation,
  guildId,
  registerPlayer,
  userId,
  verifyStored,
  workshop,
} from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { brokenMode, swapModule } from "./team-stub";

const monday = "2026-12-14";
const rinkId = "snoking-kirkland";
const day = "2026-12-15";
const morning = Date.parse("2026-12-14T16:00:00Z");
const startsAt = Date.parse("2026-12-15T07:45:00Z") / 1000;
const drop: Session = {
  ref: "night",
  kind: "drop-in",
  rinkId,
  startsAt,
  endsAt: startsAt + 3600,
  surface: "Rink 2",
  spots: { left: 0 },
  goalies: { left: 1 },
};
const stick: Session = {
  kind: "stick-puck",
  rinkId,
  ref: "morning",
  startsAt: startsAt + 36000,
  endsAt: startsAt + 40000,
};
const member = { ...admin, permissions: "0" };
const other = { ...member, id: "100000000000000005" };
const range = { from: day, to: day };
const read = (actor = member, params: Record<string, string> = range) =>
  workshop().player(actor, "ice", params) as Promise<PlayerIce>;
const store = <T>(fn: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage));
const configure = async (stale = false, session = drop) => {
  await store((storage) => {
    storage.kv.put("settings", { timeZone: "America/New_York" });
    const { sql } = storage;
    saveSpSettings(
      sql,
      {
        area: "seattle",
        channelId: "100000000000000777",
        dropInChannelId: "100000000000000778",
        follow: { all: false, rinks: [rinkId], regions: [] },
      },
      admin.id,
      morning,
    );
    const version = crypto.randomUUID();
    const snapshot = {
      from: monday,
      version,
      sessions: [
        session,
        stick,
        { ...stick, surface: "Other", rinkId: "kraken" },
        { ...drop, ref: "hidden", group: "female", name: "Women only" },
      ],
      rinks: [
        { id: rinkId, kind: "drop-in", stale, fetchedAt: morning },
        {
          id: rinkId,
          kind: "stick-puck",
          stale: false,
          fetchedAt: morning,
          listedTo: day,
        },
      ],
    };
    sql.exec(
      "INSERT OR REPLACE INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
      monday,
      JSON.stringify(snapshot),
      version,
      morning,
    );
  });
  await verifyStored();
};
const intent = (as: "goalie" | "skater" = "goalie") => ({
  action: "ice-pick",
  kind: drop.kind,
  monday,
  rinkId,
  key: sessionKey(drop),
  going: true,
  as,
  requestId: crypto.randomUUID(),
});

let restore = () => {};
beforeAll(() => {
  // The fault run supplies a throwing Teams module with no team tables.
  restore = swapModule(stickPuckModule);
});
afterAll(() => restore());
beforeEach(async () => {
  vi.setSystemTime(morning);
  await workshop().bootstrap(guildId);
});

describe("personal ice in Calendar", () => {
  it("keeps a goalie's changing time when Stick and Puck has no position picker", () => {
    const session = iceSession(
      { rinkId, name: "Kirkland" },
      {
        ...stick,
        key: sessionKey(stick),
        monday,
        surface: null,
        name: null,
        group: null,
        spots: { left: 4 },
        goalies: null,
        going: [],
        goingGoalies: [],
        mine: false,
        as: null,
        state: "open",
      },
      "goalie",
      null,
    );
    expect(session).toMatchObject({
      canGo: true,
      goingAs: [],
      defaultAs: "goalie",
    });
  });

  it("uses working modules for profile grants while Settings keeps the saved switches", async () => {
    const all = ["team", "sharpening", "stick-puck"];
    const personal = ["sharpening", "stick-puck"];
    await store((storage) => {
      setModule(storage, "team", true, admin.id, morning);
      storage.kv.put("module-broken:team", true);
    });
    expect(await workshop().profileModules(member)).toMatchObject({
      enabledModules: personal,
      player: true,
      gameday: false,
      settings: false,
    });
    const phone = await workshop().mobileAgenda(member, "player");
    expect(phone?.incomplete).toContain("practice");
    expect(phone).not.toHaveProperty("training");
    expect(await workshop().mobileAgenda(member, "gameday")).toBeNull();
    for (const surface of ["player", "gameday"] as const)
      expect(await workshop().honePanel(member, surface, "t")).toMatchObject({
        denied: true,
      });
    expect(await workshop().profileModules(admin)).toMatchObject({
      enabledModules: personal,
      player: true,
      settings: true,
    });
    expect((await workshop().settingsRead(admin)).enabledModules).toEqual(all);
    await store(({ kv }) => {
      // The fault run still has a failing Teams migration and no game tables.
      if (!brokenMode) kv.delete("module-broken:team");
      kv.put("module-broken:stick-puck", true);
    });
    expect((await workshop().profileModules(member)).enabledModules).toEqual(
      brokenMode ? ["sharpening"] : ["team", "sharpening"],
    );
    expect((await workshop().settingsRead(admin)).enabledModules).toEqual(all);
    await store((storage) => {
      storage.kv.delete("module-broken:stick-puck");
      setModule(storage, "team", false, admin.id, morning);
    });
    expect((await workshop().profileModules(member)).enabledModules).toEqual(
      personal,
    );
    expect((await workshop().settingsRead(admin)).enabledModules).toEqual(
      personal,
    );
  });

  it("keeps only posted kinds and followed rinks, by club date, even with no roster", async () => {
    expect(await read()).toMatchObject({
      status: "unconfigured",
      types: [],
      sessions: [],
    });
    await configure();
    const rink = SEATTLE.rinks.find((r) => r.id === rinkId);
    const ice = await read();
    expect(ice).toMatchObject({
      status: "available",
      from: day,
      to: day,
      timeZone: "America/New_York",
      iceTimeZone: SEATTLE.timeZone,
      now: morning / 1000,
      types: ["stick-puck", "drop-in"],
      arenas: [
        {
          rinkId,
          listings: [
            {
              kind: "stick-puck",
              url: rink?.url,
              weeks: [{ monday, through: day, stale: false }],
            },
            {
              kind: "drop-in",
              url: rink?.dropInUrl,
              weeks: [{ monday, through: "2026-12-20", stale: false }],
            },
          ],
        },
      ],
    });
    expect(ice.sessions).toHaveLength(2);
    expect(ice.sessions).toContainEqual(
      expect.objectContaining({
        kind: "drop-in",
        monday,
        startsAt,
        state: "full",
        canGo: true,
        goingAs: ["goalie"],
        defaultAs: "goalie",
        spots: "Skaters full · 1 goalie spot left",
      }),
    );
    expect(ice.sessions).toContainEqual(
      expect.objectContaining({ kind: "stick-puck", spots: null }),
    );
    expect((await read(member, { from: monday, to: monday })).sessions).toEqual(
      [],
    );
    await store(({ sql }) => {
      saveSpSettings(sql, { dropInChannelId: null }, admin.id, morning);
    });
    expect(await read()).toMatchObject({
      types: ["stick-puck"],
      sessions: [{ kind: "stick-puck" }],
    });
    expect(await workshop().playerAction(member, intent())).toHaveProperty(
      "error",
    );
  });

  it("takes only who went once ice has ended, and drops attendance a week later", async () => {
    await configure();
    expect(await workshop().playerAction(member, intent())).toMatchObject({
      result: { mine: true, as: "goalie" },
    });
    const closed = {
      kind: "drop-in",
      surface: drop.surface,
      startsAt,
      endsAt: drop.endsAt,
      state: "started",
      spots: null,
      canGo: false,
      goingAs: [],
    };
    vi.setSystemTime(drop.endsAt * 1000);
    expect((await read()).sessions[0]).toMatchObject({
      ...closed,
      mine: true,
      as: "goalie",
    });
    expect(
      await workshop().playerAction(member, { ...intent(), going: false }),
    ).toMatchObject({ result: { mine: false, as: null } });
    // "I'm going" comes too late. "I went" does not.
    expect(await workshop().playerAction(member, intent())).toHaveProperty(
      "error",
    );
    expect(
      await workshop().playerAction(member, { ...intent(), went: true }),
    ).toMatchObject({ result: { mine: true, as: "goalie" } });

    // The next week still has it. At the rink, the seventh day after is over at 08:00Z.
    vi.setSystemTime(Date.parse("2026-12-22T07:59:59Z"));
    expect((await read()).sessions).toMatchObject([
      { ...closed, mine: true, as: "goalie", goingCount: 1, goingGoalies: 1 },
      { kind: "stick-puck", canGo: false, spots: null },
    ]);
    vi.setSystemTime(Date.parse("2026-12-22T08:00:00Z"));
    for (const late of [{ going: false }, { went: true }])
      expect(
        await workshop().playerAction(member, { ...intent(), ...late }),
      ).toHaveProperty("error");

    // Even before the cleanup alarm, the week after that has no private picks.
    vi.setSystemTime(Date.parse("2026-12-28T08:00:00Z"));
    expect((await read()).sessions).toMatchObject([
      { ...closed, mine: false, as: null, goingCount: 0, goingGoalies: 0 },
      { kind: "stick-puck", canGo: false, spots: null },
    ]);
    vi.setSystemTime(Date.parse("2027-02-15T07:59:59Z"));
    expect((await read()).sessions).toHaveLength(2);
    vi.setSystemTime(Date.parse("2027-02-15T08:00:00Z"));
    expect((await read()).sessions).toEqual([]);
  });

  it("leaves the other kind usable when one rink source goes stale", async () => {
    await configure(true);
    expect(await read()).toMatchObject({
      sessions: [{ kind: "stick-puck" }],
      arenas: [
        {
          listings: [
            { kind: "stick-puck", weeks: [{ through: day }] },
            { kind: "drop-in", weeks: [{ stale: true, through: null }] },
          ],
        },
      ],
    });
    expect(await workshop().playerAction(member, intent())).toHaveProperty(
      "error",
    );
  });

  it("refuses a stale role change without dropping the saved role and still permits removal", async () => {
    await configure();
    expect(
      await workshop().playerAction(member, intent("skater")),
    ).toHaveProperty("error", "Skaters full");
    const pick = intent();
    const saved = await workshop().playerAction(member, pick);
    expect(saved).toMatchObject({ result: { as: "goalie" } });
    await configure(false, { ...drop, goalies: { left: 0 } });
    await evictDurableObject(workshop());
    expect(
      (await read()).sessions.find((s) => s.kind === "drop-in"),
    ).toMatchObject({
      canGo: false,
      goingAs: [],
      mine: true,
      as: "goalie",
    });
    expect(await workshop().playerAction(other, intent())).toHaveProperty(
      "error",
      "Goalies full",
    );
    expect(
      await workshop().playerAction(member, intent("skater")),
    ).toHaveProperty("error", "Skaters full");
    expect(await workshop().playerAction(member, pick)).toEqual(saved);
    expect(
      await workshop().playerAction(member, { ...intent(), going: false }),
    ).toMatchObject({ result: { mine: false } });
  });

  it("keeps intentions personal across concurrent picks, replay, restart and a role change", async () => {
    await configure(false, { ...drop, spots: { left: 1 } });
    await store((storage) =>
      setModule(storage, "team", false, admin.id, morning),
    );
    const body = { ...intent(), userId: other.id, teamId: "any" };
    const send = () => workshop().playerAction(member, body);
    const [a, b] = await Promise.all([
      send(),
      send(),
      workshop().playerAction(other, intent("skater")),
    ]);
    expect(a).toEqual(b);
    expect(a).toEqual({
      result: { mine: true, going: true, as: "goalie", goalies: 1 },
    });
    await evictDurableObject(workshop());
    const mine = await read(member, {
      ...range,
      userId: other.id,
      team: "any",
    });
    expect(JSON.stringify(mine)).not.toMatch(
      new RegExp(`${userId}|${other.id}|people|teams|roster|gameDay`),
    );
    expect(mine.sessions.find((s) => s.kind === "drop-in")).toMatchObject({
      mine: true,
      as: "goalie",
      goingSkaters: 1,
      goingGoalies: 1,
      goingCount: 2,
    });
    expect(
      (await read(other)).sessions.find((s) => s.kind === "drop-in")?.as,
    ).toBe("skater");
    expect(
      await workshop().playerAction(member, intent("skater")),
    ).toMatchObject({ result: { as: "skater", goalies: 0 } });
    expect(await send()).toEqual(a);
    expect((await read()).sessions.find((s) => s.kind === "drop-in")?.as).toBe(
      "skater",
    );
    expect(
      await workshop().playerAction(member, { ...intent(), going: false }),
    ).toMatchObject({ result: { mine: false, as: null } });
    expect(
      (await read()).sessions.find((s) => s.kind === "drop-in"),
    ).toMatchObject({ mine: false, as: null, goingCount: 1 });
    await workshop().playerAction(member, intent());
    vi.setSystemTime(startsAt * 1000);
    expect(
      (await read()).sessions.find((s) => s.kind === "drop-in"),
    ).toMatchObject({ mine: true, as: "goalie", canGo: false, goingAs: [] });
    expect(
      await workshop().playerAction(member, { ...intent(), going: false }),
    ).toMatchObject({ result: { mine: false, as: null } });
  });

  it("refuses disabled, failed and paused writes without exposing disabled listings", async () => {
    await configure();
    await store((storage) =>
      setModule(storage, "stick-puck", false, admin.id, morning),
    );
    expect(await read()).toMatchObject({
      status: "off",
      types: [],
      sessions: [],
      arenas: [],
      iceTimeZone: null,
    });
    expect(await workshop().playerAction(member, intent())).toEqual({
      error: MODULE_OFF["stick-puck"],
    });
    await store((storage) => {
      setModule(storage, "stick-puck", true, admin.id, morning);
      storage.kv.put("module-broken:stick-puck", true);
    });
    expect(await read()).toMatchObject({
      status: "unavailable",
      types: [],
      sessions: [],
    });
    expect(await workshop().playerAction(member, intent())).toEqual({
      error: STICK_PUCK_UNAVAILABLE,
    });
    await store(({ kv }) => {
      kv.delete("module-broken:stick-puck");
      kv.put("suspended", morning);
    });
    expect(await workshop().playerAction(member, intent())).toEqual({
      error: `${SERVER_PAUSED}.`,
    });
  });

  it("accepts 56 civil days and rejects reversed or malformed dates", async () => {
    expect((await read(member, { from: monday, to: "2027-02-07" })).to).toBe(
      "2027-02-07",
    );
    await runInDurableObject(workshop(), async (instance) => {
      for (const to of [
        "",
        "2026-12-13",
        "2027-02-08",
        "2026-12-32",
        "2026-12-17T17:00",
        "20261217",
      ])
        await expect(
          instance.player(member, "ice", { from: monday, to }),
        ).rejects.toThrow(ICE_DATE_RANGE);
    });
  });

  it("requires the selected guild and a signed-in member through the shared route", async () => {
    await configure();
    const url = `https://sharpen.example/api/player/ice?from=${day}&to=${day}&guild=${guildId}&userId=${other.id}`;
    expect((await SELF.fetch(url)).status).toBe(401);
    outbound.mockImplementation(async (input) => {
      const path = String(input);
      if (path.endsWith(`/members/${userId}`))
        return Response.json({ roles: [], user: { username: "Player" } });
      if (path.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "everyone", permissions: "0" },
        ]);
      if (path.endsWith(`/guilds/${guildId}`))
        return Response.json({ owner_id: other.id });
      throw new Error("Unexpected request");
    });
    const session = await signedIn({ id: userId, name: "Player" });
    const response = await SELF.fetch(url, {
      headers: { Cookie: session.cookie },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      guildId,
      csrf: session.csrf,
      status: "available",
      sessions: expect.any(Array),
    });
  });

  it("lists, books and cancels a posted sharpening session without a team grant", async () => {
    await store((storage) => {
      storage.kv.put("guild-id", guildId);
      if (!brokenMode) setModule(storage, "team", false, admin.id, morning);
    });
    outbound.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith("/roles")
          ? [{ id: guildId, permissions: "1024" }]
          : [{ id: channelId, permission_overwrites: [] }],
      ),
    );
    await registerPlayer(member.id);
    await workshop().handle(creation(4));
    const sessionId = await store(({ sql }) => {
      const id = sql
        .exec<{ id: string }>(
          "SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1",
        )
        .one().id;
      sql.exec("UPDATE posts SET message_id = ? WHERE id = ?", "post", id);
      return id;
    });
    const sessions = () => workshop().player(member, "sharpening");
    expect(await sessions()).toMatchObject({
      sessions: [{ id: sessionId, game: null, full: false }],
      reservations: [],
    });
    const request = {
      action: "reserve",
      sessionId,
      hollow: "radius-1_2",
      requestId: crypto.randomUUID(),
    };
    const booked = await workshop().playerAction(member, request);
    expect(booked).toMatchObject({
      result: { reserved: { sessionId, slot: 1 } },
    });
    expect(await workshop().playerAction(member, request)).toEqual(booked);
    expect(await sessions()).toMatchObject({
      reservations: [{ sessionId, slot: 1 }],
    });
    expect(await workshop().player(other, "sharpening")).toMatchObject({
      reservations: [],
    });
    expect(
      await workshop().playerAction(member, {
        action: "cancel-reservation",
        sessionId,
        requestId: crypto.randomUUID(),
      }),
    ).toHaveProperty("result");
    expect(await sessions()).toMatchObject({ reservations: [] });
  });

  it("keeps only my booking visible without Teams, and refuses all team reads", async () => {
    // 11:57 PM. Every slot after the first falls on the next club date.
    const opening = startsAt + 12 * 60;
    await store((storage) => {
      storage.kv.put("settings", { timeZone: "America/Los_Angeles" });
      if (!brokenMode) setModule(storage, "team", false, admin.id, morning);
      const { sql } = storage;
      sql.exec(
        "INSERT INTO sessions (id, config) VALUES ('sh1', ?)",
        JSON.stringify({
          id: "sh1",
          startsAt: opening,
          description: "Tuesday",
          capacity: 5,
          channelId: "100000000000000777",
          slotMinutes: 5,
        }),
      );
      for (const [slot, actor] of [other, member].entries())
        sql.exec(
          "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('sh1', ?, ?, 'radius-1_2')",
          slot,
          actor.id,
        );
    });
    const bookings = (date = day) =>
      workshop().player(member, "schedule", {
        from: date,
        to: date,
        types: "sharpening",
        userId: other.id,
      }) as Promise<PlayerSchedule>;
    const view = await bookings();
    expect(view).toMatchObject({
      teams: [],
      arenas: [],
      items: [
        {
          type: "sharpening",
          slot: 2,
          sessionId: "sh1",
          startsAt: opening + 5 * 60,
        },
      ],
    });
    expect(view).not.toHaveProperty("gameDay");
    expect((await bookings(monday)).items).toEqual([]);
    await store(({ sql }) => {
      sql.exec("UPDATE reservations SET slot = 4 WHERE user_id = ?", member.id);
    });
    expect((await bookings()).items).toMatchObject([
      { slot: 5, startsAt: opening + 20 * 60 },
    ]);
    await store(({ sql }) => {
      sql.exec(
        "UPDATE reservations SET hollow_change = 1 WHERE user_id = ?",
        member.id,
      );
    });
    expect((await bookings()).items).toEqual([]);
    expect((await bookings(monday)).items).toMatchObject([
      { slot: 5, startsAt: opening },
    ]);
    await runInDurableObject(workshop(), async (instance, { storage }) => {
      for (const view of [
        "home",
        "game",
        "person",
        "games",
        "me",
        "rules",
        "schedule",
      ] as const)
        await expect(
          instance.player(member, view, { ...range, types: "sharpening,game" }),
        ).rejects.toThrow(/Teams/);
      setModule(storage, "sharpening", false, admin.id, morning);
      await expect(
        instance.player(member, "schedule", { ...range, types: "sharpening" }),
      ).rejects.toThrow(/Sharpening is off/);
    });
  });
});
