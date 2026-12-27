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
import { PLACES } from "../src/person-removal/places";
import type { Interaction } from "../src/protocol";
import { forgetDepartedGoing } from "../src/stick-puck/going";
import { iceTimes } from "../src/stick-puck/ice-times";
import { stickPuckModule } from "../src/stick-puck/module";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import { fnv } from "../src/stick-puck/times";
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

const feed = {
  sessions: [] as Session[],
  listedTo: undefined as string | undefined,
};
const snapshot = (from: string): WeekSnapshot => ({
  from,
  sessions: from === WEEK ? feed.sessions : [],
  version: `${from}:${feed.sessions.length}:${feed.listedTo ?? ""}`,
  rinks: seattleStatuses().map((status) =>
    status.id === "kraken" && status.kind === "drop-in" && feed.listedTo
      ? { ...status, listedTo: feed.listedTo }
      : status,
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
const sql = <T>(run: (db: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_instance, state) => run(state.storage.sql));
const rows = () =>
  sql((db) =>
    db
      .exec<{ session_key: string; user_id: string; role: string | null }>(
        "SELECT session_key, user_id, role FROM sp_going ORDER BY rowid",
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
  // Only the arena the tests pick in has sessions: each tick renders every session it is fed.
  feed.sessions = ["kraken"].flatMap((id) => [
    ...arenaWeek(id, 0).sessions,
    ...dropInWeek(id, 0).sessions,
  ]);
  feed.listedTo = undefined;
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
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await pass();
  }
  calls.length = 0;
});

type Reply = { type: number; data: Record<string, unknown> };
type Part = {
  type: number;
  custom_id?: string;
  content?: string;
  options?: { value: string; default?: boolean }[];
  components?: Part[];
};
const flat = (part: Part): Part[] => [
  part,
  ...(part.components ?? []).flatMap(flat),
];
const press = (
  custom_id: string,
  user: string,
  values?: string[],
  id = nextId(),
) =>
  interaction({
    id,
    type: 3,
    message: {
      id: nextId(),
      flags: /^sp:(going|dropin|go|went):/.test(custom_id) ? 0 : 64,
    },
    member: {
      user: { id: user, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    data: { custom_id, ...(values && { values }) },
  } as Partial<Interaction>);
const handled = async (input: Interaction) =>
  (await workshop().handle(input)) as unknown as Reply;
const parts = (reply: Reply) =>
  flat({ type: 0, components: (reply.data.components ?? []) as Part[] });
const words = (reply: Reply) =>
  parts(reply)
    .map(({ content }) => content ?? "")
    .join("\n")
    .replaceAll("\u00a0", " ");
const idsOf = (reply: Reply) =>
  parts(reply).flatMap(({ custom_id }) => custom_id ?? []);

const went = { went: true };
const now = (epochSeconds: number, ms = 0) =>
  vi.setSystemTime(epochSeconds * 1000 + ms);
const during = (session: Session) => now(session.startsAt + 60);
const PAST = `sp:going-went:${WEEK}:kraken`;
const DROP_PAST = `sp:dropin-went:${WEEK}:kraken`;
const DROP_GOAL = `sp:dropin-wentgoal:${WEEK}:kraken`;
/** The end of a time's own id, as a post or a list gives it out. */
const idOf = (session: Session) =>
  `${session.kind === "drop-in" ? "di" : "sp"}:${WEEK}:kraken:${fnv(sessionKey(session))}`;

describe("I went", () => {
  it("is refused one second before the time, taken at it and after it", async () => {
    const session = stick();
    now(session.startsAt - 1);
    expect(await pick(MAYA, session, true, went)).toEqual({
      error: "It has not started yet",
    });
    now(session.startsAt);
    expect(await pick(MAYA, session, true, went)).toMatchObject({
      result: { mine: true },
    });
    now(session.startsAt + 1);
    expect(await pick(THEO, session, true, went)).toMatchObject({
      result: { mine: true },
    });
    expect((await rows()).map(({ user_id }) => user_id)).toEqual([MAYA, THEO]);
  });

  it("does not turn a late plan into a visit", async () => {
    const session = stick();
    now(session.startsAt);
    expect(await pick(MAYA, session, true)).toEqual({
      error: "It has started",
    });
    expect(await rows()).toEqual([]);
  });

  it("ends with the seventh day after it at the rink", async () => {
    // Monday, December 14. The seventh day after it ends at midnight in Seattle.
    const session = stick();
    vi.setSystemTime(Date.parse("2026-12-22T07:59:59Z"));
    expect(await pick(MAYA, session, true, went)).toMatchObject({
      result: { mine: true },
    });
    expect(await pick(THEO, session, true, went)).toMatchObject({
      result: { mine: true },
    });
    expect(await pick(THEO, session, false, went)).toMatchObject({
      result: { mine: false },
    });
    vi.setSystemTime(Date.parse("2026-12-22T08:00:00Z"));
    for (const going of [true, false])
      expect(await pick(MAYA, session, going, went)).toEqual({
        error: "This has expired",
      });
    expect(await rows()).toHaveLength(1);
  });

  it("whoever said they go went, in the week after too", async () => {
    const session = stick();
    now(session.startsAt - 60);
    await pick(MAYA, session, true);
    vi.setSystemTime(Date.parse("2026-12-21T09:00:00Z"));
    await pass();
    const mine = await runInDurableObject(workshop(), (_instance, state) =>
      iceTimes(
        { storage: state.storage },
        { from: WEEK, to: "2026-12-20", userId: MAYA, mine: true },
        Date.now(),
      ).arenas.flatMap((arena) => arena.sessions),
    );
    expect(mine.map(({ key }) => key)).toEqual([sessionKey(session)]);
    // The week after that one, the record goes with its week.
    vi.setSystemTime(Date.parse("2026-12-28T09:00:00Z"));
    await pass();
    expect(await rows()).toEqual([]);
  });

  it("takes two people at once and one request once", async () => {
    const session = stick();
    during(session);
    const id = requestId();
    const [first, second] = await Promise.all([
      pick(MAYA, session, true, { ...went, requestId: id }),
      pick(THEO, session, true, went),
    ]);
    expect([first, second]).toMatchObject([
      { result: { mine: true } },
      { result: { mine: true } },
    ]);
    expect(await pick(MAYA, session, true, { ...went, requestId: id })).toEqual(
      first,
    );
    // The same request in the other tense is another request.
    expect(await pick(MAYA, session, true, { requestId: id })).toHaveProperty(
      "error",
    );
    expect(await rows()).toHaveLength(2);
  });

  it("takes one's own record back and nobody else's", async () => {
    const session = stick();
    during(session);
    await pick(MAYA, session, true, went);
    await pick(THEO, session, false, went);
    expect(await rows()).toHaveLength(1);
    await pick(MAYA, session, false, went);
    expect(await rows()).toEqual([]);
  });

  it("a full time takes a skater and a goalie once it has begun", async () => {
    const session = {
      ...drop(),
      spots: { left: 0, capacity: 20 },
      goalieSpots: { left: 0, capacity: 2 },
    } as Session;
    feed.sessions = [session];
    feed.listedTo = "2026-12-20";
    await pass();
    now(session.startsAt - 60);
    expect(await pick(MAYA, session, true)).toHaveProperty("error");
    during(session);
    await pick(MAYA, session, true, went);
    await pick(THEO, session, true, { ...went, as: "goalie" });
    expect((await rows()).map(({ role }) => role)).toEqual([
      "skater",
      "goalie",
    ]);
  });

  it("a person who left or was removed leaves no record", async () => {
    const session = stick();
    during(session);
    await pick(MAYA, session, true, went);
    await pick(THEO, session, true, went);
    await sql((db) => {
      db.exec("DELETE FROM member_sync_seen");
      db.exec("INSERT INTO member_sync_seen (discord_id) VALUES (?)", THEO);
      forgetDepartedGoing(db);
    });
    expect((await rows()).map(({ user_id }) => user_id)).toEqual([THEO]);
    // Every week's records name the person in the one column that removal reads.
    expect(PLACES.sp_going).toMatchObject({ theirs: "user_id" });
  });
});

describe("I went, in Discord", () => {
  it("a late I'm going says it started and offers I went", async () => {
    const session = stick();
    const tag = idOf(session);
    during(session);
    const late = await handled(press(`sp:go:${tag}`, MAYA));
    expect(words(late)).toContain("started at");
    expect(idsOf(late)).toContain(`sp:went:${tag}`);
    expect(await rows()).toEqual([]);
    const said = await handled(press(`sp:went:${tag}`, MAYA));
    expect(words(said)).toContain("You went");
    expect(await rows()).toHaveLength(1);
    const back = await handled(press(`sp:off:${tag}`, MAYA));
    expect(words(back)).toContain("You didn't go");
    expect(await rows()).toEqual([]);
  });

  it("refuses I went before the time, from an id nobody was given", async () => {
    const session = stick();
    const tag = idOf(session);
    now(session.startsAt - 1);
    const reply = await handled(press(`sp:went:${tag}`, MAYA));
    expect(words(reply)).toMatch(/not started/i);
    expect(await rows()).toEqual([]);
  });

  it("writes a repeated delivery once", async () => {
    const session = stick();
    const tag = idOf(session);
    during(session);
    const input = press(`sp:went:${tag}`, MAYA);
    expect(await handled(input)).toEqual(await handled(input));
    expect(await rows()).toHaveLength(1);
  });

  it("is asked by the post once a time has begun, and the press of an older post adds the name to it, without a ping", async () => {
    const session = stick();
    const asks = `"sp:ice-went:sp:${WEEK}"`;
    during(session);
    await pass();
    const edits = patches().filter(({ url }) => url.includes(SP_CHANNEL));
    expect(edits).toHaveLength(1);
    expect(JSON.stringify(edits[0]?.body)).toContain(asks);
    expect(edits[0]?.body.allowed_mentions).toMatchObject({ parse: [] });
    calls.length = 0;
    await handled(press(`sp:went:${idOf(session)}`, MAYA));
    await pass();
    expect(await rows()).toMatchObject([{ user_id: MAYA }]);
    expect(calls.map(({ method }) => method)).toEqual(["PATCH"]);
    const named = calls[0]?.body;
    expect(JSON.stringify(named)).toMatch(/-# Went this week: [^\\"]+"/);
    expect(named?.allowed_mentions).toMatchObject({ parse: [] });
  });

  it("the private list marks and unmarks the week's past times", async () => {
    const session = stick();
    during(session);
    const key = sessionKey(session);
    expect(words(await handled(press(PAST, MAYA, [key])))).toContain(
      "You went",
    );
    expect(await rows()).toHaveLength(1);
    const list = await handled(press(`sp:going-past:${WEEK}:kraken`, MAYA));
    const past = parts(list).find(({ custom_id }) =>
      custom_id?.startsWith(PAST),
    );
    expect(past?.options?.filter((o) => o.default).map((o) => o.value)).toEqual(
      [key],
    );
    now(session.startsAt + 120);
    expect(words(await handled(press(PAST, MAYA, [])))).toContain(
      "You didn't go",
    );
    expect(await rows()).toEqual([]);
  });

  it("keeps skater and goalie apart in the list of drop-ins", async () => {
    const session = drop();
    during(session);
    const key = sessionKey(session);
    await handled(press(DROP_GOAL, MAYA, [key]));
    await handled(press(DROP_PAST, THEO, [key]));
    expect((await rows()).map(({ role }) => role)).toEqual([
      "goalie",
      "skater",
    ]);
  });

  it("an old list never takes off a time that began after it was made", async () => {
    const [first, second] = arenaWeek("kraken", 0).sessions as [
      Session,
      Session,
    ];
    now(second.startsAt - 60);
    await pick(MAYA, second, true);
    const made = Date.now().toString(36);
    now(second.startsAt + 60);
    await handled(press(`${PAST}:t${made}`, MAYA, [sessionKey(first)]));
    expect(await rows()).toHaveLength(2);
  });

  it("last week's times are marked from this week's list", async () => {
    vi.setSystemTime(Date.parse("2026-12-21T18:00:00Z"));
    const last = arenaWeek("kraken", 0).sessions.at(-1) as Session;
    const reply = await handled(press(PAST, MAYA, [sessionKey(last)]));
    expect(words(reply)).toContain("You went");
    expect(await rows()).toHaveLength(1);
  });
});

describe("the presses under a post that already stands", () => {
  it("answer under the ids they were given, whatever the button says now", async () => {
    const skate = drop();
    const ice = stick();
    // Each kind's first time has begun, its last is ahead.
    now(Math.max(skate.startsAt, ice.startsAt) + 60);
    const last = (kind: Session["kind"]) =>
      feed.sessions
        .filter((one) => one.kind === kind)
        .toSorted((a, b) => b.startsAt - a.startsAt)[0] as Session;
    const made = `:t${Date.parse(SUNDAY).toString(36)}`;
    for (const [id, values] of [
      [`sp:going:${WEEK}:kraken`],
      [`sp:dropin:${WEEK}:kraken`],
      [`sp:go:${idOf(last("stick-puck"))}`],
      [`sp:off:${idOf(last("stick-puck"))}`],
      [`sp:go:${idOf(last("drop-in"))}`],
      [`sp:goal:${idOf(last("drop-in"))}`],
      [`sp:off:${idOf(last("drop-in"))}`],
      [`sp:went:${idOf(ice)}`],
      [`sp:went:${idOf(skate)}`],
      [`sp:wasgoal:${idOf(skate)}`],
      [`sp:off:${idOf(skate)}`],
      [`sp:going-pick:${WEEK}:kraken${made}`, [sessionKey(last("stick-puck"))]],
      [`sp:dropin-pick:${WEEK}:kraken${made}`, [sessionKey(last("drop-in"))]],
      [`sp:dropin-goalie:${WEEK}:kraken`, [sessionKey(last("drop-in"))]],
      [PAST, [sessionKey(ice)]],
      [DROP_PAST, [sessionKey(skate)]],
      [DROP_GOAL, [sessionKey(skate)]],
    ] as [string, string[]?][]) {
      const said = words(await handled(press(id, MAYA, values)));
      expect(said, id).not.toBe("");
      expect(said, id).not.toMatch(
        /expired|out of date|Nothing was saved|Something went wrong/i,
      );
    }
  });

  it("ask for the member, the time and the own record themselves", async () => {
    const skate = drop();
    now(skate.startsAt - 60);
    const { member: _, ...stranger } = press(`sp:go:${idOf(skate)}`, MAYA);
    await handled(stranger as Interaction).catch(() => undefined);
    expect(await rows()).toEqual([]);
    // Before it begins nobody went, after it nobody is added to it.
    await handled(press(`sp:went:${idOf(skate)}`, MAYA));
    await handled(press(`sp:wasgoal:${idOf(skate)}`, MAYA));
    expect(await rows()).toEqual([]);
    during(skate);
    await handled(press(`sp:go:${idOf(skate)}`, MAYA));
    await handled(press(`sp:goal:${idOf(skate)}`, MAYA));
    expect(await rows()).toEqual([]);
    await handled(press(`sp:went:${idOf(skate)}`, MAYA));
    const hers = await rows();
    expect(hers.map(({ user_id }) => user_id)).toEqual([MAYA]);
    // Another reader empties every list and takes the time off: hers stays.
    await handled(press(`sp:off:${idOf(skate)}`, THEO));
    for (const id of [DROP_PAST, DROP_GOAL, `sp:dropin-pick:${WEEK}:kraken`])
      await handled(press(id, THEO, []));
    expect(await rows()).toEqual(hers);
  });

  it("the times that were take only a time their list offers, and opening them saves nothing", async () => {
    const lists = [
      ["drop-in", DROP_PAST],
      ["drop-in", DROP_GOAL],
      ["stick-puck", PAST],
    ] as const;
    // Tuesday, December 22: Monday the 14th is older than the seventh day, all others are in it.
    const late = Date.parse("2026-12-22T08:00:00Z");
    const later = `:t${(late + 864e5).toString(36)}`;
    for (const [kind, list] of lists) {
      const own = feed.sessions
        .filter((one) => one.kind === kind)
        .toSorted((a, b) => a.startsAt - b.startsAt);
      const [first] = own;
      const ahead = own.at(-1);
      const elsewhere = (
        kind === "drop-in"
          ? dropInWeek("snoking-renton", 0)
          : arenaWeek("lynnwood", 0)
      ).sessions[0];
      const other = kind === "drop-in" ? stick() : drop();
      if (!first || !ahead || !elsewhere) throw new Error("fixture");
      for (const id of [list, `${list}${later}`]) {
        during(first);
        for (const wrong of [ahead, elsewhere, other]) {
          const reply = await handled(press(id, MAYA, [sessionKey(wrong)]));
          expect(words(reply), id).toContain("Nothing was saved");
        }
        vi.setSystemTime(late);
        const old = await handled(press(id, MAYA, [sessionKey(first)]));
        expect(words(old), id).toContain("Nothing was saved");
      }
    }
    expect(await rows()).toEqual([]);

    during(drop());
    const key = sessionKey(drop());
    const open = await handled(
      press(`sp:dropin-past:${WEEK}:kraken`, MAYA, [key]),
    );
    expect(words(open)).toContain("Which Drop-in did you go to?");
    expect(
      parts(open).flatMap(({ options }) => options?.map(({ value }) => value)),
    ).toContain(key);
    expect(await rows()).toEqual([]);
  });
});
