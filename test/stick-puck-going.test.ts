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
import type { Core, Post } from "../src/core/module";
import { setModule } from "../src/core/module-registry";
import { InputError } from "../src/errors";
import type { Interaction } from "../src/protocol";
import { arenaOptions, setPicks } from "../src/stick-puck/going";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs/index";
import {
  arenaWeekOf,
  goingFor,
  spWeek,
  weekPostId,
} from "../src/stick-puck/posts";
import { goingWeekId, wentWeekId } from "../src/stick-puck/render";
import { saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import {
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import {
  admin,
  failure,
  guildId,
  interaction,
  nextId,
  sentJson,
  verifyStored,
  workshop,
} from "./helpers";
import { messageViolations } from "./message-rules";
import { outbound } from "./setup";
import { arenaWeek, fakeRinks } from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
const CHANNEL = "100000000000000777";
const RINKS = SEATTLE.rinks.map((r) => r.id);
const at = (iso: string) => Date.parse(iso);
/** Tuesday 9:40 AM in Seattle: Monday's sessions and Tuesday's early ones have started. */
const TUESDAY = "2026-12-15T17:40:00Z";
const MAYA = "100000000000000501";
const THEO = "100000000000000502";
const JUN = "100000000000000503";
const SAM = "100000000000000504";
const ROB = "100000000000000505";

const sessionsOf = (...ids: string[]) =>
  ids.flatMap((id) => arenaWeek(id, 0).sessions);

/** The RinkFeed port, faked: the snapshot it serves for the week. */
const feed = { sessions: [] as Session[], version: 1, stale: [] as string[] };
const snapshot = (from: string): WeekSnapshot => ({
  from,
  sessions: from === WEEK ? feed.sessions : [],
  version: `${from}:${from === WEEK ? feed.version : 0}`,
  rinks: RINKS.map((id) => ({
    id,
    fetchedAt: 1_700_000_000_000,
    stale: feed.stale.includes(id),
  })),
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
const sent = (method: string) => calls.filter((c) => c.method === method);
const named = (call: Call) =>
  SEATTLE.rinks.find((r) => JSON.stringify(call.body).includes(r.name))?.id;
// Eight pictures are drawn a pass: enough passes for both kinds of two weeks.
const pass = async (times = 5) => {
  for (let i = 0; i < times; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
const inCore = <T>(run: (core: Core) => T) =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.transactionSync(() => run({ storage: state.storage })),
  );

beforeEach(async () => {
  fakeDrawing();
  feed.sessions = sessionsOf(...RINKS);
  feed.version = 1;
  feed.stale = [];
  vi.setSystemTime(at(TUESDAY));
  calls.length = 0;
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
      { area: "seattle", channelId: CHANNEL },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
  await pass();
  calls.length = 0;
});

const NAMES: Record<string, string> = {
  [MAYA]: "Kim",
  [THEO]: "Rae",
  [JUN]: "Tay",
  [ROB]: "Bo",
  [SAM]: "Dee",
};
const press = (
  custom_id: string,
  user: string,
  values?: string[],
  id = nextId(),
  source: "public" | "private" = /^sp:(going|ice-going|ice-went):/.test(
    custom_id,
  )
    ? "public"
    : "private",
): Interaction =>
  interaction({
    id,
    type: 3,
    message: { id: nextId(), flags: source === "private" ? 64 : 0 },
    member: {
      user: { id: user, username: NAMES[user] ?? "Skater" },
      roles: [],
      permissions: "0",
    },
    data: { custom_id, ...(values && { values }) },
  });
type Reply = { type: number; data: Record<string, unknown> };
const handled = async (input: Interaction) =>
  (await workshop().handle(input)) as unknown as Reply;

/** A time picker's id without the moment its list was made. */
const unstamped = (id?: string) => id?.replace(/:t[0-9a-z]+$/, "");
const BUTTON = (rink: string) => `sp:going:${WEEK}:${rink}`;
const DAY = (rink: string) => `sp:going-day:${WEEK}:${rink}`;
const PICK = (rink: string, date = "") =>
  `sp:going-pick:${WEEK}:${rink}${date && `:${date}`}`;
type Part = {
  type: number;
  content?: string;
  custom_id?: string;
  label?: string;
  options?: {
    value: string;
    label: string;
    default?: boolean;
    description?: string;
    emoji?: unknown;
  }[];
  min_values?: number;
  max_values?: number;
  components?: Part[];
};
const flat = (part: Part): Part[] => [
  part,
  ...(part.components ?? []).flatMap(flat),
];
const parts = (reply: Reply) =>
  flat({ type: 0, components: (reply.data.components ?? []) as Part[] });
const allSelects = (reply: Reply) => parts(reply).filter((p) => p.type === 3);
/** The times ahead. Those that have begun are asked after in a select of their own. */
const selects = (reply: Reply) =>
  allSelects(reply).filter((p) => !p.custom_id?.startsWith("sp:going-went:"));
const words = (reply: Reply) =>
  parts(reply)
    .filter((p) => p.type === 10)
    .map((p) => p.content)
    .join("\n")
    // Times and counts are tied with hard spaces.
    .replaceAll("\u00a0", " ");
const buttons = (reply: Reply) => parts(reply).filter((p) => p.type === 2);
const picksOf = (reply: Reply) =>
  selects(reply)
    .filter((s) => s.custom_id?.startsWith("sp:going-pick:"))
    .flatMap((s) => s.options ?? [])
    .filter((o) => o.default)
    .map((o) => o.value);
const rev = (rink: string) =>
  runInDurableObject(
    workshop(),
    (_instance, state) =>
      state.storage.sql
        .exec<{ going_rev: number }>(
          "SELECT going_rev FROM sp_arenas WHERE rink_id = ? AND week_start = ?",
          rink,
          WEEK,
        )
        // A rink has a row from the first pick on.
        .toArray()[0]?.going_rev ?? 0,
  );
const rows = (user?: string) =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ session_key: string; user_id: string }>(
        `SELECT session_key, user_id FROM sp_going ${user ? "WHERE user_id = ?" : ""} ORDER BY rowid`,
        ...(user ? [user] : []),
      )
      .toArray(),
  );
const unstarted = (rink: string) =>
  sessionsOf(rink)
    .filter((s) => s.startsAt * 1000 > Date.now())
    .map(sessionKey);

describe("going picks", () => {
  it("shows the club's coming saved times on the Front Office week", async () => {
    const next = sessionsOf(RINKS[0] as string).find(
      (session) => session.startsAt * 1000 > at(TUESDAY),
    ) as Session;
    const gone = sessionsOf(RINKS[0] as string)[0] as Session;
    expect((await workshop().officeHome(admin))?.openIce).toBeUndefined();
    await runInDurableObject(workshop(), (_instance, state) => {
      for (const session of [gone, next])
        state.storage.sql.exec(
          "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES ('seattle', ?, ?, ?, ?, 1)",
          WEEK,
          RINKS[0],
          sessionKey(session),
          MAYA,
        );
    });
    expect((await workshop().officeHome(admin))?.openIce).toEqual([
      {
        id: sessionKey(next),
        at: next.startsAt,
        name: "Stick and Puck",
        rink: SEATTLE.rinks[0]?.name,
      },
    ]);
  });
  it("labels sessions in the pack's zone and leaves out the ones that started", () => {
    const week = arenaWeek("kraken", 0);
    const early = arenaOptions(week, at("2026-12-13T00:00:00Z"));
    expect(early).toHaveLength(15);
    expect(early[0]?.label).toBe("Mon Dec 14 · 5:00 AM to 6:45 AM · Rink 1");
    expect(early[1]?.label).toBe("Mon Dec 14 · 7:00 AM to 8:45 AM · Rink 2");
    const late = arenaOptions(week, at(TUESDAY));
    expect(late).toHaveLength(10);
    expect(late[0]?.label).toMatch(/^Wed Dec 16 · 5:00 AM/);
    expect(late.map((o) => o.key)).toEqual(
      [...late.map((o) => o.key)].sort(
        (a, b) => Number(a.split(":")[1]) - Number(b.split(":")[1]),
      ),
    );
  });

  it("ends the option label with the spots, and a full session stays offered", () => {
    const week = arenaWeek("kraken", 0);
    const spots = [
      { left: 17, capacity: 20 },
      { left: 1, capacity: 20 },
      { left: 0, capacity: 20 },
    ];
    const withSpots = {
      ...week,
      sessions: week.sessions.map((s, i) =>
        spots[i] ? { ...s, spots: spots[i] } : s,
      ),
    };
    const options = arenaOptions(withSpots, at("2026-12-13T00:00:00Z"));
    expect(options[0]?.label).toBe(
      "Mon Dec 14 · 5:00 AM to 6:45 AM · Rink 1 · 17 left",
    );
    expect(options[1]?.label.endsWith(" · Rink 2 · 1 left")).toBe(true);
    expect(options[2]?.label.endsWith(" · Full")).toBe(true);
    expect(options).toHaveLength(15);
    expect(options[3]?.label).not.toMatch(/spot|Full/);
  });

  it("offers nothing for a stale or not loaded arena", () => {
    const week = arenaWeek("kraken", 0);
    expect(
      arenaOptions({ ...week, status: { ...week.status, stale: true } }, 0),
    ).toEqual([]);
    expect(
      arenaOptions({ ...week, status: { ...week.status, fetchedAt: null } }, 0),
    ).toEqual([]);
  });

  it("picks, changes and drops out, bumping the revision on each change only", async () => {
    const [a, b, c] = unstarted("kraken") as [string, string, string];
    const set = (picked: string[]) =>
      inCore((core) =>
        setPicks(
          core,
          WEEK,
          "kraken",
          MAYA,
          unstarted("kraken"),
          picked,
          Date.now(),
        ),
      );
    expect(await rev("kraken")).toBe(0);
    expect(await set([a, b])).toBe(true);
    expect(await rev("kraken")).toBe(1);
    expect(await set([b, c])).toBe(true);
    expect(await rev("kraken")).toBe(2);
    expect(await set([b, c])).toBe(false);
    expect(await rev("kraken")).toBe(2);
    expect(await set([])).toBe(true);
    expect(await rev("kraken")).toBe(3);
    expect(await rows()).toEqual([]);
  });

  it("keeps when a member joined for a pick that stays", async () => {
    const [a, b] = unstarted("kraken") as [string, string];
    const set = (user: string, picked: string[]) =>
      inCore((core) => {
        vi.setSystemTime(Date.now() + 1000);
        return setPicks(
          core,
          WEEK,
          "kraken",
          user,
          unstarted("kraken"),
          picked,
          Date.now(),
        );
      });
    await set(MAYA, [a]);
    await set(THEO, [a]);
    await set(MAYA, [a, b]);
    const going = await inCore((core) =>
      goingFor(core.storage.sql, "seattle", WEEK, "kraken"),
    );
    expect(going.get(a)).toEqual([MAYA, THEO]);
    expect(going.get(b)).toEqual([MAYA]);
  });

  it("refuses a pick outside the offered sessions", async () => {
    const [a, b] = unstarted("kraken") as [string, string];
    const result = await inCore((core) => {
      try {
        setPicks(core, WEEK, "kraken", MAYA, [a], [a, b], Date.now());
        return null;
      } catch (error) {
        return error instanceof InputError;
      }
    });
    expect(result).toBe(true);
    expect(await rows()).toEqual([]);
  });

  it("bumps only the arena that was picked at", async () => {
    const [key] = unstarted("snoking-renton") as [string];
    await inCore((core) =>
      setPicks(core, WEEK, "snoking-renton", MAYA, [key], [key], Date.now()),
    );
    expect(await rev("snoking-renton")).toBe(1);
    expect(await rev("kraken")).toBe(0);
  });
});

describe("the private Going message", () => {
  it("opens a private picker for the arena, with one multi-select and no picks", async () => {
    const open = await handled(press(BUTTON("kraken"), MAYA));
    expect(open.type).toBe(4);
    expect((open.data.flags as number) & 64).toBe(64);
    expect(messageViolations(open.data as never)).toEqual([]);
    expect(words(open)).toContain("### Which Stick and Puck?");
    expect(words(open)).toContain(
      `Everyone who can read <#${CHANNEL}> sees it`,
    );
    expect(allSelects(open).map((s) => unstamped(s.custom_id))).toEqual([
      PICK("kraken"),
    ]);
    // The times that were are a list of their own.
    expect(buttons(open).map((b) => b.custom_id)).toContain(
      `sp:going-past:${WEEK}:kraken`,
    );
    const [menu] = selects(open);
    expect(menu?.min_values).toBe(0);
    expect(menu?.max_values).toBe(10);
    expect(menu?.options?.map((o) => o.value)).toEqual(unstarted("kraken"));
    expect(picksOf(open)).toEqual([]);
  });

  it("saves a pick in place and says what stands, without the list", async () => {
    const [a, b] = unstarted("kraken") as [string, string];
    const done = await handled(press(PICK("kraken"), MAYA, [a, b]));
    expect(done.type).toBe(7);
    expect(messageViolations(done.data as never)).toEqual([]);
    expect(words(done)).toContain("**You're going tomorrow**");
    expect(words(done)).toContain("Tomorrow, 5:00 AM\nTomorrow, 7:00 AM");
    expect(selects(done)).toEqual([]);
    expect(await rows()).toHaveLength(2);
    const one = await handled(press(PICK("kraken"), MAYA, [b]));
    expect(words(one)).toContain("Spots are booked at the arena");
    expect(await rows()).toEqual([{ session_key: b, user_id: MAYA }]);
    const none = await handled(press(PICK("kraken"), MAYA, []));
    expect(words(none)).toContain("You're not going");
    expect(await rows()).toEqual([]);
  });

  it("starts an arena with more than 25 sessions at the day, today first", async () => {
    const open = await handled(press(BUTTON("snoking-renton"), MAYA));
    expect(messageViolations(open.data as never)).toEqual([]);
    const [menu, ...others] = selects(open);
    expect(others).toEqual([]);
    expect(menu?.custom_id).toBe(DAY("snoking-renton"));
    expect(menu?.options?.map((o) => o.label)).toEqual([
      "Today, Dec 15",
      "Wed Dec 16",
      "Thu Dec 17",
      "Fri Dec 18",
      "Sat Dec 19",
      "Sun Dec 20",
    ]);
    expect(menu?.options?.[0]?.description).toBe("3 times");
    expect(words(open)).toContain("Which day?");
  });

  it("shows the chosen day's times with the picks ticked and a way back to the days", async () => {
    const day = await handled(
      press(DAY("snoking-renton"), MAYA, ["2026-12-17"]),
    );
    expect(day.type).toBe(7);
    expect(messageViolations(day.data as never)).toEqual([]);
    const [sessions, ...others] = selects(day);
    expect(others).toEqual([]);
    expect(unstamped(sessions?.custom_id)).toBe(
      PICK("snoking-renton", "2026-12-17"),
    );
    expect(sessions?.options).toHaveLength(6);
    expect(buttons(day).map((b) => b.custom_id)).toContain(
      BUTTON("snoking-renton"),
    );
    const first = sessions?.options?.[0]?.value as string;
    await handled(press(sessions?.custom_id as string, MAYA, [first]));
    const reopened = await handled(
      press(DAY("snoking-renton"), MAYA, ["2026-12-17"]),
    );
    expect(picksOf(reopened)).toEqual([first]);
  });

  it("marks a day the member goes to in the list of days", async () => {
    const day = await handled(
      press(DAY("snoking-renton"), MAYA, ["2026-12-17"]),
    );
    await handled(
      press(PICK("snoking-renton", "2026-12-17"), MAYA, [
        selects(day)[0]?.options?.[0]?.value as string,
      ]),
    );
    const again = await handled(press(BUTTON("snoking-renton"), MAYA));
    const marked = selects(again)[0]?.options?.find(
      (o) => o.value === "2026-12-17",
    );
    expect(marked?.description).toBe("6 times, you go to 1");
  });

  it("ignores a day that has no sessions left", async () => {
    const day = await handled(
      press(DAY("snoking-renton"), MAYA, ["2026-12-14"]),
    );
    expect(selects(day)).toHaveLength(1);
  });

  it("escapes a name once in a post, and not at all in a picker", async () => {
    const [a] = unstarted("kraken") as [string];
    NAMES[MAYA] = "D_Kim";
    try {
      await handled(press(PICK("kraken"), MAYA, [a]));
    } finally {
      NAMES[MAYA] = "Kim";
    }
    await pass();
    const post = JSON.stringify(sent("PATCH")[0]?.body);
    // One backslash, written twice by JSON.
    expect(post).toContain("D\\\\_Kim");
    expect(post).not.toContain("D\\\\\\\\");
    // The picture holds the days alone, so its description names nobody.
    expect(/"description":"([^"]*)"/.exec(post)?.[1]).not.toContain("Kim");
    const open = await handled(press(BUTTON("kraken"), THEO));
    const notes = selects(open)[0]?.options?.map((o) => o.description) ?? [];
    expect(notes.join("\n")).toContain("D_Kim goes");
  });

  it("edits only the arena that was picked at, without a ping, on the next alarm", async () => {
    const [a] = unstarted("kraken") as [string];
    await handled(press(PICK("kraken"), MAYA, [a]));
    await pass();
    expect(sent("PATCH").map(named)).toEqual(["kraken"]);
    expect(sent("POST")).toHaveLength(0);
    for (const call of sent("PATCH"))
      expect(call.body.allowed_mentions).toEqual({ parse: [] });
    expect(JSON.stringify(sent("PATCH")[0]?.body)).toContain("Kim");
  });

  it("refuses a session that has started, keeps the picks and offers the list again", async () => {
    const [a] = unstarted("kraken") as [string];
    const [started] = sessionsOf("kraken").map(sessionKey) as [string];
    await handled(press(PICK("kraken"), MAYA, [a]));
    const refused = await handled(press(PICK("kraken"), MAYA, [a, started]));
    expect(refused.type).toBe(7);
    expect(messageViolations(refused.data as never)).toEqual([]);
    expect(words(refused)).toContain("You were not added");
    expect(buttons(refused).map((b) => b.label)).toEqual([
      "I went Mon 5:00 AM",
      "Another time",
    ]);
    expect(await rows()).toEqual([{ session_key: a, user_id: MAYA }]);
    expect(await rev("kraken")).toBe(1);
  });

  it("refuses a session that is no longer scheduled, or that belongs to another arena", async () => {
    const [a] = unstarted("kraken") as [string];
    const [other] = unstarted("lynnwood") as [string];
    for (const value of ["kraken:1:", other]) {
      const refused = await handled(press(PICK("kraken"), MAYA, [a, value]));
      expect(words(refused)).toContain(
        "This list is out of date. Nothing was saved",
      );
      expect(buttons(refused).map((b) => b.custom_id)).toEqual([
        BUTTON("kraken"),
      ]);
    }
    expect(await rows()).toEqual([]);
  });

  it("offers the sessions the server knows, not the ones the payload names", async () => {
    const [, , c] = unstarted("kraken") as [string, string, string];
    // A pick id scoped to a day refuses a session of another day.
    const refused = await handled(
      press(PICK("kraken", "2026-12-16"), MAYA, [c]),
    );
    expect(words(refused)).toContain("out of date. Nothing was saved");
    expect(await rows()).toEqual([]);
  });

  it("names the Everett sheet in each pick and the rooms in the answer, past sheets aside", async () => {
    feed.sessions = feed.sessions.map((s) =>
      s.rinkId === "everett"
        ? {
            ...s,
            surface:
              s.startsAt * 1000 <= Date.now() ? "Community Rink" : "Main Rink",
            lockerRooms: "1 & 3",
          }
        : s,
    );
    feed.version++;
    await pass();
    const reply = await handled(press(BUTTON("everett"), MAYA));
    expect(messageViolations(reply.data as never)).toEqual([]);
    const options = selects(reply)[0]?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(option.label).toContain(", Main Rink");
      expect(option.label).not.toContain("Community Rink");
      expect(option.label.length).toBeLessThanOrEqual(100);
    }
    const saved = await handled(
      press(PICK("everett"), MAYA, [options[0]?.value as string]),
    );
    expect(words(saved)).toContain("Main Rink, rooms 1 and 3");
  });

  it("answers a stale arena with the arena's site", async () => {
    feed.stale = ["kraken"];
    feed.version++;
    await pass();
    const stale = await handled(press(BUTTON("kraken"), MAYA));
    expect(messageViolations(stale.data as never)).toEqual([]);
    expect(words(stale)).toContain("Iceplex's times can't be read right now");
    expect(buttons(stale).map((b) => (b as { label?: string }).label)).toEqual([
      "Try again",
      "Arena site",
    ]);
    const inPlace = await handled(press(PICK("kraken"), MAYA, []));
    expect(inPlace.type).toBe(7);
    expect(words(inPlace)).toContain("can't be read right now");
  });

  it("keeps the picks when a refused list is tried again", async () => {
    const options = await inCore((core) => {
      const week = arenaWeekOf(core, "seattle", WEEK, "kraken", Date.now());
      return week ? arenaOptions(week, Date.now()) : [];
    });
    const picked = options[0]?.key as string;
    await handled(press(PICK("kraken"), MAYA, [picked]));
    feed.stale = ["kraken"];
    feed.version++;
    await pass();
    const refused = await handled(press(PICK("kraken"), MAYA, [picked]));
    const [retry] = buttons(refused) as { custom_id: string }[];
    feed.stale = [];
    feed.version++;
    await pass();
    await handled(press(retry?.custom_id as string, MAYA));
    const going = await inCore((core) =>
      goingFor(core.storage.sql, "seattle", WEEK, "kraken"),
    );
    expect([...going.values()]).toEqual([[MAYA]]);
  });

  it("says a full week is full to someone with no time to come off", async () => {
    const [first] = await inCore((core) => {
      const week = arenaWeekOf(core, "seattle", WEEK, "kraken", Date.now());
      return week ? arenaOptions(week, Date.now()) : [];
    });
    await handled(press(PICK("kraken"), MAYA, [first?.key as string]));
    feed.sessions = feed.sessions.map((x) =>
      x.rinkId === "kraken" ? { ...x, spots: { left: 0, capacity: 20 } } : x,
    );
    feed.version++;
    await pass();
    const reply = await handled(press(BUTTON("kraken"), THEO));
    expect(messageViolations(reply.data as never)).toEqual([]);
    expect(words(reply)).toContain("Stick and Puck is full this week");
    expect(words(reply)).not.toContain("Which times");
  });

  it("answers a stale arena, a missing week and an ended week with a card that has the arena's site", async () => {
    feed.sessions = feed.sessions.filter((s) => s.rinkId !== "kraken");
    feed.version++;
    await pass();
    const none = await handled(press(BUTTON("kraken"), MAYA));
    expect(messageViolations(none.data as never)).toEqual([]);
    expect(words(none)).toContain("No times are left this week");
    expect(buttons(none).map((b) => (b as { label?: string }).label)).toEqual([
      "Arena site",
    ]);
    const gone = await handled(press(`sp:going:2026-12-28:kraken`, MAYA));
    expect(messageViolations(gone.data as never)).toEqual([]);
    expect(words(gone)).toContain("can't be read right now");
    expect(buttons(gone).map((b) => (b as { label?: string }).label)).toEqual([
      "Try again",
      "Arena site",
    ]);
    vi.setSystemTime(at("2026-12-21T17:00:00Z"));
    const ended = await handled(press(BUTTON("kraken"), MAYA));
    expect(messageViolations(ended.data as never)).toEqual([]);
    expect(words(ended)).toContain("That week is over. Nothing was saved");
    expect(buttons(ended)).toHaveLength(1);
    const inPlace = await handled(press(PICK("kraken"), MAYA, []));
    expect(inPlace.type).toBe(7);
    expect(words(inPlace)).toContain("That week is over. Nothing was saved");
  });

  it("answers an id it does not know with a card that leads to the profile", async () => {
    const expired = await handled(press(`sp:going:${WEEK}:nowhere`, MAYA));
    expect(messageViolations(expired.data as never)).toEqual([]);
    expect(words(expired)).toContain("This has expired");
    expect(JSON.stringify(expired)).toContain("tm:me:-:my-games");
  });

  it("answers while the module is off with the shared refusal, writing nothing", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      setModule(state.storage, "stick-puck", false, "test", 0),
    );
    for (const id of [BUTTON("kraken"), DAY("kraken"), PICK("kraken")]) {
      // A button opens a private message; a select inside one answers in place.
      const type = id === BUTTON("kraken") ? 4 : 7;
      for (const manager of [false, true]) {
        const input = press(id, MAYA, unstarted("kraken").slice(0, 1));
        if (manager && input.member) input.member.permissions = "32";
        const reply = await handled(input);
        // The shared gate: a private message, whichever control was pressed.
        expect(reply.type).toBe(type);
        // An in-place update keeps the message it replaces private.
        if (type === 4) expect((reply.data.flags as number) & 64).toBe(64);
        expect(messageViolations(reply.data as never)).toEqual([]);
        expect(words(reply)).toContain("Ice Times are off");
        expect(JSON.stringify(reply)).toContain("profile:view");
        expect(JSON.stringify(reply).includes("/settings")).toBe(manager);
        expect(JSON.stringify(reply)).not.toContain("sharpen:settings:modules");
      }
    }
    expect(await rows()).toEqual([]);
  });

  it("answers an id it cannot use by where it came from, never over the arena's message", async () => {
    const bad = [
      `sp:going:${WEEK}:nowhere`,
      "sp:going:2026-12-15:kraken",
      "sp:going:2026-02-31:kraken",
      "sp:going-pick:2026-12-15:kraken",
      "sp:going-day:2026-02-31:kraken",
    ];
    for (const id of bad) {
      const fromChannel = await handled(
        press(id, MAYA, [], nextId(), "public"),
      );
      expect(fromChannel.type).toBe(4);
      expect((fromChannel.data.flags as number) & 64).toBe(64);

      const inPicker = await handled(press(id, MAYA, [], nextId(), "private"));
      expect(inPicker.type).toBe(7);
      expect((inPicker.data.flags as number) & 64).toBe(64);
      expect(words(inPicker)).toContain("This has expired");
      expect(messageViolations(inPicker.data as never)).toEqual([]);
    }
    expect(await rows()).toEqual([]);
  });

  it("answers while the module is unavailable with its own refusal", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.kv.put("module-broken:stick-puck", true),
    );
    const reply = await handled(press(BUTTON("kraken"), MAYA));
    expect(messageViolations(reply.data as never)).toEqual([]);
    expect(words(reply)).toContain("Ice Times are unavailable");
    expect(JSON.stringify(reply)).toContain("tm:me:-:my-games");
  });
});

describe("going end to end", () => {
  it("lands two members picking the same session at once", async () => {
    const [a] = unstarted("kraken") as [string];
    const [one, two] = await Promise.all([
      handled(press(PICK("kraken"), MAYA, [a])),
      handled(press(PICK("kraken"), THEO, [a])),
    ]);
    expect(one.type).toBe(7);
    expect(two.type).toBe(7);
    expect((await rows()).map((r) => r.user_id).sort()).toEqual(
      [MAYA, THEO].sort(),
    );
    expect(await rev("kraken")).toBe(2);
  });

  it("writes a duplicate delivery once and replays the first reply", async () => {
    const [a, b] = unstarted("kraken") as [string, string];
    const id = nextId();
    const first = await handled(press(PICK("kraken"), MAYA, [a], id));
    // A different pick under the same interaction id must not be written.
    const again = await handled(press(PICK("kraken"), MAYA, [a, b], id));
    expect(again).toEqual(first);
    expect(await rows()).toEqual([{ session_key: a, user_id: MAYA }]);
    expect(await rev("kraken")).toBe(1);
  });

  it("switches from the day picker to one select when an arena drops from 26 sessions to 25", async () => {
    const rink = "snoking-renton";
    const trim = (keep: number) => {
      const mine = sessionsOf(rink).filter(
        (s) => s.startsAt * 1000 > Date.now(),
      );
      const drop = new Set(mine.slice(keep).map((s) => s.ref));
      feed.sessions = sessionsOf(...RINKS).filter(
        (s) => s.rinkId !== rink || !drop.has(s.ref),
      );
      feed.version++;
    };
    trim(26);
    await pass();
    const many = await handled(press(BUTTON(rink), MAYA));
    expect(selects(many).map((s) => s.custom_id)).toEqual([DAY(rink)]);
    trim(25);
    await pass();
    const few = await handled(press(BUTTON(rink), MAYA));
    const [menu, ...others] = selects(few);
    expect(others).toEqual([]);
    expect(unstamped(menu?.custom_id)).toBe(PICK(rink));
    expect(menu?.options).toHaveLength(25);
  });

  it("keeps a stored reply for 15 minutes and then deletes it, leaving other keys alone", async () => {
    const [a, b] = unstarted("kraken") as [string, string];
    const snowflake = (ms: number) =>
      ((BigInt(ms) - 1_420_070_400_000n) << 22n).toString();
    const old = snowflake(Date.now() - 20 * 60_000);
    const fresh = snowflake(Date.now() - 5 * 60_000);
    await handled(press(PICK("kraken"), MAYA, [a], old));
    const first = await handled(press(PICK("kraken"), THEO, [a], fresh));
    await inCore((core) =>
      core.storage.sql.exec(
        "INSERT INTO mutations VALUES ('other:1', '{}'), ('sp-int:not-a-number', '{}')",
      ),
    );
    await pass();
    const kept = () =>
      inCore((core) =>
        core.storage.sql
          .exec<{ id: string }>("SELECT id FROM mutations ORDER BY id")
          .toArray()
          .map((r) => r.id)
          .filter((id) => id.startsWith("sp-int:") || id === "other:1"),
      );
    expect(await kept()).toEqual(
      [`sp-int:${fresh}`, "sp-int:not-a-number", "other:1"].sort(),
    );
    // A repeat inside the window still gets the first reply and writes nothing.
    const again = await handled(press(PICK("kraken"), THEO, [a, b], fresh));
    expect(again).toEqual(first);
    expect(await rows(THEO)).toEqual([{ session_key: a, user_id: THEO }]);
  });

  it("names Stick and Puck when it is the only module off and an unlisted web write is refused", async () => {
    await runInDurableObject(workshop(), (_instance, state) =>
      setModule(state.storage, "stick-puck", false, "test", 0),
    );
    expect(
      await failure((instance) =>
        instance.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "not-a-listed-action",
        }),
      ),
    ).toContain("Ice Times are off");
  });

  it("prunes stored replies while no area or channel is set", async () => {
    const old = (
      (BigInt(Date.now() - 20 * 60_000) - 1_420_070_400_000n) <<
      22n
    ).toString();
    await inCore((core) => {
      core.storage.sql.exec("DELETE FROM sp_settings");
      core.storage.sql.exec(
        "INSERT INTO mutations VALUES (?, '{}'), ('other:1', '{}')",
        `sp-int:${old}`,
      );
    });
    await pass();
    const left = await inCore((core) =>
      core.storage.sql
        .exec<{ id: string }>(
          "SELECT id FROM mutations WHERE id LIKE 'sp-int:%' OR id = 'other:1'",
        )
        .toArray()
        .map((r) => r.id),
    );
    expect(left).toEqual(["other:1"]);
  });

  it("names the people who go, without telling them", async () => {
    const [a] = unstarted("kraken") as [string];
    for (const user of [MAYA, THEO, JUN])
      await handled(press(PICK("kraken"), user, [a]));
    const first = async () =>
      (await handled(press(PICK("kraken"), ROB, [a]))).data;
    await first();
    await handled(press(PICK("kraken"), SAM, [a]));
    const post = await inCore((core) => {
      const row = core.storage.sql
        .exec<Post>(
          "SELECT * FROM posts WHERE id = ?",
          weekPostId("stick-puck", WEEK),
        )
        .one();
      return JSON.stringify(spWeek.render(core, row));
    });
    // A post names people without telling them.
    expect(post).toContain('"parse":[]');
    expect(post).toContain("Going: Kim, Rae, Tay, Bo and Dee");
  });

  it("keeps a long arena's week in one message however many go", async () => {
    const renton = unstarted("snoking-renton");
    await inCore((core) => {
      for (const user of [MAYA, THEO, JUN, SAM, ROB])
        setPicks(
          core,
          WEEK,
          "snoking-renton",
          user,
          renton,
          renton,
          Date.now(),
        );
    });
    await pass();
    const ids = await inCore((core) =>
      core.storage.sql
        .exec<{ id: string }>(
          "SELECT id FROM posts WHERE subject = ? AND module = 'stick-puck'",
          WEEK,
        )
        .toArray()
        .map((r) => r.id),
    );
    expect(ids).toEqual([weekPostId("stick-puck", WEEK)]);
    const post = await inCore((core) => {
      const row = core.storage.sql
        .exec<Post>("SELECT * FROM posts WHERE id = ?", ids[0] as string)
        .one();
      return spWeek.render(core, row);
    });
    expect(messageViolations(post as never)).toEqual([]);
    expect(JSON.stringify(post)).toContain(goingWeekId("stick-puck", WEEK));
  });

  it("still shows a member who left the server as a mention, and nothing throws", async () => {
    const [a] = unstarted("kraken") as [string];
    // No member record exists for this id: the line is built from the id alone.
    const gone = "100000000000000999";
    await inCore((core) =>
      setPicks(core, WEEK, "kraken", gone, [a], [a], Date.now()),
    );
    const rendered = await inCore((core) => {
      const post = core.storage.sql
        .exec<Post>(
          "SELECT * FROM posts WHERE id = ?",
          weekPostId("stick-puck", WEEK),
        )
        .one();
      return JSON.stringify(spWeek.render(core, post));
    });
    expect(rendered).toContain(`<@${gone}>`);
  });

  it("drops the going line of a session whose time changed", async () => {
    const [a] = unstarted("kraken") as [string];
    await handled(press(PICK("kraken"), MAYA, [a]));
    const shown = () =>
      inCore((core) => {
        const week = arenaWeekOf(core, "seattle", WEEK, "kraken", Date.now());
        return week
          ? [...week.going.keys()].filter((k) =>
              week.sessions.some((s) => sessionKey(s) === k),
            )
          : [];
      });
    expect(await shown()).toEqual([a]);
    feed.sessions = feed.sessions.map((s) =>
      sessionKey(s) === a
        ? { ...s, startsAt: s.startsAt + 1800, endsAt: s.endsAt + 1800 }
        : s,
    );
    feed.version++;
    await pass();
    expect(await shown()).toEqual([]);
    const refused = await handled(press(PICK("kraken"), MAYA, [a]));
    expect(words(refused)).toContain("out of date. Nothing was saved");
  });

  it("prunes the picks a week after theirs has ended", async () => {
    const [a] = unstarted("kraken") as [string];
    await handled(press(PICK("kraken"), MAYA, [a]));
    expect(await rows()).toHaveLength(1);
    vi.setSystemTime(at("2026-12-21T17:00:00Z"));
    await pass(3);
    expect(await rows()).toHaveLength(1);
    vi.setSystemTime(at("2026-12-28T17:00:00Z"));
    await pass(3);
    expect(await rows()).toEqual([]);
  });
});

describe("the week's own buttons", () => {
  const GOING = goingWeekId("stick-puck", WEEK);
  const WENT = wentWeekId("stick-puck", WEEK);
  const chosen = (id: string) => id.replace(/^(sp:ice-\w+)/, "$1-rink");
  const menu = (reply: Reply) => allSelects(reply)[0];

  it("asks which rink, with what each has ahead, and opens that rink's list", async () => {
    const asked = await handled(press(GOING, MAYA));
    expect(asked.type).toBe(4);
    expect((asked.data.flags as number) & 64).toBe(64);
    expect(messageViolations(asked.data as never)).toEqual([]);
    expect(words(asked)).toContain("Which rink?");
    expect(menu(asked)?.custom_id).toBe(chosen(GOING));
    const options = menu(asked)?.options ?? [];
    expect(options.map((o) => o.value).sort()).toEqual(
      RINKS.filter((id) => unstarted(id).length).sort(),
    );
    const kraken = options.find((o) => o.value === "kraken");
    expect(kraken?.label).toBe(
      SEATTLE.rinks.find((r) => r.id === "kraken")?.name,
    );
    expect(kraken?.description?.replaceAll("\u00a0", " ")).toMatch(
      new RegExp(
        `^${unstarted("kraken").length} times?, next .*\\d{1,2}:\\d{2} [AP]M`,
      ),
    );
    const list = await handled(press(chosen(GOING), MAYA, ["kraken"]));
    expect(allSelects(list).map((s) => unstamped(s.custom_id))).toEqual([
      PICK("kraken"),
    ]);
    // Looking writes nothing.
    expect(await rows()).toEqual([]);
  });

  it("asks which rink for the times that were, and opens those", async () => {
    vi.setSystemTime(at(TUESDAY) + 2 * 86_400_000);
    const asked = await handled(press(WENT, MAYA));
    expect(menu(asked)?.custom_id).toBe(chosen(WENT));
    for (const { description } of menu(asked)?.options ?? [])
      expect(description).toMatch(/^\d+ past times?, last /);
    const list = await handled(press(chosen(WENT), MAYA, ["kraken"]));
    expect(unstamped(allSelects(list)[0]?.custom_id)).toBe(
      `sp:going-went:${WEEK}:kraken`,
    );
    expect(await rows()).toEqual([]);
  });

  it("opens the one rink's list at once", async () => {
    feed.sessions = sessionsOf("kraken");
    feed.version++;
    await pass();
    const list = await handled(press(GOING, MAYA));
    expect(allSelects(list).map((s) => unstamped(s.custom_id))).toEqual([
      PICK("kraken"),
    ]);
  });

  it("refuses a rink nobody offered, a week that is over and an id that is none", async () => {
    for (const input of [
      press(chosen(GOING), MAYA, ["nowhere"]),
      press(chosen(GOING), MAYA, []),
      press(chosen(GOING), MAYA, [`kraken:x'; DROP TABLE posts`]),
      press(goingWeekId("stick-puck", "2026-11-02"), MAYA),
      press("sp:ice-going:sp:2026-12-15", MAYA),
      press("sp:ice-going:xx:2026-12-14", MAYA),
    ]) {
      const reply = await handled(input);
      expect((reply.data.flags as number) & 64).toBe(64);
      expect(allSelects(reply)).toEqual([]);
    }
    expect(await rows()).toEqual([]);
  });

  it("only ever sets who presses: an id or a value that names someone else changes nothing for them", async () => {
    const [a] = unstarted("kraken") as [string];
    await handled(press(PICK("kraken"), THEO, [a]));
    const was = await rows();
    // The lists of the week, by someone else, write for nobody.
    await handled(press(GOING, MAYA));
    await handled(press(WENT, MAYA));
    await handled(press(chosen(GOING), MAYA, ["kraken"]));
    await handled(press(chosen(WENT), MAYA, ["kraken"]));
    await handled(press(`sp:going-past:${WEEK}:kraken`, MAYA));
    // A made-up id or value with a member in it.
    await handled(press(`${GOING}:${THEO}`, MAYA));
    await handled(press(chosen(GOING), MAYA, [THEO]));
    await handled(press(`${PICK("kraken")}:${THEO}`, MAYA, []));
    await handled(press(PICK("kraken"), MAYA, [THEO]));
    expect(await rows()).toEqual(was);
    // A save by one leaves the other's alone, in both directions.
    await handled(press(PICK("kraken"), MAYA, [a]));
    expect((await rows()).map((r) => r.user_id)).toEqual([THEO, MAYA]);
    await handled(press(PICK("kraken"), MAYA, []));
    expect(await rows()).toEqual(was);
  });
});
