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
import { setModule } from "../src/core/module-registry";
import type { Interaction } from "../src/protocol";
import { stickPuckModule } from "../src/stick-puck/module";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import {
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import {
  admin,
  interaction,
  nextId,
  sentJson,
  verifyStored,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import {
  arenaWeek,
  dropInWeek,
  fakeRinks,
  seattleStatuses,
} from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
const SP_CHANNEL = "100000000000000777";
const DI_CHANNEL = "100000000000000778";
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
  rinks: seattleStatuses(),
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
  for (let i = 0; i < 2; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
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
  fakeDrawing();
  // One arena: every session fed is drawn, and only this one is pressed.
  feed.sessions = [
    ...arenaWeek("kraken", 0).sessions,
    ...dropInWeek("kraken", 0).sessions,
  ];
  calls.length = 0;
  vi.setSystemTime(Date.parse(SUNDAY));
  outbound.mockImplementation(async (url, init) => {
    calls.push({
      method: String(init?.method),
      url: String(url),
      body: init?.body ? sentJson(init.body) : {},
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
  // Until a pass sends nothing: an arena posted out of turn is posted again.
  let sent = -1;
  while (calls.length > sent) {
    sent = calls.length;
    await pass();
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
/** A time picker's id without the moment its list was made. */
const unstamped = (id?: string) => id?.replace(/:t[0-9a-z]+$/, "");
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

  it("the picker has Skater and Goalie selects with the current picks preselected", async () => {
    const [a, b, c] = dropInWeek("kraken", 0).sessions.map(sessionKey);
    await pick(MAYA, drop(), true);
    await workshop().handle(press(GOALIE, MAYA, [b as string]));
    const { selects } = await selectsOf(BUTTON, MAYA);
    expect(selects.map((s) => unstamped(s.custom_id))).toEqual([PICK, GOALIE]);
    expect(
      selects.map((s) => (s as { placeholder?: string }).placeholder),
    ).toEqual(["Pick your times", "Pick your times"]);
    const picked = selects.map((s) =>
      (s.options ?? []).filter((o) => o.default).map((o) => o.value),
    );
    expect(picked).toEqual([[a], [b]]);
    expect(selects[0]?.options?.map((o) => o.value)).toEqual(
      selects[1]?.options?.map((o) => o.value),
    );
    expect(c).toBeDefined();
  });

  it("choosing a session in the other select moves it, keeping the join order, and edits the post once", async () => {
    const key = sessionKey(drop());
    await pick(MAYA, drop(), true);
    await pick(THEO, drop(), true);
    const before = await rev();
    const joined = (await roles()).map((r) => r.joined_at);
    const answer = await selectsOf(GOALIE, MAYA, [key]);
    expect(answer.text).toContain("You’re in goal");
    expect(await roles()).toEqual([
      { user_id: MAYA, role: "goalie", joined_at: joined[0] },
      { user_id: THEO, role: "skater", joined_at: joined[1] },
    ]);
    expect(await rev()).toBe(before + 1);
    const { selects } = await selectsOf(BUTTON, MAYA);
    const picked = selects.map((x) =>
      (x.options ?? []).filter((o) => o.default).map((o) => o.value),
    );
    expect(picked).toEqual([[], [key]]);
    calls.length = 0;
    await pass();
    expect(patches()).toHaveLength(1);
    // And back: choosing it under Skater moves it again.
    await selectsOf(PICK, MAYA, [key]);
    const back = await selectsOf(BUTTON, MAYA);
    expect(
      back.selects.map(
        (x) => (x.options ?? []).filter((o) => o.default).length,
      ),
    ).toEqual([1, 0]);
    expect((await roles())[0]?.joined_at).toBe(joined[0]);
  });

  it("deselecting in one select keeps the other role's picks", async () => {
    const [a, b] = dropInWeek("kraken", 0).sessions.map(sessionKey) as string[];
    await workshop().handle(press(PICK, MAYA, [a as string]));
    await workshop().handle(press(GOALIE, MAYA, [b as string]));
    await workshop().handle(press(PICK, MAYA, []));
    expect((await rows()).map((r) => r.session_key)).toEqual([b]);
    expect((await roles()).map((r) => r.role)).toEqual(["goalie"]);
    await workshop().handle(press(PICK, MAYA, [a as string]));
    await workshop().handle(press(GOALIE, MAYA, []));
    expect((await roles()).map((r) => r.role)).toEqual(["skater"]);
  });

  it("each role select is named by a text above it, and Stick and Puck keeps one plain select", async () => {
    const { text, selects } = await selectsOf(BUTTON, MAYA);
    const at = (needle: string) => text.indexOf(needle);
    expect(at('"**Going as a skater**"')).toBeGreaterThan(-1);
    expect(at('"**Going as a skater**"')).toBeLessThan(at(PICK));
    expect(at('"**Going in goal**"')).toBeGreaterThan(at(PICK));
    expect(at('"**Going in goal**"')).toBeLessThan(at(GOALIE));
    expect(selects).toHaveLength(2);
    const sp = await selectsOf(`sp:going:${WEEK}:kraken`, MAYA);
    expect(sp.selects.map((x) => unstamped(x.custom_id))).toEqual([
      `sp:going-pick:${WEEK}:kraken`,
    ]);
    expect(sp.text).not.toContain("in goal");
    expect(sp.text).not.toContain("as a skater");
  });

  it("a repeated delivery of the same goalie select answers alike and saves once", async () => {
    const key = sessionKey(drop());
    const input = press(GOALIE, MAYA, [key]);
    const first = await workshop().handle(input);
    const before = await rev();
    expect(await workshop().handle(input)).toEqual(first);
    expect(await rev()).toBe(before);
    expect(await roles()).toHaveLength(1);
  });

  it("day-first: with more than 25 sessions both selects follow the chosen day", async () => {
    const base = drop();
    feed.sessions = [
      ...feed.sessions,
      ...Array.from({ length: 30 }, (_, i) => ({
        ...base,
        ref: `extra-${i}`,
        startsAt: base.startsAt + (i + 1) * 4 * 3600,
        endsAt: base.endsAt + (i + 1) * 4 * 3600,
      })),
    ];
    await pass();
    const opened = await selectsOf(BUTTON, MAYA);
    expect(opened.selects.map((x) => unstamped(x.custom_id))).toEqual([
      `sp:dropin-day:${WEEK}:kraken`,
    ]);
    const days = (opened.selects[0]?.options ?? []).map((o) => o.value);
    expect(days.length).toBeGreaterThan(1);
    const [d1, d2] = days as string[];
    const day = await selectsOf(`sp:dropin-day:${WEEK}:kraken`, MAYA, [
      d1 as string,
    ]);
    expect(day.selects.map((x) => unstamped(x.custom_id))).toEqual([
      `sp:dropin-pick:${WEEK}:kraken:${d1}`,
      `sp:dropin-goalie:${WEEK}:kraken:${d1}`,
    ]);
    // Back to the days.
    expect(day.text).toContain(`"${BUTTON}"`);
    const one = day.selects[1]?.options?.[0]?.value as string;
    const other = (
      await selectsOf(`sp:dropin-day:${WEEK}:kraken`, MAYA, [d2 as string])
    ).selects[0]?.options?.[0]?.value as string;
    await workshop().handle(
      press(`sp:dropin-pick:${WEEK}:kraken:${d2}`, MAYA, [other]),
    );
    await selectsOf(`sp:dropin-goalie:${WEEK}:kraken:${d1}`, MAYA, [one]);
    expect((await roles()).map((r) => [r.role])).toEqual([
      ["skater"],
      ["goalie"],
    ]);
    const saved = await selectsOf(`sp:dropin-day:${WEEK}:kraken`, MAYA, [
      d1 as string,
    ]);
    expect(
      saved.selects[1]?.options?.filter((o) => o.default).map((o) => o.value),
    ).toEqual([one]);
    expect(saved.text).toContain("**Going as a skater**");
  });

  it("a role change keeps the join order, bumps the revision and edits the message", async () => {
    // A post of more than ten times gives clocks only: few enough to say who is in goal.
    feed.sessions = dropInWeek("kraken", 0).sessions.slice(0, 3);
    await pass();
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
    expect(JSON.stringify(patches()[0]?.body)).toContain("In goal: ");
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

  it("two members picking the same session in turn, from the web and from Discord, are both saved once", async () => {
    const key = sessionKey(drop());
    expect(await pick(MAYA, drop(), true, { as: "goalie" })).toHaveProperty(
      "result",
    );
    await workshop().handle(press(PICK, THEO, [key]));
    await workshop().handle(press(GOALIE, MAYA, [key]));
    expect(await pick(THEO, drop(), true, { as: "skater" })).toMatchObject({
      result: { going: [MAYA, THEO], goalies: [MAYA] },
    });
    expect(await roles()).toEqual([
      { user_id: MAYA, role: "goalie", joined_at: expect.any(Number) },
      { user_id: THEO, role: "skater", joined_at: expect.any(Number) },
    ]);
  });

  it("a paused server and a module that is off refuse with their own words, with or without as", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("suspended", true),
    );
    const paused = await pick(MAYA, drop(), true, { as: undefined });
    expect(paused).toHaveProperty("error");
    expect(paused).not.toEqual({ error: "This request is out of date." });
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.kv.delete("suspended");
      setModule(state.storage, "stick-puck", false, "test", 0);
    });
    expect(await pick(MAYA, drop(), true, { as: undefined })).toEqual({
      error: "Ice Times are off",
    });
    expect(await rows()).toEqual([]);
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
