import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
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
import { SEATTLE } from "../src/stick-puck/packs";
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
const alarm = () =>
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
const selected = async (id: string, user: string) => {
  const reply = (await workshop().handle(press(id, user))) as unknown as Reply;
  return flat({ type: 0, components: (reply.data.components ?? []) as Part[] })
    .filter((p) => p.type === 3)
    .flatMap((s) => s.options ?? [])
    .filter((o) => o.default)
    .map((o) => o.value);
};
const BUTTON = `sp:dropin:${WEEK}:kraken`;
const PICK = `sp:dropin-pick:${WEEK}:kraken`;

describe("icePick", () => {
  it("picks, then unpicks, and returns the session's going list", async () => {
    const key = sessionKey(drop());
    expect(await pick(MAYA, drop(), true)).toEqual({
      result: { going: [MAYA], goalies: [], mine: true, as: "skater" },
    });
    expect(await pick(THEO, drop(), true)).toEqual({
      result: { going: [MAYA, THEO], goalies: [], mine: true, as: "skater" },
    });
    expect(await pick(MAYA, drop(), false)).toEqual({
      result: { going: [THEO], goalies: [], mine: false, as: null },
    });
    expect(await rows()).toEqual([{ session_key: key, user_id: THEO }]);
  });

  it("replays a duplicate request id without changing anything", async () => {
    const id = requestId();
    const first = await pick(MAYA, drop(), true, { requestId: id });
    await pass();
    const patched = patches().length;
    const again = await pick(MAYA, drop(), true, { requestId: id });
    expect(again).toEqual(first);
    expect(await rows()).toHaveLength(1);
    await pass();
    expect(patches()).toHaveLength(patched);
    await evictDurableObject(workshop());
    expect(await pick(MAYA, drop(), true, { requestId: id })).toEqual(first);
    expect(await rows()).toHaveLength(1);
  });

  it("sets the alarm itself, so the arena message is edited", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.deleteAlarm(),
    );
    await pick(MAYA, drop(), true);
    expect(await alarm()).not.toBeNull();
    await pass();
    expect(patches()).toHaveLength(1);
    expect(JSON.stringify(patches()[0]?.body)).toContain(`<@${MAYA}>`);
  });

  it("edits the arena message once per real change", async () => {
    await pick(MAYA, drop(), true);
    await pass();
    expect(patches()).toHaveLength(1);
    await pick(MAYA, drop(), true);
    await pass();
    expect(patches()).toHaveLength(1);
    await pick(MAYA, drop(), false);
    await pass();
    expect(patches()).toHaveLength(2);
    expect(calls.filter((c) => c.method !== "PATCH")).toEqual([]);
  });

  it("a web pick shows in the Discord picker, and a Discord pick shows on the web", async () => {
    const key = sessionKey(drop());
    await pick(MAYA, drop(), true);
    expect(await selected(BUTTON, MAYA)).toEqual([key]);
    expect(await selected(BUTTON, THEO)).toEqual([]);
    const other = dropInWeek("kraken", 0).sessions[1] as Session;
    await workshop().handle(press(PICK, THEO, [sessionKey(other)]));
    expect(await pick(MAYA, other, true)).toEqual({
      result: { going: [THEO, MAYA], goalies: [], mine: true, as: "skater" },
    });
    const times = await runInDurableObject(workshop(), async (instance) => {
      const { iceTimes } = await import("../src/stick-puck/ice-times");
      return iceTimes(
        {
          storage: (instance as unknown as { ctx: DurableObjectState }).ctx
            .storage,
        },
        { from: WEEK, to: "2026-12-20", userId: THEO, mine: true },
        Date.now(),
      );
    });
    expect(times.arenas.flatMap((a) => a.sessions).map((s) => s.key)).toEqual([
      sessionKey(other),
    ]);
  });

  it("two members picking the same session both end up in the list", async () => {
    const [a, b] = await Promise.all([
      pick(MAYA, stick(), true),
      pick(THEO, stick(), true),
    ]);
    expect(a).toHaveProperty("result");
    expect(b).toHaveProperty("result");
    expect((await rows()).map((r) => r.user_id).sort()).toEqual(
      [MAYA, THEO].sort(),
    );
    const last = await pick(MAYA, stick(), true);
    expect("result" in last && last.result.going.sort()).toEqual(
      [MAYA, THEO].sort(),
    );
  });

  it("refuses a started session", async () => {
    vi.setSystemTime(Date.parse("2026-12-15T15:00:00Z"));
    const started = [...dropInWeek("kraken", 0).sessions].find(
      (s) => s.startsAt * 1000 < Date.now(),
    ) as Session;
    expect(await pick(MAYA, started, true)).toEqual({
      error: "This has expired",
    });
    expect(await rows()).toEqual([]);
  });

  it("refuses an unknown key and a kind without a channel", async () => {
    expect(await pick(MAYA, drop(), true, { key: "kraken:1:x" })).toEqual({
      error: "This has expired",
    });
    expect(await pick(MAYA, drop(), true, { kind: "nothing" })).toEqual({
      error: "This has expired",
    });
    await runInDurableObject(workshop(), (_instance, state) => {
      saveSpSettings(
        state.storage.sql,
        { dropInChannelId: null },
        admin.id,
        Date.now(),
      );
    });
    expect(await pick(MAYA, drop(), true)).toEqual({
      error: "This has expired",
    });
    expect((await pick(MAYA, stick(), true)) as object).toHaveProperty(
      "result",
    );
  });

  it("picks with Team management and Sharpening off while Ice times is on", async () => {
    await runInDurableObject(workshop(), (_instance, state) => {
      setModule(state.storage, "team", false, "test", 0);
      setModule(state.storage, "sharpening", false, "test", 0);
    });
    expect(await pick(MAYA, drop(), true)).toEqual({
      result: { going: [MAYA], goalies: [], mine: true, as: "skater" },
    });
  });

  it("refuses while the server is paused", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("suspended", true),
    );
    const answer = await pick(MAYA, drop(), true);
    expect(answer).toHaveProperty("error");
    expect(await rows()).toEqual([]);
  });

  it("refuses the same request id with other values", async () => {
    const id = requestId();
    const first = await pick(MAYA, drop(), true, { requestId: id });
    expect(first).toHaveProperty("result");
    expect(await pick(MAYA, drop(), false, { requestId: id })).toEqual({
      error: "This request is out of date.",
    });
    expect(await rows()).toHaveLength(1);
  });

  const toggling = () => {
    const key = sessionKey(drop());
    const discord = (values: string[]) =>
      workshop().handle(press(PICK, MAYA, values));
    const step = async (run: () => Promise<unknown>, edits: number) => {
      calls.length = 0;
      await run();
      await pass();
      expect(patches()).toHaveLength(edits);
    };
    return { key, discord, step };
  };

  it("toggled from the web and from Discord in turn, edits Discord once per real change", async () => {
    const { key, discord, step } = toggling();
    await step(() => pick(MAYA, drop(), true), 1);
    await step(() => discord([key]), 0);
    await step(() => pick(MAYA, drop(), true), 0);
  });

  it("edits Discord once when Discord takes back a web pick", async () => {
    const { discord, step } = toggling();
    await step(() => pick(MAYA, drop(), true), 1);
    await step(() => discord([]), 1);
  });

  it("edits Discord only when a web pick really changes the list", async () => {
    const { step } = toggling();
    await step(() => pick(MAYA, drop(), false), 0);
    await step(() => pick(MAYA, drop(), true), 1);
    await step(() => pick(MAYA, drop(), false), 1);
    expect(await rows()).toEqual([]);
  });

  it("refuses while Ice times are off, and a stale request id", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      setModule(state.storage, "stick-puck", false, "test", 0),
    );
    expect(await pick(MAYA, drop(), true)).toEqual({
      error: "Ice times are off",
    });
    expect(await pick(MAYA, drop(), true, { requestId: "x" })).toEqual({
      error: "This request is out of date.",
    });
    expect(await rows()).toEqual([]);
  });
});
