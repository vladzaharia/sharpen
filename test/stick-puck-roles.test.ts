import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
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
import type { Interaction } from "../src/protocol";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import {
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import { admin, interaction, nextId, verifyStored, workshop } from "./helpers";
import { outbound } from "./setup";
import { arenaWeek, dropInWeek, fakeRinks } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
const SP_CHANNEL = "100000000000000777";
const DI_CHANNEL = "100000000000000778";
const RINKS = SEATTLE.rinks.map((r) => r.id);
const SUNDAY = "2026-12-14T02:00:00Z";
const MAYA = "100000000000000501";
const THEO = "100000000000000502";
const actor = (id: string) => ({ ...admin, id, permissions: "0" });
const requestId = () => crypto.randomUUID();

const feed = { sessions: [] as Session[] };
const snapshot = (from: string): WeekSnapshot => ({
  from,
  sessions: from === WEEK ? feed.sessions : [],
  version: `${from}:${feed.sessions.length}`,
  rinks: RINKS.flatMap((id) =>
    (["stick-puck", "drop-in"] as const).map((kind) => ({
      id,
      kind,
      fetchedAt: 1_700_000_000_000,
      stale: false,
    })),
  ),
});
const rinks = fakeRinks({ week: async (from: string) => snapshot(from) });

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());

type Call = { method: string; url: string; body: Record<string, unknown> };
const calls: Call[] = [];
const patches = () => calls.filter((c) => c.method === "PATCH");
const pass = async () => {
  for (let i = 0; i < 2; i++) await runDurableObjectAlarm(workshop());
};
const _alarm = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.getAlarm(),
  );
const sql = <T>(run: (db: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => run(state.storage.sql));
const rows = () =>
  sql((db) =>
    db
      .exec<{ session_key: string; user_id: string }>(
        "SELECT session_key, user_id FROM sp_going ORDER BY rowid",
      )
      .toArray(),
  );
const drop = () => dropInWeek("kraken", 0).sessions[0] as Session;
const stick = () => arenaWeek("kraken", 0).sessions[0] as Session;
const pick = (
  user: string,
  session: Session,
  going: boolean,
  over: Record<string, unknown> = {},
) =>
  workshop().icePick(actor(user), {
    requestId: requestId(),
    kind: session.kind,
    monday: WEEK,
    rinkId: "kraken",
    key: sessionKey(session),
    going,
    as: "skater",
    ...over,
  });

beforeEach(async () => {
  feed.sessions = RINKS.flatMap((id) => [
    ...arenaWeek(id, 0).sessions,
    ...dropInWeek(id, 0).sessions,
  ]);
  calls.length = 0;
  vi.setSystemTime(Date.parse(SUNDAY));
  outbound.mockImplementation(async (url, init) => {
    calls.push({
      method: String(init?.method),
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ id: nextId() });
  });
  await runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: SP_CHANNEL, dropInChannelId: DI_CHANNEL },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
  for (let i = 0; i < 2; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
  calls.length = 0;
});

type Reply = { type: number; data: Record<string, unknown> };
type Part = {
  type: number;
  custom_id?: string;
  options?: { value: string; default?: boolean }[];
  components?: Part[];
};
const flat = (part: Part): Part[] => [
  part,
  ...(part.components ?? []).flatMap(flat),
];
const press = (custom_id: string, user: string, values?: string[]) =>
  interaction({
    id: nextId(),
    type: 3,
    message: {
      id: nextId(),
      flags: custom_id.startsWith("sp:dropin:") ? 0 : 64,
    },
    member: {
      user: { id: user, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    data: { custom_id, ...(values && { values }) },
  } as Partial<Interaction>);
const BUTTON = `sp:dropin:${WEEK}:kraken`;
const PICK = `sp:dropin-pick:${WEEK}:kraken`;

const selectsOf = async (id: string, user: string, values?: string[]) => {
  const reply = (await workshop().handle(
    press(id, user, values),
  )) as unknown as Reply;
  return {
    reply,
    selects: flat({
      type: 0,
      components: (reply.data.components ?? []) as Part[],
    }).filter((p) => p.type === 3),
    text: JSON.stringify(reply.data),
  };
};
const GOALIE = `sp:dropin-goalie:${WEEK}:kraken`;
const roles = () =>
  sql((db) =>
    db
      .exec<{ user_id: string; role: string | null; joined_at: number }>(
        "SELECT user_id, role, joined_at FROM sp_going ORDER BY rowid",
      )
      .toArray(),
  );
const rev = () =>
  sql(
    (db) =>
      db
        .exec<{ going_rev: number }>(
          "SELECT going_rev FROM sp_arenas WHERE rink_id = 'kraken' AND kind = 'drop-in' AND week_start = ?",
          WEEK,
        )
        .one().going_rev,
  );
const times = (userId: string) =>
  runInDurableObject(workshop(), async (instance) => {
    const { iceTimes } = await import("../src/stick-puck/ice-times");
    return iceTimes(
      {
        storage: (instance as unknown as { ctx: DurableObjectState }).ctx
          .storage,
      },
      { from: WEEK, to: "2026-12-20", userId },
      Date.now(),
    );
  });

describe("skater or goalie on a drop-in", () => {
  it("adds the role column to a database that already holds picks, once", async () => {
    const key = sessionKey(drop());
    await pick(MAYA, drop(), true);
    await sql((db) => {
      db.exec("ALTER TABLE sp_going DROP COLUMN role");
      const upgrade = STICK_PUCK_MIGRATIONS.find(
        (m) => m.name === "sp-0004-going-role",
      );
      upgrade?.run(db);
      upgrade?.run(db);
    });
    expect(await roles()).toEqual([
      { user_id: MAYA, role: null, joined_at: expect.any(Number) },
    ]);
    // A pick without a role counts as a skater.
    expect(await pick(THEO, drop(), true, { as: "goalie" })).toEqual({
      result: {
        going: [MAYA, THEO],
        goalies: [THEO],
        mine: true,
        as: "goalie",
      },
    });
    const mine = (await times(MAYA)).arenas
      .flatMap((a) => a.sessions)
      .find((s) => s.key === key);
    expect(mine).toMatchObject({ mine: true, as: "skater" });
  });

  it("the picker has Skating and In goal selects with the current picks preselected", async () => {
    const [a, b, c] = dropInWeek("kraken", 0).sessions.map(sessionKey);
    await pick(MAYA, drop(), true);
    await workshop().handle(press(GOALIE, MAYA, [b as string]));
    const { selects } = await selectsOf(BUTTON, MAYA);
    expect(selects.map((s) => s.custom_id)).toEqual([PICK, GOALIE]);
    expect(
      selects.map((s) => (s as { placeholder?: string }).placeholder),
    ).toEqual(["Skating", "In goal"]);
    const picked = selects.map((s) =>
      (s.options ?? []).filter((o) => o.default).map((o) => o.value),
    );
    expect(picked).toEqual([[a], [b]]);
    expect(selects[0]?.options?.map((o) => o.value)).toEqual(
      selects[1]?.options?.map((o) => o.value),
    );
    expect(c).toBeDefined();
  });

  it("a session in both selects is refused in words and nothing is saved", async () => {
    const key = sessionKey(drop());
    await pick(MAYA, drop(), true);
    const before = await rev();
    const { text } = await selectsOf(GOALIE, MAYA, [key]);
    expect(text).toContain("Choose skater or goalie for each session");
    expect(await roles()).toEqual([
      { user_id: MAYA, role: "skater", joined_at: expect.any(Number) },
    ]);
    expect(await rev()).toBe(before);
  });

  it("a role change keeps the join order, bumps the revision and edits the message", async () => {
    await pick(MAYA, drop(), true);
    await pick(THEO, drop(), true);
    const before = await rev();
    const joined = (await roles()).map((r) => r.joined_at);
    const changed = await pick(MAYA, drop(), true, { as: "goalie" });
    expect(changed).toEqual({
      result: {
        going: [MAYA, THEO],
        goalies: [MAYA],
        mine: true,
        as: "goalie",
      },
    });
    expect(await rev()).toBe(before + 1);
    expect((await roles()).map((r) => r.joined_at)).toEqual(joined);
    await pick(MAYA, drop(), true, { as: "goalie" });
    expect(await rev()).toBe(before + 1);
    calls.length = 0;
    await pass();
    expect(patches()).toHaveLength(1);
    expect(JSON.stringify(patches()[0]?.body)).toContain(`in goal <@${MAYA}>`);
  });

  it("asks for as on a going drop-in pick, and ignores it elsewhere", async () => {
    const out = { error: "This request is out of date." };
    expect(await pick(MAYA, drop(), true, { as: undefined })).toEqual(out);
    expect(await pick(MAYA, drop(), true, { as: "winger" })).toEqual(out);
    expect(await rows()).toEqual([]);
    expect(await pick(MAYA, drop(), false, { as: undefined })).toEqual({
      result: { going: [], goalies: [], mine: false, as: null },
    });
    expect(await pick(MAYA, stick(), true, { as: undefined })).toEqual({
      result: { going: [MAYA], goalies: [], mine: true, as: null },
    });
    expect(await pick(THEO, stick(), true, { as: "goalie" })).toEqual({
      result: { going: [MAYA, THEO], goalies: [], mine: true, as: null },
    });
    expect((await roles()).map((r) => r.role)).toEqual([null, null]);
  });

  it("replays a duplicate goalie request and refuses it with another role", async () => {
    const id = requestId();
    const first = await pick(MAYA, drop(), true, {
      requestId: id,
      as: "goalie",
    });
    expect(
      await pick(MAYA, drop(), true, { requestId: id, as: "goalie" }),
    ).toEqual(first);
    expect(
      await pick(MAYA, drop(), true, { requestId: id, as: "skater" }),
    ).toEqual({ error: "This request is out of date." });
    expect(await roles()).toHaveLength(1);
  });

  it("two members picking the same session in different roles both end up saved", async () => {
    const [a, b] = await Promise.all([
      pick(MAYA, drop(), true, { as: "goalie" }),
      pick(THEO, drop(), true, { as: "skater" }),
    ]);
    expect(a).toHaveProperty("result");
    expect(b).toHaveProperty("result");
    expect(await roles()).toEqual([
      { user_id: MAYA, role: "goalie", joined_at: expect.any(Number) },
      { user_id: THEO, role: "skater", joined_at: expect.any(Number) },
    ]);
    const last = await pick(MAYA, drop(), true, { as: "goalie" });
    expect(last).toMatchObject({
      result: { goalies: [MAYA], as: "goalie" },
    });
  });

  it("iceTimes carries everyone, the goalies and the member's own role", async () => {
    const key = sessionKey(drop());
    await pick(MAYA, drop(), true, { as: "goalie" });
    await pick(THEO, drop(), true);
    const find = async (user: string) =>
      (await times(user)).arenas
        .flatMap((a) => a.sessions)
        .find((s) => s.key === key);
    expect(await find(MAYA)).toMatchObject({
      going: [MAYA, THEO],
      goingGoalies: [MAYA],
      mine: true,
      as: "goalie",
    });
    expect(await find(THEO)).toMatchObject({ as: "skater" });
    expect(await find(MAYA)).toHaveProperty("goalies");
    const stickKey = sessionKey(stick());
    await pick(THEO, stick(), true);
    const sp = (await times(THEO)).arenas
      .flatMap((a) => a.sessions)
      .find((s) => s.key === stickKey);
    expect(sp).toMatchObject({ goingGoalies: [], as: null, mine: true });
  });
});
