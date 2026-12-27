import { describe, expect, it, vi } from "vitest";
import { publicRinkPath } from "../src/core/rink-guides";
import { messageSize, webUrl } from "../src/discord-layout";
import type { WeekPicture } from "../src/pictures/spec";
import type { Message } from "../src/protocol";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import type { ArenaWeek } from "../src/stick-puck/arena-week";
import { arenaOptions } from "../src/stick-puck/going";
import { SEATTLE } from "../src/stick-puck/packs/index";
import {
  arenaMessage,
  arenaVenues,
  dayLabel,
  dropInSpotsLabel,
  goingButtonId,
  spotsLabel,
  timeId,
  weekRange,
} from "../src/stick-puck/render";
import { zonedEpoch } from "../src/stick-puck/time";
import { type Skating, timesOf } from "../src/stick-puck/times";
import type { Session } from "../src/stick-puck/types";
import { messageViolations } from "./message-rules";
import {
  arenaWeek,
  dropInWeek,
  goerIds,
  krakenDoc,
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
const all = (week: ArenaWeek, skating?: Skating) => arenaMessage(week, skating);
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
  it("shows the days, says the times, links the arena and offers the first one", () => {
    const week = kraken();
    const message = all(week);
    expectRich(message);
    const other = arenaWeek("lynnwood", 0);
    expect(
      pictured(other).days.filter(({ ice }) => ice === "open").length,
    ).toBe(new Set(timesOf(other).map(({ date }) => date)).size);
    expect(json(all(other).pictures)).not.toMatch(CLOCK);
    expect(message.pictures).toBeUndefined();
    // The words say the next times and count the others, all of them once.
    const words = said(week);
    expect(words.split("\n").length).toBeLessThanOrEqual(3);
    const [, rest = "0"] = /(\d+) more time/.exec(words) ?? [];
    expect([...words.matchAll(CLOCK)].length + Number(rest)).toBe(
      timesOf(week).length,
    );
    expect(json(message)).toContain(SEATTLE.rinks[0]?.url as string);
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    expect(ids(message)).toContain(timeId("go", week, first));
    expect(ids(message)).toContain(
      goingButtonId("2026-11-30", "kraken") as string,
    );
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
    expect(arenaOptions(mondayOnly, 0)[0]?.label).toContain(" · Large Ice");
  });

  it("says the times can't be read, lists none and offers only the arena site", () => {
    for (const status of [
      { id: "everett", fetchedAt: null, stale: false },
      { id: "everett", fetchedAt: 1, stale: true },
    ]) {
      const week = { ...arenaWeek("everett", 0), status };
      const message = all(week);
      expectRich(message);
      expect(said(week)).toContain("can't be read right now");
      expect(said(week)).not.toContain("**Mon");
      expect(ids(message)).toEqual([]);
      expect(json(message)).toContain(week.rink.url);
    }
  });

  it("says a loaded arena with no times has none this week, with the dates and no press", () => {
    const week = { ...arenaWeek("olympicview", 0), sessions: [] };
    const message = all(week);
    expectRich(message);
    expect(said(week)).toContain(
      "No Stick and Puck at Olympicview Arena for Dec 14 to 20",
    );
    expect(ids(message)).toEqual([]);
    const month = { ...week, monday: "2026-12-28", today: "2026-12-28" };
    expect(said(month)).toContain("Dec 28 to Jan 3");
  });

  it("drops started times, then says the week is over", () => {
    const week = arenaWeek("lynnwood", 0);
    const [first, second] = timesOf(week);
    if (!first || !second) throw new Error("fixture");
    const later = { ...week, now: first.session.startsAt * 1000 };
    expect(ids(all(later))).not.toContain(timeId("go", later, first));
    expect(ids(all(later))).toContain(timeId("go", later, second));
    // Until the last day is over, who was there can still say so.
    const last = timesOf(week)
      .filter(({ date }) => date === week.today)
      .at(-1);
    if (!last) throw new Error("fixture");
    const evening = { ...week, now: last.session.startsAt * 1000 + 1 };
    evening.sessions = week.sessions.filter(
      ({ startsAt }) => startsAt <= last.session.startsAt,
    );
    for (const [over, left] of [
      [
        evening,
        [timeId("went", evening, last), goingButtonId(week.monday, "lynnwood")],
      ],
      [{ ...week, today: "2026-12-21" }, []],
    ] as const) {
      expect(said(over)).toContain("is over for this week");
      expect(ids(all(over))).toEqual(left);
    }
    expect(json(all(evening))).toContain("Times I went to");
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
      expect(said(part)).toContain("is listed through Tue Dec 15");
      expect(said(part)).not.toContain("over for this week");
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
    expect(said(week, people)).toContain("5 skate today at 5:00 AM");
    expect(said(week, people)).toContain("Kim, Rae, Tay, Lou and Max");
  });

  it("counts a crowd it cannot name in full and still pings nobody", () => {
    const week = short();
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    week.going.set(first.key, goerIds(250));
    const message = all(week);
    expectRich(message);
    expect(message.allowed_mentions?.parse).toEqual([]);
    expect(said(week)).toContain("250 skate today");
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

  it("keeps one message within Discord's limits for every arena, however many go", () => {
    for (const { id, dropIn } of SEATTLE.rinks)
      for (const more of [0, 97]) {
        const weeks = [arenaWeek(id, 3, more)];
        if (dropIn) weeks.push(dropInWeek(id, 3, more));
        for (const week of weeks) {
          const message = all(week);
          expectRich(message);
          const size = messageSize(message);
          expect(size.text).toBeLessThanOrEqual(4000);
          expect(size.components).toBeLessThanOrEqual(40);
        }
      }
  });

  it("says it in words alone when three times are left, or all are on one day", () => {
    const faces = (week: ArenaWeek) => {
      const message = all(week);
      expectRich(message);
      return [
        message.pictures?.[0]?.face,
        json(message).includes('"type":12'),
        json(message).includes('"type":9'),
      ];
    };
    const full = arenaWeek("lynnwood", 0);
    const [first] = timesOf(full);
    if (!first) throw new Error("fixture");
    const few = { ...full, sessions: full.sessions.slice(0, 3) };
    expect(faces(full)).toEqual(["week", true, false]);
    expect(faces(few)).toEqual([undefined, false, false]);
    const day = {
      ...full,
      sessions: Array.from({ length: 9 }, (_, i) => ({
        ...first.session,
        ref: `day-${i}`,
        startsAt: first.session.startsAt + i * 60,
        endsAt: first.session.endsAt + i * 60,
      })),
    };
    expect(faces(day)).toEqual([undefined, false, false]);
    expect(said(day)).toMatch(/\. \d more times/);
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
    expect(said(week)).toContain("is full this week");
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
      "12 skater spots left · 1 goalie spot left",
    );
    expect(row([0, 20], [1, 2])).toBe("Skaters full · 1 goalie spot left");
    expect(row([12, 20], [0, 2])).toBe("12 skater spots left · Goalies full");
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
      expect(entry).not.toContain("Female only");
    }
    for (const gear of ["Full gear", "Bring your own pucks"]) {
      expect(picked).toContain(gear);
      expect(said(week)).not.toContain(gear);
    }
  });

  it("is called Drop-in, also with none this week", () => {
    const week = { ...dropInWeek("olympicview", 0), sessions: [] };
    expect(said(week)).toContain("No Drop-in at Olympicview Arena");
  });

  it("links the drop-in calendar, read or not", () => {
    const week = dropInWeek("snoking-renton", 0);
    expect(week.rink.dropInUrl).toBeTruthy();
    const unread = {
      ...week,
      status: { id: "snoking-renton", fetchedAt: null, stale: false },
    };
    for (const one of [week, unread])
      expect(json(all(one))).toContain(`"url":"${week.rink.dropInUrl}"`);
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
    expect(said(week, people)).toContain("Kim skates");
    expect(said(week, people)).toContain("Goalie?");
    expect(ids(all(week, people))).toContain(timeId("goal", week, first));
    week.going.set(first.key, [kim, rae]);
    week.goalies = new Map([[first.key, [rae]]]);
    expect(said(week, people)).toContain("Kim skates today at 5:00 AM");
    expect(said(week, people)).toContain("Rae in goal");
    expect(said(week, people)).not.toContain("Goalie?");
  });

  it("offers Another time on a full week that names the club, to come off", () => {
    const all5 = arenaWeek("lynnwood", 0);
    const week = {
      ...all5,
      sessions: all5.sessions
        .slice(0, 3)
        .map((s) => ({ ...s, spots: { left: 0, capacity: 20 } })),
    };
    const another = goingButtonId(WEEK_MONDAY, "lynnwood");
    expect(ids(all(week))).not.toContain(another);
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    week.going.set(first.key, goerIds(1));
    expect(ids(all(week))).toContain(another);
    expectRich(all(week));
    // One time still open is the same.
    week.sessions[2] = {
      ...(week.sessions[2] as Session),
      spots: { left: 3, capacity: 20 },
    };
    expect(ids(all(week))).toContain(another);
  });

  it("offers a way in goal on one open drop-in that nobody goes to", () => {
    const all5 = dropInWeek("snoking-renton", 0);
    const week = {
      ...all5,
      sessions: all5.sessions.slice(0, 1).map((s) => ({
        ...s,
        spots: { left: 5, capacity: 20 },
        goalies: { left: 1, capacity: 2 },
      })),
    };
    expect(ids(all(week))).toContain(
      goingButtonId(WEEK_MONDAY, "snoking-renton", "drop-in"),
    );
    expectRich(all(week));
  });

  it("offers the net where only goalie places are open", () => {
    const all5 = dropInWeek("snoking-renton", 0);
    const week = {
      ...all5,
      sessions: all5.sessions.slice(0, 1).map((s) => ({
        ...s,
        spots: { left: 0, capacity: 20 },
        goalies: { left: 1, capacity: 2 },
      })),
    };
    const [first] = timesOf(week);
    if (!first) throw new Error("fixture");
    expect(ids(all(week))).toEqual([timeId("goal", week, first)]);
    expectRich(all(week));
  });
});
