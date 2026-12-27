import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { setModule } from "../src/core/module-registry";
import { forgetVerified, recordVerified } from "../src/core/slots";
import { iceEvents } from "../src/stick-puck/film-calendar";
import { icePick } from "../src/stick-puck/going";
import { type SpPatch, saveSpSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import {
  type PackId,
  type Session,
  sessionKey,
  type WeekSnapshot,
} from "../src/stick-puck/types";
import { workshop } from "./helpers";
import { outbound } from "./setup";
import { fakeRinks, seattleStatuses } from "./stick-puck-fixtures";

const week = "2026-12-14";
const next = "2026-12-21";
const hour = 3600,
  day = 24 * hour;
const midnight = Date.parse("2026-12-21T08:00:00Z") / 1000;
const now = midnight - 1;
const stick = "100000000000000777",
  drop = "100000000000000778";
const me = "100000000000000501",
  other = "100000000000000502";

const run = <T>(fn: (core: Core) => T) =>
  runInDurableObject(workshop(), (_, state) => fn({ storage: state.storage }));
const configure = (core: Core, patch: SpPatch) =>
  saveSpSettings(core.storage.sql, patch, "test", Date.now());
const session = (overrides: Partial<Session> = {}): Session => ({
  rinkId: "kraken",
  ref: "source-slot",
  kind: "stick-puck",
  surface: "Rink 2",
  startsAt: midnight - 2 * hour,
  endsAt: midnight - hour,
  ...overrides,
});
let revision = 0;
function store(
  core: Core,
  sessions: Session[],
  options: Partial<WeekSnapshot> = {},
  area: PackId = "seattle",
) {
  const snapshot: WeekSnapshot = {
    from: week,
    version: String(++revision),
    sessions,
    rinks: seattleStatuses(Date.now()),
    ...options,
  };
  core.storage.sql.exec(
    "INSERT OR REPLACE INTO sp_weeks VALUES (?,?,?,?,?)",
    area,
    snapshot.from,
    JSON.stringify(snapshot),
    snapshot.version,
    Date.now(),
  );
}
const read = (time = now, user = me) =>
  run((core) => iceEvents(core, user, time));
const pick = (core: Core, s: Session, user: string) =>
  core.storage.transactionSync(() =>
    icePick(
      core,
      user,
      {
        kind: s.kind,
        monday: week,
        rinkId: s.rinkId,
        key: sessionKey(s),
        going: true,
        as: "goalie",
      },
      (s.startsAt - 10) * 1000,
    ),
  );
const tick = (time = midnight, rinks?: Core["rinks"]) => {
  vi.setSystemTime(time * 1000);
  return run((core) => stickPuckTick({ ...core, rinks }));
};

beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  await run((core) => {
    configure(core, {
      area: "seattle",
      channelId: stick,
      dropInChannelId: drop,
    });
    recordVerified(core.storage, [stick, drop]);
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

describe("ended open ice from the Workshop schedule", () => {
  it("shows both kinds independently of Going and returns only the viewer's pick", async () => {
    const practice = session({ ref: "practice", spots: { left: 3 } });
    const game = session({
      kind: "drop-in",
      name: "Lunch hockey",
      startsAt: midnight - 3 * hour,
      endsAt: practice.startsAt,
    });
    await run((core) => {
      store(core, [game, practice]);
      pick(core, game, me);
      pick(core, practice, other);
    });
    const [mine, theirs] = await Promise.all([read(), read(now, other)]);
    const projected = [practice, game].map((s) => ({
      id: expect.stringMatching(/^[0-9a-f]{32}$/),
      calendarKey: sessionKey(s),
      kind: s.kind,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      venue: "Kraken Community Iceplex",
      surface: "Rink 2",
      going: s.kind === "drop-in",
    }));
    expect(mine).toEqual(projected);
    expect(theirs).toEqual(mine.map((e) => ({ ...e, going: !e.going })));
    expect(new Set(mine.map((e) => e.id)).size).toBe(2);
    await evictDurableObject(workshop());
    expect(await read()).toEqual(mine);
    await run((core) =>
      store(core, [{ ...practice, spots: { left: 0 }, ref: "new" }, game]),
    );
    expect(await read()).toEqual(mine);
  });

  it("requires an ended positive window at most 180 minutes, to the second", async () => {
    const end = midnight - hour;
    for (const [duration, accepted] of [
      [1, true],
      [180 * 60, true],
      [180 * 60 + 1, false],
      [0, false],
      [-30, false],
      [60.5, false],
    ] as const) {
      await run((core) =>
        store(core, [session({ startsAt: end - duration, endsAt: end })]),
      );
      expect(await read(end - 1)).toEqual([]);
      expect(await read(end)).toHaveLength(accepted ? 1 : 0);
    }
  });

  it("resolves exact sheet aliases and confirmed single sheets, without guessing from one listing or a street address", async () => {
    const rink = (rinkId: string, surface?: string) =>
      session({ rinkId, surface });
    await run((core) =>
      store(core, [
        rink("kraken", "Smartsheet Rink 2"),
        rink("snoking-renton", "Renton Large Ice"),
        rink("snoking-kirkland"),
        rink("snoking-snoqualmie", "Rink A"),
        rink("olympicview"),
        rink("everett", "Community Rink"),
        rink("lynnwood"),
        rink("kent-valley"),
      ]),
    );
    expect((await read()).map((e) => [e.venue, e.surface]).sort()).toEqual(
      [
        ["Kraken Community Iceplex", "Rink 2"],
        ["Sno-King Renton", "Large Ice"],
        ["Sno-King Kirkland", "Kirkland Ice"],
        ["Sno-King Snoqualmie", "Rink A"],
        ["Olympicview Arena", "Olympicview"],
        ["Everett Community Ice Rink", "Community Rink"],
        ["Lynnwood Ice Center", "Lynnwood"],
        ["Kent Valley Ice Centre", "Kent Valley"],
      ].sort(),
    );
    await run((core) =>
      store(core, [
        rink("kraken"),
        rink("kraken", "Rink 4"),
        rink("kraken", "Rink 1 or Rink 2"),
        rink("snoking-kirkland", "Unknown"),
        rink("snoking-snoqualmie"),
        rink("everett"),
        rink("everett", "Main Rink"),
        rink("unknown", "Rink 1"),
        { ...rink("kent-valley"), kind: "drop-in" },
      ]),
    );
    expect(await read()).toEqual([]);
  });

  it("uses the selected pack and its followed regions and rejects unsupported sheets", async () => {
    const rinkId = "ubc-thunderbird";
    await run((core) => {
      store(core, [session()]);
      configure(core, { area: "vancouver" });
      store(
        core,
        [
          session({ rinkId, surface: "Father Bauer Arena" }),
          session({ rinkId, surface: "Rink 1" }),
        ],
        {
          rinks: [
            {
              id: rinkId,
              kind: "stick-puck",
              fetchedAt: Date.now(),
              stale: false,
            },
          ],
        },
        "vancouver",
      );
    });
    expect(await read()).toEqual([]);
    await run((core) =>
      configure(core, {
        follow: { all: false, regions: ["vancouver"], rinks: [] },
      }),
    );
    expect(await read()).toMatchObject([
      {
        venue: "Doug Mitchell Thunderbird Sports Centre",
        surface: "Father Bauer Arena",
      },
    ]);
  });

  it("honors the status of each rink and kind, the stored week and only fresh listings", async () => {
    const statuses = seattleStatuses(Date.now());
    const source = {
      id: "kraken",
      kind: "stick-puck",
      stale: false,
      fetchedAt: Date.now(),
    } as const;
    const fresh = session({ kind: "drop-in", surface: "Rink 3" });
    for (const status of [
      undefined,
      { ...source, stale: true },
      { ...source, fetchedAt: null },
    ]) {
      const rinks = statuses.filter(
        (r) => r.id !== "kraken" || r.kind === "drop-in",
      );
      await run((core) =>
        store(core, [session(), fresh], {
          rinks: status ? [...rinks, status] : rinks,
        }),
      );
      expect(await read()).toMatchObject([{ kind: "drop-in" }]);
    }
    await run((core) => {
      store(core, []);
      store(core, [session()], { from: "2026-12-07" });
    });
    expect(await read()).toEqual([]);
  });

  it("requires one loaded status covering the listing even when an older posting horizon has elapsed", async () => {
    const source = {
      id: "kraken",
      kind: "stick-puck",
      stale: false,
      fetchedAt: Date.now(),
    } as const;
    for (const rinks of [
      [source, { ...source, stale: true }],
      [{ ...source, listedTo: "2026-12-19" }],
      [{ ...source, fetchedAt: -1 }],
    ]) {
      await run((core) => store(core, [session()], { rinks }));
      expect(await read()).toEqual([]);
    }
    await run((core) =>
      store(core, [session()], {
        rinks: [{ ...source, listedTo: "2026-12-20" }],
      }),
    );
    expect(await read()).toHaveLength(1);
  });

  it("collapses exact duplicates on the same ice and preserves simultaneous sessions on other sheets", async () => {
    const first = session();
    const alias = session({ surface: "Smartsheet Rink 2", ref: "alias" });
    const second = session({ surface: "Rink 1", ref: "other" });
    await run((core) => {
      store(core, [first, alias, second]);
      pick(core, alias, me);
    });
    const list = await read();
    expect(list).toHaveLength(2);
    const shared = list.find((e) => e.surface === "Rink 2");
    expect(shared?.going).toBe(true);
    expect(shared).not.toHaveProperty("calendarKey");
    expect(list.find((e) => e.surface === "Rink 1")?.calendarKey).toBe(
      sessionKey(second),
    );
    await run((core) =>
      store(core, [second, alias, first, { ...first, ref: "another" }]),
    );
    expect(await read()).toEqual(list);
    await run((core) => store(core, [alias, { ...alias, ref: "another" }]));
    expect(await read()).toEqual([
      { ...shared, calendarKey: sessionKey(alias) },
    ]);
  });

  it("rejects conflicting durations, kinds and overlapping windows, including an active or hidden neighbor, in either order", async () => {
    const base = session();
    for (const collision of [
      session({ endsAt: base.endsAt + 1 }),
      session({ kind: "drop-in" }),
      session({ startsAt: base.endsAt - 1, endsAt: midnight + 10 }),
      session({ group: "female" }),
    ]) {
      for (const sessions of [
        [base, collision],
        [collision, base],
      ]) {
        await run((core) => store(core, sessions));
        expect(await read()).toEqual([]);
      }
    }
    await run((core) =>
      store(core, [
        base,
        session({ startsAt: base.startsAt + 1, endsAt: base.endsAt - 60 }),
        session({ startsAt: base.endsAt - 5, endsAt: base.endsAt + 10 }),
      ]),
    );
    expect(await read()).toEqual([]);
  });

  it("omits the link when two visible weeks carry the same calendar key", async () => {
    const base = session();
    await run((core) => store(core, [base]));
    const [current] = await read();
    if (!current?.calendarKey) throw new Error("Missing calendar session");
    const { calendarKey: _, ...event } = current;
    await run((core) => store(core, [base], { from: "2026-12-07" }));
    expect(await read()).toEqual([event]);
  });

  it("binds an ID to the exact session, invalidating a late time, sheet, or kind correction and a cancellation", async () => {
    const ids = new Set<string>();
    const base = session();
    for (const s of [
      base,
      { ...base, startsAt: base.startsAt + 1 },
      { ...base, endsAt: base.endsAt + 1 },
      { ...base, surface: "Rink 3" },
      session({ kind: "drop-in" }),
    ]) {
      await run((core) => store(core, [s]));
      const list = await read();
      expect(list).toHaveLength(1);
      for (const e of list) ids.add(e.id);
    }
    expect(ids.size).toBe(5);
    await run((core) => store(core, []));
    expect(await read()).toEqual([]);
  });
});

describe("Ice times rollover", () => {
  it("keeps the last corrected week across the real Monday pull and eviction and carries the picks for one more week", async () => {
    const old = session({ ref: "original" });
    const corrected = session({
      ref: "final-private-ref",
      endsAt: old.endsAt + 100,
    });
    const fresh = session({
      startsAt: midnight + hour,
      endsAt: midnight + 2 * hour,
    });
    const pulls: string[] = [];
    const rinks = fakeRinks({
      week: async (from) => {
        pulls.push(from);
        return {
          from,
          sessions: from === week ? [corrected] : [fresh],
          rinks: seattleStatuses(Date.now()),
          version: `updated-${from}`,
        };
      },
    });
    await run((core) => {
      store(core, [old]);
      pick(core, old, me);
      pick(core, old, other);
    });
    await tick(now, rinks);
    const before = await read();
    expect(before).toMatchObject([{ endsAt: corrected.endsAt, going: true }]);
    expect(before[0]?.calendarKey).toBe(sessionKey(corrected));
    expect(await read(midnight, other)).toEqual(before);
    await tick(midnight, rinks);
    expect(pulls).toEqual([week, next, next]);
    expect(await read(midnight)).toEqual(before);
    const kept = (table: string) =>
      run(
        ({ storage }) =>
          storage.sql
            .exec(`SELECT 1 FROM ${table} WHERE week_start=?`, week)
            .toArray().length,
      );
    expect(await kept("sp_going")).toBe(2);
    expect(await kept("sp_weeks")).toBe(1);
    await Promise.all([tick(midnight + 1), tick(midnight + 1)]);
    await evictDurableObject(workshop());
    expect(await read(midnight + 1, other)).toEqual(before);
    expect((await read(fresh.endsAt)).map((x) => x.endsAt)).toEqual([
      fresh.endsAt,
      corrected.endsAt,
    ]);
    await tick(midnight + 7 * 24 * hour, rinks);
    for (const table of ["sp_going", "sp_arenas"])
      expect(await kept(table)).toBe(0);
  });

  it("uses the last confirmed sheet when Sunday's pull finishes on Monday", async () => {
    const old = session();
    const revised = session({ surface: "Rink 3" });
    await run((core) => store(core, [old]));
    const rinks = fakeRinks({
      week: async (from) => {
        vi.setSystemTime(midnight * 1000);
        return {
          from,
          sessions: from === week ? [revised] : [],
          rinks: seattleStatuses(Date.now()),
          version: `midnight-${from}`,
        };
      },
    });
    await tick(now, rinks);
    await evictDurableObject(workshop());
    expect(await read(midnight)).toMatchObject([
      { surface: "Rink 3", going: false },
    ]);
    expect(
      await run((core) =>
        core.storage.sql
          .exec("SELECT 1 FROM sp_weeks WHERE week_start=?", week)
          .toArray(),
      ),
    ).toHaveLength(1);
  });

  it("replaces an archived week on cancellation or stale refresh, without fallback after Monday", async () => {
    const base = session();
    await run((core) => store(core, [base]));
    await tick();
    expect(await read(midnight)).toHaveLength(1);
    const replacement = session({ surface: "Rink 3" });
    await run((core) => store(core, [replacement]));
    expect(await read(midnight)).toMatchObject([{ surface: "Rink 3" }]);
    await tick();
    await run((core) =>
      store(core, [replacement], {
        rinks: seattleStatuses().map((r) => ({ ...r, stale: true })),
      }),
    );
    expect(await read(midnight)).toEqual([]);
    await tick();
    expect(await read(midnight)).toEqual([]);
    await run((core) => store(core, [base]));
    await tick();
    expect(await read(midnight)).toHaveLength(1);
    await run((core) => store(core, []));
    expect(await read(midnight)).toEqual([]);
    await tick();
    expect(await read(midnight)).toEqual([]);
  });

  it("expires each listing 14 days after it ends even while the calendar still shows it", async () => {
    const early = session();
    const late = session({ startsAt: early.endsAt, endsAt: midnight });
    const expiry = early.endsAt + 14 * day;
    await run((core) => store(core, [early, late]));
    await tick();
    expect(await read(expiry - 1)).toHaveLength(2);
    expect(await read(expiry)).toMatchObject([{ endsAt: late.endsAt }]);
    await tick(expiry);
    expect(await read(expiry)).toMatchObject([{ endsAt: late.endsAt }]);
    await evictDurableObject(workshop());
    expect(await read(midnight + 14 * day)).toEqual([]);
    await tick(midnight + 14 * day);
    expect(await read(midnight + 14 * day)).toEqual([]);
    expect(
      await run(({ storage }) =>
        storage.sql
          .exec("SELECT 1 FROM sp_weeks WHERE week_start=?", week)
          .toArray(),
      ),
    ).toHaveLength(1);
  });

  it("waits for a Sunday session to finish, then rechecks any overlap on Monday", async () => {
    const crossing = session({
      startsAt: midnight - 30 * 60,
      endsAt: midnight + 30 * 60,
    });
    await run((core) => store(core, [crossing]));
    await tick();
    expect(await read(crossing.endsAt - 1)).toEqual([]);
    expect(await read(crossing.endsAt)).toMatchObject([
      { endsAt: crossing.endsAt, going: false },
    ]);
    await evictDurableObject(workshop());
    await tick(crossing.endsAt);
    expect(await read(crossing.endsAt)).toMatchObject([
      { endsAt: crossing.endsAt },
    ]);
    await run((core) =>
      store(core, [session({ startsAt: midnight, endsAt: midnight + hour })], {
        from: next,
      }),
    );
    expect(await read(crossing.endsAt)).toEqual([]);
    expect(await read(midnight + hour)).toEqual([]);
  });

  it.each([false, true])(
    "rechecks verified channels, groups, follows and module availability (after pruning = %s)",
    async (pruned) => {
      const named = session({
        group: "named",
        name: "Local skate",
        kind: "drop-in",
      });
      const practice = session({ group: "female", surface: "Rink 1" });
      const settings: SpPatch = {
        groups: ["drop-in:named:local skate", "stick-puck:female"],
      };
      await run((core) => {
        configure(core, settings);
        store(core, [named, practice]);
      });
      if (pruned) await tick();
      await run((core) => {
        const list = () =>
          iceEvents(core, me, midnight)
            .map((e) => e.kind)
            .sort();
        const both = ["drop-in", "stick-puck"];
        expect(list()).toEqual(both);
        configure(core, { groups: ["drop-in:named:other"] });
        expect(list()).toEqual([]);
        configure(core, { ...settings, dropInChannelId: null });
        expect(list()).toEqual(["stick-puck"]);
        configure(core, { dropInChannelId: drop });
        forgetVerified(core.storage, stick);
        expect(list()).toEqual(["drop-in"]);
        recordVerified(core.storage, [stick]);
        expect(list()).toEqual(both);
        configure(core, {
          follow: { all: false, regions: [], rinks: ["lynnwood"] },
        });
        expect(list()).toEqual([]);
        configure(core, { follow: { all: true, regions: [], rinks: [] } });
        for (const key of ["suspended", "module-broken:stick-puck"]) {
          core.storage.kv.put(key, true);
          expect(list()).toEqual([]);
          core.storage.kv.delete(key);
        }
        setModule(core.storage, "stick-puck", false, "test", Date.now());
        expect(list()).toEqual([]);
        setModule(core.storage, "stick-puck", true, "test", Date.now());
        expect(list()).toEqual(both);
        configure(core, { area: null });
        expect(list()).toEqual([]);
      });
    },
  );

  it("checks current eligibility on retained public weeks and drops a deleted listing", async () => {
    await run((core) =>
      store(core, [
        session({ group: "female" }),
        session({ kind: "drop-in", surface: "Rink 1" }),
      ]),
    );
    await run((core) => configure(core, { dropInChannelId: null }));
    await tick();
    expect(await read(midnight)).toEqual([]);
    await run((core) => {
      configure(core, { dropInChannelId: drop, groups: ["stick-puck:female"] });
      recordVerified(core.storage, [stick, drop]);
    });
    expect(await read(midnight)).toHaveLength(2);
    await run(({ storage }) =>
      storage.sql
        .exec("DELETE FROM sp_weeks WHERE week_start=?", week)
        .toArray(),
    );
    expect(await read(midnight)).toEqual([]);
  });

  it("caps the list at the newest 512 after resolving duplicates", async () => {
    const entries = Array.from({ length: 514 }, (_, i) =>
      session({
        ref: String(i),
        startsAt: midnight - 60 * (i + 1),
        endsAt: midnight - 60 * i,
      }),
    );
    await run((core) => store(core, entries.reverse()));
    const before = await read(midnight);
    expect(before).toHaveLength(512);
    expect(before[0]?.endsAt).toBe(midnight);
    expect(before.at(-1)?.endsAt).toBe(midnight - 511 * 60);
    await tick();
    await evictDurableObject(workshop());
    expect(await read(midnight)).toEqual(before);
  });

  it("rejects missing sheets, damaged retained clocks and events filed under the wrong Monday", async () => {
    const base = session();
    for (const invalid of [
      { ...base, startsAt: base.endsAt + 1 },
      { ...base, startsAt: base.startsAt + 0.5 },
      { ...base, surface: undefined },
      { ...base, surface: "Unknown" },
    ]) {
      await run((core) => store(core, [invalid]));
      expect(await read(midnight)).toEqual([]);
    }
    await run((core) => store(core, [base], { from: next }));
    expect(await read(midnight)).toEqual([]);
  });

  it("hides an unavailable week and still prunes the normal picks when its snapshot is unreadable", async () => {
    await run((core) => {
      const base = session();
      store(core, [base]);
      pick(core, base, me);
      core.storage.sql.exec(
        "UPDATE sp_weeks SET version='damaged', snapshot='{}'",
      );
    });
    expect(await read()).toEqual([]);
    await tick();
    expect(await read(midnight)).toEqual([]);
    await tick(midnight + 7 * 24 * hour);
    expect(
      await run((core) =>
        core.storage.sql.exec("SELECT * FROM sp_going").toArray(),
      ),
    ).toEqual([]);
  });
});
