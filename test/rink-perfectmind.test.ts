import { Temporal } from "@js-temporal/polyfill";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADAPTERS,
  type AnyAdapter,
  botLines,
} from "../src/stick-puck/adapters/index";
import {
  listedThrough,
  type PerfectMindConfig,
  perfectmind,
} from "../src/stick-puck/adapters/perfectmind";
import { registerForTests } from "../src/stick-puck/testing";
import type { Rink, SessionKind, SourceRequest } from "../src/stick-puck/types";
import coquitlamDropIn from "./fixtures/stick-puck/perfectmind/cityofcoquitlam-drop-in-hockey.json";
import coquitlamStick from "./fixtures/stick-puck/perfectmind/cityofcoquitlam-stick-ring-puck.json";
import delta from "./fixtures/stick-puck/perfectmind/cityofdelta.json";
import nwHockey from "./fixtures/stick-puck/perfectmind/cityofnewwestminster-ice-hockey.json";
import nwStick from "./fixtures/stick-puck/perfectmind/cityofnewwestminster-stick-and-puck.json";
import nwRing from "./fixtures/stick-puck/perfectmind/cityofnewwestminster-stick-puck-ring.json";
import portMoody from "./fixtures/stick-puck/perfectmind/cityofportmoody.json";
import surrey from "./fixtures/stick-puck/perfectmind/cityofsurrey.json";
import contract from "./fixtures/stick-puck/perfectmind/contract";
import handshakePage from "./fixtures/stick-puck/perfectmind/handshake-page.html?raw";
import nvrcHockey from "./fixtures/stick-puck/perfectmind/nvrc-hockey-rec-adult.json";
import nvrcStick from "./fixtures/stick-puck/perfectmind/nvrc-stick-and-puck.json";
import richmond from "./fixtures/stick-puck/perfectmind/richmondcity.json";
import { fixturePack } from "./stick-puck-fixtures";

const WIDGET = "15f6af07-39c5-473e-b053-96653f77a406";
const CAL = "4f07c977-74de-46ab-9d0a-2397f83f254f";
const SERVICE = "5e3e7376-e943-43c3-96ba-c46cc62eb89d";
const SERVICE_2 = "1bde64a3-89e3-40dd-acf5-6de7faacb795";
const base: PerfectMindConfig = {
  adapter: "perfectmind",
  instance: "richmondcity",
  site: 23650,
  widget: WIDGET,
  calendar: CAL,
};
const range = { from: "2026-12-14", to: "2026-12-27" };
const json = (value: unknown) => JSON.stringify(value);

const rinkOf = (id: string, config: PerfectMindConfig): Rink => ({
  id,
  name: id,
  url: "https://example.com/",
  source: config,
  dropIn: config,
});
const at = (instance: string, extra: Partial<PerfectMindConfig>) =>
  ({ ...base, instance, ...extra }) as PerfectMindConfig;

const pack = { ...fixturePack([]), timeZone: "America/Vancouver" };
const parse = (
  rinks: Rink[],
  body: unknown,
  kinds: SessionKind[] = ["stick-puck", "drop-in"],
) => perfectmind.parse(rinks, json(body), pack, kinds);
const epoch = (date: string, time: string) =>
  Temporal.PlainDateTime.from(`${date}T${time}`)
    .toZonedDateTime("America/Vancouver")
    .toInstant().epochMilliseconds / 1000;

const calendarRink = rinkOf("richmond", {
  ...base,
  location: "Richmond Ice Centre",
});

describe("config", () => {
  it("accepts a calendar, a service list and a single-calendar page", () => {
    expect(perfectmind.isConfig(base)).toBe(true);
    expect(
      perfectmind.isConfig({
        ...base,
        instance: "tol",
        services: [{ id: SERVICE, name: "Hockey" }],
        location: "Somewhere",
        singleCalendar: true,
        listing: "courses",
      }),
    ).toBe(true);
  });

  it("is strict about each field", () => {
    const bad: Record<string, unknown>[] = [
      { instance: "Rich.mond" },
      { instance: "a.b" },
      { instance: "-x" },
      { instance: "" },
      { site: 0 },
      { site: 1.5 },
      { site: "23650" },
      { widget: "not-a-guid" },
      { calendar: CAL.slice(1) },
      { services: [] },
      { services: [{ id: "x", name: "Hockey" }] },
      { services: [{ id: SERVICE, name: "" }] },
      { services: [{ id: SERVICE, name: "Hockey", extra: 1 }] },
      { location: "" },
      { singleCalendar: false },
      { listing: "classes" },
      { listing: "Courses" },
      { listing: true },
      { listing: "" },
      { unknownKey: 1 },
    ];
    for (const change of bad)
      expect(perfectmind.isConfig({ ...base, ...change })).toBe(false);
    expect(perfectmind.isConfig({ ...base, calendar: undefined })).toBe(false);
  });

  it("goes only to the instance's own host", () => {
    expect(perfectmind.hostsOf(base)).toEqual(["richmondcity.perfectmind.com"]);
  });
});

describe("plan", () => {
  it("asks a calendar once for all its rinks, by date, with no filter", () => {
    const config = at("cityofdelta", { site: 24140 });
    const rinks = [
      rinkOf("a", { ...config, location: "Sungod Recreation Centre" }),
      rinkOf("b", { ...config, location: "Ladner Leisure Centre" }),
    ];
    const [request, ...rest] = perfectmind.plan(rinks, range);
    expect(rest).toEqual([]);
    expect(request?.key).toBe(`perfectmind:cityofdelta:${CAL}`);
    expect(request?.rinkIds).toEqual(["a", "b"]);
    expect(request?.kinds).toEqual(["stick-puck", "drop-in"]);
    expect(request?.method).toBe("POST");
    expect(request?.until).toBe(range.to);
    const url = new URL(request?.url ?? "");
    expect(url.origin + url.pathname).toBe(
      "https://cityofdelta.perfectmind.com/24140/Clients/BookMe4BookingPagesV2/ClassesV2",
    );
    const body = new URLSearchParams(request?.body);
    expect(Object.fromEntries(body)).toEqual({
      calendarId: CAL,
      widgetId: WIDGET,
      page: "0",
      dateString: "2026-12-14",
    });
    expect(request?.body).not.toMatch(/date.?range/i);
  });

  it("asks each service on its own, without a date", () => {
    const config = at("cityofcoquitlam", {
      site: 23902,
      services: [
        { id: SERVICE, name: "Stick, Ring & Puck" },
        { id: SERVICE_2, name: "Drop In Hockey" },
      ],
    });
    const rinks = [rinkOf("a", config), rinkOf("b", config)];
    const requests = perfectmind.plan(rinks, range);
    expect(requests.map((r) => r.key)).toEqual([
      `perfectmind:cityofcoquitlam:${CAL}:${SERVICE}`,
      `perfectmind:cityofcoquitlam:${CAL}:${SERVICE_2}`,
    ]);
    expect(requests.map((r) => r.rinkIds)).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
    const body = Object.fromEntries(new URLSearchParams(requests[1]?.body));
    expect(body).toEqual({
      calendarId: CAL,
      widgetId: WIDGET,
      page: "0",
      "values[0][Name]": "Drop In Hockey",
      "values[0][ValueKind]": "2",
      "values[0][Value]": SERVICE_2,
    });
    expect(requests[1]?.url).toContain("/BookMe4BookingPagesV2/ClassesV2");
    expect(requests[1]?.body).not.toMatch(/date/i);
  });

  it("asks a courses listing per service, shared by its rinks", () => {
    const config = at("nvrc", {
      listing: "courses",
      site: 23734,
      services: [{ id: SERVICE, name: "Hockey Recreational Adult" }],
    });
    const rinks = [
      rinkOf("km", {
        ...config,
        location: "Karen Magnussen Community Recreation Centre",
      }),
      rinkOf("hj", {
        ...config,
        location: "Harry Jerome Community Recreation Centre",
      }),
    ];
    const [request, ...rest] = perfectmind.plan(rinks, range);
    expect(rest).toEqual([]);
    expect(request?.rinkIds).toEqual(["km", "hj"]);
    expect(request?.url).toBe(
      "https://nvrc.perfectmind.com/23734/Clients/BookMe4BookingPagesV2/CoursesV2",
    );
    expect(Object.fromEntries(new URLSearchParams(request?.body))).toEqual({
      calendarId: CAL,
      widgetId: WIDGET,
      page: "0",
      bookingMode: "0",
      "values[0][Name]": "Services",
      "values[0][ValueKind]": "Program",
      "values[0][Value]": SERVICE,
    });
  });

  it("chooses the listing by the config, never by the instance", () => {
    const services = [{ id: SERVICE, name: "Hockey" }];
    const [courses] = perfectmind.plan(
      [rinkOf("a", at("richmondcity", { services, listing: "courses" }))],
      range,
    );
    expect(courses?.url).toMatch(/\/CoursesV2$/);
    const [classes] = perfectmind.plan(
      [rinkOf("b", at("nvrc", { services }))],
      range,
    );
    expect(classes?.url).toMatch(/\/ClassesV2$/);
  });

  it("opens a single-calendar page with its own flag", () => {
    const [request] = perfectmind.plan(
      [rinkOf("g", at("tol", { site: 23784, singleCalendar: true }))],
      range,
    );
    const referer = new URL(request?.headers?.referer ?? "");
    expect(referer.pathname).toBe(
      "/23784/Clients/BookMe4BookingPages/BookingCoursesPage",
    );
    expect(referer.searchParams.get("singleCalendarWidget")).toBe("true");
    expect(referer.searchParams.get("calendarId")).toBe(CAL);
    const [plain] = perfectmind.plan([calendarRink], range);
    expect(plain?.headers?.referer).not.toContain("singleCalendarWidget");
  });

  it("keeps the same keys for the same calendar when other rinks are added", () => {
    const other = rinkOf("x", at("cityofsurrey", { site: 23615 }));
    const alone = perfectmind.plan([calendarRink], range).map((r) => r.key);
    const both = perfectmind
      .plan([other, calendarRink], range)
      .map((r) => r.key);
    for (const key of alone) expect(both).toContain(key);
  });
});

describe("handshake", () => {
  const handshake = perfectmind.handshake;
  const [data] = perfectmind.plan([calendarRink], range) as [SourceRequest];
  if (!handshake) throw new Error("no handshake");

  it("is scoped to the instance and calendar, for fifteen minutes", () => {
    expect(handshake.scope(data)).toBe(`perfectmind:richmondcity:${CAL}`);
    expect(handshake.ttlMs).toBe(15 * 60_000);
  });

  it("opens the booking page with a plain GET", () => {
    const page = handshake.request(data);
    expect(page.method).toBe("GET");
    expect(page.body).toBeUndefined();
    expect(page.key).not.toBe(data.key);
    const url = new URL(page.url);
    expect(url.host).toBe("richmondcity.perfectmind.com");
    expect(url.searchParams.get("widgetId")).toBe(WIDGET);
    expect(url.searchParams.get("calendarId")).toBe(CAL);
  });

  it("reads the token from the page and throws when it is not there", () => {
    expect(
      handshake.read({ status: 200, setCookie: [], body: handshakePage }),
    ).toEqual({
      token: "made-up-token-for-tests-0123456789abcdefghijklmnopqrstuvwxyz",
    });
    expect(() =>
      handshake.read({ status: 200, setCookie: [], body: "<html></html>" }),
    ).toThrow();
    expect(() =>
      handshake.read({
        status: 200,
        setCookie: [],
        body: '<input name="__RequestVerificationToken" type="hidden" value="" />',
      }),
    ).toThrow();
  });

  it("throws when the credential has no token", () => {
    expect(() =>
      handshake.apply(data, { cookie: "PMSessionId=1", token: "", at: 0 }),
    ).toThrow();
  });

  it("adds the token as a field and as headers, and the cookie, without changing its input", () => {
    const before = structuredClone(data);
    const applied = handshake.apply(data, {
      cookie: "PMSessionId=1; ClusterId=2",
      token: "tok",
      at: 0,
    });
    expect(data).toEqual(before);
    const form = new URLSearchParams(applied.body);
    expect(form.get("__RequestVerificationToken")).toBe("tok");
    expect(form.get("calendarId")).toBe(CAL);
    expect(applied.headers?.__RequestVerificationToken).toBe("tok");
    expect(applied.headers?.RequestVerificationToken).toBe("tok");
    expect(applied.headers?.cookie).toBe("PMSessionId=1; ClusterId=2");
    expect(applied.headers?.referer).toBe(data.headers?.referer);
  });

  it("calls a login page or any non-JSON answer expired, and never throws", () => {
    expect(handshake.expired?.("<!DOCTYPE html><html></html>")).toBe(true);
    expect(handshake.expired?.("  <html>")).toBe(true);
    expect(handshake.expired?.(json({ classes: [] }))).toBe(false);
    expect(handshake.expired?.("")).toBe(false);
    expect(handshake.expired?.("not json")).toBe(false);
    expect(handshake.expired?.("{")).toBe(false);
  });
});

describe("a waiting room", () => {
  it("is never a session: its redirect has no token, and the booking page stays on the site's own host", () => {
    const [request] = perfectmind.plan([calendarRink], range);
    const page = perfectmind.handshake?.request(request as SourceRequest);
    expect(new URL(page?.url ?? "").host).toBe("richmondcity.perfectmind.com");
    expect(() =>
      perfectmind.handshake?.read({
        status: 302,
        setCookie: [],
        body: "",
      }),
    ).toThrow("no token");
  });
});

describe("paging", () => {
  const [first] = perfectmind.plan([calendarRink], range) as [SourceRequest];
  const body = (nextKey: unknown) => json({ classes: [], nextKey });

  it("declares a page limit", () => {
    expect(perfectmind.maxPages).toBe(4);
  });

  it("asks for the date the site names next", () => {
    const next = perfectmind.next?.(first, body("2026-12-18"));
    expect(new URLSearchParams(next?.body).get("dateString")).toBe(
      "2026-12-18",
    );
    expect(next?.key).toBe(first.key);
    expect(new URLSearchParams(next?.body).get("calendarId")).toBe(CAL);
  });

  it("stops at the end of the range, or when the site names none", () => {
    expect(perfectmind.next?.(first, body("2026-12-28"))).toBeNull();
    expect(perfectmind.next?.(first, body(null))).toBeNull();
    expect(perfectmind.next?.(first, json({ classes: [] }))).toBeNull();
  });

  it("throws on a next date that does not move on or is not a date", () => {
    expect(() => perfectmind.next?.(first, body("2026-12-14"))).toThrow();
    expect(() => perfectmind.next?.(first, body("2026-12-01"))).toThrow();
    expect(() => perfectmind.next?.(first, body("soon"))).toThrow();
    expect(() => perfectmind.next?.(first, body(5))).toThrow();
    expect(() => perfectmind.next?.(first, "{}")).toThrow();
  });

  it("never pages a service's list", () => {
    const [service] = perfectmind.plan(
      [
        rinkOf(
          "s",
          at("cityofportmoody", {
            services: [{ id: SERVICE, name: "Hockey" }],
          }),
        ),
      ],
      range,
    ) as [SourceRequest];
    expect(perfectmind.next?.(service, body("2026-12-18"))).toBeNull();
  });

  it("merges pages without repeating an occurrence, keeping the last horizon", () => {
    const entry = (id: string, date: string) => ({
      EventId: id,
      OccurrenceDate: date,
      FormattedStartTime: "09:00 AM",
      Facility: "Ice",
    });
    const merged = JSON.parse(
      perfectmind.merge?.([
        json({
          classes: [entry("a", "20261214"), entry("b", "20261215")],
          nextKey: "2026-12-16",
          classesMaxEndDateString: "16-Dec-2026 08:00 PM",
        }),
        json({
          classes: [entry("b", "20261215"), entry("a", "20261216")],
          nextKey: "2026-12-30",
          classesMaxEndDateString: "19-Dec-2026 08:00 PM",
        }),
      ]) ?? "",
    );
    expect(
      merged.classes.map(
        (c: { EventId: string; OccurrenceDate: string }) =>
          `${c.EventId}${c.OccurrenceDate}`,
      ),
    ).toEqual(["a20261214", "b20261215", "a20261216"]);
    expect(merged.classesMaxEndDateString).toBe("19-Dec-2026 08:00 PM");
    expect(listedThrough(json(merged))).toBe("2026-12-19");
  });
});

describe("listedThrough", () => {
  const through = (text: unknown) =>
    listedThrough(
      json({
        classes: [{ OccurrenceDate: "20261214" }],
        classesMaxEndDateString: text,
      }),
    );

  it("reads the day-month-name form of Delta, New Westminster, Port Moody and Surrey", () => {
    expect(through("20-Dec-2026 08:00 PM")).toBe("2026-12-20");
    expect(through("20-Dec-2026 4:15 PM")).toBe("2026-12-20");
    expect(through("23-Dec-2026 02:15 PM")).toBe("2026-12-23");
  });

  it("reads a numeric date only when one part proves the order (Richmond's 12/18/26)", () => {
    expect(through("12/18/26 03:30 PM")).toBe("2026-12-18");
    expect(through("18/12/26 03:30 PM")).toBe("2026-12-18");
    expect(through("12/18/2026 03:30 PM")).toBe("2026-12-18");
    expect(through("23/12/2026 07:30 PM")).toBe("2026-12-23");
  });

  it("says nothing for a numeric date whose order cannot be proven", () => {
    expect(through("12/11/26 03:30 PM")).toBeNull();
    expect(through("11/11/2026 03:30 PM")).toBeNull();
    expect(through("01/02/2027 03:30 PM")).toBeNull();
    expect(through("13/13/26 03:30 PM")).toBeNull();
    expect(through("2026-12-20")).toBeNull();
  });

  it("says nothing for a missing or unread date", () => {
    expect(listedThrough(json({ classes: [] }))).toBeNull();
    expect(through(null)).toBeNull();
    expect(through("soon")).toBeNull();
    expect(through("31-Foo-2026")).toBeNull();
    expect(through("13/13/26 03:30 PM")).toBeNull();
  });

  it("says nothing for an impossible calendar date", () => {
    expect(through("31-Feb-2026 08:00 PM")).toBeNull();
    expect(through("30-Feb-2026 08:00 PM")).toBeNull();
    expect(through("29-Feb-2027 08:00 PM")).toBeNull();
    expect(through("31/02/2026 03:30 PM")).toBeNull();
  });

  it("reads a two-digit year only within a year of the sessions in the response", () => {
    const withSession = (text: string) =>
      listedThrough(
        json({
          classes: [{ OccurrenceDate: "20261214" }],
          classesMaxEndDateString: text,
        }),
      );
    expect(withSession("12/18/26 03:30 PM")).toBe("2026-12-18");
    expect(withSession("12/18/27 03:30 PM")).toBe("2027-12-18");
    expect(withSession("12/18/99 03:30 PM")).toBeNull();
    expect(withSession("12/18/30 03:30 PM")).toBeNull();
    expect(
      listedThrough(
        json({ classes: [], classesMaxEndDateString: "12/18/26 03:30 PM" }),
      ),
    ).toBeNull();
  });

  it("reads the horizon of each sample", () => {
    expect(listedThrough(json(delta))).toBe("2026-12-20");
    expect(listedThrough(json(richmond))).toBe("2026-12-18");
    expect(listedThrough(json(surrey))).toBe("2026-12-15");
    expect(listedThrough(json(nvrcStick))).toBeNull();
  });

  it("throws on a payload that is not a schedule", () => {
    expect(() => listedThrough("{}")).toThrow();
  });
});

describe("parse", () => {
  const rich = [calendarRink];
  const sessionOf = (
    sessions: ReturnType<typeof parse>,
    prefix: string,
    date?: string,
  ) =>
    sessions.find(
      (s) => s.ref.startsWith(prefix) && (!date || s.ref.includes(`-${date}-`)),
    );
  const entryOf = (change: Record<string, unknown>) => ({
    ...(richmond.classes.find((c) =>
      c.EventId.startsWith("ecfe8298"),
    ) as object),
    ...change,
  });
  const richOne = (change: Record<string, unknown>) =>
    parse(rich, { classes: [entryOf(change)] });

  it("reads Richmond's stick and puck and its hockey with sheets, spots and times", () => {
    const sessions = parse(rich, richmond);
    expect(
      sessions
        .filter((s) => s.kind === "stick-puck")
        .map((s) => s.ref.slice(0, 8)),
    ).toEqual(["292f8878", "8b9ac07b", "c0333772"]);
    const busy = sessionOf(sessions, "8b9ac07b");
    expect(busy?.spots).toStrictEqual({ left: 11 });
    expect(busy).toMatchObject({
      rinkId: "richmond",
      surface: "Registered Visits - Igloo",
      spots: { left: 11 },
      startsAt: epoch("2026-12-12", "09:15:00"),
      endsAt: epoch("2026-12-12", "10:30:00"),
    });
    expect(sessionOf(sessions, "292f8878")?.spots).toBeUndefined();
    expect(sessions.some((s) => s.ref.startsWith("5b30c238"))).toBe(false);
    expect(
      parse(rich, richmond, ["stick-puck"]).every(
        (s) => s.kind === "stick-puck",
      ),
    ).toBe(true);
  });

  it("names a ref by event, day and start so that repeats stay apart", () => {
    const sessions = parse(
      [
        rinkOf(
          "nw",
          at("cityofnewwestminster", { location: "Queen's Park Arena" }),
        ),
      ],
      nwStick,
    );
    expect(sessions.map((s) => s.ref)).toEqual([
      "cc8f2213-0e68-4179-aa6a-35ffab689796-20261211-1115",
      "462ecafe-9ac1-435e-8e4d-126c4a50257f-20261215-1030",
      "cc8f2213-0e68-4179-aa6a-35ffab689796-20261216-1115",
    ]);
  });

  it("reads spots from the text and never guesses", () => {
    const spots = (text: unknown) => richOne({ Spots: text })[0]?.spots;
    expect(spots("9 spots left")).toStrictEqual({ left: 9 });
    expect(spots("1 spot left")).toStrictEqual({ left: 1 });
    expect(spots("Full")).toStrictEqual({ left: 0 });
    expect(spots("FULL - Waitlist Available")).toStrictEqual({ left: 0 });
    expect(spots("")).toBeUndefined();
    expect(spots(" ")).toBeUndefined();
    expect(spots("Call to register")).toBeUndefined();
    expect(spots("spots left")).toBeUndefined();
    expect(spots(null)).toBeUndefined();
    expect(spots(12)).toBeUndefined();
  });

  it("pairs goalies by title where the entries differ only by role, ignoring a sheet's zone", () => {
    const rinks = [
      rinkOf("car", at("cityofsurrey", { location: "Cloverdale Arena" })),
      rinkOf(
        "nssic",
        at("cityofsurrey", { location: "North Surrey Sport and Ice Complex" }),
      ),
    ];
    const sessions = parse(rinks, surrey, ["drop-in"]);
    const adult = sessionOf(sessions, "6e7e48a3");
    expect(adult).toMatchObject({
      surface: "CAr - Ice Rink - Zone A",
      spots: { left: 3 },
      goalies: { left: 1 },
    });
    expect(sessionOf(sessions, "36935f92")?.goalies).toMatchObject({ left: 2 });
    expect(sessions.map((s) => s.ref.slice(0, 8)).sort()).toEqual([
      "36935f92",
      "6e7e48a3",
    ]);
  });

  it("drops a goalie entry with no skater entry of its own", () => {
    const only = {
      classes: surrey.classes.filter((c) => c.EventId.startsWith("fb9a050d")),
    };
    expect(
      parse(
        [rinkOf("car", at("cityofsurrey", { location: "Cloverdale Arena" }))],
        only,
      ),
    ).toEqual([]);
  });

  it("keeps Port Moody's skater session and drops its goalie entry, whose title the skater's does not match", () => {
    const rinks = [
      rinkOf(
        "pm",
        at("cityofportmoody", { location: "Port Moody Recreation Complex" }),
      ),
    ];
    const withSpots = {
      ...portMoody,
      classes: portMoody.classes.map((c) =>
        c.EventId.startsWith("9d619b3d")
          ? { ...c, Spots: "10 spots left" }
          : c.EventId.startsWith("c3929ecc")
            ? { ...c, Spots: "3 spots left" }
            : c,
      ),
    };
    for (const body of [portMoody, withSpots]) {
      const sessions = parse(rinks, body, ["drop-in"]);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]?.ref).toBe(
        "9d619b3d-8178-4bce-8934-d0eb084442ea-20261216-1130",
      );
      expect(sessions[0]?.goalies).toBeUndefined();
    }
    expect(parse(rinks, withSpots, ["drop-in"])[0]?.spots).toStrictEqual({
      left: 10,
    });
  });

  it("reads Coquitlam's players-only and goalies-only entries as one session", () => {
    const rinks = [
      rinkOf(
        "po",
        at("cityofcoquitlam", { location: "Poirier Sport & Leisure Complex" }),
      ),
    ];
    const sessions = parse(rinks, coquitlamDropIn, ["drop-in"]);
    expect(sessions).toHaveLength(2);
    expect(sessionOf(sessions, "93c481f7")).toMatchObject({
      spots: { left: 0 },
      goalies: { left: 0 },
    });
    expect(sessionOf(sessions, "9218c351")?.goalies).toBeUndefined();
    expect(parse(rinks, coquitlamStick, ["stick-puck"])).toHaveLength(4);
  });

  it("keeps each of a city's rinks to its own location", () => {
    const rinks = [
      rinkOf(
        "qp",
        at("cityofnewwestminster", { location: "Queen's Park Arena" }),
      ),
      rinkOf(
        "mp",
        at("cityofnewwestminster", { location: "Moody Park Arena" }),
      ),
    ];
    expect(parse(rinks, nwRing).map((s) => s.rinkId)).toEqual(["mp", "mp"]);
    const hockey = parse(rinks, nwHockey);
    expect(hockey).toHaveLength(1);
    expect(hockey[0]).toMatchObject({
      rinkId: "qp",
      spots: { left: 20 },
      goalies: { left: 2 },
    });
    const all = parse([rinkOf("any", at("cityofnewwestminster", {}))], nwRing);
    expect(all.map((s) => s.rinkId)).toEqual(["any", "any"]);
  });

  it("reads Delta's titles without their repeated day and time, and leaves out skating", () => {
    const rinks = [
      rinkOf(
        "sd",
        at("cityofdelta", { location: "South Delta Recreation Centre" }),
      ),
      rinkOf(
        "nd",
        at("cityofdelta", {
          location: "North Delta Recreation Centre & Outdoor Pool",
        }),
      ),
    ];
    const sessions = parse(rinks, delta);
    expect(sessions.map((s) => s.ref.slice(0, 8)).sort()).toEqual([
      "3627c882",
      "65bd8ecf",
      "a1885161",
    ]);
    expect(sessionOf(sessions, "65bd8ecf")).toMatchObject({
      kind: "drop-in",
      name: "Hockey",
      spots: { left: 22 },
    });
    expect(sessionOf(sessions, "3627c882")?.spots).toBeUndefined();
  });

  it("reads courses with no occurrence date from their long date", () => {
    const rinks = [
      rinkOf(
        "km",
        at("nvrc", { location: "Karen Magnussen Community Recreation Centre" }),
      ),
      rinkOf(
        "hj",
        at("nvrc", { location: "Harry Jerome Community Recreation Centre" }),
      ),
    ];
    const sessions = parse(rinks, nvrcStick, ["stick-puck"]);
    expect(sessions.map((s) => s.rinkId)).toEqual(["hj", "km", "hj"]);
    expect(sessions[0]).toMatchObject({
      ref: "127c41ec-4cac-4cc1-86ba-23bbb90050c9-20261221-1000",
      startsAt: epoch("2026-12-21", "10:00:00"),
      endsAt: epoch("2026-12-21", "11:15:00"),
    });
    const hockey = parse(rinks, nvrcHockey, ["drop-in"]);
    expect(hockey).toHaveLength(1);
    expect(hockey[0]).toMatchObject({
      rinkId: "km",
      spots: { left: 0 },
      goalies: { left: 0 },
    });
  });

  it("ends a session that runs past midnight on the next day", () => {
    const [session] = richOne({
      EventName: "REGISTERED VISIT - HOCKEY - ADULTS",
      FormattedStartTime: "11:30 PM",
      FormattedEndTime: "12:30 AM",
    });
    expect(session?.startsAt).toBe(epoch("2026-12-10", "23:30:00"));
    expect(session?.endsAt).toBe(epoch("2026-12-11", "00:30:00"));
  });

  it("refuses an entry in a shape it does not know", () => {
    expect(() => richOne({ FormattedStartTime: "noon" })).toThrow();
    expect(() => richOne({ FormattedEndTime: undefined })).toThrow();
    expect(() =>
      richOne({ OccurrenceDate: null, FormattedStartDate: "someday" }),
    ).toThrow();
    expect(() => richOne({ EventId: undefined })).toThrow();
    expect(() => parse(rich, { classes: [null] })).toThrow();
    expect(() => parse(rich, { items: [] })).toThrow();
  });

  it("gives an empty schedule only for an empty list", () => {
    expect(parse(rich, { classes: [] })).toEqual([]);
    expect(parse(rich, { courses: [] })).toEqual([]);
  });

  it("uses the pack's own surface names", () => {
    const named: Rink = {
      ...calendarRink,
      surfaces: { "Registered Visits - Gardens": "Gardens" },
    };
    expect(parse([named], { classes: [entryOf({})] })[0]?.surface).toBe(
      "Gardens",
    );
  });
});

describe("local times in Vancouver", () => {
  const rinks = [calendarRink];
  const base = {
    EventId: "00000000-0000-4000-8000-000000000001",
    EventName: "REGISTERED VISIT - STICK AND PUCK - ADULTS",
    Spots: "5 spots left",
    Facility: "Registered Visits - Forum",
    Location: "Richmond Ice Centre",
  };
  const entry = (date: string, from: string, to: string) => ({
    ...base,
    OccurrenceDate: date.replaceAll("-", ""),
    FormattedStartTime: from,
    FormattedEndTime: to,
  });
  const instant = (date: string, time: string) => {
    try {
      return (
        Temporal.PlainDateTime.from(`${date}T${time}`)
          .toZonedDateTime("America/Vancouver", { disambiguation: "reject" })
          .toInstant().epochMilliseconds / 1000
      );
    } catch {
      return null;
    }
  };

  it("puts a March and a November 2027 session at the zone's own instants", () => {
    for (const [date, from, to, start, end] of [
      ["2027-03-14", "02:30 AM", "04:00 AM", "02:30:00", "04:00:00"],
      ["2027-03-14", "11:30 AM", "12:30 PM", "11:30:00", "12:30:00"],
      ["2027-11-07", "01:30 AM", "03:00 AM", "01:30:00", "03:00:00"],
      ["2027-11-07", "07:00 PM", "08:30 PM", "19:00:00", "20:30:00"],
    ] as const) {
      const sessions = parse(rinks, { classes: [entry(date, from, to)] });
      const startsAt = instant(date, start);
      const endsAt = instant(date, end);
      if (startsAt === null || endsAt === null) expect(sessions).toEqual([]);
      else expect(sessions).toMatchObject([{ startsAt, endsAt }]);
    }
  });

  it("reads the same wall time in the pack's zone, not the machine's", () => {
    const eastern = { ...pack, timeZone: "America/Toronto" };
    const [session] = perfectmind.parse(
      rinks,
      json({ classes: [entry("2027-03-20", "09:00 AM", "10:00 AM")] }),
      eastern,
      ["stick-puck"],
    );
    expect(session?.startsAt).toBe(
      Temporal.PlainDateTime.from("2027-03-20T09:00:00")
        .toZonedDateTime("America/Toronto")
        .toInstant().epochMilliseconds / 1000,
    );
  });
});

describe("bot line", () => {
  let undo = () => {};
  afterEach(() => undo());

  it("names PerfectMind because a pack uses it, and says what it asks", () => {
    undo = registerForTests({
      packs: [{ ...contract.pack, id: "test-perfectmind" }],
      adapters: [],
    });
    const lines = botLines();
    expect(lines.rinkSites).toContain("PerfectMind");
    expect(lines.rinkHourly).toContain(
      "PerfectMind, which it asks every 6 hours in Vancouver and every hour in Seattle for the spots left in each session",
    );
    expect(lines.rinkWaits).toContain(
      "After an error from PerfectMind it waits at least an hour before asking for that schedule again.",
    );
  });

  it("does not name an adapter that no pack uses", () => {
    const unused = {
      ...ADAPTERS.perfectmind,
      id: "test-unused",
      name: "Unused Booking",
    } as unknown as AnyAdapter;
    undo = registerForTests({ packs: [], adapters: [unused] });
    const lines = botLines();
    expect(lines.rinkSites).not.toContain("Unused Booking");
    expect(lines.rinkHourly).not.toContain("Unused Booking");
    expect(lines.rinkWaits).not.toContain("Unused Booking");
    expect(lines.rinkSites).toContain("PerfectMind");
  });
});
