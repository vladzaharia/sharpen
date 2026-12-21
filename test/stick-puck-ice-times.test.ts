import { runInDurableObject } from "cloudflare:test";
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
import { InputError } from "../src/errors";
import { iceSession } from "../src/player/schedule";
import { woocommerce } from "../src/stick-puck/adapters";
import { arenaOptions, icePick, offeredKeys } from "../src/stick-puck/going";
import { iceTimes } from "../src/stick-puck/ice-times";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs/index";
import { arenaWeekOf } from "../src/stick-puck/posts";
import { saveSpSettings } from "../src/stick-puck/settings";
import {
  type GroupKey,
  type Session,
  type SessionKind,
  sessionKey,
} from "../src/stick-puck/types";
import catalog from "./fixtures/stick-puck/woocommerce/contract";
import { admin, verifyStored, workshop } from "./helpers";
import { arenaWeek, dropInWeek, seattleStatuses } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
const NEXT = "2026-12-21";
const SP_CHANNEL = "100000000000000777";
const DI_CHANNEL = "100000000000000778";
const MAYA = "100000000000000501";
const THEO = "100000000000000502";
const RINKS = SEATTLE.rinks.map((r) => r.id);
/** Monday 7:00 AM in Seattle. */
const MONDAY_MORNING = Date.parse("2026-12-14T15:00:00Z");
const LOADED = Date.parse("2026-12-14T12:00:00Z");

const inCore = <T>(run: (core: Core) => T) =>
  runInDurableObject(workshop(), (_instance, state) =>
    run({ storage: state.storage }),
  );
const sessions = (rinkId: string): Session[] => [
  ...arenaWeek(rinkId, 0).sessions,
  ...dropInWeek(rinkId, 0).sessions,
];
type Stored = {
  monday?: string;
  sessions?: Session[];
  fetchedAt?: number | null;
  stale?: boolean;
  kinds?: SessionKind[];
  listedTo?: string;
};
let stamp = 0;
const store = (
  { monday = WEEK, fetchedAt = LOADED, stale = false, ...rest }: Stored = {},
  rinks = RINKS,
) =>
  inCore((core) => {
    stamp += 1;
    const snapshot = {
      from: monday,
      sessions:
        rest.sessions ?? (monday === WEEK ? rinks.flatMap(sessions) : []),
      version: `${monday}:${stamp}`,
      rinks: seattleStatuses()
        .filter(
          ({ id, kind }) =>
            rinks.includes(id) && (!rest.kinds || rest.kinds.includes(kind)),
        )
        .map((status) => ({
          ...status,
          fetchedAt,
          stale,
          ...(rest.listedTo ? { listedTo: rest.listedTo } : {}),
        })),
    };
    core.storage.sql.exec(
      "INSERT OR REPLACE INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, ?, ?)",
      monday,
      JSON.stringify(snapshot),
      snapshot.version,
      fetchedAt ?? 0,
    );
  });
const configure = async (patch: Parameters<typeof saveSpSettings>[1] = {}) => {
  await runInDurableObject(workshop(), (_instance, state) => {
    saveSpSettings(
      state.storage.sql,
      {
        area: "seattle",
        channelId: SP_CHANNEL,
        dropInChannelId: DI_CHANNEL,
        ...patch,
      },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
};
const going = (key: string, user: string, at: number) =>
  inCore((core) =>
    core.storage.sql.exec(
      "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES ('seattle', ?, 'kraken', ?, ?, ?)",
      WEEK,
      key,
      user,
      at,
    ),
  );
const read = (
  query: Partial<Parameters<typeof iceTimes>[1]> = {},
  now = MONDAY_MORNING,
) =>
  inCore((core) =>
    iceTimes(
      core,
      { from: WEEK, to: "2026-12-20", userId: MAYA, ...query },
      now,
    ),
  );
const kraken = (result: Awaited<ReturnType<typeof read>>) =>
  result.arenas.find((a) => a.rinkId === "kraken");

let restore = () => {};
beforeAll(() => {
  restore = swapModule(stickPuckModule);
});
afterAll(() => restore());
beforeEach(async () => {
  vi.setSystemTime(MONDAY_MORNING);
  await configure();
  await store();
});

describe("iceTimes", () => {
  it("keeps one Everett subscription but uses the posted sheet for each visit", async () => {
    const main: Session = {
      rinkId: "everett",
      ref: "morning",
      kind: "stick-puck",
      startsAt: Date.parse("2026-12-22T14:00:00Z") / 1000,
      endsAt: Date.parse("2026-12-22T16:45:00Z") / 1000,
      surface: "Main Rink",
      lockerRooms: "1 & 3",
    };
    const community: Session = {
      ...main,
      kind: "drop-in",
      ref: "drop",
      surface: "Community Rink",
      lockerRooms: "2 & 4",
    };
    await store({ monday: NEXT, sessions: [main, community] });
    for (const now of [main.startsAt - 3600, main.endsAt + 1]) {
      const result = await read(
        { from: NEXT, to: "2026-12-27", rinkIds: ["everett"] },
        now * 1000,
      );
      expect(result.arenas).toHaveLength(1);
      expect(result.arenas[0]?.name).toContain("Angel of the Winds Arena");
      expect(result.arenas[0]?.name).toContain("Everett Community Ice Rink");
      const visits = result.arenas.flatMap((arena) =>
        arena.sessions.map((s) => iceSession(arena, s, "skater", result.area)),
      );
      expect(visits).toHaveLength(2);
      for (const [session, name] of [
        [main, "Angel of the Winds Arena"],
        [community, "Everett Community Ice Rink"],
      ] as const) {
        const visit = visits.find((v) => v.key === sessionKey(session));
        expect(visit).toMatchObject({
          rinkId: "everett",
          rinkName: name,
          surface: session.surface,
          lockerRooms: session.lockerRooms,
          state: now < main.startsAt ? "open" : "started",
        });
        expect(visit?.title).toBe(`${visit?.kindName} · ${name}`);
      }
    }
  });

  it("preserves public room and eligibility notices without overriding club filters", async () => {
    const start = Date.parse("2026-12-26T14:00:00Z") / 1000;
    const drop: Session = {
      rinkId: "kraken",
      ref: "drop",
      kind: "drop-in",
      startsAt: start,
      endsAt: start + 3600,
      surface: "Rink 1",
      lockerRooms: "5 & 7",
    };
    const family: Session = {
      ...drop,
      ref: "family",
      kind: "stick-puck",
      surface: "Rink 2",
      lockerRooms: undefined,
      group: "youth-family",
      posting: { audience: "ltp-family", confirmAge: 14, fullGear: true },
    };
    const invited: Session = {
      ...drop,
      rinkId: "snoking-snoqualmie",
      ref: "invited",
      surface: "Rink A",
      lockerRooms: undefined,
      name: "SOG 60+",
      group: "45-plus",
      posting: { audience: "invite-only" },
    };
    await store({ monday: NEXT, sessions: [drop, family, invited] });
    const visits = async (now: number) => {
      const result = await read({ from: NEXT, to: "2026-12-27" }, now * 1000);
      return result.arenas.flatMap((arena) =>
        arena.sessions.map((s) => iceSession(arena, s, "skater", result.area)),
      );
    };
    expect(await visits(start - 60)).toMatchObject([
      { key: sessionKey(drop), lockerRooms: "5 & 7" },
    ]);
    await configure({ groups: ["stick-puck:youth-family", "drop-in:45-plus"] });
    for (const now of [start - 60, start + 3700]) {
      const events = await visits(now);
      expect(events).toHaveLength(3);
      expect(events.find((s) => s.key === sessionKey(drop))?.lockerRooms).toBe(
        "5 & 7",
      );
      expect(events.find((s) => s.key === sessionKey(invited))).toMatchObject({
        name: "SOG 60+",
        group: "Invite only",
      });
      const practice = events.find((s) => s.key === sessionKey(family));
      expect(practice?.lockerRooms).toBeUndefined();
      expect(practice?.group).toContain("Age 14?");
      expect(practice?.gear).toBe("Full gear");
    }
  });

  it("returns both kinds by arena with going and mine", async () => {
    const stick = sessions("kraken")[0] as Session;
    const drop = dropInWeek("kraken", 0).sessions[0] as Session;
    await going(sessionKey(drop), THEO, 1);
    await going(sessionKey(drop), MAYA, 2);
    await going(sessionKey(stick), THEO, 3);
    const result = await read({}, (drop.startsAt - 1) * 1000);
    expect(result.area).toBe("seattle");
    expect(result.timeZone).toBe("America/Los_Angeles");
    expect(result.arenas.map((a) => a.rinkId)).toEqual(RINKS);
    const arena = kraken(result);
    expect(new Set(arena?.sessions.map((s) => s.kind))).toEqual(
      new Set(["stick-puck", "drop-in"]),
    );
    const found = arena?.sessions.find((s) => s.key === sessionKey(drop));
    expect(found).toMatchObject({
      kind: "drop-in",
      rinkId: "kraken",
      monday: WEEK,
      surface: "Rink 1",
      name: "Novice",
      group: null,
      spots: { left: 12, capacity: 20 },
      goalies: { left: 1, capacity: 2 },
      going: [THEO, MAYA],
      mine: true,
    });
    const other = arena?.sessions.find((s) => s.key === sessionKey(stick));
    expect(other).toMatchObject({ going: [THEO], mine: false, spots: null });
    expect(arena?.urls["stick-puck"]).toBe(
      SEATTLE.rinks.find((r) => r.id === "kraken")?.url,
    );
    expect(arena?.stale).toBe(false);
  });

  it("filters by kinds and by rink ids", async () => {
    const drops = await read({
      kinds: ["drop-in"],
      rinkIds: ["kraken", "nowhere"],
    });
    expect(drops.arenas.map((a) => a.rinkId)).toEqual(["kraken"]);
    const list = kraken(drops)?.sessions ?? [];
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((s) => s.kind === "drop-in")).toBe(true);
    const sticks = await read({ kinds: ["stick-puck"], rinkIds: ["lynnwood"] });
    expect(sticks.arenas.map((a) => a.rinkId)).toEqual(["lynnwood"]);
    expect(
      sticks.arenas[0]?.sessions.every((s) => s.kind === "stick-puck"),
    ).toBe(true);
    await expect(read({ kinds: ["x" as SessionKind] })).rejects.toThrow(
      "Choose Stick and Puck or Drop in.",
    );
  });

  it("lists Kent Valley only for Stick and Puck and links only the requested kinds", async () => {
    const rinkIds = ["everett", "kent-valley"];
    const mixed = await read({ rinkIds });
    expect(mixed.arenas.map((a) => a.rinkId)).toEqual(rinkIds);
    const kent = mixed.arenas.find((a) => a.rinkId === "kent-valley");
    expect(kent?.listings.map((s) => s.kind)).toEqual(["stick-puck"]);
    expect(kent?.urls).toEqual({
      "stick-puck": SEATTLE.rinks.find((r) => r.id === "kent-valley")?.url,
    });
    const drop = await read({ rinkIds, kinds: ["drop-in"] });
    expect(drop.arenas.map((a) => a.rinkId)).toEqual(["everett"]);
    expect(drop.arenas[0]?.urls).toEqual({
      "drop-in": SEATTLE.rinks.find((r) => r.id === "everett")?.url,
    });
    expect(drop.arenas[0]?.listings.map((s) => s.kind)).toEqual(["drop-in"]);
  });

  it("lets a player select the open Kent Valley ticket and find it in their picks", async () => {
    const rinkId = "kent-valley";
    const now = Date.parse("2026-12-20T16:00:00Z");
    const rinks = SEATTLE.rinks.filter((rink) => rink.id === rinkId);
    const tickets = woocommerce.parse(rinks, catalog.body(), SEATTLE, [
      "stick-puck",
    ]);
    await store(
      { monday: NEXT, sessions: tickets, fetchedAt: now, listedTo: NEXT },
      [rinkId],
    );
    const query = { from: NEXT, to: NEXT, rinkIds: [rinkId] };
    const offered = (await read(query, now)).arenas[0]?.sessions;
    expect(offered).toMatchObject([
      {
        state: "open",
        kind: "stick-puck",
        startsAt: Date.parse("2026-12-21T17:45:00Z") / 1000,
        mine: false,
      },
    ]);
    const key = offered?.[0]?.key;
    if (!key) throw new Error("No Kent Valley session to pick");
    const pick = {
      kind: "stick-puck",
      monday: NEXT,
      rinkId,
      key,
      going: true,
    } as const;
    await inCore((core) =>
      core.storage.transactionSync(() => icePick(core, MAYA, pick, now)),
    );
    expect(
      (await read({ ...query, mine: true }, now)).arenas[0]?.sessions,
    ).toMatchObject([{ key, mine: true, going: [MAYA] }]);
  });

  it("never returns a session outside the range, and spans two stored weeks", async () => {
    const wednesday = "2026-12-16";
    const one = await read({ from: wednesday, to: wednesday });
    const dates = one.arenas.flatMap((a) => a.sessions);
    expect(dates.length).toBeGreaterThan(0);
    for (const s of dates)
      expect(
        new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/Los_Angeles",
        }).format(s.startsAt * 1000),
      ).toBe(wednesday);
    await store({ monday: NEXT, sessions: [] });
    const two = await read({ from: "2026-12-20", to: NEXT });
    const sunday = kraken(two)?.sessions ?? [];
    expect(sunday.length).toBeGreaterThan(0);
    expect(sunday.every((s) => s.monday === WEEK)).toBe(true);
    expect(kraken(two)?.knownThrough).toBe("2026-12-27");
  });

  it("returns only what the server posts", async () => {
    const group = (key: GroupKey) => ({ groups: [key] });
    const base = dropInWeek("kraken", 0).sessions[0] as Session;
    const grouped: Session = {
      ...base,
      ref: "g",
      name: "Moms",
      group: "female",
    };
    await store({ sessions: [...RINKS.flatMap(sessions), grouped] });
    const key = sessionKey(grouped);
    const keys = async () =>
      (await read()).arenas.flatMap((a) => a.sessions).map((s) => s.key);
    expect(await keys()).not.toContain(key);
    await configure(group("drop-in:female"));
    const on = (await read()).arenas.flatMap((a) => a.sessions);
    expect(on.find((s) => s.key === key)?.group).toBe("female");
    await configure({ dropInChannelId: null });
    const none = (await read()).arenas.flatMap((a) => a.sessions);
    expect(none.every((s) => s.kind === "stick-puck")).toBe(true);
    expect(
      (await read({ kinds: ["drop-in"] })).arenas.every(
        (a) => !a.sessions.length,
      ),
    ).toBe(true);
  });

  it("shows a named drop-in only while its own name is on", async () => {
    const base = dropInWeek("kraken", 0).sessions[0] as Session;
    const chill: Session = {
      ...base,
      ref: "n1",
      name: "MH's Chill",
      group: "named",
    };
    const skahl: Session = {
      ...base,
      ref: "n2",
      name: "SKAHL beginner",
      group: "named",
    };
    await store({ sessions: [...RINKS.flatMap(sessions), chill, skahl] });
    const names = async () =>
      (await read()).arenas
        .flatMap((a) => a.sessions)
        .filter((s) => s.group === "named")
        .map((s) => s.name);
    expect(await names()).toEqual([]);
    await configure({ groups: ["drop-in:named:mh's chill"] });
    expect(await names()).toEqual(["MH's Chill"]);
  });

  it("reports state the way the picker does: open, started and full", async () => {
    const drops = dropInWeek("kraken", 0).sessions;
    const full = drops.at(-1) as Session;
    const spots = { left: 0, capacity: 20 };
    await store({
      sessions: [
        ...RINKS.flatMap(sessions).map((s) =>
          s.kind === "drop-in" && s.ref === full.ref ? { ...s, spots } : s,
        ),
      ],
    });
    const now = Date.parse("2026-12-15T15:00:00Z");
    const result = await read({}, now);
    const arena = kraken(result)?.sessions ?? [];
    expect(new Set(arena.map((s) => s.state))).toEqual(
      new Set(["open", "started", "full"]),
    );
    const { picked, offered } = await inCore((core) => ({
      picked: ["stick-puck", "drop-in"].flatMap((kind) => {
        const week = arenaWeekOf(
          core,
          "seattle",
          WEEK,
          "kraken",
          now,
          kind as SessionKind,
        );
        return week ? arenaOptions(week, now).map((o) => o.key) : [];
      }),
      offered: (["stick-puck", "drop-in"] as const).flatMap((kind) =>
        offeredKeys(core, WEEK, "kraken", kind, now),
      ),
    }));
    expect(offered).toEqual(picked);
    for (const s of arena) {
      expect(s.state === "started").toBe(!offered.includes(s.key));
      if (s.state === "started")
        expect(s).toMatchObject({ spots: null, goalies: null });
      if (s.state === "full") expect(offered).toContain(s.key);
    }
    expect(arena.find((s) => s.key === sessionKey(full))?.state).toBe("full");
  });

  it("omits the sessions of a stale arena and says so", async () => {
    await store({ stale: true });
    const arena = kraken(await read());
    expect(arena?.stale).toBe(true);
    expect(arena?.sessions).toEqual([]);
    expect(arena?.knownThrough).toBeNull();
  });

  it("knownThrough is the earlier of the week's Sunday and the load plus 14 days", async () => {
    expect(kraken(await read())?.knownThrough).toBe("2026-12-20");
    await store({ fetchedAt: Date.parse("2026-12-10T12:00:00Z") });
    expect(kraken(await read())?.knownThrough).toBe("2026-12-20");
    await store({
      monday: NEXT,
      sessions: [],
      fetchedAt: Date.parse("2026-12-14T12:00:00Z"),
    });
    expect(kraken(await read({ to: NEXT }))?.knownThrough).toBe("2026-12-27");
    await store({ fetchedAt: null });
    expect(kraken(await read())?.knownThrough).toBeNull();
  });

  it("knownThrough is capped at the day the source lists through", async () => {
    await store({ listedTo: "2026-12-16" });
    expect(kraken(await read())?.knownThrough).toBe("2026-12-16");
    await store({ listedTo: "2026-12-27" });
    expect(kraken(await read())?.knownThrough).toBe("2026-12-20");
    // A listed day before today is only old, as on the arena message.
    await store({ listedTo: "2026-12-13" });
    expect(kraken(await read())?.knownThrough).toBe("2026-12-20");
  });

  it("respects a completed week's listing cutoff and keeps one copy of each published time", async () => {
    const monday = dropInWeek("kraken", 0).sessions[0] as Session;
    const tuesday = {
      ...monday,
      startsAt: monday.startsAt + 86400,
      endsAt: monday.endsAt + 86400,
    };
    await store({
      sessions: [monday, { ...monday, ref: "duplicate" }, tuesday],
      listedTo: WEEK,
    });
    const archive = kraken(await read({}, Date.parse("2026-12-21T08:00:00Z")));
    expect(archive?.knownThrough).toBe(WEEK);
    expect(archive?.sessions).toMatchObject([
      { key: sessionKey(monday), state: "started", spots: null, goalies: null },
    ]);
  });

  it("mine returns only the picked sessions, across kinds and arenas", async () => {
    const stick = sessions("kraken")[0] as Session;
    const drop = dropInWeek("kraken", 0).sessions[0] as Session;
    await going(sessionKey(drop), MAYA, 1);
    await going(sessionKey(stick), MAYA, 2);
    await going(sessionKey(stick), THEO, 3);
    const spare = dropInWeek("kraken", 0).sessions[1] as Session;
    await going(sessionKey(spare), THEO, 4);
    const result = await read({ mine: true });
    expect(result.arenas.map((a) => a.rinkId)).toEqual(["kraken"]);
    const picked = kraken(result)?.sessions ?? [];
    expect(picked.map((s) => s.key).sort()).toEqual(
      [sessionKey(drop), sessionKey(stick)].sort(),
    );
    expect(picked.every((s) => s.mine)).toBe(true);
    expect(picked.find((s) => s.key === sessionKey(stick))?.going).toEqual([
      MAYA,
      THEO,
    ]);
    const full = await read();
    expect(full.arenas.map((a) => a.rinkId)).toEqual(RINKS);
    expect(full.timeZone).toBe(result.timeZone);
    expect(full.area).toBe(result.area);
  });

  it("mine without picks has no arenas", async () => {
    await going(
      sessionKey(dropInWeek("kraken", 0).sessions[0] as Session),
      THEO,
      1,
    );
    expect((await read({ mine: true })).arenas).toEqual([]);
  });

  it("mine keeps a picked session that has started, with state started", async () => {
    const drop = dropInWeek("kraken", 0).sessions[0] as Session;
    await going(sessionKey(drop), MAYA, 1);
    const result = await read({ mine: true }, (drop.startsAt + 1) * 1000);
    const found = kraken(result)?.sessions.find(
      (s) => s.key === sessionKey(drop),
    );
    expect(found?.state).toBe("started");
  });

  it("mine drops a picked session of a group since turned off", async () => {
    const base = dropInWeek("kraken", 0).sessions[0] as Session;
    const grouped: Session = {
      ...base,
      ref: "g",
      name: "Moms",
      group: "female",
    };
    await store({ sessions: [...RINKS.flatMap(sessions), grouped] });
    await configure({ groups: ["drop-in:female"] });
    await going(sessionKey(grouped), MAYA, 1);
    expect(
      (await read({ mine: true })).arenas
        .flatMap((a) => a.sessions)
        .map((s) => s.key),
    ).toEqual([sessionKey(grouped)]);
    await configure({ groups: [] });
    expect((await read({ mine: true })).arenas).toEqual([]);
  });

  it("answers nothing without an area", async () => {
    await inCore((core) =>
      core.storage.sql.exec("UPDATE sp_settings SET area = NULL"),
    );
    expect(await read()).toEqual({
      area: null,
      timeZone: null,
      regions: [],
      arenas: [],
    });
  });

  it("gives a pack with no regions an empty list and arenas with no region", async () => {
    const result = await read();
    expect(result.regions).toEqual([]);
    expect(result.arenas.length).toBeGreaterThan(0);
    expect(result.arenas.every((a) => !("region" in a))).toBe(true);
  });

  it("lists the regions with an arena, in pack order, and marks each arena", async () => {
    await configure({
      area: "vancouver",
      follow: {
        all: false,
        regions: ["north-shore"],
        rinks: ["richmond-ice-centre"],
      },
    });
    const result = await read();
    expect(result.regions).toEqual([
      { id: "north-shore", name: "North Shore" },
      { id: "richmond", name: "Richmond" },
    ]);
    const byRegion = new Map(result.arenas.map((a) => [a.rinkId, a.region]));
    expect(byRegion.get("richmond-ice-centre")).toBe("richmond");
    expect(byRegion.get("canlan-north-shore")).toBe("north-shore");
    expect(
      result.arenas.every(
        (a) => a.region === "north-shore" || a.region === "richmond",
      ),
    ).toBe(true);
  });

  it("rejects a reversed or malformed range", async () => {
    for (const range of [
      { from: "2026-12-20", to: WEEK },
      { from: "2026-12-32", to: "2026-12-33" },
      { from: "soon", to: WEEK },
    ])
      await expect(read(range)).rejects.toThrow(
        new InputError("Choose a date range."),
      );
  });

  it("rejects a range of more than eight weeks and accepts eight", async () => {
    await expect(read({ from: WEEK, to: "2027-02-14" })).rejects.toThrow(
      "Choose a date range.",
    );
    await expect(read({ from: WEEK, to: "2027-02-07" })).resolves.toBeDefined();
  });

  it("rejects kinds and rink ids of the wrong shape", async () => {
    await expect(
      read({ rinkIds: "kraken" as unknown as string[] }),
    ).rejects.toThrow(InputError);
    await expect(
      read({ kinds: "drop-in" as unknown as SessionKind[] }),
    ).rejects.toThrow("Choose Stick and Puck or Drop in.");
  });

  it("answers nothing while the module is off", async () => {
    await inCore((core) =>
      setModule(core.storage, "stick-puck", false, "test", 0),
    );
    expect(await read()).toEqual({
      area: null,
      timeZone: null,
      regions: [],
      arenas: [],
    });
  });

  it("keeps the sessions of a fresh week when another stored week is stale", async () => {
    await store({ monday: NEXT, sessions: [], stale: true });
    const result = kraken(await read({ to: NEXT }));
    expect(result?.stale).toBe(true);
    expect(result?.sessions.length).toBeGreaterThan(0);
  });
});
