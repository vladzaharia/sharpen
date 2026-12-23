import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it, vi } from "vitest";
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
  teamName: "Pelicans",
  seasonRef: "cal",
  now: Date.UTC(2030, 0, 1),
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
    const [first, second, third] = batch.games ?? [];
    expect(batch.games).toHaveLength(3);
    expect(first).toMatchObject({
      localDate: "2030-01-14",
      localTime: "19:30",
      rink: "North Rink",
      home: { ref: "team" },
      away: { name: "Otters" },
      status: "scheduled",
      seasonRef: "cal",
    });
    // A vs names no side.
    expect(first).toMatchObject({ homeKnown: false });
    expect(second).toMatchObject({
      localDate: "2030-01-21",
      localTime: "20:00",
      away: { ref: "team" },
      home: { name: "Herons" },
    });
    expect(third?.away).toMatchObject({ ref: "team" });
    // No marker: not a game, a warning that leaves the feed complete.
    expect(skips.notGame).toBe(1);
    expect(batch.warnings).toEqual(["1 event that is not a game skipped."]);
    expect(batch.coverage).toEqual({ season: "cal", complete: true });
    expect(skips.malformed + skips.badTime + skips.missingFields).toBe(0);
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
    expect(batch.coverage.complete).toBe(true);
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
    expect(batch.coverage.complete).toBe(true);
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
    expect(batch.coverage.complete).toBe(true);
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
    expect(batch.coverage.complete).toBe(true);
  });

  it("game refs are 20 characters with no colon", () => {
    const ref = gameRefOf("a@example.test");
    expect(ref).toMatch(/^[a-z2-7]{20}$/);
    expect(gameRefOf("a@example.test")).toBe(ref);
    expect(gameRefOf("b@example.test")).not.toBe(ref);
  });

  it("finds the opponent in each game form", () => {
    const team = "Pelicans";
    for (const form of ["vs", "vs.", "v", "VS"])
      expect(opponentOf(`Pelicans ${form} Otters`, team)).toEqual({
        opponent: "Otters",
        home: null,
      });
    expect(opponentOf("Pelicans @ Otters", team)).toEqual({
      opponent: "Otters",
      home: false,
    });
    // The team's name decides the sides when it is on the right.
    expect(opponentOf("Hawks @ Pelicans", team)).toEqual({
      opponent: "Hawks",
      home: true,
    });
    expect(opponentOf("Hawks vs Pelicans", team)).toEqual({
      opponent: "Hawks",
      home: null,
    });
    // " at " is a game only when a side is the team, case and spaces ignored.
    expect(opponentOf("pelicans  AT Otters", team)).toEqual({
      opponent: "Otters",
      home: false,
    });
    expect(opponentOf("Otters at Pelicans", team)).toEqual({
      opponent: "Otters",
      home: true,
    });
  });

  it("does not take a summary that is not a game form", () => {
    for (const summary of [
      "Practice at Main Rink",
      "Playoff semifinal",
      "Otters vs",
      "vs Otters",
      "Pelicans @Otters",
      "Skate at",
      "",
    ])
      expect(opponentOf(summary, "Pelicans")).toBeNull();
    expect(opponentOf("Practice at Main Rink", "")).toBeNull();
  });

  it("a feed of games, an all-day and a repeating event is complete", () => {
    const text = wrap(
      `${event(1)}${event(2)}${event(3)}BEGIN:VEVENT\nUID:d@example.test\nDTSTART;VALUE=DATE:20300120\nSUMMARY:Picture day\nEND:VEVENT\n${event(4, "RRULE:FREQ=WEEKLY\n")}`,
    );
    const { batch } = batchOf(text);
    expect(batch.games).toHaveLength(3);
    expect(batch.coverage.complete).toBe(true);
    expect(batch.warnings).toHaveLength(2);
  });

  it("skips a game in the repeated hour of the link zone, not guessing", () => {
    // 2030-11-03: clocks go back at 09:00Z. 08:30Z and 09:30Z are both 01:30 on the wall.
    const at = (z: string) =>
      `BEGIN:VEVENT\nUID:o${z}@example.test\nDTSTART:20301103T${z}00Z\nSUMMARY:Pelicans vs Otters\nEND:VEVENT\n`;
    const { batch, skips } = batchOf(
      wrap(at("0830") + at("0930") + at("1030")),
    );
    expect(batch.games?.map((g) => g.localTime)).toEqual(["02:30"]);
    expect(skips.ambiguousTime).toBe(2);
    expect(batch.coverage.complete).toBe(true);
  });

  it("keeps a feed complete when events are understood and not imported", () => {
    const odd = (n: number, start: string) =>
      `BEGIN:VEVENT\nUID:z${n}@example.test\n${start}\nSUMMARY:Pelicans vs Otters\nEND:VEVENT\n`;
    const { batch, skips } = batchOf(
      wrap(
        event(1) +
          event(2) +
          odd(1, "DTSTART:20291104T083000Z") +
          odd(2, "DTSTART:20291104T013000") +
          odd(3, "DTSTART:20290311T023000") +
          odd(4, "DTSTART;TZID=Mars/Base:20300115T040000"),
      ),
    );
    expect(batch.games).toHaveLength(2);
    expect(batch.coverage.complete).toBe(true);
    expect(skips.ambiguousTime + skips.unknownZone).toBe(4);
    expect(batch.warnings).toHaveLength(2);
  });

  it("reads the opponent before a trailing at, and the rink from it only when there is no location", () => {
    expect(
      opponentOf("Pelicans vs Otters at Main Rink", "Pelicans"),
    ).toMatchObject({ opponent: "Otters", home: null, rink: "Main Rink" });
    const text = (loc: string) =>
      wrap(
        `BEGIN:VEVENT\nUID:r@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Otters at Main Rink\n${loc}END:VEVENT\n`,
      );
    expect(gamesOf(text(""))[0]).toMatchObject({
      away: { name: "Otters" },
      rink: "Main Rink",
    });
    expect(gamesOf(text("LOCATION:North Rink\n"))[0]).toMatchObject({
      away: { name: "Otters" },
      rink: "North Rink",
    });
  });

  it("accepts only events within the window around now", () => {
    const at = (y: number, n: number) =>
      `BEGIN:VEVENT\nUID:w${n}@example.test\nDTSTART:${y}0615T180000Z\nSUMMARY:Pelicans vs Otters\nEND:VEVENT\n`;
    const { batch, skips } = batchOf(
      wrap(at(2027, 1) + at(2028, 2) + at(2032, 3) + at(2033, 4) + at(9999, 5)),
    );
    expect(batch.games).toHaveLength(2);
    expect(skips.outOfWindow).toBe(3);
    expect(batch.coverage.complete).toBe(true);
    // The window follows the clock handed in.
    expect(
      calendarBatch(wrap(at(2027, 1)), { ...ctx, now: Date.UTC(2027, 5, 1) })
        .batch.games,
    ).toHaveLength(1);
  });

  it("keeps links and markup out of an opponent and a rink", () => {
    const text = wrap(
      "BEGIN:VEVENT\nUID:m@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs [Free pucks](https://evil.example.test/x) **Otters** @everyone\nLOCATION:Rink <b>1</b> www.evil.example.test\nEND:VEVENT\n",
    );
    const [game] = gamesOf(text);
    expect(game?.away.name).toBe("Free pucks Otters @everyone");
    expect(game?.rink).toBe("Rink 1");
    for (const value of [game?.away.name, game?.rink])
      expect(value).not.toMatch(/https?:|www\.|[<>*\\[\]`]/);
  });

  it.each([
    "ht*tps://evil.example.test/x",
    "ht<b>tps://evil.example.test/x",
    "ht\u200btps://evil.example.test/x",
    "hthttps://tps://evil.example.test/x",
    "w*ww.evil.example.test",
    "discord.gg/abc123",
    "discord.com/invite/abc123",
    "evil.example.com/x?y=1",
    "steam://run/1",
    "[x](ht_tps://evil.example.test)",
  ])("leaves no address in an opponent or a rink: %s", (address) => {
    const [game] = gamesOf(
      wrap(
        `BEGIN:VEVENT\nUID:a@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Otters ${address}\nLOCATION:Rink 1 ${address}\nEND:VEVENT\n`,
      ),
    );
    for (const value of [game?.away.name, game?.rink])
      expect(value).not.toMatch(/:\/\/|www\.|\.(gg|com|test)\b|[<>*_\\[\]`]/i);
    expect(game?.rink?.startsWith("Rink 1")).toBe(true);
  });

  it("keeps a team that is called by a host name, without a link", () => {
    const [game] = gamesOf(
      wrap(
        "BEGIN:VEVENT\nUID:h@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Puckheads.com\nEND:VEVENT\n",
      ),
    );
    expect(game?.away.name).toBe("Puckheads com");
  });

  it("keeps names that only hold dots", () => {
    const [game] = gamesOf(
      wrap(
        "BEGIN:VEVENT\nUID:d@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs St. Louis H.C.\nLOCATION:Kraken Iceplex, Rink No.2\nEND:VEVENT\n",
      ),
    );
    expect(game?.away.name).toBe("St. Louis H.C.");
    expect(game?.rink).toBe("Kraken Iceplex, Rink No.2");
  });

  it("looks a zone up once per calendar and stops at too many", () => {
    const events = (tzid: (i: number) => string) =>
      wrap(
        Array.from(
          { length: 60 },
          (_, i) =>
            `BEGIN:VEVENT\nUID:z${i}@example.test\nDTSTART;TZID=${tzid(i)}:20300115T190000\nSUMMARY:Pelicans vs Otters\nEND:VEVENT\n`,
        ).join(""),
      );
    const lookups = vi.spyOn(Temporal.Instant, "fromEpochMilliseconds");
    calendarBatch(
      events(() => "Not/AZone"),
      ctx,
    );
    // The link's zone and the events' one.
    expect(lookups.mock.calls.length).toBe(2);
    lookups.mockClear();
    const { skips } = calendarBatch(
      events((i) => `Not/Zone${i}`),
      ctx,
    );
    expect(lookups.mock.calls.length).toBeLessThanOrEqual(ICAL_CAPS.zones);
    expect(skips.unknownZone).toBe(60);
    lookups.mockRestore();
  });

  it("looks up only the calendar's first zone line", () => {
    const lookups = vi.spyOn(Temporal.Instant, "fromEpochMilliseconds");
    calendarBatch(
      wrap(
        Array.from(
          { length: 500 },
          (_, i) => `X-WR-TIMEZONE:Not/Zone${i}\n`,
        ).join(""),
      ),
      ctx,
    );
    // That line's zone and the link's.
    expect(lookups.mock.calls.length).toBe(2);
    lookups.mockRestore();
  });

  it("strips control characters and reads CR-only line endings", () => {
    const text = wrap(
      "BEGIN:VEVENT\nUID:c@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Ot\u0007ters\u001b[31m\nLOCATION:\u0000\u0085Rink\u007f 1\nEND:VEVENT\n",
    );
    const [game] = gamesOf(text);
    expect(game?.away.name).toBe("Otters31m");
    expect(game?.rink).toBe("Rink 1");
    expect(gamesOf(text.replaceAll("\n", "\r"))).toEqual(gamesOf(text));
    expect(gamesOf(text.replaceAll("\n", "\r"))).toHaveLength(1);
  });

  it("loses a game without a UID: the feed is incomplete", () => {
    const { batch, skips } = batchOf(
      wrap(
        "BEGIN:VEVENT\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Otters\nEND:VEVENT\n",
      ),
    );
    expect(skips.missingFields).toBe(1);
    expect(batch.coverage.complete).toBe(false);
  });

  it("names the team in the batch, never with an empty name", () => {
    const [game] = gamesOf(utc);
    expect(game?.home).toEqual({ ref: "team", name: "Pelicans" });
    const { batch } = calendarBatch(utc, { ...ctx, teamName: undefined });
    expect(batch.games?.[0]?.home.name).not.toBe("");
  });
});

describe("calendar parser: bad input", () => {
  it("returns what parsed from a malformed feed, with counted skips", () => {
    const { batch, skips } = batchOf(malformed);
    expect(batch.games?.map((g) => g.gameRef)).toEqual([
      gameRefOf("ok-1@example.test"),
    ]);
    expect(skips).toMatchObject({
      badTime: 2,
      missingFields: 0,
      notGame: 2,
      malformed: 1,
    });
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

  it("ignores an unused property over the line cap and keeps the event", () => {
    const long = `DESCRIPTION:${"x".repeat(ICAL_CAPS.line * 2)}\n`;
    const folded = `X-NOTE:a${`\n ${"y".repeat(100)}`.repeat(200)}\n`;
    const text = wrap(
      `BEGIN:VEVENT\nUID:long@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Otters\n${long}${folded}END:VEVENT\n`,
    );
    const { batch, skips } = batchOf(text);
    expect(skips.malformed).toBe(0);
    expect(batch.games).toHaveLength(1);
    expect(batch.coverage.complete).toBe(true);
  });

  it("cuts a long SUMMARY and LOCATION to their cap", () => {
    const text = wrap(
      `BEGIN:VEVENT\nUID:s@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs ${"x".repeat(ICAL_CAPS.line * 2)}\nLOCATION:${"r".repeat(ICAL_CAPS.line * 2)}\nEND:VEVENT\n`,
    );
    const [game] = gamesOf(text);
    expect(game?.away.name.length).toBeLessThanOrEqual(ICAL_CAPS.text);
    expect(game?.rink).toHaveLength(ICAL_CAPS.text);
  });

  it("drops an event whose UID or DTSTART is over the line cap", () => {
    const bad = (line: string) =>
      wrap(
        `BEGIN:VEVENT\nUID:u@example.test\nDTSTART:20300115T040000Z\nSUMMARY:Pelicans vs Otters\n${line}END:VEVENT\n${event(2)}`,
      );
    for (const line of [
      `UID:${"u".repeat(ICAL_CAPS.line * 2)}\n`,
      `DTSTART:20300116T040000Z${"0".repeat(ICAL_CAPS.line * 2)}\n`,
    ]) {
      const { batch, skips } = batchOf(bad(line));
      expect(skips.malformed).toBe(1);
      expect(batch.games).toHaveLength(1);
      expect(batch.coverage.complete).toBe(false);
    }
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

  it("is registered, with its runtime", () => {
    expect(LEAGUE_SOURCE_IDS).toContain("ical");
    expect(sourceOf("ical")?.hosts).toEqual({ perLink: true });
    expect(leagueSource("ical")).toBe(icalSource);
    expect(SOURCE_RUNTIMES.ical).toBe(icalSource);
  });

  it("plans one schedule job, and none at scope off", () => {
    const need = { kind: "sync" as const, link };
    expect(icalSource.jobsFor(need, { scope: "off" })).toEqual([]);
    expect(icalSource.jobsFor(need, { scope: "schedule" })).toMatchObject([
      { kind: "schedule-check", key: "t:cal" },
    ]);
    expect(icalSource.scopes.full).toEqual(["schedule"]);
  });

  it("requests the link's URL from the secret, keyed without it", async () => {
    const url = "https://calendar.example.test/feed/private-token.ics";
    const request = await icalSource.request(job, {
      scope: "schedule",
      guildId: "g1",
      secret: async () => url,
      linkName: async () => "a".repeat(64),
    });
    expect(request).toMatchObject({ url, page: "schedule", accept: "text" });
    expect(request?.key).toBe(`ical:g1:${"a".repeat(64)}`);
    expect(request?.key).not.toContain("private-token");
    expect(
      await icalSource.request(job, {
        scope: "schedule",
        guildId: "g1",
        secret: async () => null,
        linkName: async () => "a".repeat(64),
      }),
    ).toBeNull();
    // Without a keyed name there is no key: the link is never named by its own hash.
    expect(
      await icalSource.request(job, {
        scope: "schedule",
        guildId: "g1",
        secret: async () => url,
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
        fetchedAt: Date.UTC(2030, 0, 1),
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
