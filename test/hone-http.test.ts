import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { endSession } from "../src/accounts/session";
import { reserveCredits, settleCredits } from "../src/credits/ledger";
import type { Env } from "../src/env";
import {
  type Agenda,
  type DeviceApp,
  deviceKey,
  deviceScope,
  type Snapshot,
} from "../src/mobile/model";
import { defaults, planned, refreshOptions } from "../src/mobile/planner";
import { REVIEW_USER } from "../src/review/club";
import type { IceCatalog } from "../src/team/coaching/ice-api";
import type { PracticeState } from "../src/team/coaching/practice-api";
import { clipPath } from "../src/team/coaching/resources";
import { teamModule } from "../src/team/module";
import {
  guildId,
  interaction,
  nextId,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { iceNow, icePolicy, iceSchedule } from "./hone-ice-fixture";
import { scrimmageFixture } from "./scrimmage-fixture";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let reset = () => {};
beforeAll(() => {
  reset = useTeamModule(teamModule);
});
afterAll(() => reset());

const member = "100000000000000011",
  alternate = "100000000000000012",
  admin = "100000000000000013";
const origin = "https://sharpen.example";
const player = "/api/player/hone",
  rally = "/api/gameday/hone",
  office = "/api/team/hone";
const db = <T>(read: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => read(state.storage.sql));
async function setup() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES('t','Blues'),('u','Whites')");
    sql.exec(
      "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'fixture',0)",
      member,
    );
    sql.exec("INSERT INTO people(id,name,number) VALUES('p','Skater','55')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'p',?)",
      userId,
      JSON.stringify([member]),
    );
  });
  let roles = [member];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    // Nobody here is in the other server.
    if (url.includes("/guilds/200000000000000077"))
      return Response.json({ message: "Unknown Guild" }, { status: 404 });
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
        { id: admin, name: "Admin", permissions: "8" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected provider request");
  });
  const session = await signedIn({ id: userId });
  const call = (
    path: string,
    body?: object,
    token = session.csrf,
    from = origin,
  ) => {
    const url = new URL(path, origin);
    if (!url.searchParams.has("guild")) url.searchParams.set("guild", guildId);
    if (!url.searchParams.has("team")) url.searchParams.set("team", "t");
    return SELF.fetch(url.toString(), {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: session.cookie,
        Origin: from,
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
      },
      body: body && JSON.stringify({ team: "t", ...body }),
    });
  };
  const as = (...next: string[]) => {
    roles = next;
    vi.setSystemTime(Date.now() + 61000);
  };
  const refresh = (app: DeviceApp) =>
    SELF.fetch(new URL(`/api/${app}/device`, origin).toString(), {
      method: "POST",
      headers: {
        Cookie: session.cookie,
        "Content-Type": "application/json",
        "X-Sharpen-Guild": guildId,
        "X-Sharpen-Refresh": "1",
      },
      body: JSON.stringify({
        scope: deviceScope(guildId, userId),
        refresh: refreshOptions(defaults(app)),
      }),
    });
  const practice = async (path: string, body?: object) => {
    const response = await call(path, body);
    expect(response.status).toBe(200);
    return ((await response.json()) as { practice: PracticeState }).practice;
  };
  return { call, as, session, refresh, practice };
}
const enable = () =>
  db((sql) => {
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES('t',1,1,1)",
    );
  });

describe("Open ice on the authenticated team routes", () => {
  const stride = `${player}/ice`,
    staff = `${rally}/ice`,
    captain = "100000000000000014";

  async function openIce(processing = true) {
    vi.setSystemTime(iceNow * 1000);
    const auth = await setup();
    await enable();
    await runInDurableObject(workshop(), (instance, { storage }) => {
      if (processing)
        Object.assign(instance, {
          env: { ...env, ...icePolicy() },
        });
      const { kv } = storage;
      kv.put("settings", {
        ...kv.get<Record<string, unknown>>("settings"),
        captainRoleId: captain,
      });
      iceSchedule({ storage });
    });
    const list = async (path: string) => {
      const reply = await auth.call(path);
      expect(reply.status).toBe(200);
      expect(reply.headers.get("Cache-Control")).toContain("no-store");
      return reply.json<IceCatalog>();
    };
    let next = 0;
    const preview = (sessionId: string) => ({
      action: "preview",
      id: `10000000-0000-4000-8000-00000000000${++next}`,
      sessionId,
    });
    const first = async () => {
      const [session] = (await list(stride)).events;
      if (!session) throw Error("Missing Stick and Puck session");
      return preview(session.id);
    };
    const denied = async (path: string, body: object, status = 403) => {
      for (const change of [undefined, body]) {
        const reply = await auth.call(path, change);
        expect(reply.status, path).toBe(status);
        expect(await reply.json()).toEqual({ error: expect.any(String) });
      }
    };
    return { ...auth, list, preview, first, denied };
  }

  it("scopes each goalie camera read to one current sheet and the viewer’s role", async () => {
    const { call, list, as } = await openIce();
    const path = `${player}/goalie`;
    const { events } = await list(stride);
    const [session] = events;
    if (!session) throw Error("Missing open ice");
    const url = `${path}?session=${session.id}`;
    expect(await (await call(url)).json()).toEqual({
      teamId: "t",
      self: "p",
      upload: false,
      games: [],
      clips: [],
    });
    await db((sql) =>
      sql.exec(
        "INSERT INTO player_kinds VALUES ('p','t','goalie','ca','me',1)",
      ),
    );
    for (const { id, kind, startsAt, endsAt, venue, surface } of events) {
      const read = await call(`${path}?session=${id}`);
      expect(read.status).toBe(200);
      expect(read.headers.get("Cache-Control")).toContain("no-store");
      expect(await read.json()).toEqual({
        teamId: "t",
        self: "p",
        upload: true,
        session: { id, kind, startsAt, endsAt, venue, surface },
        games: [],
        clips: [],
      });
    }
    expect((await call(`${url}&game=any`)).status).toBe(400);
    expect(
      await (await call(`${path}?session=${"f".repeat(32)}`)).json(),
    ).toMatchObject({ upload: false, games: [], clips: [] });
    as(member, captain);
    expect(
      await (await call(`${rally}/goalie?session=${session.id}`)).json(),
    ).toMatchObject({
      upload: true,
      session: { id: session.id },
      games: [],
      clips: [],
    });
  });

  it.each([
    ["player", stride, member],
    ["captain", staff, captain],
    ["alternate", staff, alternate],
  ])(
    "allows %s previews of both sessions without Going or reserving film",
    async (_, path, role) => {
      const { as, list, preview, call } = await openIce();
      if (role !== member) as(member, role);
      const catalog = await list(path);
      const common = {
        id: expect.stringMatching(/^[a-f0-9]{32}$/),
        venue: "Kraken Community Iceplex",
        surface: "Rink 2",
        going: false,
        requestable: true,
        ...(role !== member && { goalieCamera: "upload" }),
      };
      expect(catalog).toEqual({
        teamId: "t",
        events: [
          {
            ...common,
            kind: "stick-puck",
            calendarKey: `kraken:${iceNow - 5700}:Rink 2`,
            startsAt: iceNow - 5700,
            endsAt: iceNow - 4500,
          },
          {
            ...common,
            kind: "drop-in",
            calendarKey: `kraken:${iceNow - 16200}:Rink 2:drop-in:Lunch hockey`,
            startsAt: iceNow - 16200,
            endsAt: iceNow - 15000,
          },
        ],
      });
      for (const session of catalog.events) {
        const body = preview(session.id);
        const reply = await call(path, body);
        expect(reply.status).toBe(200);
        expect(reply.headers.get("Cache-Control")).toContain("no-store");
        expect(await reply.json()).toEqual({
          teamId: "t",
          id: body.id,
          sessionId: session.id,
          minutes: 20,
          credits: session.kind === "stick-puck" ? 6 : 15,
          payer: path === stride ? "player" : "team",
          clips: expect.any(Number),
          duplicate: false,
          confirmation: expect.stringMatching(/^[a-f0-9-]{36}$/),
        });
      }
      expect(
        await db((sql) => sql.exec("SELECT id FROM credit_entries").toArray()),
      ).toEqual([]);
      expect(
        await db((sql) => sql.exec("SELECT id FROM hone_jobs").toArray()),
      ).toEqual([]);
      expect(
        await db((sql) =>
          sql.exec("SELECT job_id FROM hone_budget_jobs").toArray(),
        ),
      ).toEqual([]);
    },
  );

  it("requires a real session and same-origin CSRF on both apps", async () => {
    const { call, as, first } = await openIce();
    const body = await first();
    as(member, alternate);
    const demo = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    for (const path of [stride, staff]) {
      const url = `${origin}${path}?guild=${guildId}&team=t`;
      for (const Cookie of ["", demo.cookie])
        expect((await SELF.fetch(url, { headers: { Cookie } })).status).toBe(
          401,
        );
      expect((await SELF.fetch(url, { method: "PUT" })).status).toBe(405);
      expect((await call(path, body, "bad")).status).toBe(403);
      expect(
        (await call(path, body, undefined, "https://other.example")).status,
      ).toBe(403);
      expect((await call(path, body)).status).toBe(200);
    }
  });

  it("takes the team, caller and recording authority from the current grant and listing", async () => {
    const { call, first, as, denied } = await openIce();
    const body = await first();
    await denied(staff, body);
    as(member, alternate);
    for (const path of [stride, staff]) {
      expect((await call(`${path}?team=u`)).status).toBe(403);
      expect((await call(path, { ...body, team: "u" })).status).toBe(403);
      for (const extra of [
        { staff: true },
        { personId: "p" },
        { recording: {} },
        { level: "deep" },
        { sessionId: "0".repeat(32) },
      ])
        expect((await call(path, { ...body, ...extra })).status).toBe(400);
    }
    as(admin);
    await denied(`${office}/ice`, body, 404);
    await denied(staff, body);
    await denied(stride, body);
  });

  it("keeps both listings read-only without processing access", async () => {
    const { list, call, as, first } = await openIce(false);
    const body = await first();
    as(member, alternate);
    for (const path of [stride, staff]) {
      expect((await list(path)).events.map((e) => e.requestable)).toEqual([
        false,
        false,
      ]);
      expect((await call(path, body)).status).toBe(400);
    }
  });

  it("rechecks the seat and team after the list was opened", async () => {
    const { call, as, first, denied } = await openIce();
    const body = await first();
    as(member, alternate);
    expect((await call(staff, body)).status).toBe(200);
    as(member);
    await denied(staff, body);
    expect((await call(stride, body)).status).toBe(200);
    as();
    await denied(stride, body);
    as(member, alternate);
    await db((sql) => {
      sql.exec("UPDATE teams SET archived_at=1 WHERE id='t'");
    });
    for (const path of [stride, staff]) await denied(path, body);
  });

  it("rechecks the grant, module and pause before reading or accepting another preview", async () => {
    const { as, first, list, denied } = await openIce();
    const body = await first();
    as(member, alternate);
    await list(staff);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    for (const path of [stride, staff]) await denied(path, body, 400);
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
      storage.kv.put("suspended", Date.now());
    });
    await evictDurableObject(workshop());
    for (const path of [stride, staff]) await denied(path, body);
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.kv.delete("suspended");
    });
    await list(staff);
    await teamsOff();
    for (const path of [stride, staff]) await denied(path, body);
  });
});

describe("Coaching on the authenticated team routes", () => {
  it("offers only a requested, authorized calendar handoff without starting film work", async () => {
    vi.setSystemTime(Date.UTC(2030, 0, 15, 20));
    const { call, as } = await setup();
    await enable();
    await runInDurableObject(workshop(), (instance, { storage: { sql } }) => {
      const target = instance as unknown as { env: Env };
      target.env = {
        ...target.env,
        HONE_PROCESSING: "on",
        HONE_OPENAI_API_KEY: "test-only",
      };
      const end = Date.now() / 1000 - 3600;
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES('here','t',?1,?2,'America/Los_Angeles','2030-01-15','10:00','Wolves','manual','final',0,0),
              ('other','u',?1,?2,'America/Los_Angeles','2030-01-15','10:00','Wolves','manual','final',0,0)`,
        end - 3600,
        end,
      );
      sql.exec(
        "INSERT INTO player_kinds VALUES ('p','t','goalie','ca','me',1)",
      );
    });
    const read = async (route: string, query = "?game=here") => {
      const response = await call(route + query);
      expect(response.status).toBe(200);
      return response.json<Record<string, unknown>>();
    };
    const ordinary = await read(player, "");
    expect(ordinary).not.toHaveProperty("eventAction");
    expect(await read(player)).toEqual({
      ...ordinary,
      eventAction: { game: "here", section: "camera" },
    });
    for (const query of [
      "?game=other",
      "?game=missing",
      "?game=here&game=other",
    ])
      expect(await read(player, query)).not.toHaveProperty("eventAction");
    expect((await call(`${rally}?game=here`)).status).toBe(403);
    as(member, alternate);
    expect(await read(rally)).toHaveProperty("eventAction", {
      game: "here",
      section: "video",
    });
    await db((sql) => {
      sql.exec(
        "INSERT INTO rosters(game_id,state,published_slots,updated_at) VALUES('here','published',?,1)",
        JSON.stringify([{ personId: "p", slot: "L1C" }]),
      );
    });
    expect(await read(player)).not.toHaveProperty("eventAction");
    expect(await read(rally, "?game=other")).not.toHaveProperty("eventAction");
    await db((sql) => {
      for (const table of [
        "hone_jobs",
        "hone_uploads",
        "hone_budget_jobs",
        "hone_budget_months",
      ])
        expect(sql.exec(`SELECT 1 FROM ${table}`).toArray()).toEqual([]);
      sql.exec("INSERT INTO film_notes VALUES('here','Switch sides')");
    });
    const processing = (value: string) =>
      runInDurableObject(workshop(), (instance) => {
        const target = instance as unknown as { env: Env };
        target.env = { ...target.env, HONE_PROCESSING: value };
      });
    await processing("off");
    const unavailable = await read(rally);
    expect(unavailable).not.toHaveProperty("eventAction");
    expect(unavailable).toMatchObject({
      notes: [{ game: "here", note: "Switch sides" }],
    });
    await processing("on");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    expect(await read(rally)).not.toHaveProperty("eventAction");
  });

  it("limits net camera access to the active team and keeps player uploads separate from film management", async () => {
    const { call, as, session } = await setup();
    await enable();
    const path = `${player}/goalie`,
      staff = `${rally}/goalie`;
    await db((sql) => {
      const at = Math.floor(Date.now() / 1000) - 7200;
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES('game','t',?,?,'America/Los_Angeles','2030-01-01','12:00','Wolves','manual','final',0,0)`,
        at,
        at + 3600,
      );
    });
    expect((await call(staff)).status).toBe(403);
    expect((await call(`${office}/goalie`)).status).toBe(404);
    expect((await call(`${player}/upload`)).status).toBe(404);
    expect((await call(`${player}/video`)).status).toBe(404);
    expect(await (await call(path)).json()).toMatchObject({
      upload: false,
      games: [],
      clips: [],
    });
    await db((sql) =>
      sql.exec(
        "INSERT INTO player_kinds VALUES ('p','t','goalie','ca','me',1)",
      ),
    );
    const options = await (await call(path)).json();
    expect(options).toMatchObject({ self: "p", games: [{ id: "game" }] });
    expect(await (await call(`${path}?game=game`)).json()).toEqual(options);
    expect(await (await call(`${path}?game=missing`)).json()).toMatchObject({
      upload: false,
      games: [],
      clips: [],
    });
    expect(JSON.stringify(options)).not.toMatch(
      /micros|finance|allowance|policy|budget/i,
    );
    expect((await call(`${path}?team=u`)).status).toBe(403);
    expect((await call(path, { action: "start" }, "bad")).status).toBe(403);
    expect((await call(path, { action: "part" })).status).toBe(400);
    const binary = new URL(path, origin);
    binary.searchParams.set("guild", guildId);
    binary.searchParams.set("team", "t");
    for (const token of ["bad", session.csrf]) {
      const res = await SELF.fetch(binary.toString(), {
        method: "POST",
        headers: {
          Cookie: session.cookie,
          Origin: origin,
          "Content-Type": "application/octet-stream",
          "X-CSRF-Token": token,
        },
        body: new Uint8Array(1024),
      });
      expect(res.status).toBe(token === "bad" ? 403 : 400);
    }
    as(member, alternate);
    expect(await (await call(staff)).json()).toMatchObject({
      upload: false,
      games: [{ id: "game" }],
    });
    await db((sql) => sql.exec("UPDATE team_hone SET plus_granted=0"));
    for (const route of [path, staff])
      expect((await call(route)).ok).toBe(false);
  });
  it("preserves old Rally records during group edits and shows only past sessions to their owner in Stride", async () => {
    const { call, as, refresh, practice } = await setup();
    await enable();
    const at = Math.floor(Date.now() / 1000);
    const ice = [
      { id: "old-ice", drills: [28], people: 1, goalie: true, minutes: 6, at },
    ];
    const away = [{ id: "old-away", key: "wall-sit", at, started: at - 200 }];
    const strength = {
      log: away,
      saved: ["squat"],
      plan: ["wall-sit"],
      routines: [{ id: "private-routine", name: "Routine", lines: [], at }],
      active: { key: "squat", at, done: 1 },
    };
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES('t',?,1,4,?)",
        userId,
        JSON.stringify({ favorites: [0], plan: null, log: ice, strength }),
      );
    });
    expect(await practice(player)).not.toHaveProperty("rallyHistory");
    as(member, alternate);
    const before = await practice(player);
    expect(before.rallyHistory).toEqual({ revision: 4, ice, away });
    expect(before).toMatchObject({
      favorites: [],
      revision: 0,
      log: [],
      plan: null,
    });
    expect(before).not.toHaveProperty("strength");
    const requestId = crypto.randomUUID();
    const edit = {
      action: "practice",
      requestId,
      revision: 4,
      change: {
        op: "edit",
        setup: {
          people: 1,
          goalie: true,
          minutes: 20,
          basics: false,
          small: false,
        },
        drills: [29],
        participants: [],
      },
    };
    for (const response of [
      await practice(rally),
      await practice(rally, edit),
      await practice(rally, edit),
    ]) {
      expect(response.log).toEqual([]);
      expect(response.favorites).toEqual([0]);
      expect(response).not.toHaveProperty("strength");
      expect(response).not.toHaveProperty("rallyHistory");
    }
    for (const change of [
      { op: "complete", drills: [28], people: 1, goalie: true },
      { op: "forget", id: "old-ice" },
      { op: "strength", move: "forget", key: "old-away" },
      { op: "strength", move: "set", key: "squat" },
      { op: "workout", move: "unit", unit: "lb" },
      {
        op: "watch",
        result: {
          id: requestId,
          at,
          started: at - 100,
          done: 1,
          pauses: [],
          recipe: { kind: "hockey", drills: [28], counts: [1], goalie: true },
        },
      },
    ]) {
      // A pre-upgrade receipt or a forged role cannot authorize a personal write.
      for (const id of [requestId, crypto.randomUUID()]) {
        const denied = await call(rally, {
          ...edit,
          revision: 5,
          requestId: id,
          staff: false,
          change,
        });
        expect(denied.status).toBe(400);
        expect(await denied.json()).toEqual({
          error: "Use Stride for personal training.",
        });
      }
    }
    await evictDurableObject(workshop());
    const stored = await db((sql) =>
      sql
        .exec<{ revision: number; data: string }>(
          "SELECT revision,data FROM hone_practice WHERE team_id='t' AND owner=? AND staff=1",
          userId,
        )
        .one(),
    );
    expect(stored.revision).toBe(5);
    expect(JSON.parse(stored.data)).toEqual({
      favorites: [0],
      plan: { ...edit.change.setup, drills: [29], participants: [] },
      log: ice,
      strength,
    });
    const active = await practice(player, {
      action: "practice",
      requestId: crypto.randomUUID(),
      revision: 0,
      change: { op: "strength", move: "start", key: "squat" },
    });
    expect(active.strength).toMatchObject({
      log: [],
      active: { key: "squat", done: 0 },
    });
    expect(active.rallyHistory).toEqual({ revision: 5, ice, away });
    const agenda = (await (await call("/api/gameday/device")).json()) as Agenda;
    const phone = (await (await refresh("gameday")).json()) as Snapshot;
    expect(phone.training).toEqual([
      {
        teamId: deviceKey(guildId, "t"),
        id: "t",
        team: "Blues",
        tier: "plus",
        ice: {
          minutes: 20,
          people: 1,
          goalie: true,
          drills: ["Shuffle and set"],
          durations: [6],
          pace: "No shots",
        },
        favorite: { drill: 0, title: "Staggered entry", minutes: 8 },
      },
    ]);
    expect(agenda.training).toEqual(phone.training);
    const stride = (await (await refresh("player")).json()) as Snapshot;
    const workout = stride.training?.[0]?.away;
    expect(workout).toMatchObject({ move: "Bodyweight squat", done: 0 });
    const cached = {
      ...agenda,
      training: agenda.training?.map((row) => ({ ...row, away: workout })),
    };
    expect(planned(cached, defaults("gameday")).training).toEqual(
      phone.training,
    );
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    expect((await practice(player)).rallyHistory).toEqual({ revision: 5, ice });
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=0,plus_granted=1");
    });
    expect(await practice(player)).not.toHaveProperty("rallyHistory");
    expect((await practice(rally)).plan?.drills).toEqual([29]);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=1");
    });
    as(member);
    expect(await practice(player)).not.toHaveProperty("rallyHistory");
    expect((await call(rally)).status).toBe(403);
    as(member, alternate);
    await teamsOff();
    for (const path of [player, rally])
      expect((await call(path)).status).toBe(403);
    expect(await (await refresh("player")).json()).not.toHaveProperty(
      "training",
    );
    expect((await refresh("gameday")).status).toBe(403);
  });

  it("removes only an archived entry in Stride with current access and both records up to date", async () => {
    const { call, as, practice } = await setup();
    await enable();
    const at = Math.floor(Date.now() / 1000);
    const id = "same-id";
    const log = [{ id, at, drills: [28], people: 1, goalie: true, minutes: 6 }];
    const away = [{ id, at, key: "squat" }];
    const strength = {
      saved: ["squat"],
      log: away,
      active: { key: "squat", at, done: 1 },
    };
    const current = { favorites: [3], plan: null, log, strength };
    const saved = {
      ...current,
      favorites: [2],
      plan: {
        people: 1,
        goalie: true,
        minutes: 30,
        basics: false,
        small: false,
        participants: [],
        drills: [28],
      },
    };
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES('t',?1,0,3,?2),('t',?1,1,8,?3)",
        userId,
        JSON.stringify(current),
        JSON.stringify(saved),
      );
    });
    const request = (kind: string, revision: number) => ({
      action: "practice",
      requestId: crypto.randomUUID(),
      revision: 3,
      change: { op: "forget-rally", kind, revision, id },
    });
    const ice = request("ice", 8);
    expect((await call(player, ice)).status).toBe(400);
    as(member, alternate);
    expect((await call(rally, { ...ice, revision: 8 })).status).toBe(400);
    for (const invalid of [
      { ...ice, revision: 2 },
      request("ice", 7),
      request("other", 8),
      { ...ice, change: { ...ice.change, id: "unknown" } },
    ])
      expect((await call(player, invalid)).status).toBe(400);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=0");
    });
    expect((await call(player, ice)).status).toBe(400);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=1");
    });
    const responses = await Promise.all([
      practice(player, ice),
      practice(player, ice),
    ]);
    for (const response of responses) {
      expect(response).toMatchObject({ ...current, revision: 3 });
      expect(response.rallyHistory).toEqual({ revision: 9, away });
    }
    await evictDurableObject(workshop());
    expect((await practice(player, ice)).rallyHistory).toEqual({
      revision: 9,
      away,
    });
    const workout = request("away", 9);
    expect(
      (await call(player, { ...workout, requestId: ice.requestId })).status,
    ).toBe(400);
    expect((await call(player, request("away", 8))).status).toBe(400);
    as(member);
    for (const change of [ice, workout])
      expect((await call(player, change)).status).toBe(400);
    as(member, alternate);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    expect((await call(player, workout)).status).toBe(400);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1");
    });
    for (let i = 0; i < 2; i++)
      expect(await practice(player, workout)).not.toHaveProperty(
        "rallyHistory",
      );
    const rows = await db((sql) =>
      sql
        .exec<{ revision: number; data: string }>(
          "SELECT revision,data FROM hone_practice WHERE team_id='t' AND owner=? ORDER BY staff",
          userId,
        )
        .toArray()
        .map(({ revision, data }) => ({ revision, data: JSON.parse(data) })),
    );
    expect(rows).toEqual([
      { revision: 3, data: current },
      {
        revision: 10,
        data: { ...saved, log: [], strength: { ...strength, log: [] } },
      },
    ]);
  });

  it("imports a changing skill setup once, preserving wrist timing and refusing invalid completions", async () => {
    const { call } = await setup();
    await enable();
    const at = Math.floor(Date.now() / 1000) - 75;
    const started = at - 540;
    const pauses = [[started + 20, started + 60]];
    const recipe = {
      kind: "hockey",
      goalie: false,
      drills: [6, 6],
      counts: [1, 2],
    };
    const make = (overrides: object = {}) => {
      const id = crypto.randomUUID();
      return {
        requestId: id,
        action: "practice",
        revision: 0,
        change: {
          op: "watch",
          result: { id, recipe, at, started, pauses, done: 2, ...overrides },
        },
      };
    };
    for (const bad of [
      { id: crypto.randomUUID() },
      { done: 0 },
      { done: 3 },
      { started: at + 1 },
      { started: at - 86500 },
      { at: at + 800 },
      { at: at - 4 * 86400, started: started - 4 * 86400, pauses: [] },
      { pauses: [false] },
      { pauses: [[started, at]] },
      { recipe: { ...recipe, counts: [1] } },
      { recipe: { ...recipe, counts: [1, 1] } },
      { recipe: { ...recipe, counts: [0, 1] } },
      { recipe: { ...recipe, drills: [-1, 6] } },
    ]) {
      expect((await call(player, make(bad))).status).toBe(400);
    }
    const finish = make();
    const twice = await Promise.all([
      call(player, finish),
      call(player, finish),
    ]);
    const expected = {
      practice: {
        revision: 1,
        log: [
          {
            drills: [6, 6],
            counts: [1, 2],
            goalie: false,
            at,
            started,
            pauses,
          },
        ],
      },
    };
    for (const response of twice)
      expect(await response.json()).toMatchObject(expected);
    await evictDurableObject(workshop());
    expect(await (await call(player, finish)).json()).toMatchObject(expected);
    const reordered = Object.fromEntries(
      Object.entries(finish.change.result).reverse(),
    );
    expect(
      (
        await call(player, {
          ...finish,
          revision: 1,
          change: { op: "watch", result: reordered },
        })
      ).status,
    ).toBe(200);
    for (const conflicting of [
      { done: 1 },
      { pauses: [] },
      { recipe: { ...recipe, counts: [2, 1] } },
    ]) {
      expect(
        (
          await call(player, {
            ...finish,
            revision: 1,
            change: { op: "watch", result: { ...reordered, ...conflicting } },
          })
        ).status,
      ).toBe(400);
    }
    expect(await (await call(player, finish)).json()).toMatchObject(expected);
  });
  it("imports only completed watch sets in superset order without overwriting a running phone workout", async () => {
    const { call } = await setup();
    const at = Math.floor(Date.now() / 1000) - 120;
    const id = crypto.randomUUID();
    const sets = [{ value: 5, grams: 2500, order: 50 }, { value: 9 }];
    const recipe = {
      kind: "strength",
      name: "Lateral drive",
      lines: [
        { id: "squat", rest: 45, pair: true, sets },
        { id: "bridge", rest: 35, sets },
      ],
    };
    const receipt = {
      requestId: id,
      action: "practice",
      revision: 1,
      change: {
        op: "watch",
        result: { recipe, id, done: 2, started: at - 180, at, pauses: [] },
      },
    };
    await enable();
    const start = await call(player, {
      requestId: crypto.randomUUID(),
      revision: 0,
      action: "practice",
      change: { op: "workout", move: "empty" },
    });
    expect(start.status).toBe(200);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    expect((await call(player, receipt)).status).toBe(400);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=1");
    });
    const expected = {
      practice: {
        revision: 2,
        strength: {
          active: { key: "empty", done: 0 },
          log: [
            {
              at,
              started: at - 180,
              sheet: {
                name: "Lateral drive",
                lines: [
                  {
                    id: "squat",
                    pair: true,
                    sets: [{ value: 5, grams: 2500, order: 1 }],
                  },
                  { id: "bridge", sets: [{ value: 5, grams: 2500, order: 2 }] },
                ],
              },
            },
          ],
        },
      },
    };
    expect(await (await call(player, receipt)).json()).toMatchObject(expected);
    await evictDurableObject(workshop());
    expect(await (await call(player, receipt)).json()).toMatchObject(expected);
  });
  it("keeps separate on-ice widgets for a player and an alternate, even without fixtures", async () => {
    const { call, as, session, refresh } = await setup();
    const team = {
      id: "t",
      team: "Blues",
      teamId: deviceKey(guildId, "t"),
      tier: "hone",
    };
    const save = async (path: string, revision: number, change: object) => {
      const result = await call(path, {
        requestId: crypto.randomUUID(),
        action: "practice",
        revision,
        change,
      });
      expect(result.status).toBe(200);
    };
    expect(await (await refresh("player")).json()).toMatchObject({
      plans: [],
      training: [team],
    });
    expect((await refresh("gameday")).status).toBe(403);
    await save(player, 0, { op: "favorite", drill: 8, save: true });
    await save(player, 1, { op: "favorite", drill: 0, save: true });
    await save(player, 2, {
      op: "edit",
      setup: {
        people: 1,
        goalie: true,
        minutes: 30,
        basics: false,
        small: false,
      },
      drills: [28, 29],
      participants: ["p"],
    });
    as(member, alternate);
    await save(rally, 0, { op: "favorite", drill: 5, save: true });
    const expected = {
      player: {
        ...team,
        favorite: { drill: 0, title: "Staggered entry", minutes: 8 },
        ice: {
          minutes: 30,
          people: 1,
          goalie: true,
          drills: ["Out and back", "Shuffle and set"],
          durations: [6, 6],
          pace: "No shots",
        },
      },
      gameday: {
        ...team,
        favorite: { drill: 5, title: "Reload through the middle", minutes: 6 },
      },
    };
    for (const app of ["player", "gameday"] as const) {
      const response = await call(`/api/${app}/device`);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const agenda = (await response.json()) as Agenda;
      expect(agenda.training).toEqual([expected[app]]);
      const snapshot = planned(agenda, defaults(app));
      expect(snapshot.plans).toEqual([]);
      expect(snapshot.training).toEqual(agenda.training);
      const background = (await (await refresh(app)).json()) as Snapshot;
      expect(background.training).toEqual(snapshot.training);
      expect(background.refresh).toEqual(snapshot.refresh);
      expect(
        await (await call(app === "player" ? player : rally)).json(),
      ).toMatchObject({
        practice: { revision: app === "player" ? 3 : 1 },
      });
    }
    as(member);
    expect((await refresh("gameday")).status).toBe(403);
    as();
    expect(await (await refresh("player")).json()).not.toHaveProperty(
      "training",
    );
    await endSession(
      new Request(origin, { headers: { Cookie: session.cookie } }),
      env as Env,
    );
    expect((await refresh("player")).status).toBe(401);
    expect((await call("/api/gameday/device")).status).toBe(401);
  });

  it("anchors on-ice duration at completion, without inventing timing for older clients", async () => {
    const { call } = await setup();
    await enable();
    const finish = (revision: number, elapsed?: number) => ({
      action: "practice",
      requestId: crypto.randomUUID(),
      revision,
      change: {
        op: "complete",
        people: 2,
        goalie: false,
        drills: [0],
        elapsed,
        started: 11,
        pauses: [[30, 60]],
      },
    });
    for (const bad of [-1, 0, 5.5, 86401])
      expect((await call(player, finish(0, bad))).status).toBe(400);
    const measured = finish(0, 375);
    expect((await call(player, measured)).status).toBe(200);
    expect((await call(player, measured)).status).toBe(200);
    expect((await call(player, finish(1))).status).toBe(200);
    await evictDurableObject(workshop());
    const { practice } = await (await call(player)).json<{
      practice: { log: { id: string; started?: number; at: number }[] };
    }>();
    expect(practice.log).toHaveLength(2);
    const [legacy, entry] = practice.log;
    expect(legacy).not.toHaveProperty("started");
    if (!entry) throw new Error("Missing log");
    expect(entry.started).toBe(entry.at - 375);
    expect(entry).not.toHaveProperty("pauses");
  });

  it("keeps a private workout in order across app and Discord edits, restarts and concurrent saves", async () => {
    const { call, refresh } = await setup();
    await enable();
    const move = (revision: number, move: string, key: string) => ({
      requestId: crypto.randomUUID(),
      action: "practice",
      revision,
      change: { op: "strength", key, move },
    });
    const add = move(0, "add", "squat");
    const first = await Promise.all([call(player, add), call(player, add)]);
    for (const response of first)
      expect(await response.json()).toMatchObject({
        practice: { revision: 1, strength: { plan: ["squat"] } },
      });
    const include = interaction({
      type: 3,
      member: {
        user: { id: userId, username: "Skater" },
        roles: [member],
        permissions: "0",
      },
      message: { id: nextId(), flags: 64 },
      data: { custom_id: "tm:me:t:train-away-add:1.wall-sit" },
    });
    await workshop().handle(include);
    await evictDurableObject(workshop());
    expect(await (await call(player)).json()).toMatchObject({
      practice: { revision: 2, strength: { plan: ["squat", "wall-sit"] } },
    });
    expect((await call(player, move(1, "remove", "squat"))).status).toBe(400);
    expect((await call(player, move(2, "copy", "p-0000"))).status).toBe(400);
    const reorder = move(2, "earlier", "wall-sit");
    expect(await (await call(player, reorder)).json()).toMatchObject({
      practice: { revision: 3, strength: { plan: ["wall-sit", "squat"] } },
    });
    expect((await call(player, move(3, "start", "p-0q00"))).status).toBe(200);
    expect(
      await (await call(player, move(4, "remove", "wall-sit"))).json(),
    ).toMatchObject({
      practice: {
        revision: 5,
        strength: { plan: ["squat"], active: { key: "p-0q00", done: 0 } },
      },
    });
    const active = (await (await refresh("player")).json()) as Snapshot;
    expect(active.training?.[0]?.away).toEqual({
      title: "My workout",
      move: "Wall sit",
      reps: "20 sec",
      equipment: "Wall",
      next: "Bodyweight squat",
      set: 1,
      sets: 2,
      done: 0,
      total: 4,
    });
  });

  it("keeps widget sets, targets and paired exercises in the order of the edited workout", async () => {
    const { call, refresh } = await setup();
    await enable();
    const write = async (revision: number, change: Record<string, unknown>) => {
      const response = await call(player, {
        requestId: crypto.randomUUID(),
        action: "practice",
        revision,
        change: { op: "workout", ...change },
      });
      expect(response.status).toBe(200);
      return ((await (await refresh("player")).json()) as Snapshot)
        .training?.[0]?.away;
    };
    const first = await write(0, {
      move: "start-sheet",
      sheet: {
        name: "Leg day",
        note: "Personal note",
        lines: [
          {
            id: "squat",
            pair: true,
            rest: 30,
            note: "Private technique",
            sets: [{ value: 9, grams: 7500 }, { value: 7 }, { value: 1 }],
          },
          { id: "wall-sit", rest: 10, sets: [{ value: 18 }, { value: 13 }] },
        ],
      },
    });
    expect(first).toEqual({
      title: "Leg day",
      move: "Bodyweight squat",
      reps: "9 reps",
      equipment: "No equipment",
      next: "Wall sit",
      set: 1,
      sets: 3,
      done: 0,
      total: 5,
    });
    const check = (
      revision: number,
      exercise: string,
      set: number,
      value: number,
    ) =>
      write(revision, {
        move: "check",
        key: "p-000q",
        exercise,
        set,
        dose: { value },
      });
    expect(await check(1, "squat", 0, 9)).toMatchObject({
      move: "Wall sit",
      reps: "18 sec",
      set: 1,
      sets: 2,
      next: "Bodyweight squat",
    });
    expect(await check(2, "wall-sit", 0, 18)).toMatchObject({
      move: "Bodyweight squat",
      reps: "7 reps",
      set: 2,
      sets: 3,
      next: "Wall sit",
    });
    await check(3, "wall-sit", 1, 13);
    const last = await check(4, "squat", 1, 7);
    expect(last).toMatchObject({
      set: 3,
      sets: 3,
      reps: "1 rep",
      done: 4,
      total: 5,
    });
    expect(last).not.toHaveProperty("next");
    expect(await check(5, "squat", 2, 1)).toBeUndefined();
  });

  it("saves only the viewer’s checked sets after retries and a restart, and rechecks the grant", async () => {
    const { call } = await setup();
    const write = (
      revision: number,
      move: string,
      opts: Record<string, unknown> = {},
    ) => ({
      requestId: crypto.randomUUID(),
      action: "practice",
      revision,
      change: { op: "workout", move, ...opts },
    });
    const begin = write(0, "empty");
    expect((await call(player, begin)).status).toBe(400);
    await enable();
    expect((await call(player, begin)).status).toBe(200);
    const exercise = "squat",
      key = "p-00";
    expect(
      (await call(player, write(1, "insert", { key: "empty", exercise })))
        .status,
    ).toBe(200);
    const check = write(2, "check", {
      key,
      exercise,
      set: 0,
      dose: { value: 9, grams: 7500, order: 11 },
    });
    const twice = await Promise.all([call(player, check), call(player, check)]);
    for (const r of twice)
      expect(await r.json()).toMatchObject({
        practice: { revision: 3, strength: { active: { key, done: 1 } } },
      });
    await evictDurableObject(workshop());
    expect((await call(player, write(2, "pause", { key }))).status).toBe(400);
    const save = write(3, "finish", {
      key,
      edits: [{ exercise, set: 0, dose: { value: 10, grams: 7500 } }],
    });
    const actual = {
      practice: {
        revision: 4,
        strength: {
          log: [
            {
              key,
              sheet: {
                lines: [
                  {
                    id: exercise,
                    sets: [{ value: 10, grams: 7500, order: 1 }],
                  },
                ],
              },
            },
          ],
        },
      },
    };
    expect(await (await call(player, save)).json()).toMatchObject(actual);
    await evictDurableObject(workshop());
    expect(await (await call(player, save)).json()).toMatchObject(actual);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'");
    });
    expect(await (await call(player)).json()).not.toHaveProperty(
      "practice.strength",
    );
    expect((await call(player, write(4, "empty"))).status).toBe(400);
  });
  it("can start on the phone, check in on Discord and finish privately on the phone", async () => {
    const { call, refresh } = await setup();
    await enable();
    const move = (revision: number, move: string) => ({
      requestId: crypto.randomUUID(),
      action: "practice",
      revision,
      change: { op: "strength", key: "squat", move },
    });
    expect((await call(player, move(0, "start"))).status).toBe(200);
    const press = interaction({
      type: 3,
      member: {
        user: { id: userId, username: "Skater" },
        roles: [member],
        permissions: "0",
      },
      message: { id: nextId(), flags: 64 },
      data: { custom_id: "tm:me:t:train-away-set:1.squat" },
    });
    await workshop().handle(press);
    expect(await (await call(player)).json()).toMatchObject({
      practice: {
        revision: 2,
        strength: { active: { key: "squat", done: 1, rest: 45 }, log: [] },
      },
    });
    expect((await call(player, move(1, "set"))).status).toBe(400);
    expect(await (await refresh("player")).json()).toMatchObject({
      training: [
        {
          tier: "plus",
          away: {
            move: "Bodyweight squat",
            equipment: "No equipment",
            set: 2,
            sets: 2,
            done: 1,
            total: 2,
          },
        },
      ],
    });
    expect(await (await call(player, move(2, "set"))).json()).toMatchObject({
      practice: { revision: 3, strength: { log: [{ key: "squat" }] } },
    });
    expect(await (await refresh("player")).json()).not.toHaveProperty(
      "training.0.away",
    );
    await workshop().handle(press);
    expect(await (await call(player)).json()).toMatchObject({
      practice: { revision: 3, strength: { log: [{ key: "squat" }] } },
    });
  });
  it("resumes a private workout after restart, rejects stale sets and rechecks access on every read and write", async () => {
    const { call, as, refresh } = await setup();
    const move = (revision: number, move: string, key = "steady-start") => ({
      requestId: crypto.randomUUID(),
      action: "practice",
      revision,
      change: { op: "strength", move, key },
    });
    const begin = move(0, "start");
    expect((await call(player, begin)).status).toBe(400);
    await enable();
    expect((await call(player, move(0, "start", "invalid"))).status).toBe(400);
    expect((await call(player, move(0, "set"))).status).toBe(400);
    const start = await call(player, begin);
    expect(await start.json()).toMatchObject({
      practice: {
        revision: 1,
        strength: { active: { key: "steady-start", done: 0 } },
      },
    });
    const first = move(1, "set");
    const replies = await Promise.all([
      call(player, first),
      call(player, first),
    ]);
    for (const response of replies)
      expect(await response.json()).toMatchObject({
        practice: { revision: 2, strength: { active: { done: 1 } } },
      });
    await evictDurableObject(workshop());
    expect(await (await call(player)).json()).toMatchObject({
      practice: { revision: 2, strength: { active: { done: 1 } } },
    });
    expect((await call(player, move(1, "set"))).status).toBe(400);
    expect((await call(player, move(2, "set", "squat"))).status).toBe(400);
    expect((await call(player, move(2, "start", "squat"))).status).toBe(400);
    const rival = await Promise.all([
      call(player, move(2, "set")),
      call(player, move(2, "set")),
    ]);
    expect(rival.map((r) => r.status).sort()).toEqual([200, 400]);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    expect(await (await call(player)).json()).not.toHaveProperty(
      "practice.strength",
    );
    const revoked = (await (await refresh("player")).json()) as Snapshot;
    expect(revoked.training).toEqual([
      { teamId: deviceKey(guildId, "t"), id: "t", team: "Blues", tier: "hone" },
    ]);
    expect((await call(player, move(3, "set"))).status).toBe(400);
    const keep = await call(player, {
      requestId: crypto.randomUUID(),
      action: "practice",
      revision: 3,
      change: { op: "favorite", drill: 8, save: true },
    });
    expect(await keep.json()).not.toHaveProperty("practice.strength");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
    });
    expect(await (await call(player)).json()).toMatchObject({
      practice: {
        revision: 4,
        favorites: [8],
        strength: { active: { done: 2 } },
      },
    });
    as(member, alternate);
    expect(await (await call(rally)).json()).not.toHaveProperty(
      "practice.strength",
    );
    expect(await (await refresh("gameday")).json()).not.toHaveProperty(
      "training.0.away",
    );
    expect(await (await refresh("player")).json()).toMatchObject({
      training: [
        {
          tier: "plus",
          away: {
            move: "Standing calf raise",
            next: "Glute bridge",
            set: 1,
            sets: 2,
            done: 2,
            total: 8,
          },
        },
      ],
    });
    await db((sql) => {
      sql.exec("UPDATE team_hone SET enabled=0 WHERE team_id='t'");
    });
    const disabled = (await (await refresh("player")).json()) as Snapshot;
    expect(disabled.training).toEqual([
      {
        id: "t",
        teamId: deviceKey(guildId, "t"),
        team: "Blues",
        tier: "training",
        favorite: { drill: 8, title: "Three-point handles", minutes: 5 },
      },
    ]);
  });

  it("gives ordinary members private practice, without analysis or staff controls", async () => {
    const { call } = await setup();
    const response = await call(player);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const state = await response.json();
    expect(state).toMatchObject({
      team: "t",
      hone: true,
      plus: false,
      practice: { revision: 0, priorities: [], favorites: [] },
    });
    for (const key of [
      "notes",
      "reviews",
      "evidence",
      "jobs",
      "finance",
      "usage",
      "corrections",
      "draft",
    ])
      expect(state).not.toHaveProperty(key);
    for (const uri of [
      rally,
      office,
      `${player}?team=u`,
      `${rally}/video`,
      `${rally}?team=t`,
    ])
      expect((await call(uri)).status, uri).toBe(403);
    const action = {
      requestId: crypto.randomUUID(),
      action: "practice",
      revision: 0,
      change: { op: "favorite", save: true, drill: 1 },
    };
    expect((await call(player, action, "bad")).status).toBe(403);
    expect(
      (await call(player, action, undefined, "https://other.example")).status,
    ).toBe(403);
    const saved = await Promise.all([
      call(player, action),
      call(player, action),
    ]);
    for (const reply of saved)
      expect(await reply.json()).toMatchObject({
        practice: { revision: 1, favorites: [1] },
      });
    await evictDurableObject(workshop());
    expect(await (await call(player)).json()).toMatchObject({
      practice: { revision: 1, favorites: [1] },
    });
    expect(
      (await call(player, { ...action, requestId: crypto.randomUUID() }))
        .status,
    ).toBe(400);
    expect(
      (
        await call(player, {
          ...action,
          action: "preferences",
          requestId: crypto.randomUUID(),
          disabled: [],
        })
      ).status,
    ).toBe(400);
  });

  it("keeps the scrimmage archive exclusive and rechecks every roster link against the current C/A seat", async () => {
    const { call, as } = await setup();
    const date = "2025-01-12";
    await enable();
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t',?,?)",
        date,
        JSON.stringify(scrimmageFixture(date)),
      );
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    as(member, alternate);
    for (const path of [rally, player]) {
      const state = await (await call(path)).json();
      expect(state).toMatchObject({ hone: true, plus: false });
      expect(state).not.toHaveProperty("scrimmages");
    }
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='t'");
    });
    const before = await (await call(rally)).json<{
      scrimmages: { version: string };
    }>();
    expect(before.scrimmages).toMatchObject({
      roster: [{ id: "p" }],
      sessions: [{ date, links: [] }],
    });
    const next = () => ({
      requestId: crypto.randomUUID(),
      action: "scrimmage-link",
      person: "p",
      number: 0,
      dates: [date],
      version: before.scrimmages.version,
    });
    expect((await call(player, next())).status).toBe(400);
    as(member);
    expect((await call(rally, next())).status).toBe(403);
    as(member, alternate);
    const save = next();
    const requests = await Promise.all([call(rally, save), call(rally, save)]);
    expect(requests.map((r) => r.status)).toEqual([200, 200]);
    const after = await (await call(player)).json<{
      scrimmages: { sessions: object[] };
    }>();
    expect(after.scrimmages).toMatchObject({
      sessions: [{ date, myNumber: 0 }],
    });
    expect(after.scrimmages).not.toHaveProperty("roster");
    expect(after.scrimmages.sessions[0]).not.toHaveProperty("links");
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    const replay = await (await call(rally, save)).json();
    expect(replay).not.toHaveProperty("scrimmages");
    expect(replay).not.toHaveProperty("reviews");
  });

  it("splits Front Office controls from Rally and refuses discovery and paid work without the grants", async () => {
    const { call, as } = await setup();
    as(member, alternate);
    // Neither what was used nor the team's purse, for a seat without the office.
    const captain = await (await call(rally)).json();
    expect(captain).not.toHaveProperty("usage");
    expect(captain).not.toHaveProperty("credits");
    expect((await call(office)).status).toBe(403);
    expect((await call(`${rally}/video?opponent=other&count=2`)).status).toBe(
      400,
    );
    as(admin);
    const normal = await (await call(office)).json();
    expect(normal).toMatchObject({
      hone: true,
      plus: false,
      revision: 0,
      disabled: [],
    });
    expect(normal).not.toHaveProperty("finance");
    expect(normal).not.toHaveProperty("usage");
    expect(normal).not.toHaveProperty("credits");
    expect(
      (
        await call(office, {
          action: "preferences",
          requestId: crypto.randomUUID(),
          revision: 0,
          disabled: ["video"],
        })
      ).status,
    ).toBe(400);
    await enable();
    await db((sql) => {
      const now = Math.floor(Date.now() / 1000);
      for (const [reference, userIdOf, feature, amount] of [
        ["one", null, "game", 15],
        ["two", null, "game", 15],
        ["three", null, "scrimmage", 4],
        ["mine", userId, "stickPuck", 6],
      ] as const) {
        reserveCredits(
          sql,
          { teamId: "t", userId: userIdOf, reference, feature, amount },
          now,
        );
        settleCredits(sql, "t", reference, true, now);
      }
    });
    const purse = await (await call(office)).json<{ credits: object }>();
    expect(purse.credits).toEqual({
      balance: expect.objectContaining({ used: 34, available: 266 }),
      kinds: [
        { feature: "game", used: 30, count: 2 },
        { feature: "scrimmage", used: 4, count: 1 },
      ],
    });
    const elsewhere = await call(`${office}?guild=200000000000000077`);
    expect(elsewhere.status).not.toBe(200);
    expect(await elsewhere.text()).not.toMatch(/"(credits|usage)"/);
    for (const route of [rally, `${rally}/video`])
      expect((await call(route)).status, route).toBe(403);
    expect((await call(`${rally}/clip?id=film`)).status).toBe(404);
    expect(
      (await call(`${rally}/upload`, { action: "start", bytes: 1024 })).status,
    ).toBe(403);
    const settings = {
      action: "preferences",
      requestId: crypto.randomUUID(),
      revision: 0,
      disabled: ["production", "matchup"],
    };
    const edit = await call(office, settings);
    expect(edit.status).toBe(200);
    const updated = await edit.json();
    expect(JSON.stringify(updated)).not.toMatch(
      /"(?:\w*micros|budget|billed|finance|cost|currency|USD)"\s*:/i,
    );
    expect(updated).toMatchObject({
      plus: true,
      revision: 1,
      disabled: ["production", "matchup"],
      jobs: [],
      usage: {
        teamId: "t",
        enabled: false,
        upload: false,
        livebarn: false,
      },
    });
    expect(
      (await call(office, { ...settings, requestId: crypto.randomUUID() }))
        .status,
    ).toBe(400);
    as(member, alternate);
    const info = await (await call(`${rally}/video`)).json();
    expect(JSON.stringify(info)).not.toMatch(
      /"(?:\w*micros|budget|billed|finance|cost|currency|USD)"\s*:/i,
    );
    expect(info).toMatchObject({
      enabled: false,
      livebarn: false,
      upload: false,
      jobs: [],
    });
    expect(
      (await call(`${rally}/video`, { action: "run", request: {} })).status,
    ).toBe(400);
    expect(
      (await call(`${rally}/upload`, { action: "start", bytes: 1024 })).status,
    ).toBe(400);
    expect(
      (
        await call(`${rally}/upload`, {
          action: "part",
          id: crypto.randomUUID(),
          bytes: 8,
        })
      ).status,
    ).toBe(400);
    expect(
      (await call(`${player}/upload`, { action: "start", bytes: 1024 })).status,
    ).toBe(404);
    expect(
      await db((sql) => sql.exec("SELECT id FROM hone_jobs").toArray()),
    ).toEqual([]);
    expect(
      await db((sql) => sql.exec("SELECT id FROM hone_uploads").toArray()),
    ).toEqual([]);
  });

  it("serves private evidence by current entitlement and opaque clip id, then withdraws disputed links", async () => {
    const { call, as } = await setup();
    await enable();
    const now = Math.floor(Date.now() / 1000);
    const id = crypto.randomUUID();
    await db((sql) => {
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at) VALUES ('a','t',?1,?1+3600,'America/Los_Angeles','2026-12-13','16:20','Red','manual','final',?1,?1)`,
        now - 7200,
      );
      sql.exec(
        `INSERT INTO hone_jobs(id,game_id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,
        home_name,away_name,our_side,request,quote,active)
        VALUES('a','a','t','f','own','game','a','complete',?1,?1,?1,'t',json_array('name','red'),'Blue','Red','home','{}','{}',1)`,
        now - 7200,
      );
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES ('a','p',55,0)",
      );
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES(?,'a','film','rink',3,11,7,92,?)",
        id,
        now + 1800,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES (?,'home','touch',1,0.98,55,7)",
        id,
      );
    });
    const object = clipPath(guildId, "t", "a", "film");
    await (env as Env).HONE_FILM.put(object, new Uint8Array([1, 2, 3]));
    const path = `${player}/clip?id=${id}`;
    const report = await (await call(player)).json<{
      reviewVersions: Record<string, string>;
    }>();
    expect(report).toMatchObject({
      plus: true,
      evidence: { personal: [{ seen: 1, hits: 1 }], players: [], matchups: [] },
    });
    expect(JSON.stringify(report)).not.toContain(object);
    expect((await call(`${player}/clip?id=film`)).status).toBe(404);
    const clip = await call(path);
    expect(clip.status).toBe(200);
    expect(clip.headers.get("Content-Type")).toBe("video/mp4");
    expect(clip.headers.get("Cache-Control")).toContain("no-store");
    expect(new Uint8Array(await clip.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    as();
    expect((await call(path)).status).toBe(404);
    as(member);
    const correction = {
      action: "dispute",
      game: "a",
      version: report.reviewVersions.a,
      requestId: crypto.randomUUID(),
    };
    expect(
      (await call(player, { ...correction, version: "replaced" })).status,
    ).toBe(400);
    expect((await call(path)).status).toBe(200);
    expect((await call(player, correction)).status).toBe(200);
    expect((await call(path)).status).toBe(404);
    expect(
      await db((sql) => sql.exec("SELECT disputed FROM hone_numbers").one()),
    ).toMatchObject({ disputed: 1 });
  });
});
