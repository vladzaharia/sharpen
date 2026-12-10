import { Temporal } from "@js-temporal/polyfill";
import { expect, it } from "vitest";
import { showpass } from "../src/stick-puck/adapters/showpass";
import contract from "./fixtures/stick-puck/showpass/contract";
import { showpassDoc } from "./stick-puck-fixtures";

const pack = { ...contract.pack, timeZone: "America/Vancouver" };
const { rinks } = pack;
const parse = (body: unknown, kind: "stick-puck" | "drop-in") =>
  showpass.parse(rinks, JSON.stringify(body), pack, [kind]);

it("plans one request for each search text on the one host", () => {
  const requests = showpass.plan(rinks, {
    from: "2026-12-14",
    to: "2026-12-27",
  });
  expect(requests.map((r) => r.kinds)).toEqual([["stick-puck"], ["drop-in"]]);
  for (const request of requests) {
    const url = new URL(request.url);
    expect(url.host).toBe("www.showpass.com");
    expect(url.pathname).toBe("/api/public/events/");
    expect(url.searchParams.get("page_size")).toBe("50");
    expect(url.searchParams.get("ordering")).toBe("starts_on");
  }
  expect(new URL(requests[1]?.url ?? "").searchParams.get("q")).toBe(
    "langley events centre hockey",
  );
});

it("reads drop-ins by their wall clock, with no spots counted", () => {
  const sessions = parse(showpassDoc(), "drop-in");
  expect(sessions).toHaveLength(3);
  const adult = sessions[2];
  expect(adult).toMatchObject({ kind: "drop-in", surface: "Arena 2" });
  expect(adult?.spots).toBeUndefined();
  expect(adult?.goalies).toBeUndefined();
  // The wall clock 12:45 in the zone is the event's own 19:45Z (Vancouver stays on daylight time).
  expect(adult?.startsAt).toBe(Date.parse("2026-12-16T19:45:00Z") / 1000);
  expect(adult?.endsAt).toBe((adult?.startsAt ?? 0) + 6300);
});

it("does not read inventory as spots left, and reports the system as not counting spots", () => {
  expect(showpass.reportsSpots).toBe(false);
  expect(showpass.botLine).toBeUndefined();
  for (const session of parse(showpassDoc(), "drop-in"))
    expect(session.spots).toBeUndefined();
});

it("marks a goalie list full only when its ticket type is sold out", () => {
  const [senior] = parse(showpassDoc(), "drop-in");
  expect(senior?.goalies).toEqual({ left: 0, capacity: 2 });
  expect(senior?.spots).toBeUndefined();
  const doc = showpassDoc();
  const [event] = doc.results;
  for (const ticket of event?.ticket_types ?? []) ticket.sold_out = true;
  const [full] = parse(doc, "drop-in");
  expect(full?.spots).toEqual({ left: 0, capacity: 26 });
  const [ticket] = event?.ticket_types ?? [];
  if (ticket) ticket.inventory = null as never;
  expect(parse(doc, "drop-in")[0]?.spots).toBeUndefined();
});

it("keeps only its venue, active events and the kind asked", () => {
  const doc = showpassDoc();
  const [first, second, third] = doc.results;
  const elsewhere = {
    ...first,
    id: 1,
    venue: { ...first?.venue, slug: "elsewhere" },
  };
  const inactive = { ...second, id: 2, status: "sp_event_cancelled" };
  const stick = { ...third, id: 3, name: "All Ages Stick and Puck - Arena 2" };
  const body = { ...doc, results: [elsewhere, inactive, stick, third] };
  expect(parse(body, "drop-in").map((s) => s.ref)).toEqual([String(third?.id)]);
  expect(parse(body, "stick-puck").map((s) => s.ref)).toEqual(["3"]);
});

it("follows next only on its own host", () => {
  const [request] = showpass.plan(rinks, {
    from: "2026-12-14",
    to: "2026-12-27",
  });
  const page = (next: unknown) => JSON.stringify({ results: [], next });
  const same = "https://www.showpass.com/api/public/events/?page=2";
  expect(showpass.next?.(request as never, page(same))?.url).toBe(same);
  expect(showpass.next?.(request as never, page(null))).toBeNull();
  expect(() =>
    showpass.next?.(request as never, page("https://elsewhere.test/?page=2")),
  ).toThrow();
  expect(() => showpass.next?.(request as never, page(undefined))).toThrow();
});

it("rejects configs with an unknown key", () => {
  const config = { adapter: "showpass", venue: "v", q: "hockey" };
  expect(showpass.isConfig(config)).toBe(true);
  expect(showpass.isConfig({ ...config, extra: 1 })).toBe(false);
  expect(showpass.isConfig({ adapter: "showpass", venue: "v" })).toBe(false);
  expect(showpass.hostsOf(config as never)).toEqual(["www.showpass.com"]);
});

it("keeps one session for an event that changes between pages", () => {
  const [first] = showpassDoc().results;
  const before = {
    ...first,
    id: 7,
    name: "Adult (Ages 19+) Drop In Hockey - Arena 2",
  };
  const after = {
    ...before,
    name: "Senior (Ages 60+) Drop In Hockey - Arena 3",
  };
  const page = (results: unknown[], next: unknown) =>
    JSON.stringify({ results, next });
  const merged = showpass.merge?.([
    page([before], "https://www.showpass.com/api/public/events/?page=2"),
    page([after], null),
  ]);
  const sessions = parse(JSON.parse(merged ?? ""), "drop-in");
  expect(sessions.map((s) => s.ref)).toEqual(["7"]);
});

it("never ends a request at its last page while the page still has next", () => {
  const [request] = showpass.plan(rinks, {
    from: "2026-12-14",
    to: "2026-12-27",
  });
  expect(showpass.maxPages).toBe(4);
  let at = request as never;
  for (let page = 1; page <= (showpass.maxPages ?? 0); page++) {
    const link = `https://www.showpass.com/api/public/events/?page=${page + 1}`;
    const following = showpass.next?.(
      at,
      JSON.stringify({ results: [], next: link }),
    );
    expect(following?.url).toBe(link);
    at = following as never;
  }
});

it("reads a March and a November 2027 event in Vancouver at the zone's own instant", () => {
  for (const [date, time] of [
    ["2027-03-14", "12:45:00"],
    ["2027-11-07", "12:45:00"],
  ] as const) {
    const doc = showpassDoc();
    const [event] = doc.results;
    if (event) event.local_starts_on = `${date}T${time}-07:00`;
    const [session] = parse({ ...doc, results: [event] }, "drop-in");
    const expected = Temporal.PlainDateTime.from(`${date}T${time}`)
      .toZonedDateTime("America/Vancouver")
      .toInstant().epochMilliseconds;
    expect(session?.startsAt).toBe(expected / 1000);
  }
});
