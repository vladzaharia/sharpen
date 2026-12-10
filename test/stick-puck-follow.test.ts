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
import { GOING_EXPIRED, NO_RINKS_NO_POSTS, SETTING_INVALID } from "../src/copy";
import type { Core } from "../src/core/module";
import { SECTIONS } from "../src/core/sections";
import { goingGate } from "../src/stick-puck/going";
import { iceTimes } from "../src/stick-puck/ice-times";
import { stickPuckModule } from "../src/stick-puck/module";
import {
  defaultFollow,
  followedRinks,
  PACKS,
  SEATTLE,
  SMALL_AREA_RINKS,
} from "../src/stick-puck/packs/index";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { saveSpSettings, spSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import type {
  Pack,
  PackId,
  Rink,
  Session,
  WeekSnapshot,
} from "../src/stick-puck/types";
import {
  admin,
  channelId,
  guildId,
  nextId,
  verifyStored,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { arenaWeek, fakeRinks } from "./stick-puck-fixtures";
import { swapModule } from "./team-stub";

const WEEK = "2026-12-14";
const CHANNEL = "100000000000000777";
const OTHER = "100000000000000778";
const MAYA = "100000000000000501";
const RINKS = SEATTLE.rinks.map((r) => r.id);
const at = (iso: string) => Date.parse(iso);

/** A large area for tests only: twelve rinks in two regions, one of them in no region. */
const TEMPLATE = SEATTLE.rinks[3] as Rink;
const harborRink = (i: number, region?: string): Rink => ({
  ...TEMPLATE,
  id: `h${i}`,
  name: `Harbor ${i}`,
  ...(region ? { region } : {}),
});
const HARBOR: Pack<PackId> = {
  ...SEATTLE,
  id: "harbor" as PackId,
  name: "Harbor",
  regions: [
    { id: "north", name: "North shore" },
    { id: "east", name: "East side" },
  ],
  rinks: [
    ...[1, 2, 3, 4, 5].map((i) => harborRink(i, "north")),
    ...[6, 7, 8, 9, 10].map((i) => harborRink(i, "east")),
    harborRink(11),
    harborRink(12),
  ],
};

const areaChoices = SECTIONS.find((s) => s.id === "ice-times")?.fields.find(
  (f) => f.id === "area",
)?.choices as string[];

const snapshotOf = (from: string, sessions: Session[]): WeekSnapshot => ({
  from,
  sessions,
  version: `v${sessions.length}:${from}`,
  rinks: RINKS.map((id) => ({
    id,
    fetchedAt: 1_700_000_000_000,
    stale: false,
  })),
});
const everySession = () => RINKS.flatMap((id) => arenaWeek(id, 0).sessions);
const feed = { sessions: everySession() };
const rinks = fakeRinks({
  week: async (from: string) =>
    snapshotOf(from, from === WEEK ? feed.sessions : []),
});

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
  (PACKS as Record<string, Pack>).harbor = HARBOR;
  areaChoices.push("harbor");
});
afterAll(() => {
  restore();
  delete (PACKS as Record<string, Pack>).harbor;
  areaChoices.splice(areaChoices.indexOf("harbor"), 1);
});
beforeEach(() => {
  feed.sessions = everySession();
  HARBOR.rinks.length = 12;
});

type Call = { method: string; url: string };
const calls: Call[] = [];
const discord = () => {
  calls.length = 0;
  outbound.mockImplementation(async (url, init) => {
    calls.push({ method: String(init?.method), url: String(url) });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ id: nextId() });
  });
};
const sent = (method: string) => calls.filter((c) => c.method === method);
const pass = async (times = 3) => {
  for (let i = 0; i < times; i++) {
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.setAlarm(Date.now()),
    );
    await runDurableObjectAlarm(workshop());
  }
};
const inCore = <T>(run: (core: Core) => T) =>
  runInDurableObject(workshop(), (_i, state) =>
    run({ storage: state.storage }),
  );
const configure = async (patch: Parameters<typeof saveSpSettings>[1] = {}) => {
  await runInDurableObject(workshop(), (_i, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL, ...patch },
      admin.id,
      Date.now(),
    );
  });
  await verifyStored();
};
const follows = (follow: {
  all?: boolean;
  regions?: string[];
  rinks?: string[];
}) => configure({ follow: { all: false, regions: [], rinks: [], ...follow } });
type Row = { id: string; message_id: string | null; active: number };
const posts = () =>
  inCore((core) =>
    core.storage.sql
      .exec<Row>(
        "SELECT id, message_id, active FROM posts WHERE module = 'stick-puck' ORDER BY publish_at, rowid",
      )
      .toArray(),
  );
const messagesOf = async (rinkId?: string) =>
  (await posts())
    .filter(
      (p) => p.message_id && (!rinkId || p.id.split(":").includes(rinkId)),
    )
    .map((p) => p.message_id as string)
    .sort();
const deleted = () =>
  sent("DELETE")
    .map((c) => c.url.split("/").pop() as string)
    .sort();

describe("following and posting", () => {
  beforeEach(() => {
    discord();
    vi.setSystemTime(at("2026-12-14T15:00:00Z"));
  });

  it("existing Seattle servers keep all seven arenas after the migration", async () => {
    await configure();
    await inCore((core) => {
      const sql = core.storage.sql;
      sql.exec("ALTER TABLE sp_settings DROP COLUMN follow");
      const migration = STICK_PUCK_MIGRATIONS.find(
        (m) => m.name === "sp-0005-follow",
      );
      migration?.run(sql);
      migration?.run(sql);
      expect(spSettings(sql).follow).toEqual({
        all: true,
        regions: [],
        rinks: [],
      });
      expect(followedRinks(SEATTLE, spSettings(sql)).map((r) => r.id)).toEqual(
        RINKS,
      );
    });
    await pass();
    expect(sent("POST")).toHaveLength(7);
  });

  it("unfollowing an arena deletes its messages and no other; following posts it in the next pass", async () => {
    await configure();
    await pass();
    expect(sent("POST")).toHaveLength(7);
    const kraken = await messagesOf("kraken");
    expect(kraken.length).toBeGreaterThan(0);
    calls.length = 0;
    await follows({ rinks: RINKS.filter((id) => id !== "kraken") });
    await pass();
    expect(deleted()).toEqual(kraken);
    expect(sent("POST")).toHaveLength(0);
    expect((await messagesOf()).length).toBe(6);
    calls.length = 0;
    await follows({ all: true });
    await pass();
    expect(sent("POST")).toHaveLength(1);
    expect(sent("DELETE")).toHaveLength(0);
  });

  it("a server that follows nothing posts nothing and says so", async () => {
    await follows({});
    await pass();
    expect(sent("POST")).toHaveLength(0);
    const read = await workshop().settingsRead(admin, guildId);
    const own = "own" in read ? read.own["ice-times"] : undefined;
    expect(own?.receives).toEqual([NO_RINKS_NO_POSTS]);
  });

  it("leaves the receives lines as they were while a rink is followed", async () => {
    await follows({ rinks: ["kraken"] });
    const read = await workshop().settingsRead(admin, guildId);
    const own = "own" in read ? read.own["ice-times"] : undefined;
    const lines = (own?.receives ?? []) as string[];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines).not.toContain(NO_RINKS_NO_POSTS);
    expect(lines.join(" ")).not.toMatch(/Kraken/);
  });
});

describe("reads and the going gate", () => {
  beforeEach(async () => {
    vi.setSystemTime(at("2026-12-14T15:00:00Z"));
    await configure({ dropInChannelId: OTHER });
    await inCore((core) =>
      core.storage.sql.exec(
        "INSERT OR REPLACE INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', ?, ?, 'v', ?)",
        WEEK,
        JSON.stringify(snapshotOf(WEEK, everySession())),
        1_700_000_000_000,
      ),
    );
  });
  const read = (rinkIds?: string[]) =>
    inCore((core) =>
      iceTimes(
        core,
        { from: WEEK, to: "2026-12-20", userId: MAYA, rinkIds },
        at("2026-12-14T15:00:00Z"),
      ),
    );

  it("lists the followed arenas, and the arena filter narrows within them", async () => {
    expect((await read()).arenas.map((a) => a.rinkId)).toEqual(RINKS);
    await follows({ rinks: ["kraken", "everett"] });
    expect((await read()).arenas.map((a) => a.rinkId)).toEqual([
      "kraken",
      "everett",
    ]);
    expect(
      (await read(["kraken", "lynnwood"])).arenas.map((a) => a.rinkId),
    ).toEqual(["kraken"]);
  });

  it("refuses a rink that is not followed with the expired words", async () => {
    const gate = (rinkId: string) =>
      inCore((core) =>
        goingGate(core, WEEK, rinkId, "stick-puck", at("2026-12-14T15:00:00Z")),
      );
    expect("refusal" in (await gate("kraken"))).toBe(false);
    await follows({ rinks: ["everett"] });
    expect(await gate("kraken")).toMatchObject({ refusal: GOING_EXPIRED });
    expect("refusal" in (await gate("everett"))).toBe(false);
  });
});

describe("regions and defaults", () => {
  const save = async (values: Record<string, unknown>) => {
    const outcome = await workshop().submitSettings(
      admin,
      guildId,
      {
        action: "settings-section",
        requestId: crypto.randomUUID(),
        section: "ice-times",
        values,
      },
      [channelId, OTHER],
    );
    return "error" in outcome ? outcome.error : "";
  };
  const stored = () => inCore((core) => spSettings(core.storage.sql).follow);
  const own = async () => {
    const answer = await workshop().settingsRead(admin, guildId);
    const section = "own" in answer ? answer.own["ice-times"] : undefined;
    return (section ?? {}) as {
      follow?: string[];
      followChoices?: { value: string; label: string; parent?: string }[];
      receives?: string[];
    };
  };
  const effective = () =>
    inCore((core) =>
      followedRinks(HARBOR, spSettings(core.storage.sql)).map((r) => r.id),
    );
  beforeEach(async () => {
    vi.setSystemTime(at("2026-12-10T20:00:00Z"));
    await workshop().bootstrap(guildId);
  });

  it("starts an area with at most ten rinks on all and a larger one on none, and resets on a change", async () => {
    expect(SMALL_AREA_RINKS).toBe(10);
    expect(defaultFollow(SEATTLE)).toEqual({
      all: true,
      regions: [],
      rinks: [],
    });
    expect(defaultFollow(HARBOR)).toEqual({
      all: false,
      regions: [],
      rinks: [],
    });
    expect(await save({ area: "harbor" })).toBe("");
    expect(await stored()).toEqual({ all: false, regions: [], rinks: [] });
    expect(await save({ area: "seattle" })).toBe("");
    expect(await stored()).toEqual({ all: true, regions: [], rinks: [] });
    expect(await save({ follow: ["rink:kraken"] })).toBe("");
    expect(await stored()).toEqual({
      all: false,
      regions: [],
      rinks: ["kraken"],
    });
    expect(await save({ area: "harbor" })).toBe("");
    expect(await stored()).toEqual({ all: false, regions: [], rinks: [] });
    expect(await save({ area: "seattle" })).toBe("");
    expect(await stored()).toEqual({ all: true, regions: [], rinks: [] });
  });

  it("reads the choices grouped by region with names, never ids", async () => {
    await save({ area: "harbor" });
    const { followChoices = [] } = await own();
    expect(followChoices.slice(0, 7)).toEqual([
      { value: "region:north", label: "North shore" },
      { value: "rink:h1", label: "Harbor 1", parent: "region:north" },
      { value: "rink:h2", label: "Harbor 2", parent: "region:north" },
      { value: "rink:h3", label: "Harbor 3", parent: "region:north" },
      { value: "rink:h4", label: "Harbor 4", parent: "region:north" },
      { value: "rink:h5", label: "Harbor 5", parent: "region:north" },
      { value: "region:east", label: "East side" },
    ]);
    expect(followChoices.slice(-2)).toEqual([
      { value: "rink:h11", label: "Harbor 11" },
      { value: "rink:h12", label: "Harbor 12" },
    ]);
    await save({ area: "seattle" });
    const plain = (await own()).followChoices ?? [];
    expect(plain.map((c) => c.label)).toEqual(SEATTLE.rinks.map((r) => r.name));
    expect(plain.some((c) => "parent" in c)).toBe(false);
    expect((await own()).follow).toEqual(RINKS.map((id) => `rink:${id}`));
  });

  it("a region choice follows the region by id, so a rink added to it is followed", async () => {
    await save({ area: "harbor" });
    expect(await save({ follow: ["region:east", "rink:h11"] })).toBe("");
    expect(await stored()).toEqual({
      all: false,
      regions: ["east"],
      rinks: ["h11"],
    });
    expect(await effective()).toEqual(["h6", "h7", "h8", "h9", "h10", "h11"]);
    expect((await own()).follow).toEqual(["region:east", "rink:h11"]);
    HARBOR.rinks.push(harborRink(13, "east"));
    expect(await effective()).toContain("h13");
    expect(await effective()).not.toContain("h1");
  });

  it("drops ids the pack no longer has when reading", async () => {
    await save({ area: "harbor" });
    await inCore((core) =>
      core.storage.sql.exec(
        `UPDATE sp_settings SET follow = '{"all":false,"regions":["north","gone"],"rinks":["h12","nope"]}'`,
      ),
    );
    expect(await stored()).toEqual({
      all: false,
      regions: ["north"],
      rinks: ["h12"],
    });
  });

  it("refuses follows that do not belong to the area, repeat, or are not a list", async () => {
    await save({ area: "harbor" });
    for (const bad of [
      ["rink:kraken"],
      ["region:nowhere"],
      ["h1"],
      ["rink:h1", "rink:h1"],
      ["rink:h1", 3],
      "rink:h1",
    ])
      expect(await save({ follow: bad })).toBe(SETTING_INVALID);
    expect(await stored()).toEqual({ all: false, regions: [], rinks: [] });
    // A save with a new area checks against the new area.
    expect(await save({ area: "seattle", follow: ["rink:h1"] })).toBe(
      SETTING_INVALID,
    );
    expect(await save({ area: "seattle", follow: ["rink:kraken"] })).toBe("");
    expect(await stored()).toEqual({
      all: false,
      regions: [],
      rinks: ["kraken"],
    });
    expect(await save({ area: "harbor", follow: ["region:north"] })).toBe("");
    expect(await stored()).toEqual({
      all: false,
      regions: ["north"],
      rinks: [],
    });
  });

  it("refuses the object form with unknown ids or sizes past the pack", async () => {
    await inCore((core) => {
      const sql = core.storage.sql;
      saveSpSettings(sql, { area: "harbor" as never }, admin.id, 0);
      const refuse = (follow: unknown) =>
        expect(() =>
          saveSpSettings(sql, { follow } as never, admin.id, 0),
        ).toThrow(SETTING_INVALID);
      refuse({ all: false, regions: ["north", "north"], rinks: [] });
      refuse({ all: false, regions: [], rinks: ["h1", "h1"] });
      refuse({ all: false, regions: [], rinks: ["zz"] });
      refuse({ all: false, regions: ["a", "b", "c"], rinks: [] });
      refuse({ all: "yes", regions: [], rinks: [] });
      refuse(null);
      refuse({ all: false, regions: [], rinks: Array(13).fill("h1") });
    });
  });

  it("ticking every rink is all of them", async () => {
    await save({ area: "harbor" });
    await save({
      follow: ["region:north", "region:east", "rink:h11", "rink:h12"],
    });
    expect(await stored()).toEqual({ all: true, regions: [], rinks: [] });
  });

  it("has no Discord control: the field is web only", () => {
    const field = SECTIONS.find((s) => s.id === "ice-times")?.fields.find(
      (f) => f.id === "follow",
    );
    expect(field?.discord).toBeUndefined();
    expect(field?.legacy).toBeUndefined();
  });
});
