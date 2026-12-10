import { describe, expect, it } from "vitest";
import { leagueSource } from "../src/team/league/source";
import { LEAGUE_SOURCE_IDS, sourceOf } from "../src/team/league/sources";
import { icalSource } from "../src/team/league/sources/ical";
import {
  calendarBatch,
  gameRefOf,
  ICAL_CAPS,
  opponentOf,
  parseCalendar,
} from "../src/team/league/sources/ical/parse";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import allDay from "./fixtures/ical/allday.ics?raw";
import cancelled from "./fixtures/ical/cancelled.ics?raw";
import dst from "./fixtures/ical/dst.ics?raw";
import floating from "./fixtures/ical/floating.ics?raw";
import folded from "./fixtures/ical/folded.ics?raw";
import malformed from "./fixtures/ical/malformed.ics?raw";
import moved from "./fixtures/ical/moved.ics?raw";
import notCalendar from "./fixtures/ical/not-a-calendar.html?raw";
import recurring from "./fixtures/ical/recurring.ics?raw";
import tzid from "./fixtures/ical/tzid.ics?raw";
import utc from "./fixtures/ical/utc.ics?raw";

const ctx = {
  zone: "America/Los_Angeles",
  leagueTeamRef: "team",
  seasonRef: "cal",
};
const batchOf = (text: string) => calendarBatch(text, ctx);
const gamesOf = (text: string) => batchOf(text).batch.games ?? [];
const event = (n: number, extra = "") =>
  `BEGIN:VEVENT\nUID:e${n}@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Otters ${n}\n${extra}END:VEVENT\n`;
const wrap = (body: string) =>
  `BEGIN:VCALENDAR\nVERSION:2.0\n${body}END:VCALENDAR\n`;

describe("calendar parser: time forms", () => {
  it("reads UTC times in the link zone, with side and rink", () => {
    const { batch, skips } = batchOf(utc);
    const [first, second, third, fourth] = batch.games ?? [];
    expect(batch.games).toHaveLength(4);
    expect(first).toMatchObject({
      localDate: "2030-01-14",
      localTime: "19:30",
      rink: "North Rink",
      home: { ref: "team" },
      away: { name: "Otters" },
      status: "scheduled",
      seasonRef: "cal",
    });
    expect(first).not.toHaveProperty("homeKnown");
    expect(second).toMatchObject({
      localDate: "2030-01-21",
      localTime: "20:00",
      away: { ref: "team" },
      home: { name: "Herons" },
    });
    expect(third?.away).toMatchObject({ ref: "team" });
    // No marker: the whole summary is the opponent and the side is unknown.
    expect(fourth).toMatchObject({
      home: { ref: "team" },
      away: { name: "Playoff semifinal" },
      homeKnown: false,
    });
    expect(batch.coverage).toEqual({ season: "cal", complete: true });
    expect(Object.values(skips).every((n) => n === 0)).toBe(true);
  });

  it("reads TZID times in their zone and skips unknown zones", () => {
    const { batch, skips, zone } = batchOf(tzid);
    expect(batch.games).toHaveLength(1);
    // 22:30 in New York is 19:30 in Los Angeles.
    expect(batch.games?.[0]).toMatchObject({
      localDate: "2030-01-18",
      localTime: "19:30",
    });
    expect(skips.unknownZone).toBe(2);
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toContain("2 events in an unknown zone skipped.");
    // The calendar's own zone is reported, not applied.
    expect(zone).toBe("America/Denver");
  });

  it("reads a floating time in the link zone", () => {
    expect(gamesOf(floating)[0]).toMatchObject({
      localDate: "2030-01-16",
      localTime: "19:30",
    });
    const denver = calendarBatch(floating, { ...ctx, zone: "America/Denver" });
    expect(denver.batch.games?.[0]?.localTime).toBe("19:30");
  });

  it("skips all-day events and counts them", () => {
    const { batch, skips } = batchOf(allDay);
    expect(batch.games).toHaveLength(1);
    expect(skips.allDay).toBe(1);
    expect(batch.coverage.complete).toBe(false);
  });

  it("rejects a gap and an overlap per event, keeping the rest", () => {
    const { batch, skips } = batchOf(dst);
    // The gap and overlap in a TZID zone, and the gap as a floating time.
    expect(skips.ambiguousTime).toBe(3);
    expect(batch.games).toHaveLength(1);
    expect(batch.games?.[0]).toMatchObject({
      localDate: "2030-03-10",
      localTime: "03:30",
    });
    expect(batch.coverage.complete).toBe(false);
  });
});

describe("calendar parser: events", () => {
  it("marks a cancelled event", () => {
    const games = gamesOf(cancelled);
    expect(games.map((g) => g.status)).toEqual(["cancelled", "scheduled"]);
  });

  it("keeps the highest SEQUENCE of a moved game, under one game ref", () => {
    const { batch, skips } = batchOf(moved);
    expect(batch.games).toHaveLength(1);
    expect(batch.games?.[0]).toMatchObject({
      localDate: "2030-02-02",
      localTime: "20:00",
      gameRef: gameRefOf("mv-1@example.test"),
    });
    expect(skips.superseded).toBe(2);
    // An older revision is not a loss.
    expect(batch.coverage.complete).toBe(true);
  });

  it("unfolds long lines and unescapes text, in CRLF", () => {
    const [game] = gamesOf(folded);
    expect(game?.away.name).toBe(
      "The Very Long Named Association Of Visiting Curling And Hockey Players",
    );
    expect(game?.rink).toBe("Harbor Arena, Rink 2; north door back lot");
  });

  it("reads CRLF and LF alike", () => {
    expect(gamesOf(utc.replaceAll("\n", "\r\n"))).toEqual(gamesOf(utc));
  });

  it("does not expand recurring events: it skips and counts them", () => {
    const { batch, skips } = batchOf(recurring);
    expect(skips.recurring).toBe(2);
    expect(batch.games).toHaveLength(1);
    expect(batch.games?.[0]?.gameRef).toBe(gameRefOf("rr-2@example.test"));
    expect(batch.warnings).toContain("2 repeating events skipped.");
    expect(batch.coverage.complete).toBe(false);
  });

  it("game refs are 20 characters with no colon", () => {
    const ref = gameRefOf("a@example.test");
    expect(ref).toMatch(/^[a-z2-7]{20}$/);
    expect(gameRefOf("a@example.test")).toBe(ref);
    expect(gameRefOf("b@example.test")).not.toBe(ref);
  });

  it("finds the opponent by vs, @ and at", () => {
    expect(opponentOf("Pelicans vs. Otters")).toEqual({
      opponent: "Otters",
      home: true,
    });
    expect(opponentOf("Pelicans @Otters")).toEqual({
      opponent: "Otters",
      home: false,
    });
    expect(opponentOf("Pelicans AT Otters")).toEqual({
      opponent: "Otters",
      home: false,
    });
    expect(opponentOf("Otters vs")).toEqual({
      opponent: "Otters vs",
      home: null,
    });
  });
});

describe("calendar parser: bad input", () => {
  it("returns what parsed from a malformed feed, with counted skips", () => {
    const { batch, skips } = batchOf(malformed);
    expect(batch.games?.map((g) => g.gameRef)).toEqual([
      gameRefOf("ok-1@example.test"),
    ]);
    expect(skips).toMatchObject({ badTime: 2, missingFields: 2, malformed: 1 });
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toContain("The calendar ends early.");
  });

  it("refuses a response that is not a calendar", () => {
    const { batch } = batchOf(notCalendar);
    expect(batch.games).toBeUndefined();
    expect(batch.coverage.complete).toBe(false);
    expect(batch.warnings).toEqual(["The link is not a calendar."]);
    expect(parseCalendar(notCalendar).refused).toBe("not a calendar");
  });

  it("never throws on empty or odd input", () => {
    for (const input of [
      "",
      "   ",
      "\n\n",
      undefined,
      null,
      42,
      "BEGIN:VCALENDAR",
      "BEGIN:VCALENDAR\nBEGIN:VEVENT\n",
      "\u0000\u0001:::;;;===",
      wrap('BEGIN:VEVENT\nDTSTART;TZID=":":2030\nEND:VEVENT\n'),
      wrap(`BEGIN:VEVENT\nUID:x\nDTSTART:${"9".repeat(40)}\nEND:VEVENT\n`),
      wrap("END:VEVENT\nEND:VEVENT\nBEGIN:VEVENT\nBEGIN:VEVENT\n"),
    ])
      expect(() => calendarBatch(input, ctx)).not.toThrow();
    expect(calendarBatch(undefined, ctx).batch.coverage.complete).toBe(false);
  });

  it("an unknown link zone falls back to the default", () => {
    const { batch } = calendarBatch(utc, { ...ctx, zone: "Not/AZone" });
    expect(batch.games?.[0]?.localTime).toBe("19:30");
  });
});

describe("calendar parser: caps", () => {
  it("reads nothing from a feed over the character cap", () => {
    const text = wrap(`X-JUNK:${"a".repeat(ICAL_CAPS.chars)}\n`);
    const { batch } = batchOf(text);
    expect(parseCalendar(text)).toMatchObject({
      calendar: false,
      refused: "too large",
      events: [],
    });
    expect(batch.warnings).toEqual(["The calendar is too large."]);
  });

  it("keeps the event cap and counts the rest", () => {
    const body = Array.from({ length: ICAL_CAPS.events + 25 }, (_, i) =>
      event(i),
    ).join("");
    const text = wrap(body);
    expect(text.length).toBeLessThan(ICAL_CAPS.chars);
    const { batch, skips } = batchOf(text);
    expect(batch.games).toHaveLength(ICAL_CAPS.events);
    expect(skips.overCap).toBe(25);
    expect(batch.coverage.complete).toBe(false);
  });

  it("drops an event with a line over the line cap", () => {
    const long = `SUMMARY:${"x".repeat(ICAL_CAPS.line * 2)}\n`;
    const text = wrap(
      `BEGIN:VEVENT\nUID:long@example.test\nDTSTART:20300115T040000Z\n${long}END:VEVENT\n${event(1)}`,
    );
    const { batch, skips } = batchOf(text);
    expect(skips.malformed).toBe(1);
    expect(batch.games).toHaveLength(1);
  });

  it("drops an event whose folded line grows past the cap", () => {
    const fold = `\n ${"y".repeat(100)}`.repeat(200);
    const text = wrap(
      `BEGIN:VEVENT\nUID:fold@example.test\nDTSTART:20300115T040000Z\nSUMMARY:a${fold}\nEND:VEVENT\n${event(2)}`,
    );
    const { batch, skips } = batchOf(text);
    expect(skips.malformed).toBe(1);
    expect(batch.games).toHaveLength(1);
  });

  it("reads hostile shapes within the caps", () => {
    // Many folds, many nested levels, long parameter runs, and a quote that never closes.
    const shapes = [
      wrap(`BEGIN:VEVENT\nSUMMARY:a${"\n b".repeat(100_000)}\nEND:VEVENT\n`),
      wrap("BEGIN:X\n".repeat(50_000)),
      wrap(`DTSTART${";A=B".repeat(50_000)}:2030\n`),
      wrap(`DTSTART;TZID="${";:".repeat(50_000)}\n`),
      wrap(`SUMMARY:${"\\".repeat(100_000)}\n`),
      `BEGIN:VCALENDAR\n${"\r".repeat(100_000)}\n`,
    ];
    for (const text of shapes) {
      expect(text.length).toBeLessThanOrEqual(ICAL_CAPS.chars);
      expect(() => calendarBatch(text, ctx)).not.toThrow();
    }
  });
});

describe("calendar source", () => {
  const job = {
    id: "schedule-check:t:cal",
    kind: "schedule-check",
    payload: {
      provider: "ical",
      leagueRef: "cal-abc",
      seasonRef: "cal",
      leagueTeamRef: "team",
    },
  };
  const link = {
    teamId: "t",
    provider: "ical",
    leagueRef: "cal-abc",
    seasonRef: "cal",
    leagueTeamRef: "team",
  };

  it("is not registered or selectable", () => {
    expect(LEAGUE_SOURCE_IDS).not.toContain("ical");
    expect(sourceOf("ical")).toBeUndefined();
    expect(leagueSource("ical")).toBeUndefined();
    expect(Object.keys(SOURCE_RUNTIMES)).not.toContain("ical");
  });

  it("plans one schedule job, and none at scope off", () => {
    const need = { kind: "sync" as const, link };
    expect(icalSource.jobsFor(need, { scope: "off" })).toEqual([]);
    expect(icalSource.jobsFor(need, { scope: "schedule" })).toMatchObject([
      { kind: "schedule-check", key: "t:cal" },
    ]);
    expect(icalSource.scopes.full).toBeUndefined();
  });

  it("requests the link's URL from the secret, keyed without it", async () => {
    const url = "https://calendar.example.test/feed/private-token.ics";
    const request = await icalSource.request(job, {
      scope: "schedule",
      guildId: "g1",
      secret: async () => url,
    });
    expect(request).toMatchObject({ url, page: "schedule", accept: "text" });
    expect(request?.key).toMatch(/^ical:g1:[0-9a-f]{64}$/);
    expect(request?.key).not.toContain("private-token");
    expect(
      await icalSource.request(job, {
        scope: "schedule",
        guildId: "g1",
        secret: async () => null,
      }),
    ).toBeNull();
  });

  it("parses a response and reports the calendar's zone", () => {
    const result = icalSource.parse(
      job,
      {
        key: "k",
        status: 200,
        body: tzid,
        fetchedAt: 0,
        fromCache: false,
      },
      {
        link: { ...link, zone: "America/Los_Angeles" },
        stage: { get: () => undefined },
      },
    );
    expect(result.batch?.games).toHaveLength(1);
    expect(result.link).toEqual({ zone: "America/Denver" });
  });
});
