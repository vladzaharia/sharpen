import { describe, expect, it, vi } from "vitest";
import { publicRinkPath } from "../src/core/rink-guides";
import { messageSize, webUrl } from "../src/discord-layout";
import type { WeekPicture } from "../src/pictures/spec";
import type { Message } from "../src/protocol";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import type { ArenaWeek } from "../src/stick-puck/arena-week";
import { arenaOptions } from "../src/stick-puck/going";
import { SEATTLE, VANCOUVER } from "../src/stick-puck/packs/index";
import {
  arenaVenues,
  dayLabel,
  dropInSpotsLabel,
  FORM,
  goingWeekId,
  iceMessage,
  spotsLabel,
  weekRange,
  wentWeekId,
} from "../src/stick-puck/render";
import { zonedEpoch } from "../src/stick-puck/time";
import { fnv, type Skating, timesOf } from "../src/stick-puck/times";
import { type Session, sessionKey } from "../src/stick-puck/types";
import { messageViolations } from "./message-rules";
import {
  arenaWeek,
  dropInWeek,
  goerIds,
  krakenDoc,
  saidTimes,
  WEEK_MONDAY,
} from "./stick-puck-fixtures";

const texts = (message: Message): string[] => {
  const out: string[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const part = node as Record<string, unknown>;
    if (part.type === 10) out.push(String(part.content));
    for (const child of (part.components as unknown[]) ?? []) visit(child);
    visit(part.accessory);
  };
  message.components?.forEach(visit);
  return out;
};
const LA = "America/Los_Angeles";
const SP = ["stick-puck"] as const;
const CLOCK = /\b\d{1,2}:\d{2}\b/g;
const json = (value: unknown) => JSON.stringify(value);
const ids = (message: Message) =>
  [...json(message).matchAll(/"custom_id":"([^"]+)"/g)].map((m) => m[1]);
const expectRich = (message: Message) => {
  expect(messageViolations(message)).toEqual([]);
  expect(message.allowed_mentions.parse).toEqual([]);
};
const all = (week: ArenaWeek, skating?: Skating) => iceMessage([week], skating);
const said = (week: ArenaWeek, skating?: Skating) =>
  texts(all(week, skating)).join("\n").replaceAll("\u00a0", " ");
const pictured = (week: ArenaWeek) =>
  all(week).pictures?.[0]?.data as unknown as WeekPicture;
const known = (...names: string[]): Skating => ({
  people: new Map(
    goerIds(names.length).map((id, i) => [
      id,
      { name: names[i] as string, number: String(i + 1) },
    ]),
  ),
});
/** Kraken's week on the Wednesday before its first listed time. */
const kraken = () => {
  const rink = SEATTLE.rinks.find((r) => r.id === "kraken");
  if (!rink) throw new Error("kraken");
  const sessions = daysmart.parse([rink], json(krakenDoc()), SEATTLE, SP);
  return {
    pack: SEATTLE,
    rink,
    kind: "stick-puck",
    monday: "2026-11-30",
    today: "2026-11-30",
    now: 0,
    sessions,
    status: { id: "kraken", fetchedAt: 1, stale: false },
    going: new Map<string, string[]>(),
    goalies: new Map<string, string[]>(),
  } satisfies ArenaWeek;
};

describe("dates", () => {
  it("labels a day and a week", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-10T12:00:00-08:00"));
    try {
      expect(dayLabel("2026-12-14")).toBe("Mon Dec 14");
      expect(dayLabel("2026-12-20")).toBe("Sun Dec 20");
    } finally {
      vi.useRealTimers();
    }
    const today = "2026-12-10";
    expect(weekRange("2026-12-14", today)).toBe("Dec 14 to 20");
    expect(weekRange("2026-12-28", today)).toBe("Dec 28 to Jan 3");
    expect(weekRange("2027-01-04", today)).toBe("Jan 4 to 10, 2027");
    expect(weekRange("2027-01-04", "2027-01-01")).toBe("Jan 4 to 10");
  });
});

describe("one arena's post", () => {
  it("shows the week, says every time and offers one press for all of them", () => {
    const week = kraken();
    const message = all(week);
    expectRich(message);
    const other = arenaWeek("lynnwood", 0);
    const ahead = pictured(other).days.filter(({ parts }) => parts.length);
    expect(ahead.length).toBe(
      new Set(timesOf(other).map(({ date }) => date)).size,
    );
    expect(ahead.map(({ ice }) => ice)).toEqual(
      ahead.map((_, at) => (at ? "open" : "next")),
    );
    expect(json(all(other).pictures)).not.toMatch(CLOCK);
    expect(json(message)).toContain(SEATTLE.rinks[0]?.url as string);
    expect(ids(message)).toEqual([goingWeekId("stick-puck", "2026-11-30")]);
  });

  // Red after a change of how a post looks: write another word into FORM, and
  // the number it asks for here. Without the word the posts that stand keep
  // their old look until a time of theirs starts.
  it("has a word of its own for this look", () => {
    const over = { ...arenaWeek("lynnwood", 2), now: Date.UTC(2027, 0, 1) };
    const looks = [
      SEATTLE.rinks.map(({ id }) => arenaWeek(id, 0)),
      [arenaWeek("lynnwood", 2), arenaWeek("kraken", 0)],
      [dropInWeek("snoking-renton", 1), dropInWeek("kraken", 0)],
      [over],
    ].map((weeks) => iceMessage(weeks, known("Kim", "Pat")));
    expect([FORM, fnv(json(looks))]).toEqual(["days", "fdcc8706"]);
  });

  it("lists every time of every rink, none counted", () => {
    const [pat] = goerIds(1) as [string];
    for (const make of [arenaWeek, dropInWeek])
      for (const { id } of SEATTLE.rinks) {
        const week = make(id, 0);
        const times = timesOf(week);
        if (!times.length) continue;
        const listed = times.map(({ date, clock }) => `${date} ${clock}`);
        for (const goes of [false, true]) {
          if (goes) week.going.set(times[1]?.key ?? "", [pat]);
          const words = said(week);
          // Each once, also the one somebody goes to.
          expect(saidTimes(words, week.today).toSorted()).toEqual(
            listed.toSorted(),
          );
          expect(words).not.toMatch(/\d more/);
        }
      }
  });

  it("names who goes to each of five times, a full one too, and loses none in a long post", () => {
    const skating = known("Kim", "Rae", "Tay", "Lou");
    const ids = goerIds(4);
    const busy = (id: string) => {
      const week = arenaWeek("lynnwood", 0);
      const full = { left: 0, capacity: 20 };
      const sessions = week.sessions.map((one, at) =>
        at === 7 ? { ...one, rinkId: id, spots: full } : { ...one, rinkId: id },
      );
      const made = {
        ...week,
        rink: { ...week.rink, id, name: `Rink ${id}` },
        sessions,
      };
      for (const at of [0, 1, 3, 5, 7])
        made.going.set(timesOf(made)[at]?.key ?? "", ids);
      return made;
    };
    const week = busy("a");
    const listed = timesOf(week).map(({ date, clock }) => `${date} ${clock}`);
    const words = said(week, skating);
    expect(words.match(/Going: Kim, Rae, Tay and Lou/g)).toHaveLength(5);
    expect(words).toContain(", full. Going: Kim, Rae, Tay and Lou");
    expect(saidTimes(words, week.today).toSorted()).toEqual(listed.toSorted());
    const cards = texts(
      iceMessage(
        Array.from({ length: 10 }, (_, at) =>
          busy(`${"long ".repeat(12)}${at}`),
        ),
        skating,
      ),
    ).filter((one) => one.startsWith("**[Rink"));
    expect(cards.length).toBeGreaterThan(0);
    for (const one of cards) {
      expect(saidTimes(one, week.today).toSorted()).toEqual(listed.toSorted());
      expect(one).toMatch(/, full/);
      expect(one).not.toMatch(/Going:\s+and/);
    }
  });

  it("puts days with the same times into one line, and a time on two sheets once", () => {
    const base = arenaWeek("kraken", 0);
    const at = (day: number, time: string, surface = "Rink 1"): Session => {
      const startsAt = zonedEpoch(`2026-12-${14 + day}`, `${time}:00`, LA);
      if (startsAt === null) throw new Error("time");
      const ref = `${day}-${time}-${surface}`;
      return {
        rinkId: "kraken",
        ref,
        kind: "stick-puck",
        startsAt,
        endsAt: startsAt + 3600,
        surface,
      };
    };
    const lines = (sessions: Session[]) =>
      said({ ...base, sessions })
        .split("\n")
        .slice(3);
    const early = ["06:15", "07:30", "11:45", "12:00", "20:15"];
    expect(
      lines([
        ...[1, 2, 3].flatMap((day) => early.map((time) => at(day, time))),
        at(3, "06:15", "Rink 2"),
        at(0, "19:00"),
        at(4, "19:00"),
        at(5, "09:00"),
        at(6, "09:00"),
        at(6, "10:00"),
      ]),
    ).toEqual([
      "**Tonight and Fri** 7:00 PM",
      "**Tomorrow to Thu** 6:15, 7:30 and 11:45 AM, 12:00 and 8:15 PM",
      "**Sat** 9:00 AM",
      "**Sun** 9:00 and 10:00 AM",
    ]);
    expect(lines([0, 2, 5].map((day) => at(day, "06:15")))).toEqual([
      "**Today, Wed and Sat** 6:15 AM",
    ]);
  });

  it("names no sheet where the arena has one", () => {
    for (const id of ["snoking-kirkland", "lynnwood"]) {
      const week = arenaWeek(id, 0);
      expect(said(week)).not.toContain("Kirkland Ice");
      expect(timesOf(week).length).toBeGreaterThan(0);
    }
  });

  it("finds the rink guide of the sheet, and none for an unmapped arena", () => {
    const week = kraken();
    const guides = (surfaces: string[], of: ArenaWeek = week) =>
      [...arenaVenues(of, surfaces).guides].map(([guide, sheet]) =>
        webUrl(publicRinkPath(guide.id, sheet), ""),
      );
    expect(guides(["Rink 2"])).toEqual([
      webUrl(publicRinkPath("iceplex", 2), ""),
    ]);
    expect(guides(["Rink 1", "Rink 2"])).toEqual([
      webUrl(publicRinkPath("iceplex"), ""),
    ]);
    expect(
      guides([], { ...week, rink: { ...week.rink, id: "unmapped" } }),
    ).toEqual([]);
  });

  it("knows both Everett entrances and names the sheet even on one-sheet days", () => {
    const week = arenaWeek("everett", 0);
    const mixed = arenaVenues(week, ["Main Rink", "Community Rink"]);
    expect(mixed.name).toBe("Everett");
    expect([...mixed.guides.keys()].map(({ id }) => id)).toEqual([
      "angel",
      "everett",
    ]);
    week.sessions = week.sessions
      .slice(0, 2)
      .map((s) => ({ ...s, surface: "Community Rink" }));
    expect(said(week)).toContain("Community Rink");
  });

  it("keeps the sheet in Renton's post and picker even on a single-sheet day", () => {
    const week = arenaWeek("snoking-renton", 0);
    const mondayOnly = {
      ...week,
      sessions: week.sessions.filter((s) => s.ref.endsWith("-0-0")),
    };
    expect(said(mondayOnly)).toContain("Large Ice");
    expect(arenaOptions(mondayOnly, 0)[0]?.label).toContain(", Large Ice");
  });

  it("says which rink can't be read and offers only its site", () => {
    for (const status of [
      { id: "everett", fetchedAt: null, stale: false },
      { id: "everett", fetchedAt: 1, stale: true },
    ]) {
      const week = { ...arenaWeek("everett", 0), status };
      const message = all(week);
      expectRich(message);
      expect(said(week)).toContain("Couldn’t be read: Everett Community Ice");
      expect(said(week)).not.toContain("**Mon");
      expect(ids(message)).toEqual([]);
      expect(json(message)).toContain(week.rink.url);
    }
  });

  it("says once that a week has no times, with the dates and no press", () => {
    const week = { ...arenaWeek("olympicview", 0), sessions: [] };
    const message = all(week);
    expectRich(message);
    expect(said(week)).toBe("**No Stick and Puck for Dec 14 to 20**");
    expect(ids(message)).toEqual([]);
  });

  it("strikes a day out once it is over and offers I went from the first time that began", () => {
    const week = arenaWeek("lynnwood", 0);
    const [first, ...rest] = timesOf(week);
    const second = rest.find(({ date }) => date !== first?.date);
    if (!first || !second) throw new Error("fixture");
    expect(ids(all(week))).toEqual([goingWeekId("stick-puck", week.monday)]);
    const later = {
      ...week,
      today: second.date,
      now: second.session.startsAt * 1000 - 1,
    };
    expect(ids(all(later))).toEqual([
      goingWeekId("stick-puck", week.monday),
      wentWeekId("stick-puck", week.monday),
    ]);
    const struck = pictured(later).days.filter(({ ice }) => ice === "over");
    expect(struck.length).toBeGreaterThan(0);
    expect(struck.every(({ parts }) => !parts.length)).toBe(true);
    expect(said(later)).not.toContain(`${first.clock}**`);
  });

  it("is one line when every rink is done, for as long as I went can be said", () => {
    const weeks = ["lynnwood", "kraken"].map((id) => arenaWeek(id, 0));
    const last = Math.max(
      ...weeks.flatMap((week) => week.sessions.map((one) => one.startsAt)),
    );
    const done = (today: string, now: number) =>
      iceMessage(weeks.map((week) => ({ ...week, today, now })));
    const evening = done("2026-12-20", last * 1000 + 1);
    expectRich(evening);
    expect(texts(evening)).toEqual([
      "**All Stick and Puck times are done for the week**",
    ]);
    expect(evening.pictures).toBeUndefined();
    expect(ids(evening)).toEqual([wentWeekId("stick-puck", WEEK_MONDAY)]);
    expect(ids(done("2027-01-10", Date.parse("2027-01-10T20:00:00Z")))).toEqual(
      [],
    );
  });

  it("names who went once for all rinks, without a ping, also when the week is done", () => {
    const [pat, jonesy] = goerIds(2) as [string, string];
    const skating = known("Pat", "Jonesy");
    const weeks = ["lynnwood", "kraken"].map((id) => {
      const week = arenaWeek(id, 0);
      const [first, second] = timesOf(week);
      if (!first || !second) throw new Error("fixture");
      return {
        ...week,
        going: new Map([
          [first.key, id === "lynnwood" ? [pat] : [pat, jonesy]],
          [second.key, [jonesy]],
        ]),
      };
    });
    const at = (now: number) =>
      texts(
        iceMessage(
          weeks.map((week) => ({ ...week, now })),
          skating,
        ),
      ).join("\n");
    const starts = weeks.flatMap((week) =>
      timesOf(week).map(({ session }) => session.startsAt * 1000),
    );
    expect(at(Math.min(...starts) - 1)).not.toContain("Went");
    const over = at(Math.max(...starts) + 1);
    expect(over).toBe(
      "**All Stick and Puck times are done for the week**\n-# Went this week: Pat and Jonesy",
    );
    const started = Math.min(...starts);
    expect(at(started).match(/^-# Went this week: .+$/gm)).toHaveLength(1);
  });

  it("gives each rink that has ice a card and names the others in one line", () => {
    const [one, two, over, none] = [
      "lynnwood",
      "kraken",
      "everett",
      "olympicview",
    ].map((id) => arenaWeek(id, 0)) as [
      ArenaWeek,
      ArenaWeek,
      ArenaWeek,
      ArenaWeek,
    ];
    const message = iceMessage([
      one,
      { ...over, now: 4e12 },
      two,
      { ...none, sessions: [] },
    ]);
    expectRich(message);
    expect(message.components?.filter(({ type }) => type === 17).length).toBe(
      2,
    );
    expect(message.pictures?.length).toBe(2);
    expect(json(message)).toContain("attachment://ticket.png");
    expect(json(message)).toContain("attachment://ticket-2.png");
    const words = texts(message).join("\n");
    expect(words).toContain(
      "-# Over for this week: Everett Community Ice Rink\n-# Nothing this week: Olympicview Arena",
    );
  });

  it("gives four cards of 22 rinks and every other rink one line", () => {
    const weeks = Array.from({ length: 22 }, (_, i) => {
      const rink = {
        ...(VANCOUVER.rinks[0] as (typeof VANCOUVER.rinks)[number]),
        id: `rink-${i}`,
        name: `Rink ${i}`,
      };
      const week = arenaWeek("kraken", 3);
      const sessions = week.sessions.map((one) => ({
        ...one,
        rinkId: rink.id,
      }));
      return { ...week, rink, sessions };
    });
    const message = iceMessage(weeks);
    expectRich(message);
    expect(message.pictures?.length).toBe(4);
    const others = texts(message)
      .join("\n")
      .split("\n")
      .filter((line) => /^\*\*Rink \d+\*\*: /.test(line));
    expect(others).toHaveLength(18);
    expect(others[0]).toMatch(
      /: Today 5:00, 7:00 and 9:00\sAM\. Tomorrow to Sun 5:00 and 7:00\sAM$/,
    );
  });

  it("says through which day a partly listed week is listed, never that it is over", () => {
    const week = arenaWeek("lynnwood", 0);
    const status = { ...week.status, listedTo: "2026-12-15" };
    const gone = week.sessions.filter(
      (one) => one.startsAt < Date.parse("2026-12-16T08:00:00Z") / 1000,
    );
    for (const part of [
      { ...week, status, today: "2026-12-15", now: Number.MAX_SAFE_INTEGER },
      { ...week, status, today: "2026-12-16", now: Number.MAX_SAFE_INTEGER },
      { ...week, status, sessions: [] },
      { ...week, status, sessions: gone, today: "2026-12-16", now: 4e12 },
    ]) {
      expect(said(part)).toMatch(
        /Listed through Tue Dec 15(, 2026)?: Lynnwood/,
      );
      expect(said(part)).not.toMatch(/over for this week|done for the week/i);
      expect(said(part)).not.toContain("No Stick and Puck");
      expectRich(all(part));
    }
  });

  const short = (): ArenaWeek => {
    const week = arenaWeek("lynnwood", 0);
    return { ...week, sessions: week.sessions.slice(0, 3) };
  };

  it("names who goes, the rest counted, and pings nobody", () => {
    const week = short();
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    week.going.set(first.key, goerIds(5));
    const people = known("Kim", "Rae", "Tay", "Lou", "Max");
    const message = all(week, people);
    expect(message.allowed_mentions?.parse).toEqual([]);
    expect(said(week, people)).toContain(
      "**Today 5:00 AM**. Going: Kim, Rae, Tay, Lou and Max",
    );
  });

  it("counts a crowd it cannot name in full and still pings nobody", () => {
    const week = short();
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    week.going.set(first.key, goerIds(250));
    const message = all(week);
    expectRich(message);
    expect(message.allowed_mentions?.parse).toEqual([]);
    expect(said(week)).toContain(" and 243 more");
  });

  it("dates times in the pack zone across the DST weeks and late Sunday night", () => {
    const base = arenaWeek("lynnwood", 0);
    const at = (date: string, time: string, ref: string): Session => {
      const startsAt = zonedEpoch(date, time, LA);
      if (startsAt === null) throw new Error("time");
      return {
        rinkId: "lynnwood",
        ref,
        kind: "stick-puck",
        startsAt,
        endsAt: startsAt + 3600,
      };
    };
    for (const [monday, first, second] of [
      ["2027-03-08", "2027-03-14", "2027-03-14"],
      ["2026-10-26", "2026-11-01", "2026-11-01"],
      ["2026-12-14", "2026-12-20", "2026-12-20"],
    ] as const) {
      const week = {
        ...base,
        monday,
        today: monday,
        now: 0,
        sessions: [
          at(first, "00:30:00", "a"),
          at(second, "23:30:00", `b${monday}`),
        ],
      };
      expect(timesOf(week).map(({ date, clock }) => [date, clock])).toEqual([
        [first, "12:30 AM"],
        [second, "11:30 PM"],
      ]);
    }
  });

  it("orders same-start times by end, then sheet, whatever the input order", () => {
    const week = arenaWeek("kraken", 0);
    const [a] = week.sessions;
    if (!a) throw new Error("fixture");
    const mk = (ref: string, endsAt: number, surface: string) => ({
      ...a,
      ref,
      endsAt,
      surface,
    });
    const list = [
      mk("1", a.startsAt + 7200, "Rink 3"),
      mk("2", a.startsAt + 3600, "Rink 2"),
      mk("3", a.startsAt + 3600, "Rink 1"),
    ];
    for (const order of [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
      [2, 0, 1],
    ]) {
      const sessions = order.map((i) => list[i] as (typeof list)[number]);
      expect(
        timesOf({ ...week, sessions }).map(({ session }) => session.ref),
      ).toEqual(["3", "2", "1"]);
    }
  });

  it("stays one message within Discord's limits for all rinks, however many go", () => {
    for (const pack of [SEATTLE, VANCOUVER])
      for (const kind of ["stick-puck", "drop-in"] as const)
        for (const more of [0, 97]) {
          const weeks = Array.from({ length: 22 }, (_, i) => {
            const rink = pack.rinks[
              i % pack.rinks.length
            ] as (typeof pack.rinks)[number];
            const week =
              kind === "drop-in"
                ? dropInWeek("kraken", 3, more)
                : arenaWeek("kraken", 3, more);
            const sessions = week.sessions.map((one) => ({
              ...one,
              rinkId: rink.id,
            }));
            return {
              ...week,
              rink,
              sessions,
              going: new Map(
                sessions.map((one) => [sessionKey(one), goerIds(more || 3)]),
              ),
            };
          });
          for (const many of [weeks, weeks.slice(0, pack.rinks.length)]) {
            const message = iceMessage(many);
            expectRich(message);
            const size = messageSize(message);
            expect(size.text).toBeLessThanOrEqual(4000);
            expect(size.components).toBeLessThanOrEqual(40);
            expect(message.pictures?.length).toBeLessThanOrEqual(10);
            for (const { rink } of many)
              expect(texts(message).join("\n")).toContain(rink.name);
          }
        }
  });

  it("lists every time of eight rinks with ice from morning to night", () => {
    const weeks = SEATTLE.rinks.map((rink, n) => {
      const week = arenaWeek("kraken", 0);
      const sessions = Array.from({ length: 7 }, (_, day) =>
        Array.from({ length: 5 }, (_, slot) => {
          const minute = String((day * 7 + slot * 3 + n) % 60).padStart(2, "0");
          const time = `${String(6 + slot * 3).padStart(2, "0")}:${minute}:00`;
          const startsAt = zonedEpoch(`2026-12-${14 + day}`, time, LA) ?? 0;
          return {
            rinkId: rink.id,
            ref: `${day}-${slot}`,
            kind: "stick-puck" as const,
            startsAt,
            endsAt: startsAt + 3600,
          };
        }),
      ).flat();
      return { ...week, rink, sessions };
    });
    const message = iceMessage(weeks);
    expectRich(message);
    expect(messageSize(message).text).toBeLessThanOrEqual(4000);
    expect(message.pictures).toHaveLength(8);
    expect(saidTimes(texts(message).join("\n"), WEEK_MONDAY)).toHaveLength(
      8 * 35,
    );
  });

  it("stays within the limit for a city of rinks with many named skates, and leaves out no rink", () => {
    const names = [
      "Beginner scrimmage",
      "Women’s hour",
      "Over thirty-five",
      "Intermediate and up",
    ];
    for (const [rinks, slots] of [
      [22, 5],
      [39, 3],
      [39, 5],
    ] as const) {
      const weeks = Array.from({ length: rinks }, (_, n) => {
        const rink = VANCOUVER.rinks[n % VANCOUVER.rinks.length];
        const week = dropInWeek("snoking-renton", 0);
        if (!rink) throw new Error("rink");
        const sessions = week.sessions
          .filter(({ ref }) => Number(ref.split("-").at(-1)) < slots)
          .map((one, at) => ({
            ...one,
            rinkId: rink.id,
            startsAt: one.startsAt + (at + n) * 60,
            name: names[(at + n) % names.length] as string,
          }));
        return { ...week, rink, sessions };
      });
      const message = iceMessage(weeks);
      expectRich(message);
      expect(messageSize(message).text).toBeLessThanOrEqual(4000);
      const words = texts(message).join("\n");
      for (const { rink } of weeks) expect(words).toContain(rink.name);
    }
  });

  it("keeps the names of the skates on the short line of a rink", () => {
    const weeks = Array.from({ length: 11 }, (_, n) => {
      const week = dropInWeek("lynnwood", 0);
      const sessions = week.sessions
        .slice(0, 2)
        .map((one, at) => ({ ...one, name: n % 2 || !at ? "Novice" : "Open" }));
      return { ...week, rink: { ...week.rink, name: `Rink ${n}` }, sessions };
    });
    const words = texts(iceMessage(weeks)).join("\n").replaceAll("\u00a0", " ");
    expect(words).toContain(
      "**Rink 10**: Today 5:00 AM, Novice. 7:00 AM, Open",
    );
    expect(words).toContain("**Rink 9**, Novice: Today 5:00 and 7:00 AM");
  });

  it("says for how long once, without each when one time is left", () => {
    const week = arenaWeek("lynnwood", 0);
    const one = { ...week, sessions: week.sessions.slice(0, 1) };
    expect(said(week)).toContain(" each");
    expect(said(one)).not.toContain(" each");
  });
});

describe("spots", () => {
  const withSpots = (left: number): ArenaWeek => {
    const week = arenaWeek("lynnwood", 0);
    return {
      ...week,
      sessions: week.sessions
        .slice(0, 2)
        .map((s) => ({ ...s, spots: { left, capacity: 20 } })),
    };
  };

  it("words: none, Full, 1 left, 17 left", () => {
    expect(spotsLabel({})).toBeNull();
    expect(spotsLabel({ spots: { left: 0, capacity: 20 } })).toBe("Full");
    expect(spotsLabel({ spots: { left: 1, capacity: 20 } })).toBe("1 left");
    expect(spotsLabel({ spots: { left: 17, capacity: 20 } })).toBe("17 left");
  });

  it("offers no press on a week that is full", () => {
    const week = withSpots(0);
    expect(said(week)).toContain("-# Full: Lynnwood Ice Center");
    expect(all(week).pictures).toBeUndefined();
    expect(ids(all(week))).toEqual([]);
  });

  it("shows no spots for an arena without them", () => {
    for (const id of ["lynnwood", "everett", "olympicview"])
      expect(said(arenaWeek(id, 0))).not.toMatch(/\d spot|, full/);
  });
});

describe("drop-in lines", () => {
  const S = zonedEpoch("2026-12-14", "10:00:00", LA) ?? 0;
  const one = (extra: Partial<Session>, week = dropInWeek("kraken", 0)) => ({
    ...week,
    now: 0,
    today: "2026-12-14",
    sessions: week.sessions.slice(0, 1).map((s) => ({
      ...s,
      startsAt: S,
      endsAt: S + 3600,
      surface: undefined,
      name: undefined,
      spots: undefined,
      goalies: undefined,
      ...extra,
    })),
  });
  it("labels spots and goalies", () => {
    const row = (
      spots: [number, number] | undefined,
      goalies: [number, number] | undefined,
    ) =>
      dropInSpotsLabel({
        ...(spots && { spots: { left: spots[0], capacity: spots[1] } }),
        ...(goalies && { goalies: { left: goalies[0], capacity: goalies[1] } }),
      });
    expect(row([12, 20], [1, 2])).toBe(
      "12 skater spots left, 1 goalie spot left",
    );
    expect(row([0, 20], [1, 2])).toBe("Skaters full, 1 goalie spot left");
    expect(row([12, 20], [0, 2])).toBe("12 skater spots left, Goalies full");
    expect(row([0, 20], [0, 2])).toBe("Full");
    expect(row([12, 20], undefined)).toBe("12 skater spots left");
    expect(row([1, 20], undefined)).toBe("1 skater spot left");
    expect(row([0, 20], undefined)).toBe("Skaters full");
    expect(row(undefined, [0, 2])).toBe("Goalies full");
    expect(row(undefined, [1, 2])).toBe("1 goalie spot left");
    expect(row(undefined, undefined)).toBeNull();
  });

  it("says the drop-in's own name", () => {
    const week = one({
      name: "*Lunch*",
      spots: { left: 12, capacity: 20 },
      goalies: { left: 1, capacity: 2 },
    });
    expect(said(week)).toContain("\\*Lunch\\*");
  });

  it("says whom a group skate is for, on either kind of ice", () => {
    expect(said(one({ group: "female" }))).toContain("Female only");
    const stick = one({ group: "female" }, arenaWeek("kraken", 0));
    expect(said(stick)).toContain("Female only");
  });

  it("keeps a named skate's invitation requirement in the post and picker", () => {
    for (const row of [
      {
        name: "SOG 60+",
        group: "45-plus",
        posting: { audience: "invite-only" },
      },
      { name: "Private skate", group: "invite-only" },
    ] as const) {
      const week = one(row);
      expect(said(week)).toContain(row.name);
      expect(said(week)).toContain("Invite only");
      expect(said(week)).not.toContain("45 and over");
      const pick = arenaOptions(week, 0)[0];
      expect(pick?.label).toContain(row.name);
      expect(pick?.description).toContain("Invite only");
    }
  });

  it("shows the posted audience in the post and picker, the gear in the picker alone", () => {
    const week = one({
      surface: "Rink 1",
      group: "female",
      posting: {
        audience: "women-nonbinary",
        fullGear: true,
        bringPucks: true,
      },
    });
    const picked = arenaOptions(week, 0)[0]?.description;
    for (const entry of [said(week), picked]) {
      expect(entry).toContain("Women, girls and nonbinary players");
      expect(entry?.toLowerCase()).not.toContain("female only");
    }
    for (const gear of ["full gear", "bring your own pucks"]) {
      expect(picked).toContain(gear);
      expect(said(week).toLowerCase()).not.toContain(gear);
    }
  });

  it("is called Drop-in, also with none this week", () => {
    const week = { ...dropInWeek("olympicview", 0), sessions: [] };
    expect(said(week)).toContain("No Drop-in for");
  });

  it("links the drop-in calendar, read or not", () => {
    const week = dropInWeek("snoking-renton", 0);
    expect(week.rink.dropInUrl).toBeTruthy();
    const unread = {
      ...week,
      status: { id: "snoking-renton", fetchedAt: null, stale: false },
    };
    for (const one of [week, unread])
      expect(json(all(one))).toContain(week.rink.dropInUrl);
    expect(ids(all(unread))).toEqual([]);
  });

  it("asks for a goalie where the club skates without one, and counts the one who comes", () => {
    const all5 = dropInWeek("snoking-renton", 0);
    const week = { ...all5, sessions: all5.sessions.slice(0, 3) };
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    const people = known("Kim", "Rae");
    const [kim, rae] = goerIds(2) as [string, string];
    week.going.set(first.key, [kim]);
    expect(said(week, people)).toContain(
      "**Today 5:00 AM**, Novice. Going: Kim. Goalie needed",
    );
    week.going.set(first.key, [kim, rae]);
    week.goalies = new Map([[first.key, [rae]]]);
    expect(said(week, people)).toContain(
      "**Today 5:00 AM**, Novice. Going: Kim. In goal: Rae",
    );
    expect(said(week, people)).not.toContain("Goalie needed");
  });

  it("keeps a full time for those of the club who are on it", () => {
    const all5 = arenaWeek("lynnwood", 0);
    const week = {
      ...all5,
      sessions: all5.sessions
        .slice(0, 3)
        .map((s) => ({ ...s, spots: { left: 0, capacity: 20 } })),
    };
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    week.going.set(first.key, goerIds(1));
    expect(said(week, known("Kim"))).toContain(", full. Going: Kim");
    expect(ids(all(week))).toEqual([goingWeekId("stick-puck", WEEK_MONDAY)]);
    expectRich(all(week));
  });

  it("says where only goalie places are open", () => {
    const all5 = dropInWeek("snoking-renton", 0);
    const week = {
      ...all5,
      sessions: all5.sessions.slice(0, 1).map((s) => ({
        ...s,
        spots: { left: 0, capacity: 20 },
        goalies: { left: 1, capacity: 2 },
      })),
    };
    expect(said(week)).toContain("**Today** 5:00 AM, goalie spots only");
    expect(ids(all(week))).toEqual([goingWeekId("drop-in", WEEK_MONDAY)]);
    expectRich(all(week));
  });
});
