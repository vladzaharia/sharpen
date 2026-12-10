import { Temporal } from "@js-temporal/polyfill";
import { expect, it } from "vitest";
import { ubc } from "../src/stick-puck/adapters/ubc";
import type { Rink } from "../src/stick-puck/types";
import contract from "./fixtures/stick-puck/ubc/contract";
import { ubcEvents } from "./stick-puck-fixtures";

const pack = { ...contract.pack, timeZone: "America/Vancouver" };
const rinks: Rink[] = pack.rinks;
const parse = (events: unknown[], kinds: ("stick-puck" | "drop-in")[]) =>
  ubc.parse(rinks, JSON.stringify(events), pack, kinds);

it("plans one final-URL request for every rink and kind", () => {
  const [request, ...rest] = ubc.plan(rinks, {
    from: "2026-12-14",
    to: "2026-12-27",
  });
  expect(rest).toEqual([]);
  const url = new URL(request?.url ?? "");
  expect(url.origin + url.pathname).toBe("https://recreation.ubc.ca/pm-feed/");
  expect(url.searchParams.get("start")).toBe("2026-12-14");
  expect(url.searchParams.get("end")).toBe("2026-12-28");
  expect(request?.kinds).toEqual(["stick-puck", "drop-in"]);
});

it("reads Stick and Puck with spots left and its sheet", () => {
  const sessions = parse(ubcEvents(), ["stick-puck"]);
  expect(sessions).toHaveLength(4);
  const busy = sessions.find((s) => s.ref === "00270372-20261210-1215");
  expect(busy).toMatchObject({
    kind: "stick-puck",
    surface: "Father Bauer Arena",
    spots: { left: 5, capacity: 26 },
  });
  expect(busy?.goalies).toBeUndefined();
  expect(busy?.endsAt).toBe((busy?.startsAt ?? 0) + 75 * 60);
  expect(busy?.startsAt).toBe(Date.parse("2026-12-10T19:15:00Z") / 1000);
});

it("reads the drop-ins, family hockey included, and no skating", () => {
  const sessions = parse(ubcEvents(), ["drop-in"]);
  expect(sessions.map((s) => s.ref).sort()).toEqual([
    "00270365-20261215-1800",
    "00276506-20261211-1915",
    "00281096-20261214-1630",
    "00284776-20261212-2030",
  ]);
  const events = [
    ...ubcEvents(),
    { ...ubcEvents()[0], eventId: "1", title: "Public Skating | RESERVE" },
  ];
  expect(parse(events, ["drop-in"])).toHaveLength(4);
});

it("leaves out other places and keeps no spots when counts are not numbers", () => {
  const [event] = ubcEvents();
  const other = { ...event, eventId: "9", location: "Somewhere else" };
  const odd = { ...event, eventId: "8", capacity: "26", spacesBooked: null };
  const sessions = parse([other, odd], ["drop-in"]);
  expect(sessions.map((s) => s.ref)).toEqual(["8-20261215-1800"]);
  expect(sessions[0]?.spots).toBeUndefined();
});

it("rejects configs with an unknown key", () => {
  expect(ubc.isConfig({ adapter: "ubc", location: "x" })).toBe(true);
  expect(ubc.isConfig({ adapter: "ubc", location: "x", extra: 1 })).toBe(false);
  expect(ubc.isConfig({ adapter: "ubc", location: "" })).toBe(false);
  expect(ubc.hostsOf({ adapter: "ubc", location: "x" })).toEqual([
    "recreation.ubc.ca",
  ]);
});

it("gives two occurrences of one event id their own stable refs", () => {
  const [event] = ubcEvents();
  const next = {
    ...event,
    start: "2026-12-22 18:00:00",
    end: "2026-12-22 19:15:00",
  };
  const refs = parse([event, next], ["drop-in"]).map((s) => s.ref);
  expect(refs).toEqual(["00270365-20261215-1800", "00270365-20261222-1800"]);
  expect(parse([next, event], ["drop-in"]).map((s) => s.ref)).toEqual(
    [...refs].reverse(),
  );
});

it("reads a March and a November 2027 event in Vancouver at the zone's own instant", () => {
  const [event] = ubcEvents();
  for (const date of ["2027-03-14", "2027-11-07"]) {
    const [session] = parse(
      [{ ...event, start: `${date} 12:45:00`, end: `${date} 14:00:00` }],
      ["drop-in"],
    );
    const expected = Temporal.PlainDateTime.from(`${date}T12:45:00`)
      .toZonedDateTime("America/Vancouver")
      .toInstant().epochMilliseconds;
    expect(session?.startsAt).toBe(expected / 1000);
  }
});
