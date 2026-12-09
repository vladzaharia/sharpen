import { describe, expect, it } from "vitest";
import { ADAPTERS, planPack } from "../src/stick-puck/adapters";
import { bond } from "../src/stick-puck/adapters/bond";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import { rectimes } from "../src/stick-puck/adapters/rectimes";
import { excludedTitle } from "../src/stick-puck/exclude";
import { PACKS, packOf, SEATTLE } from "../src/stick-puck/packs";
import {
  addDays,
  localDate,
  mondayOf,
  weekBounds,
  zonedEpoch,
} from "../src/stick-puck/time";
import { sessionKey } from "../src/stick-puck/types";
import { expectLogs } from "./setup";
import {
  bondPage,
  bondSlots,
  krakenDoc,
  rectimesBookings,
  snokingDoc,
} from "./stick-puck-fixtures";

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
  const cloneOf = (
    id: string,
    over: Record<string, unknown>,
    team?: string,
  ) => {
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
      {
        rinkId: "kraken",
        ref: "405263",
        startsAt: 1796306400,
        endsAt: 1796310900,
        surface: "Rink 1",
      },
      {
        rinkId: "kraken",
        ref: "405553",
        startsAt: 1796331600,
        endsAt: 1796337000,
        surface: "Rink 2",
      },
    ]);
  });

  it("Sno-King maps facilities", () => {
    const sessions = daysmart.parse(
      snoking,
      JSON.stringify(snokingDoc()),
      SEATTLE,
    );
    const by = (ref: string) => sessions.find((s) => s.ref === ref);
    expect(by("485097")).toMatchObject({
      rinkId: "snoking-renton",
      startsAt: 1796824800,
      endsAt: 1796829300,
      surface: "Small Ice",
    });
    expect(by("479416")).toMatchObject({
      rinkId: "snoking-kirkland",
      startsAt: 1796845500,
      endsAt: 1796850000,
    });
    expect(by("485213")).toMatchObject({
      rinkId: "snoking-renton",
      startsAt: 1796911200,
      endsAt: 1796915700,
    });
  });

  it("drops publish:false and excluded team names, keeps Beginner", () => {
    expect(parseKraken(cloneOf("1", { publish: false }))).toEqual([]);
    for (const name of [
      "LTP Family Stick & Puck (14 and under)",
      "Stick & Puck (Female only)",
    ])
      expect(parseKraken(cloneOf("1", {}, name))).toEqual([]);
    expect(parseKraken(cloneOf("1", {}, "Beginner Stick & Puck"))).toHaveLength(
      1,
    );
  });

  it("drops resource LR7 without a parent", () => {
    const doc = cloneOf("2", { resource_id: 77 });
    doc.included.push({
      type: "resources",
      id: "77",
      attributes: { name: "LR7", facility_id: 1 },
    } as never);
    expect(parseKraken(doc)).toEqual([]);
  });

  it("drops a nonexistent local time and logs it", () => {
    expectLogs("rink_session_rejected");
    const doc = cloneOf("3", {
      start: "2027-03-14T02:30:00",
      end: "2027-03-14T03:30:00",
    });
    expect(parseKraken(doc)).toEqual([]);
  });

  it("plan for 2026-12-01..2026-12-15 is two requests", () => {
    const requests = daysmart.plan(
      SEATTLE.rinks.filter((r) => r.source.adapter === "daysmart"),
      { from: "2026-12-01", to: "2026-12-15" },
    );
    expect(requests).toHaveLength(2);
    const sno = requests.find((r) => r.key.startsWith("daysmart:snoking"));
    expect(sno?.rinkIds).toEqual([
      "snoking-kirkland",
      "snoking-renton",
      "snoking-snoqualmie",
    ]);
    expect(sno?.method).toBe("GET");
    expect(sno?.url).toContain("filter%5Bevent_type_id%5D=13");
    expect(sno?.url).toContain("filter%5Bstart_date__gte%5D=2026-12-01");
    expect(sno?.url).toContain("filter%5Bstart_date__lte%5D=2026-12-15");
    expect(
      requests.find((r) => r.key.startsWith("daysmart:kraken"))?.url,
    ).toContain("homeTeam.name__like");
  });

  it("next on last-page 2 asks for page 2; the sample gives null", () => {
    const [request] = daysmart.plan(kraken, {
      from: "2026-12-01",
      to: "2026-12-15",
    });
    if (!request) throw new Error("plan");
    const more = daysmart.next?.(
      request,
      JSON.stringify({ meta: { page: { "current-page": 1, "last-page": 2 } } }),
    );
    expect(more?.url).toContain("page%5Bnumber%5D=2");
    expect(daysmart.next?.(request, JSON.stringify(krakenDoc()))).toBeNull();
  });

  it("throws on {}", () => {
    expect(() => daysmart.parse(kraken, "{}", SEATTLE)).toThrow();
  });
});

describe("rectimes adapter", () => {
  const rinks = SEATTLE.rinks.filter((r) => r.source.adapter === "rectimes");
  const parse = (bookings: unknown) =>
    rectimes.parse(rinks, JSON.stringify(bookings), SEATTLE);
  const booking = (over: Record<string, unknown>) => ({
    ...rectimesBookings()[0],
    ...over,
  });

  it("sample gives 3 Lynnwood and 1 Olympicview sessions, SJHA dropped", () => {
    const sessions = parse(rectimesBookings());
    expect(sessions.map((s) => [s.rinkId, s.ref])).toEqual([
      ["lynnwood", "8979383"],
      ["lynnwood", "8082019"],
      ["lynnwood", "8084480"],
      ["olympicview", "9333431"],
    ]);
    expect(sessions[0]).toMatchObject({
      startsAt: 1796133600,
      endsAt: 1796144400,
    });
    expect(sessions[3]).toMatchObject({
      startsAt: 1798059600,
      endsAt: 1798069500,
    });
  });

  it("keeps ' stick & PUCK ', drops hidden and Adult Drop in", () => {
    expect(parse([booking({ groupName: " stick & PUCK " })])).toHaveLength(1);
    expect(parse([booking({ hiddenFromPublic: true })])).toEqual([]);
    expect(parse([booking({ groupName: "Adult Drop in" })])).toEqual([]);
  });

  it("drops nonexistent and ambiguous times and logs each", () => {
    expectLogs("rink_session_rejected");
    expect(
      parse([
        booking({
          startTimeLocal: "2027-03-14T02:30:00",
          endTimeLocal: "2027-03-14T04:00:00",
        }),
        booking({
          startTimeLocal: "2027-11-07T01:30:00",
          endTimeLocal: "2027-11-07T03:00:00",
        }),
      ]),
    ).toEqual([]);
  });

  it("plans one POST", () => {
    const requests = rectimes.plan(rinks, {
      from: "2026-12-01",
      to: "2026-12-15",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      key: "rectimes:ova",
      rinkIds: ["olympicview", "lynnwood"],
      method: "POST",
      url: "https://api.rectimes.com/api/v1/facilities/ova/bookings/get_for_calendar",
      body: '{"venueIds":[1145,1146],"startTimeLocal":"2026-12-01T00:00:00Z","endTimeLocal":"2026-12-16T00:00:00Z"}',
    });
  });

  it("throws unless the body is an array", () => {
    expect(() => parse({})).toThrow();
  });
});

describe("bond adapter", () => {
  const rinks = SEATTLE.rinks.filter((r) => r.id === "everett");
  const parse = (html: string) => bond.parse(rinks, html, SEATTLE);

  it("a two-chunk page gives two Everett sessions", () => {
    const sessions = parse(bondPage(bondSlots(), 2));
    expect(sessions).toEqual([
      {
        rinkId: "everett",
        ref: "5670503",
        startsAt: 1796824800,
        endsAt: 1796832000,
        surface: "Community Rink",
      },
      {
        rinkId: "everett",
        ref: "6457512",
        startsAt: 1798509600,
        endsAt: 1798516800,
        surface: "Main Rink",
      },
    ]);
  });

  it("decodes the same page whatever the chunking", () => {
    expect(parse(bondPage(bondSlots(), 7))).toEqual(
      parse(bondPage(bondSlots(), 1)),
    );
  });

  it("drops a maintenance slot and a title without stick and puck", () => {
    const [slot] = bondSlots();
    expect(parse(bondPage([{ ...slot, slotType: "maintenance" }]))).toEqual([]);
    expect(
      parse(bondPage([{ ...slot, title: "KHL- Brewzers Vs Alpuckas" }])),
    ).toEqual([]);
  });

  it("rolls an end at or before the start to the next day", () => {
    const [slot] = bondSlots();
    const [session] = parse(
      bondPage([{ ...slot, startTime: "22:00:00", endTime: "00:00:00" }]),
    );
    expect(session && session.endsAt - session.startsAt).toBe(7200);
  });

  it("throws without the slots key", () => {
    expect(() => parse("<html></html>")).toThrow();
    expect(() => parse(bondPage([]).replace("slots", "slotz"))).toThrow();
  });

  it("throws on a broken chunk", () => {
    const broken = bondPage(bondSlots(), 2).replace(
      "<script>self.__next_f.push([1,",
      '<script>self.__next_f.push([1,"bad\\q"',
    );
    expect(() => parse(broken)).toThrow();
  });

  it("throws when slots is cut off", () => {
    const html = `<script>self.__next_f.push([1,${JSON.stringify('{"slots":[{"id":1')}])</script>`;
    expect(() => parse(html)).toThrow();
  });

  it("plans one GET", () => {
    expect(bond.plan(rinks, { from: "2026-12-01", to: "2026-12-15" })).toEqual([
      {
        key: "bond:everett-community-ice-rink",
        rinkIds: ["everett"],
        method: "GET",
        url: "https://schedule.bondsports.co/schedule/everett-community-ice-rink?layout=list",
        maxBytes: 8_000_000,
      },
    ]);
  });
});

describe("planPack", () => {
  it("gives 4 requests covering all 7 rinks once", () => {
    const requests = planPack(SEATTLE, {
      from: "2026-12-01",
      to: "2026-12-15",
    });
    expect(requests).toHaveLength(4);
    expect(requests.flatMap((r) => r.rinkIds).sort()).toEqual(
      SEATTLE.rinks.map((r) => r.id).sort(),
    );
    expect(Object.keys(ADAPTERS).sort()).toEqual([
      "bond",
      "daysmart",
      "rectimes",
    ]);
  });
});
