import { describe, expect, it } from "vitest";
import { expectLogs } from "./setup";
import { excludedTitle } from "../src/stick-puck/exclude";
import { PACKS, packOf, SEATTLE } from "../src/stick-puck/packs";
import {
  addDays,
  localDate,
  mondayOf,
  weekBounds,
  zonedEpoch,
} from "../src/stick-puck/time";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import { sessionKey } from "../src/stick-puck/types";
import { krakenDoc, snokingDoc } from "./stick-puck-fixtures";

const LA = "America/Los_Angeles";

describe("time", () => {
  it("converts a local wall clock", () => {
    expect(zonedEpoch("2026-12-03", "06:00:00", LA)).toBe(1796306400);
  });
  it("rejects a nonexistent and an ambiguous time", () => {
    expect(zonedEpoch("2027-03-14", "02:30:00", LA)).toBeNull();
    expect(zonedEpoch("2027-11-07", "01:30:00", LA)).toBeNull();
  });
  it("finds Mondays and local dates", () => {
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(localDate(1796306400, LA)).toBe("2026-12-03");
  });
  it("bounds a week in the zone, DST included", () => {
    expect(weekBounds("2026-12-14", LA)).toEqual({
      start: 1797235200,
      end: 1797840000,
    });
    const march = weekBounds("2027-03-08", LA);
    expect(march.end - march.start).toBe(604800 - 3600);
    expect(() => weekBounds("2026-12-15", LA)).toThrow();
  });
});

describe("Seattle pack", () => {
  it("lists 7 rinks in order with unique ids, https urls and short names", () => {
    expect(SEATTLE.rinks.map((r) => r.id)).toEqual([
      "kraken",
      "snoking-kirkland",
      "snoking-renton",
      "snoking-snoqualmie",
      "olympicview",
      "lynnwood",
      "everett",
    ]);
    expect(new Set(SEATTLE.rinks.map((r) => r.id)).size).toBe(7);
    for (const rink of SEATTLE.rinks) {
      expect(rink.url.startsWith("https://")).toBe(true);
      expect(rink.name.length).toBeLessThan(40);
    }
    expect(SEATTLE.timeZone).toBe(LA);
  });
  it("looks a pack up by id", () => {
    expect(packOf("seattle")).toBe(PACKS.seattle);
    expect(packOf("toString")).toBeUndefined();
    expect(packOf(7)).toBeUndefined();
  });
  it("keys a session by rink, start and surface", () => {
    expect(sessionKey({ rinkId: "a", startsAt: 5 })).toBe("a:5:");
    expect(sessionKey({ rinkId: "a", startsAt: 5, surface: "Rink 1" })).toBe(
      "a:5:Rink 1",
    );
  });
});

describe("excludedTitle", () => {
  it.each([
    "🥅 YOUTH Stick & Puck (13 & Under, Parents Welcome)",
    "LTP Family Stick & Puck (14 and under)",
    "Stick & Puck (Female only)",
    "SJHA STICK & PUCK",
  ])("excludes %s", (title) => expect(excludedTitle(title)).toBe(true));
  it.each([
    "Stick & Puck",
    "Beginner Stick & Puck",
    "🥅 Stick & Puck (LR 1 & 3) (HALF-ICE 6am-7am)",
    "December 9 - Stick N Puck",
    "Kraken Day Stick & Puck",
  ])("keeps %s", (title) => expect(excludedTitle(title)).toBe(false));
});

describe("daysmart adapter", () => {
  const kraken = SEATTLE.rinks.filter((r) => r.id === "kraken");
  const snoking = SEATTLE.rinks.filter((r) => r.id.startsWith("snoking"));
  const parseKraken = (doc: unknown) =>
    daysmart.parse(kraken, JSON.stringify(doc), SEATTLE);
  const cloneOf = (id: string, over: Record<string, unknown>, team?: string) => {
    const doc = krakenDoc();
    const base = doc.data.find((e) => e.id === "405263");
    if (!base) throw new Error("fixture");
    const event = structuredClone(base);
    event.id = id;
    Object.assign(event.attributes, over);
    doc.data = [event];
    if (team) {
      const t = doc.included.find((i) => i.type === "teams");
      if (t) t.attributes.name = team;
    }
    return doc;
  };

  it("Kraken sample gives two ice sessions and drops the locker room", () => {
    expect(parseKraken(krakenDoc())).toEqual([
      { rinkId: "kraken", ref: "405263", startsAt: 1796306400, endsAt: 1796310900, surface: "Rink 1" },
      { rinkId: "kraken", ref: "405553", startsAt: 1796331600, endsAt: 1796337000, surface: "Rink 2" },
    ]);
  });

  it("Sno-King maps facilities", () => {
    const sessions = daysmart.parse(snoking, JSON.stringify(snokingDoc()), SEATTLE);
    const by = (ref: string) => sessions.find((s) => s.ref === ref);
    expect(by("485097")).toMatchObject({ rinkId: "snoking-renton", startsAt: 1796824800, endsAt: 1796829300, surface: "Small Ice" });
    expect(by("479416")).toMatchObject({ rinkId: "snoking-kirkland", startsAt: 1796845500, endsAt: 1796850000 });
    expect(by("485213")).toMatchObject({ rinkId: "snoking-renton", startsAt: 1796911200, endsAt: 1796915700 });
  });

  it("drops publish:false and excluded team names, keeps Beginner", () => {
    expect(parseKraken(cloneOf("1", { publish: false }))).toEqual([]);
    for (const name of ["LTP Family Stick & Puck (14 and under)", "Stick & Puck (Female only)"])
      expect(parseKraken(cloneOf("1", {}, name))).toEqual([]);
    expect(parseKraken(cloneOf("1", {}, "Beginner Stick & Puck"))).toHaveLength(1);
  });

  it("drops resource LR7 without a parent", () => {
    const doc = cloneOf("2", { resource_id: 77 });
    doc.included.push({ type: "resources", id: "77", attributes: { name: "LR7", facility_id: 1 } } as never);
    expect(parseKraken(doc)).toEqual([]);
  });

  it("drops a nonexistent local time and logs it", () => {
    expectLogs("rink_session_rejected");
    const doc = cloneOf("3", { start: "2027-03-14T02:30:00", end: "2027-03-14T03:30:00" });
    expect(parseKraken(doc)).toEqual([]);
  });

  it("plan for 2026-12-01..2026-12-15 is two requests", () => {
    const requests = daysmart.plan(SEATTLE.rinks.filter((r) => r.source.adapter === "daysmart"), { from: "2026-12-01", to: "2026-12-15" });
    expect(requests).toHaveLength(2);
    const sno = requests.find((r) => r.key.startsWith("daysmart:snoking"));
    expect(sno?.rinkIds).toEqual(["snoking-kirkland", "snoking-renton", "snoking-snoqualmie"]);
    expect(sno?.method).toBe("GET");
    expect(sno?.url).toContain("filter%5Bevent_type_id%5D=13");
    expect(sno?.url).toContain("filter%5Bstart_date__gte%5D=2026-12-01");
    expect(sno?.url).toContain("filter%5Bstart_date__lte%5D=2026-12-15");
    expect(requests.find((r) => r.key.startsWith("daysmart:kraken"))?.url).toContain("homeTeam.name__like");
  });

  it("next on last-page 2 asks for page 2; the sample gives null", () => {
    const [request] = daysmart.plan(kraken, { from: "2026-12-01", to: "2026-12-15" });
    if (!request) throw new Error("plan");
    const more = daysmart.next?.(request, JSON.stringify({ meta: { page: { "current-page": 1, "last-page": 2 } } }));
    expect(more?.url).toContain("page%5Bnumber%5D=2");
    expect(daysmart.next?.(request, JSON.stringify(krakenDoc()))).toBeNull();
  });

  it("throws on {}", () => {
    expect(() => daysmart.parse(kraken, "{}", SEATTLE)).toThrow();
  });
});
