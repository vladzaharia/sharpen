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
import { SEATTLE } from "../src/stick-puck/packs/index";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import { zonedEpoch } from "../src/stick-puck/time";
import {
  type GroupKey,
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
/** Sunday evening in Seattle: the week is posted and nothing has started. */
const SUNDAY = "2026-12-14T02:00:00Z";
const MAYA = "100000000000000501";
const THEO = "100000000000000502";

const feed = { sessions: [] as Session[] };
const snapshot = (from: string): WeekSnapshot => ({
  from,
  sessions: from === WEEK ? feed.sessions : [],
  version: `${from}:${JSON.stringify(feed.sessions.map((s) => s.spots?.left))}`,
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
// Eight pictures are drawn a pass: enough passes for both kinds of two weeks.
const pass = async () => {
  for (let i = 0; i < 5; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
const sql = <T>(run: (db: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => run(state.storage.sql));
const urlOf = (id: string) =>
  sql((db) => {
    const row = db
      .exec<{ channel_id: string; message_id: string }>(
        "SELECT channel_id, message_id FROM posts WHERE id = ?",
        id,
      )
      .one();
    return `/channels/${row.channel_id}/messages/${row.message_id}`;
  });

const dropIns = () => dropInWeek("kraken", 0).sessions;
const stickPucks = () => arenaWeek("kraken", 0).sessions;
const first = (sessions: Session[]) => sessions[0] as Session;

beforeEach(async () => {
  fakeDrawing();
  // Only the arenas the tests use have sessions: each tick renders every session it is fed.
  feed.sessions = [
    ...stickPucks(),
    ...dropIns(),
    ...dropInWeek("snoking-kirkland", 0).sessions,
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

const press = (
  custom_id: string,
  user: string,
  values?: string[],
  id = nextId(),
): Interaction =>
  interaction({
    id,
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
  });
type Reply = { type: number; data: Record<string, unknown> };
const handled = async (input: Interaction) =>
  (await workshop().handle(input)) as unknown as Reply;

const BUTTON = `sp:dropin:${WEEK}:kraken`;
/** A time picker's id without the moment its list was made. */
const unstamped = (id?: string) => id?.replace(/:t[0-9a-z]+$/, "");
const PICK = `sp:dropin-pick:${WEEK}:kraken`;
const SP_PICK = `sp:going-pick:${WEEK}:kraken`;
type Part = {
  type: number;
  content?: string;
  custom_id?: string;
  options?: {
    value: string;
    label: string;
    default?: boolean;
    description?: string;
  }[];
  components?: Part[];
};
const flat = (part: Part): Part[] => [
  part,
  ...(part.components ?? []).flatMap(flat),
];
const parts = (reply: Reply) =>
  flat({ type: 0, components: (reply.data.components ?? []) as Part[] });
const selects = (reply: Reply) => parts(reply).filter((p) => p.type === 3);
const words = (reply: Reply) =>
  parts(reply)
    .filter((p) => p.type === 10)
    .map((p) => p.content)
    .join("\n");
const picksOf = (reply: Reply) =>
  selects(reply)
    .flatMap((s) => s.options ?? [])
    .filter((o) => o.default)
    .map((o) => o.value);
/** What a member's picker has ticked when they open it again. */
const ticked = async (user: string) =>
  picksOf(await handled(press(BUTTON, user)));
const rows = () =>
  sql((db) =>
    db
      .exec<{ session_key: string; user_id: string }>(
        "SELECT session_key, user_id FROM sp_going ORDER BY rowid",
      )
      .toArray(),
  );
const revs = () =>
  sql((db) =>
    db
      .exec<{ kind: string; going_rev: number }>(
        "SELECT kind, going_rev FROM sp_arenas WHERE rink_id = 'kraken' AND week_start = ? ORDER BY kind",
        WEEK,
      )
      .toArray(),
  );

describe("I'm going for drop-ins", () => {
  it("the button opens a picker of drop-ins only", async () => {
    const reply = await handled(press(BUTTON, MAYA));
    expect(reply.type).toBe(4);
    expect(words(reply)).toContain("Which Drop-ins are you going to?");
    const [menu] = selects(reply);
    expect(unstamped(menu?.custom_id)).toBe(`${PICK}`);
    const options = menu?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((o) => o.value.includes(":drop-in:"))).toBe(true);
    const planned: Session = {
      ...first(dropIns()),
      ref: "planned",
      startsAt: zonedEpoch("2026-12-17", "06:00:00", SEATTLE.timeZone) ?? 0,
      endsAt: zonedEpoch("2026-12-17", "07:15:00", SEATTLE.timeZone) ?? 0,
      surface: "Rink 2",
      name: "Novice",
    };
    feed.sessions = [...feed.sessions, planned];
    await pass();
    const again = await handled(press(BUTTON, MAYA));
    const option = selects(again)[0]?.options?.find(
      (o) => o.value === sessionKey(planned),
    );
    expect(option?.label).toBe("Thu Dec 17, 6:00 AM, Rink 2, Novice");
    expect(option?.description?.replaceAll("\u00a0", " ")).toBe(
      "12 skater and 1 goalie spot",
    );
  });

  it("a drop-in pick edits only the drop-in message of that arena", async () => {
    const key = sessionKey(first(dropIns()));
    const target = await urlOf(`di:${WEEK}:kraken`);
    const reply = await handled(press(PICK, MAYA, [key]));
    expect(reply.type).toBe(7);
    expect(words(reply)).toContain("You're going");
    expect(await ticked(MAYA)).toEqual([key]);
    expect(await rows()).toEqual([{ session_key: key, user_id: MAYA }]);
    await pass();
    expect(patches()).toHaveLength(1);
    expect(patches()[0]?.url).toContain(target);
    expect(JSON.stringify(patches()[0]?.body)).toContain("Skater skates");
    expect(calls.filter((c) => c.method !== "PATCH")).toEqual([]);
    expect(await revs()).toEqual([
      { kind: "drop-in", going_rev: 1 },
      { kind: "stick-puck", going_rev: 0 },
    ]);
  });

  it("a Stick and Puck pick and a drop-in pick at the same time and sheet stay separate", async () => {
    const stick = first(stickPucks());
    const drop = first(dropIns());
    expect([stick.startsAt, stick.surface]).toEqual([
      drop.startsAt,
      drop.surface,
    ]);
    const spKey = sessionKey(stick);
    const diKey = sessionKey(drop);
    expect(spKey).not.toBe(diKey);
    let spUrl = await urlOf(`sp:${WEEK}:kraken`);
    let diUrl = await urlOf(`di:${WEEK}:kraken`);
    await handled(press(SP_PICK, MAYA, [spKey]));
    await pass();
    expect(patches().map((c) => c.url)).toEqual([
      expect.stringContaining(spUrl),
    ]);
    calls.length = 0;
    spUrl = await urlOf(`sp:${WEEK}:kraken`);
    diUrl = await urlOf(`di:${WEEK}:kraken`);
    await handled(press(PICK, MAYA, [diKey]));
    await pass();
    expect(patches().map((c) => c.url)).toEqual([
      expect.stringContaining(diUrl),
    ]);
    expect((await rows()).map((r) => r.session_key)).toEqual([spKey, diKey]);
    calls.length = 0;
    diUrl = await urlOf(`di:${WEEK}:kraken`);
    const reply = await handled(press(PICK, MAYA, []));
    await pass();
    expect(words(reply)).toContain("You're not going");
    expect((await rows()).map((r) => r.session_key)).toEqual([spKey]);
    expect(patches().map((c) => c.url)).toEqual([
      expect.stringContaining(diUrl),
    ]);
    expect(await revs()).toEqual([
      { kind: "drop-in", going_rev: 2 },
      { kind: "stick-puck", going_rev: 1 },
    ]);
  });

  it("two named drop-ins at the same time and sheet stay separate", async () => {
    const base = first(dropIns());
    const twin: Session = { ...base, ref: "twin", name: "Lunch hockey" };
    feed.sessions = [...feed.sessions, twin];
    await pass();
    const keys = [sessionKey(base), sessionKey(twin)];
    expect(keys[0]).not.toBe(keys[1]);
    await handled(press(PICK, MAYA, [keys[0] as string]));
    await handled(press(PICK, THEO, [keys[1] as string]));
    expect(await rows()).toEqual([
      { session_key: keys[0], user_id: MAYA },
      { session_key: keys[1], user_id: THEO },
    ]);
    expect(await ticked(MAYA)).toEqual([keys[0]]);
  });

  it("offers only open positions and refuses a stale choice without dropping an earlier pick", async () => {
    const full = first(dropIns());
    const key = sessionKey(full);
    await handled(press(PICK, MAYA, [key]));
    feed.sessions = feed.sessions.map((s) =>
      s.ref === full.ref && s.kind === "drop-in"
        ? { ...s, spots: { left: 0, capacity: 20 } }
        : s,
    );
    await pass();
    const reply = await handled(press(BUTTON, THEO));
    expect(selects(reply)[0]?.options?.some((o) => o.value === key)).toBe(
      false,
    );
    expect(selects(reply)[1]?.options?.some((o) => o.value === key)).toBe(true);
    expect(words(await handled(press(PICK, THEO, [key])))).toContain(
      "is full. You were not added",
    );
    expect(picksOf(await handled(press(BUTTON, MAYA)))).toEqual([key]);
    expect(await rows()).toEqual([{ session_key: key, user_id: MAYA }]);
    await handled(press(PICK, MAYA, []));
    expect(await rows()).toEqual([]);
  });

  it("a pick delivered twice changes nothing the second time", async () => {
    const key = sessionKey(first(dropIns()));
    const id = nextId();
    const was = await handled(press(PICK, MAYA, [key], id));
    await pass();
    calls.length = 0;
    // Discord sends one press again: its answer is the one it had.
    const again = await handled(press(PICK, MAYA, [key], id));
    expect(words(again)).toEqual(words(was));
    expect(await rows()).toEqual([{ session_key: key, user_id: MAYA }]);
    await pass();
    expect(await revs()).toEqual([
      { kind: "drop-in", going_rev: 1 },
      { kind: "stick-puck", going_rev: 0 },
    ]);
    expect(calls).toEqual([]);
  });

  it("an old list keeps a time picked after it and says so", async () => {
    const [one, two] = dropIns()
      .map(sessionKey)
      .filter((key, at, keys) => keys.indexOf(key) === at) as [string, string];
    const old = selects(await handled(press(BUTTON, MAYA)))[0]
      ?.custom_id as string;
    vi.setSystemTime(Date.now() + 1000);
    await handled(press(PICK, MAYA, [two]));
    vi.setSystemTime(Date.now() + 1000);
    const reply = await handled(press(old, MAYA, [one]));
    expect((await rows()).map((row) => row.session_key).toSorted()).toEqual(
      [one, two].toSorted(),
    );
    expect(words(reply)).toContain("stays on, picked after this list");
    const again = await handled(press(old, MAYA, []));
    expect((await rows()).map((row) => row.session_key)).toContain(two);
    expect(words(again)).toContain("picked after this list");
  });

  it("a list opened after a pick still takes it off", async () => {
    const key = sessionKey(first(dropIns()));
    await handled(press(PICK, MAYA, [key]));
    vi.setSystemTime(Date.now() + 1000);
    const fresh = selects(await handled(press(BUTTON, MAYA)))[0]
      ?.custom_id as string;
    await handled(press(fresh, MAYA, []));
    expect(await rows()).toEqual([]);
  });

  it("says who sees the name after several times are saved", async () => {
    const keys = [...new Set(dropIns().map(sessionKey))].slice(0, 2);
    const reply = await handled(press(PICK, MAYA, keys));
    expect(words(reply)).toContain("sees your name");
  });

  it("a restart between opening the picker and picking still works", async () => {
    const key = sessionKey(first(dropIns()));
    await handled(press(BUTTON, MAYA));
    await evictDurableObject(workshop());
    const reply = await handled(press(PICK, MAYA, [key]));
    expect(reply.type).toBe(7);
    expect(words(reply)).toContain("You're going");
    expect(await rows()).toEqual([{ session_key: key, user_id: MAYA }]);
  });

  it("a drop-in id with a bad date or an unknown rink answers This has expired", async () => {
    for (const id of [
      `sp:dropin:2026-12-15:kraken`,
      `sp:dropin:2026-13-14:kraken`,
      `sp:dropin:${WEEK}:nowhere`,
    ])
      expect(words(await handled(press(id, MAYA)))).toContain(
        "This has expired",
      );
    expect(await rows()).toEqual([]);
  });

  it("a session that started is refused in place and nothing is stored", async () => {
    const key = sessionKey(first(dropIns()));
    vi.setSystemTime(Date.parse("2026-12-14T20:00:00Z"));
    const reply = await handled(press(PICK, MAYA, [key]));
    expect(reply.type).toBe(7);
    expect(words(reply)).toContain("You were not added");
    expect(await rows()).toEqual([]);
  });

  it("a picked session in a group turned off is kept and not offered", async () => {
    const base = first(dropIns());
    const moms: Session = {
      ...base,
      ref: "moms",
      surface: "Rink 2",
      name: "Moms",
      group: "female",
    };
    const other = dropIns().find(
      (d) => d.ref !== base.ref && d.ref !== "moms",
    ) as Session;
    const setGroups = (groups: GroupKey[]) =>
      runInDurableObject(workshop(), (_instance, state) => {
        saveSpSettings(state.storage.sql, { groups }, admin.id, Date.now());
      });
    await setGroups(["drop-in:female"]);
    feed.sessions = [...feed.sessions, moms];
    await pass();
    const key = sessionKey(moms);
    await handled(press(PICK, MAYA, [key]));
    expect((await rows()).map((r) => r.session_key)).toEqual([key]);
    await setGroups([]);
    await pass();
    const opened = await handled(press(BUTTON, MAYA));
    const offered = selects(opened).flatMap((m) => m.options ?? []);
    expect(offered.map((o) => o.value)).not.toContain(key);
    await handled(press(PICK, MAYA, [sessionKey(other)]));
    expect((await rows()).map((r) => r.session_key).sort()).toEqual(
      [key, sessionKey(other)].sort(),
    );
  });

  it("while Ice times are off the drop-in controls answer that they are off", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      setModule(state.storage, "stick-puck", false, "test", 0),
    );
    for (const id of [BUTTON, `sp:dropin-day:${WEEK}:kraken`, PICK]) {
      const reply = await handled(press(id, MAYA));
      expect(reply.type).toBe(4);
      expect(words(reply)).toContain("Ice Times are off");
    }
    expect(await rows()).toEqual([]);
  });

  it("a kind without a channel answers This has expired, for both kinds", async () => {
    await runInDurableObject(workshop(), (_instance, state) => {
      saveSpSettings(
        state.storage.sql,
        { channelId: null, dropInChannelId: null },
        admin.id,
        Date.now(),
      );
    });
    for (const id of [BUTTON, `sp:going:${WEEK}:kraken`, PICK, SP_PICK])
      expect(words(await handled(press(id, MAYA)))).toContain(
        "This has expired",
      );
  });

  it("a drop-in refusal links the drop-in Arena site", async () => {
    feed.sessions = feed.sessions.filter(
      (s) => !(s.kind === "drop-in" && s.rinkId === "snoking-kirkland"),
    );
    await pass();
    const reply = await handled(
      press(`sp:dropin:${WEEK}:snoking-kirkland`, MAYA),
    );
    const link = parts(reply).find((p) => p.type === 2 && "url" in p) as
      | { url?: string }
      | undefined;
    expect(link?.url).toBe(
      SEATTLE.rinks.find((r) => r.id === "snoking-kirkland")?.dropInUrl,
    );
  });
});
