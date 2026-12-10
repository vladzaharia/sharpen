import { Temporal } from "@js-temporal/polyfill";
import { afterEach, describe, expect, it, vi } from "vitest";
import { activenet } from "../src/stick-puck/adapters/activenet";
import type { Pack, SessionKind, SourceRequest } from "../src/stick-puck/types";
import contract, { rinks } from "./fixtures/stick-puck/activenet/contract";
import handshakePage from "./fixtures/stick-puck/activenet/handshake.html?raw";
import { activenetDoc } from "./stick-puck-fixtures";

const base = contract.pack as Pack;
/** The fixture pack in Vancouver with no pack rules: every session of a kind is plain. */
const pack: Pack = {
  ...base,
  timeZone: "America/Vancouver",
  never: { "stick-puck": [], "drop-in": [] },
  rules: [],
};
const range = { from: "2026-12-14", to: "2026-12-27" };
const parse = (doc: unknown, kinds: SessionKind[]) =>
  activenet.parse(rinks, JSON.stringify(doc), pack, kinds);
const epoch = (date: string, time: string) =>
  Temporal.PlainDateTime.from(`${date}T${time}`)
    .toZonedDateTime("America/Vancouver")
    .toInstant().epochMilliseconds / 1000;

type Item = Record<string, unknown>;
/** A copy of a sample activity with fields changed. */
const like = (
  instance: Parameters<typeof activenetDoc>[0],
  id: number,
  change: Item,
) => {
  const item = activenetDoc(instance).body.activity_items.find(
    (i) => i.id === id,
  );
  if (!item) throw new Error(`no sample activity ${id}`);
  return { ...item, ...change };
};
const listOf = (...items: Item[]) => ({
  headers: { response_code: "0000", response_message: "Successful" },
  body: { activity_items: items },
});

afterEach(() => vi.restoreAllMocks());

describe("planning", () => {
  const requests = activenet.plan(rinks, range);
  const byKey = Object.fromEntries(requests.map((r) => [r.key, r]));

  it("plans one stream per instance and kind, shared by its rinks", () => {
    expect(Object.keys(byKey).sort()).toEqual([
      "activenet:burnaby:drop-in",
      "activenet:burnaby:stick-puck",
      "activenet:cityofportcoquitlam:drop-in",
      "activenet:cityofportcoquitlam:stick-puck",
      "activenet:vancouver:drop-in",
      "activenet:vancouver:stick-puck",
      "activenet:westvanrec:drop-in",
      "activenet:westvanrec:stick-puck",
    ]);
    expect(byKey["activenet:vancouver:stick-puck"]?.rinkIds).toEqual([
      "hillcrest-arena",
      "britannia-arena",
      "trout-lake-arena",
    ]);
    for (const request of requests) {
      expect(request.method).toBe("POST");
      expect(request.kinds).toHaveLength(1);
      expect(new URL(request.url).host).toBe(
        "anc.ca.apm.activecommunities.com",
      );
      expect(request.headers?.cookie).toBeUndefined();
      expect(request.headers?.["x-csrf-token"]).toBeUndefined();
    }
  });

  it("sends the dates, the filters and the first page", () => {
    const request = byKey["activenet:burnaby:stick-puck"] as SourceRequest;
    expect(request.url).toBe(
      "https://anc.ca.apm.activecommunities.com/burnaby/rest/activities/list?locale=en-US",
    );
    const search = JSON.parse(request.body ?? "").activity_search_pattern;
    expect(search).toMatchObject({
      activity_select_param: 2,
      date_after: "2026-12-14",
      date_before: "2026-12-27",
      activity_category_ids: [28],
      activity_type_ids: [7],
      center_ids: [56, 147, 180],
    });
    expect(search.activity_keyword).toBeUndefined();
    expect(JSON.parse(request.headers?.page_info ?? "")).toEqual({
      order_by: "Date range",
      page_number: 1,
      total_records_per_page: 50,
    });
    expect(
      JSON.parse(byKey["activenet:vancouver:drop-in"]?.body ?? "")
        .activity_search_pattern.activity_keyword,
    ).toBe("hockey");
  });

  it("sends no filter when one of the rinks sets none, and refuses two queries", () => {
    const [first, second] = rinks.filter(
      (r) => r.source.instance === "vancouver",
    );
    if (!first || !second) throw new Error("fixture rinks");
    const wider = {
      ...second,
      source: { ...second.source, centers: [3] },
    };
    const open = activenet.plan(
      [{ ...first, source: { ...first.source, centers: [9] } }, wider],
      range,
    )[0];
    expect(
      JSON.parse(open?.body ?? "").activity_search_pattern.center_ids,
    ).toEqual([3, 9]);
    const mixed = activenet.plan(
      [{ ...first, source: { ...first.source, centers: [9] } }, second],
      range,
    )[0];
    expect(
      JSON.parse(mixed?.body ?? "").activity_search_pattern.center_ids,
    ).toEqual([]);
    expect(() =>
      activenet.plan(
        [first, { ...second, source: { ...second.source, query: "hockey" } }],
        range,
      ),
    ).toThrow("disagree");
  });

  it("asks for the host of its rinks only", () => {
    expect(activenet.hostsOf(rinks[0]?.source as never)).toEqual([
      "anc.ca.apm.activecommunities.com",
    ]);
  });
});

describe("config", () => {
  const ok = {
    adapter: "activenet",
    instance: "burnaby",
    centers: [56],
    facility: "x",
  };
  it("is strict", () => {
    expect(activenet.isConfig(ok)).toBe(true);
    expect(activenet.isConfig({ ...ok, extra: 1 })).toBe(false);
    expect(activenet.isConfig({ ...ok, instance: "other" })).toBe(false);
    expect(activenet.isConfig({ ...ok, instance: "../x" })).toBe(false);
    expect(activenet.isConfig({ ...ok, facility: "" })).toBe(false);
    expect(activenet.isConfig({ ...ok, centers: [] })).toBe(false);
    expect(activenet.isConfig({ ...ok, centers: ["56"] })).toBe(false);
    expect(activenet.isConfig({ ...ok, query: 1 })).toBe(false);
    expect(activenet.isConfig({ ...ok, aliases: [] })).toBe(false);
    expect(activenet.isConfig({ ...ok, goalieSuffix: "" })).toBe(false);
  });
});

describe("handshake", () => {
  const handshake = activenet.handshake;
  const data = activenet.plan(rinks, range)[0] as SourceRequest;
  if (!handshake) throw new Error("no handshake");

  it("opens a session on the search page of the instance", () => {
    const page = handshake.request(data);
    expect(page.method).toBe("GET");
    expect(page.url).toBe(
      "https://anc.ca.apm.activecommunities.com/vancouver/activity/search?onlineSiteId=0&activity_select_param=2&viewMode=list&locale=en-US",
    );
    expect(handshake.scope(data)).toBe("activenet:vancouver");
    const next = activenet.next?.(
      data,
      JSON.stringify({
        ...activenetDoc("vancouver"),
        headers: {
          response_code: "0000",
          page_info: { page_number: 1, total_page: 3 },
        },
      }),
    );
    expect(handshake.scope(next as SourceRequest)).toBe("activenet:vancouver");
    expect(handshake.ttlMs).toBe(15 * 60_000);
  });

  it("reads the token from the page and throws when there is none", () => {
    expect(
      handshake.read({ status: 200, setCookie: [], body: handshakePage }).token,
    ).toBe("00000000-0000-4000-8000-000000000001");
    expect(() =>
      handshake.read({ status: 200, setCookie: [], body: "<html></html>" }),
    ).toThrow();
  });

  it("applies the credential to a copy of the request", () => {
    const before = structuredClone(data);
    const applied = handshake.apply(data, {
      cookie: "vancouver_JSESSIONID=abc",
      token: "00000000-0000-4000-8000-000000000001",
      at: 0,
    });
    expect(data).toEqual(before);
    expect(applied.headers).toMatchObject({
      "x-csrf-token": "00000000-0000-4000-8000-000000000001",
      cookie: "vancouver_JSESSIONID=abc",
      origin: "https://anc.ca.apm.activecommunities.com",
      referer: handshake.request(data).url,
      page_info: data.headers?.page_info,
    });
    expect(applied.body).toBe(data.body);
    expect(() =>
      handshake.apply(data, { cookie: "", token: null, at: 0 }),
    ).toThrow();
  });

  it("calls a body that is not a success expired, and never throws on one", () => {
    const expired = handshake.expired as (body: string) => boolean;
    expect(expired(JSON.stringify(activenetDoc("vancouver")))).toBe(false);
    expect(
      expired(
        JSON.stringify({
          headers: {
            response_code: "1001",
            response_message: "Session expired",
          },
        }),
      ),
    ).toBe(true);
    expect(expired("<html><body>Sign in</body></html>")).toBe(true);
    expect(expired("")).toBe(false);
    expect(expired("{not json")).toBe(false);
    expect(expired("null")).toBe(false);
    expect(expired("[]")).toBe(false);
  });
});

describe("paging", () => {
  const first = activenet.plan(rinks, range)[0] as SourceRequest;
  const page = (n: number, of: number) =>
    JSON.stringify({
      headers: {
        response_code: "0000",
        page_info: { page_number: n, total_page: of },
      },
      body: { activity_items: [] },
    });

  it("asks for the following page until the last", () => {
    let request: SourceRequest | null = first;
    const pages: number[] = [];
    while (request) {
      const n = pages.length + 1;
      pages.push(n);
      request = activenet.next?.(request, page(n, 8)) ?? null;
      if (request)
        expect(JSON.parse(request.headers?.page_info ?? "").page_number).toBe(
          n + 1,
        );
    }
    expect(pages).toHaveLength(8);
    expect(activenet.maxPages).toBeGreaterThanOrEqual(8);
  });

  it("throws on a page that is not the one asked for, or that says nothing of its place", () => {
    expect(() => activenet.next?.(first, page(2, 3))).toThrow();
    expect(() =>
      activenet.next?.(
        first,
        JSON.stringify({
          headers: { response_code: "0000" },
          body: { activity_items: [] },
        }),
      ),
    ).toThrow();
    expect(() => activenet.next?.(first, "<html>")).toThrow();
  });

  it("merges pages without repeating an activity that moved between them", () => {
    const [a, b] = [1, 2].map((n) => ({
      headers: {
        response_code: "0000",
        page_info: { page_number: n, total_page: 2 },
      },
      body: {
        activity_items: [
          { id: 1, name: "x" },
          { id: 10 + n, name: "y" },
        ],
      },
    }));
    const merged = JSON.parse(
      activenet.merge?.([JSON.stringify(a), JSON.stringify(b)]) ?? "",
    );
    expect(merged.body.activity_items.map((i: { id: number }) => i.id)).toEqual(
      [1, 11, 12],
    );
  });
});

describe("Vancouver", () => {
  it("reads Stick and Puck with the spots it states, on the rink named by the location", () => {
    const sessions = parse(activenetDoc("vancouver"), ["stick-puck"]);
    expect(sessions.map((s) => [s.rinkId, s.ref, s.spots])).toEqual([
      ["hillcrest-arena", "639969", { left: 0, capacity: 22 }],
      ["britannia-arena", "635646", { left: 7, capacity: 22 }],
      ["trout-lake-arena", "635338", { left: 1, capacity: 22 }],
    ]);
    expect(sessions[0]).toMatchObject({
      kind: "stick-puck",
      startsAt: epoch("2026-12-10", "12:00"),
      endsAt: epoch("2026-12-10", "13:30"),
    });
    expect(sessions[0]?.surface).toBeUndefined();
  });

  it("leaves out weekly series, which are not days", () => {
    expect(parse(activenetDoc("vancouver"), ["drop-in"])).toEqual([]);
  });

  it("states no spots before pre-registration opens", () => {
    const item = like("vancouver", 635646, {
      openings: "",
      urgent_message: { group_id: 0, status_description: "" },
    });
    const [session] = parse(listOf(item), ["stick-puck"]);
    expect(session?.ref).toBe("635646");
    expect(session?.spots).toBeUndefined();
    const noStatus = like("vancouver", 635646, {
      urgent_message: { group_id: 0, status_description: null },
    });
    expect(parse(listOf(noStatus), ["stick-puck"])[0]?.spots).toBeUndefined();
    const { openings: _openings, ...absent } = like("vancouver", 635646, {});
    expect(parse(listOf(absent), ["stick-puck"])[0]?.spots).toBeUndefined();
  });

  it("pairs a goalie entry with its skater entry, whatever its role word", () => {
    const skater = (extra: Item) =>
      like("vancouver", 635646, {
        name: "Britannia Arena - Public Hockey - Thursday 9:00pm",
        time_range: "9:00 PM - 10:15 PM",
        ...extra,
      });
    const doc = listOf(
      skater({ id: 1, openings: "5", total_open: 16 }),
      skater({
        id: 2,
        name: "Britannia Arena - Public Hockey GOALIES - Thursday 9:00pm",
        openings: "1",
        total_open: 2,
      }),
      skater({
        id: 3,
        name: "Britannia Arena - Public Hockey - Friday 9:00pm",
        time_range: "9:00 PM - 10:15 PM",
        date_range_start: "2026-12-11",
      }),
    );
    const sessions = parse(doc, ["drop-in"]);
    expect(sessions.map((s) => s.ref)).toEqual(["1", "3"]);
    expect(sessions[0]).toMatchObject({
      spots: { left: 5, capacity: 16 },
      goalies: { left: 1, capacity: 2 },
    });
    expect(sessions[1]?.goalies).toBeUndefined();
  });

  it("drops a goalie entry that has no skater entry", () => {
    const goalie = like("vancouver", 635646, {
      name: "Britannia Arena - Public Hockey GOALIES - Thursday 9:00pm",
    });
    expect(parse(listOf(goalie), ["drop-in"])).toEqual([]);
  });

  it("skips a cancelled session", () => {
    const item = like("vancouver", 635646, {
      urgent_message: { group_id: 3, status_description: "Cancelled" },
    });
    expect(parse(listOf(item), ["stick-puck"])).toEqual([]);
  });
});

describe("Burnaby", () => {
  it("reads Shoot and Score as Stick and Puck, with its goalie entry", () => {
    const sessions = parse(activenetDoc("burnaby"), ["stick-puck"]);
    expect(sessions.map((s) => [s.rinkId, s.ref, s.spots, s.goalies])).toEqual([
      [
        "rosemary-brown",
        "119997",
        { left: 4, capacity: 20 },
        { left: 2, capacity: 3 },
      ],
      ["bill-copeland", "117731", { left: 15, capacity: 20 }, undefined],
      [
        "rosemary-brown",
        "120011",
        { left: 19, capacity: 20 },
        { left: 3, capacity: 3 },
      ],
      ["kensington", "147017", { left: 20, capacity: 20 }, undefined],
    ]);
    expect(sessions[1]).toMatchObject({
      startsAt: epoch("2026-12-10", "12:00"),
      endsAt: epoch("2026-12-10", "13:15"),
    });
  });

  it("reads Recreational Hockey as the drop-in", () => {
    const sessions = parse(activenetDoc("burnaby"), ["drop-in"]);
    expect(sessions.map((s) => [s.rinkId, s.ref, s.goalies?.capacity])).toEqual(
      [
        ["bill-copeland", "117773", undefined],
        ["rosemary-brown", "126359", 3],
      ],
    );
  });
});

describe("West Vancouver", () => {
  it("reads drop-in hockey with its goalie entry and not the youth Stick and Puck's sheet", () => {
    const sessions = parse(activenetDoc("westvanrec"), ["drop-in"]);
    expect(sessions.map((s) => [s.rinkId, s.ref, s.spots, s.goalies])).toEqual([
      [
        "west-vancouver-ice-arena",
        "223221",
        { left: 0, capacity: 20 },
        { left: 0, capacity: 2 },
      ],
      [
        "west-vancouver-ice-arena",
        "228357",
        { left: 20, capacity: 20 },
        { left: 2, capacity: 2 },
      ],
    ]);
    expect(sessions[0]?.startsAt).toBe(epoch("2026-12-10", "11:45"));
    expect(
      parse(activenetDoc("westvanrec"), ["stick-puck"]).map((s) => s.ref),
    ).toEqual(["223307", "223322"]);
  });
});

describe("Port Coquitlam", () => {
  it("reads a sheet of the rink as its surface and Noon as 12:00", () => {
    const [session, ...rest] = parse(activenetDoc("cityofportcoquitlam"), [
      "stick-puck",
    ]);
    expect(rest).toEqual([]);
    expect(session).toMatchObject({
      rinkId: "port-coquitlam-cc",
      ref: "127924",
      surface: "Arena 1",
      spots: { left: 18, capacity: 24 },
      startsAt: epoch("2026-12-11", "12:00"),
    });
  });

  it("pairs goalies by the suffix the config names", () => {
    const [session, ...rest] = parse(activenetDoc("cityofportcoquitlam"), [
      "drop-in",
    ]);
    expect(rest).toEqual([]);
    expect(session).toMatchObject({
      ref: "127731",
      spots: { left: 0, capacity: 20 },
      goalies: { left: 0, capacity: 2 },
    });
    expect(session?.surface).toBeUndefined();
    const plain = rinks.map((r) =>
      r.id === "port-coquitlam-cc"
        ? { ...r, dropIn: { ...r.dropIn, goalieSuffix: undefined } }
        : r,
    );
    const [unpaired] = activenet.parse(
      plain as never,
      JSON.stringify(activenetDoc("cityofportcoquitlam")),
      pack,
      ["drop-in"],
    );
    expect(unpaired?.goalies).toBeUndefined();
  });
});

describe("times", () => {
  const sessionAt = (date: string, range: string) =>
    parse(
      listOf(
        like("vancouver", 635646, {
          date_range_start: date,
          time_range: range,
        }),
      ),
      ["stick-puck"],
    );

  it.each(["2027-03-14", "2027-11-07", "2027-11-06"])(
    "reads %s in Vancouver at the zone's own instants",
    (date) => {
      const [session] = sessionAt(date, "12:30 PM - 1:45 PM");
      expect(session?.startsAt).toBe(epoch(date, "12:30"));
      expect(session?.endsAt).toBe(epoch(date, "13:45"));
      const [early] = sessionAt(date, "1:00 AM - 2:30 AM");
      expect(early?.startsAt).toBe(epoch(date, "01:00"));
    },
  );

  it("ends the next day when the range runs past midnight", () => {
    const [session] = sessionAt("2026-12-10", "10:00 PM - 12:00 AM");
    expect(session?.endsAt).toBe(epoch("2026-12-11", "00:00"));
  });

  it("rejects a nonexistent local time in a zone that has one, and an ambiguous one", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const item = like("vancouver", 635646, {
      date_range_start: "2027-03-14",
      time_range: "2:30 AM - 4:00 AM",
    });
    expect(
      activenet.parse(rinks, JSON.stringify(listOf(item)), base, [
        "stick-puck",
      ]),
    ).toEqual([]);
    const repeated = {
      ...item,
      date_range_start: "2027-11-07",
      time_range: "1:30 AM - 3:00 AM",
    };
    expect(
      activenet.parse(rinks, JSON.stringify(listOf(repeated)), base, [
        "stick-puck",
      ]),
    ).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("throws on a time it cannot read", () => {
    expect(() => sessionAt("2026-12-10", "all day")).toThrow();
    expect(() => sessionAt("2026-12-10", "13:00 PM - 14:00 PM")).toThrow();
  });
});

describe("a reshaped payload", () => {
  it("throws, and an empty list does not", () => {
    expect(() => parse({ headers: {}, body: {} }, ["stick-puck"])).toThrow();
    expect(() => parse(listOf({ id: 1 }), ["stick-puck"])).toThrow();
    expect(parse(listOf(), ["stick-puck"])).toEqual([]);
  });
});
