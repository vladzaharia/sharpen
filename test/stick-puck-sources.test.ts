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
  it("throws on a malformed date or time", () => {
    expect(() => zonedEpoch("2026-12-03", "6am", LA)).toThrow();
    expect(() => zonedEpoch("2026-12-03", "06:00:00Z", LA)).toThrow();
    expect(() => zonedEpoch("2026-12-03", "06:00:00-08:00", LA)).toThrow();
    expect(() => zonedEpoch("12/03/2026", "06:00:00", LA)).toThrow();
    expect(() => zonedEpoch("2026-13-45", "06:00:00", LA)).toThrow();
    expect(() => zonedEpoch("undefined", "undefined", LA)).toThrow();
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
    "Families Stick & Puck",
    "Women Stick & Puck",
    "Women's Stick & Puck",
    "Womens Stick & Puck",
    "Women\u2019s Stick & Puck",
    "Girls Stick & Puck",
    "Ladies Stick & Puck",
    "Kids Stick & Puck",
    "U14 Stick & Puck",
    "Stick & Puck 12U",
    "Stick & Puck Under 12",
    "stick & puck under14",
  ])("excludes %s", (title) => expect(excludedTitle(title)).toBe(true));
  it.each([
    "Stick & Puck",
    "Beginner Stick & Puck",
    "🥅 Stick & Puck (LR 1 & 3) (HALF-ICE 6am-7am)",
    "December 9 - Stick N Puck",
    "Kraken Day Stick & Puck",
    "KCI Anniversary Stick & Puck",
    "Stick & Puck (LR 1 & 3) (HALF-ICE 6am-7am)",
    "Stick & Puck- (LR 2 & 4)",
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

  describe("spots", () => {
    const withSummary = (over: Record<string, unknown> | null) => {
      const doc = snokingDoc();
      const summary = doc.included.find(
        (i) => i.type === "event-summaries" && i.id === "485213",
      );
      if (!summary) throw new Error("fixture");
      if (over === null)
        doc.included = doc.included.filter((i) => i !== summary);
      else Object.assign(summary.attributes, over);
      const sessions = daysmart.parse(snoking, JSON.stringify(doc), SEATTLE);
      return sessions.find((s) => s.ref === "485213")?.spots;
    };
    it("reads an open session", () =>
      expect(withSummary({})).toEqual({ left: 20, capacity: 20 }));
    it("reads left and capacity", () =>
      expect(withSummary({ remaining_registration_slots: 17 })).toEqual({
        left: 17,
        capacity: 20,
      }));
    it("a full session has none left whatever the count says", () =>
      expect(
        withSummary({
          registration_status: "full",
          remaining_registration_slots: 3,
        }),
      ).toEqual({ left: 0, capacity: 20 }));
    it("clamps left to 0..capacity", () => {
      expect(withSummary({ remaining_registration_slots: -4 })?.left).toBe(0);
      expect(withSummary({ remaining_registration_slots: 99 })?.left).toBe(20);
    });
    it("closed and invite-only have none", () => {
      expect(withSummary({ registration_status: "closed" })).toBeUndefined();
      expect(
        withSummary({ registration_status: "invite-only" }),
      ).toBeUndefined();
    });
    it("a missing summary lists the session without spots", () =>
      expect(withSummary(null)).toBeUndefined());
    it("capacity 0 has none", () =>
      expect(withSummary({ composite_capacity: 0 })).toBeUndefined());
    it("falls back to register_capacity", () =>
      expect(withSummary({ composite_capacity: null })).toEqual({
        left: 20,
        capacity: 20,
      }));
    it("numbers that are not whole are treated as missing", () => {
      expect(
        withSummary({ remaining_registration_slots: "3" }),
      ).toBeUndefined();
      expect(
        withSummary({ remaining_registration_slots: 2.5 }),
      ).toBeUndefined();
      expect(
        withSummary({ remaining_registration_slots: null }),
      ).toBeUndefined();
      expect(
        withSummary({ composite_capacity: "20", registration_status: "open" })
          ?.capacity,
      ).toBe(20);
    });
    it("asks the source for the summary", () => {
      const [request] = daysmart.plan(kraken, {
        from: "2026-12-01",
        to: "2026-12-15",
      });
      expect(new URL(request?.url ?? "").searchParams.get("include")).toBe(
        "resource,homeTeam,summary",
      );
      expect(daysmart.reportsSpots).toBe(true);
      expect(bond.reportsSpots).toBeUndefined();
      expect(rectimes.reportsSpots).toBeUndefined();
    });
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

  const allDaysmart = SEATTLE.rinks.filter(
    (r) => r.source.adapter === "daysmart",
  );

  it("Sno-King with every DaySmart rink lands on the right arena, never Kraken", () => {
    const sessions = daysmart.parse(
      allDaysmart,
      JSON.stringify(snokingDoc()),
      SEATTLE,
    );
    expect(sessions.map((s) => [s.ref, s.rinkId]).sort()).toEqual([
      ["479416", "snoking-kirkland"],
      ["485097", "snoking-renton"],
      ["485213", "snoking-renton"],
    ]);
  });

  it("Kraken with every DaySmart rink lands only on Kraken", () => {
    const sessions = daysmart.parse(
      allDaysmart,
      JSON.stringify(krakenDoc()),
      SEATTLE,
    );
    expect(sessions).toHaveLength(2);
    expect(sessions.every((s) => s.rinkId === "kraken")).toBe(true);
  });

  it("skips an event whose facility matches no Sno-King rink", () => {
    const doc = snokingDoc();
    const resource = doc.included.find((i) => i.type === "resources");
    if (!resource) throw new Error("fixture");
    (resource.attributes as Record<string, unknown>).facility_id = 9;
    const sessions = daysmart.parse(allDaysmart, JSON.stringify(doc), SEATTLE);
    expect(sessions.map((s) => s.ref)).not.toContain("485097");
  });

  it("throws on a document without included", () => {
    const doc: Record<string, unknown> = cloneOf("1", {});
    delete doc.included;
    expect(() => parseKraken(doc)).toThrow();
  });

  it("throws when the team or resource is not included", () => {
    expect(() => parseKraken(cloneOf("1", { hteam_id: 999 }))).toThrow();
    expect(() => parseKraken(cloneOf("1", { resource_id: 999 }))).toThrow();
  });

  it("throws on an event without start or end", () => {
    expect(() => parseKraken(cloneOf("1", { start: undefined }))).toThrow();
    expect(() => parseKraken(cloneOf("1", { end: undefined }))).toThrow();
    expect(() => parseKraken(cloneOf("1", { start: "2026-12-03" }))).toThrow();
  });

  it("drops an end at or before the start and logs it", () => {
    expectLogs("rink_session_rejected");
    const doc = cloneOf("4", {
      start: "2026-12-03T06:00:00",
      end: "2026-12-03T06:00:00",
    });
    expect(parseKraken(doc)).toEqual([]);
  });

  it("throws on two events with one ref", () => {
    const doc = krakenDoc();
    const [first] = doc.data;
    if (!first) throw new Error("fixture");
    doc.data = [first, structuredClone(first)];
    expect(() => parseKraken(doc)).toThrow();
  });

  it("throws on an HTML or truncated body", () => {
    expect(() => daysmart.parse(kraken, "<html></html>", SEATTLE)).toThrow();
    const cut = JSON.stringify(krakenDoc()).slice(0, 300);
    expect(() => daysmart.parse(kraken, cut, SEATTLE)).toThrow();
  });

  it("drops an ambiguous local time and logs it", () => {
    expectLogs("rink_session_rejected");
    const doc = cloneOf("5", {
      start: "2026-11-01T01:30:00",
      end: "2026-11-01T03:00:00",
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

  it("next coerces a string last-page and throws on a non-number", () => {
    const [request] = daysmart.plan(kraken, {
      from: "2026-12-01",
      to: "2026-12-15",
    });
    if (!request) throw new Error("plan");
    const body = (last: unknown) =>
      JSON.stringify({ meta: { page: { "last-page": last } } });
    expect(daysmart.next?.(request, body("2"))?.url).toContain(
      "page%5Bnumber%5D=2",
    );
    expect(daysmart.next?.(request, body("1"))).toBeNull();
    expect(() => daysmart.next?.(request, body("many"))).toThrow();
    expect(() => daysmart.next?.(request, body(null))).toThrow();
    expect(() => daysmart.next?.(request, "{}")).toThrow();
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

  it("throws on a Z or offset time and a non-numeric venue", () => {
    expect(() =>
      parse([booking({ startTimeLocal: "2026-12-01T06:00:00Z" })]),
    ).toThrow();
    expect(() =>
      parse([booking({ endTimeLocal: "2026-12-01T09:00:00-08:00" })]),
    ).toThrow();
    expect(() => parse([booking({ venueId: "1146" })])).toThrow();
    expect(() => parse([booking({ startTimeLocal: undefined })])).toThrow();
  });

  it("drops an end at or before the start and logs it", () => {
    expectLogs("rink_session_rejected");
    expect(
      parse([
        booking({
          startTimeLocal: "2026-12-01T06:00:00",
          endTimeLocal: "2026-12-01T06:00:00",
        }),
      ]),
    ).toEqual([]);
  });

  it("keeps a booking that crosses midnight", () => {
    const [session] = parse([
      booking({
        startTimeLocal: "2026-12-01T23:00:00",
        endTimeLocal: "2026-12-02T00:30:00",
      }),
    ]);
    expect(session && session.endsAt - session.startsAt).toBe(5400);
  });

  it("throws on two bookings with one id", () => {
    const [first] = rectimesBookings();
    expect(() => parse([first, first])).toThrow();
  });

  it("throws on an HTML or truncated body", () => {
    expect(() => rectimes.parse(rinks, "<html></html>", SEATTLE)).toThrow();
    const cut = JSON.stringify(rectimesBookings()).slice(0, 300);
    expect(() => rectimes.parse(rinks, cut, SEATTLE)).toThrow();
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

  const pageOf = (payload: string) =>
    `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;

  it("uses the longest slots array, not the first", () => {
    const real = JSON.stringify(bondSlots());
    const html = pageOf(`{"a":{"slots":[]},"b":{"slots":${real}}}`);
    expect(parse(html)).toEqual(parse(bondPage(bondSlots())));
  });

  it("throws when every slots array is empty", () => {
    expect(() =>
      parse(pageOf('{"a":{"slots":[]},"b":{"slots":[]}}')),
    ).toThrow();
    expect(() => parse(bondPage([]))).toThrow();
  });

  it("throws on a slot without startDate or startTime", () => {
    const [slot] = bondSlots();
    expect(() =>
      parse(bondPage([{ ...slot, startDate: undefined }])),
    ).toThrow();
    expect(() =>
      parse(bondPage([{ ...slot, startTime: undefined }])),
    ).toThrow();
  });

  it("throws on two slots with one id", () => {
    const [slot] = bondSlots();
    expect(() => parse(bondPage([slot, slot]))).toThrow();
  });

  it("drops nonexistent and ambiguous local times and logs each", () => {
    expectLogs("rink_session_rejected");
    const [slot] = bondSlots();
    expect(
      parse(
        bondPage([
          {
            ...slot,
            id: 1,
            startDate: "2027-03-14",
            startTime: "02:30:00",
            endTime: "04:00:00",
          },
          {
            ...slot,
            id: 2,
            startDate: "2026-11-01",
            startTime: "01:30:00",
            endTime: "03:00:00",
          },
        ]),
      ),
    ).toEqual([]);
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

describe("parsed fixtures", () => {
  it("give unique refs per rink and unique session keys", () => {
    const daysmartRinks = SEATTLE.rinks.filter(
      (r) => r.source.adapter === "daysmart",
    );
    const rectimesRinks = SEATTLE.rinks.filter(
      (r) => r.source.adapter === "rectimes",
    );
    const everett = SEATTLE.rinks.filter((r) => r.id === "everett");
    const all = [
      daysmart.parse(daysmartRinks, JSON.stringify(krakenDoc()), SEATTLE),
      daysmart.parse(daysmartRinks, JSON.stringify(snokingDoc()), SEATTLE),
      rectimes.parse(
        rectimesRinks,
        JSON.stringify(rectimesBookings()),
        SEATTLE,
      ),
      bond.parse(everett, bondPage(bondSlots()), SEATTLE),
    ];
    for (const sessions of all) {
      expect(sessions.length).toBeGreaterThan(0);
      expect(new Set(sessions.map((s) => `${s.rinkId}:${s.ref}`)).size).toBe(
        sessions.length,
      );
      expect(new Set(sessions.map(sessionKey)).size).toBe(sessions.length);
    }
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
