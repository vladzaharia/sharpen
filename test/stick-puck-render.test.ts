import { describe, expect, it } from "vitest";
import { publicRinkPath } from "../src/core/rink-guides";
import { messageSize, webUrl, withWebOrigin } from "../src/discord-layout";
import type { Message } from "../src/protocol";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import type { ArenaWeek } from "../src/stick-puck/arena-week";
import { arenaOptions } from "../src/stick-puck/going";
import { BUDGET, LIMITS, partsFor, splitDays } from "../src/stick-puck/layout";
import { SEATTLE } from "../src/stick-puck/packs/index";
import {
  arenaHeading,
  arenaMessage,
  dayBlocks,
  dayLabel,
  dropInSpotsLabel,
  goingButtonId,
  spotsLabel,
  weekRange,
} from "../src/stick-puck/render";
import { localDate, zonedEpoch } from "../src/stick-puck/time";
import { type Session, sessionKey } from "../src/stick-puck/types";
import { expectRich } from "./discord-expect";
import { partsOf } from "./message-aggregate";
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
const json = (value: unknown) => JSON.stringify(value);
const hasButton = (message: Message) => json(message).includes('"custom_id"');
const must = (message: Message | null | undefined) => {
  if (!message) throw new Error("expected a message");
  return message;
};
const all = (week: ArenaWeek) => {
  const days = dayBlocks(week).map((b) => b.date);
  return must(arenaMessage(week, 1, 1, days));
};
const rawParts = (week: ArenaWeek, parts: number) =>
  splitDays(week, parts).map((days, i) =>
    arenaMessage(week, i + 1, parts, days),
  );
const parted = (week: ArenaWeek, parts: number) =>
  rawParts(week, parts).map(must);

describe("dates", () => {
  it("labels a day and a week", () => {
    expect(dayLabel("2026-12-14")).toBe("Mon, Dec 14");
    expect(dayLabel("2026-12-20")).toBe("Sun, Dec 20");
    expect(weekRange("2026-12-14")).toBe("Dec 14 to 20");
    expect(weekRange("2026-12-28")).toBe("Dec 28 to Jan 3");
  });
});

describe("one arena's message", () => {
  const kraken = () => {
    const rink = SEATTLE.rinks.find((r) => r.id === "kraken");
    if (!rink) throw new Error("kraken");
    const sessions = daysmart.parse([rink], json(krakenDoc()), SEATTLE, SP);
    return {
      pack: SEATTLE,
      rink,
      kind: "stick-puck",
      titled: false,
      monday: "2026-11-30",
      today: "2026-11-30",
      now: 0,
      sessions,
      status: { id: "kraken", fetchedAt: 1, stale: false },
      going: new Map<string, string[]>(),
      goalies: new Map<string, string[]>(),
    } satisfies ArenaWeek;
  };

  it("Kraken's week: heading without dates, the packs.ts link, times with the surface", () => {
    const week = kraken();
    const message = all(week);
    expectRich(message);
    const [heading, day] = texts(message);
    expect(heading).toBe("### Kraken Community Iceplex");
    expect(json(message)).toContain(`"url":"${SEATTLE.rinks[0]?.url}"`);
    expect(day?.split("\n")[0]).toBe("**Thu, Dec 3**");
    expect(day).toContain("<t:1796306400:t> to <t:1796310900:t> · Rink 1");
    expect(day).toContain("<t:1796331600:t> to <t:1796337000:t> · Rink 2");
    expect(json(message)).toContain(goingButtonId("2026-11-30", "kraken"));
  });

  it("Kirkland shows no surface: one distinct surface, Kirkland Ice", () => {
    const week = arenaWeek("snoking-kirkland", 0);
    expect(week.sessions.every((s) => s.surface === "Kirkland Ice")).toBe(true);
    expect(texts(all(week)).join("\n")).not.toContain("Kirkland Ice");
  });

  it("links public ice to its guide without a game or guild, even from a server post", () => {
    const url = webUrl(publicRinkPath("iceplex"), "");
    const message = withWebOrigin(undefined, "100000000000000002", () =>
      all(kraken()),
    );
    expect(partsOf(message).controls).toContainEqual(
      expect.objectContaining({ label: "Rink guide", url }),
    );
    expect(new URL(url).search).toBe("");
    const week = kraken();
    expect(
      json(all({ ...week, rink: { ...week.rink, id: "unmapped" } })),
    ).not.toContain("Rink guide");
  });

  it("links only the Everett entrances shown in a post, even on one-sheet days", () => {
    const community = webUrl(publicRinkPath("everett"), "");
    const main = webUrl(publicRinkPath("angel"), "");
    const links = (message: Message) =>
      partsOf(message)
        .controls.filter((c) => String(c.label).endsWith(" guide"))
        .map((c) => [c.label, c.url]);
    for (const week of [arenaWeek("everett", 0), dropInWeek("everett", 0)]) {
      week.sessions = week.sessions.slice(0, 4).map((s, i) => ({
        ...s,
        surface: i < 2 ? "Main Rink" : "Community Rink",
        lockerRooms: i < 2 ? "1 & 3" : "2",
      }));
      const mixed = withWebOrigin(undefined, "100000000000000002", () =>
        all(week),
      );
      expectRich(mixed);
      expect(texts(mixed)[0]).toBe("### Everett");
      expectRich(all({ ...week, titled: true }));
      expect(texts(mixed)[1]).toContain(" · Main Rink");
      expect(texts(mixed)[2]).toContain(" · Community Rink");
      expect(texts(mixed)[1]).toContain("Main Rink · Locker rooms 1 & 3");
      expect(texts(mixed)[2]).toContain("Community Rink · Locker room 2");
      expect(links(mixed)).toEqual([
        ["Main Rink guide", main],
        ["Community Rink guide", community],
      ]);
      const [first, last] = parted(week, 2);
      expectRich(must(first));
      expectRich(must(last));
      expect(texts(must(first))[0]).toContain("Angel of the Winds Arena");
      expect(links(must(first))).toEqual([["Rink guide", main]]);
      expect(texts(must(last))[0]).toContain("Everett Community Ice Rink");
      expect(links(must(last))).toEqual([["Rink guide", community]]);
    }
  });

  it("preselects a single published sheet without sharing the server or session", () => {
    const week = kraken();
    week.sessions = week.sessions.filter((s) => s.surface === "Rink 2");
    expect(week.sessions.length).toBeGreaterThan(0);
    const message = withWebOrigin(undefined, "100000000000000002", () =>
      all(week),
    );
    expect(partsOf(message).controls).toContainEqual(
      expect.objectContaining({
        label: "Rink guide",
        url: webUrl(publicRinkPath("iceplex", 2), ""),
      }),
    );
  });

  it("keeps the sheet in Renton's posts and picker even on a single-sheet day", () => {
    const week = arenaWeek("snoking-renton", 0);
    const text = texts(all(week)).join("\n");
    expect(text).toContain(" · Small Ice");
    expect(text).toContain(" · Large Ice");
    const mondayOnly = {
      ...week,
      sessions: week.sessions.filter((s) => s.ref.endsWith("-0-0")),
    };
    expect(dayBlocks(mondayOnly)[0]?.text).toContain(" · Large Ice");
    expect(arenaOptions(mondayOnly, 0)[0]?.label).toContain(" · Large Ice");
  });

  it("Lynnwood never shows a surface", () => {
    expect(texts(all(arenaWeek("lynnwood", 0))).join("\n")).not.toContain(
      " · ",
    );
  });

  it("a stale or unloaded arena says Schedule not available, has no sessions and no button", () => {
    for (const status of [
      { id: "everett", fetchedAt: null, stale: false },
      { id: "everett", fetchedAt: 1, stale: true },
    ]) {
      const message = all({ ...arenaWeek("everett", 0), status });
      expectRich(message);
      const text = texts(message).join("\n");
      expect(text).toContain("Schedule not available");
      expect(text).not.toContain("<t:");
      expect(text).not.toContain("No Stick and Puck");
      expect(hasButton(message)).toBe(false);
    }
  });

  it("a loaded arena with no sessions says No Stick and Puck with the dates and has no button", () => {
    const week = { ...arenaWeek("olympicview", 0), sessions: [] };
    const message = all(week);
    expectRich(message);
    expect(texts(message)).toEqual([
      "### Olympicview Arena",
      "No Stick and Puck Dec 14 to 20",
    ]);
    expect(hasButton(message)).toBe(false);
    const month = { ...week, monday: "2026-12-28", today: "2026-12-28" };
    expect(texts(all(month)).at(-1)).toBe("No Stick and Puck Dec 28 to Jan 3");
    const saturday = { ...week, today: "2026-12-19" };
    expect(texts(all(saturday)).at(-1)).toBe("No Stick and Puck Dec 19 to 20");
    const before = { ...week, today: "2026-12-10" };
    expect(texts(all(before)).at(-1)).toBe("No Stick and Puck Dec 14 to 20");
    const crossing = { ...month, today: "2026-12-31" };
    expect(texts(all(crossing)).at(-1)).toBe(
      "No Stick and Puck Dec 31 to Jan 3",
    );
  });

  it("past days drop from Wednesday", () => {
    const week = arenaWeek("lynnwood", 0, 0, "2026-12-16");
    const dates = dayBlocks(week).map((b) => b.date);
    expect(dates[0]).toBe("2026-12-16");
    expect(dates).not.toContain("2026-12-15");
    const over = { ...week, today: "2026-12-21" };
    expect(texts(all(over)).at(-1)).toBe("No Stick and Puck Dec 14 to 20");
    // Every remaining day is past, though earlier days had sessions.
    const late = {
      ...week,
      today: "2026-12-20",
      sessions: week.sessions.filter(
        (s) => localDate(s.startsAt, LA) < "2026-12-20",
      ),
    };
    expect(texts(all(late))).toEqual([
      "### Lynnwood Ice Center",
      "No Stick and Puck Dec 20",
    ]);
  });

  it("the going line: count, three mentions in joined order, +2 more for five goers, and no pings", () => {
    const week = arenaWeek("lynnwood", 0);
    const [first, second] = week.sessions;
    if (!first || !second) throw new Error("fixture");
    const ids = goerIds(5);
    week.going.set(sessionKey(first), ids);
    week.going.set(sessionKey(second), ids.slice(0, 2));
    const message = all(week);
    expect(message.allowed_mentions.parse).toEqual([]);
    const lines = texts(message).join("\n").split("\n");
    const five = lines.find((l) => l.includes("Going 5"));
    expect(five).toMatch(
      /^-# .*Going 5 · <@9000000000000000000> <@9000000000000000001> <@9000000000000000002> \+2 more$/,
    );
    expect(lines.find((l) => l.includes("Going 2"))).toMatch(
      /Going 2 · <@9000000000000000000> <@9000000000000000001>$/,
    );
    expect(lines.filter((l) => l.startsWith("-# "))).toHaveLength(2);
    expect(five).toBeDefined();
  });

  it.each([
    [0, null],
    [1, /Going 1 · <@9000000000000000000>$/],
    [
      3,
      /Going 3 · <@9000000000000000000> <@9000000000000000001> <@9000000000000000002>$/,
    ],
    [4, /Going 4 · .* \+1 more$/],
    [250, /Going 250 · .* \+247 more$/],
  ])("going count %s", (count, pattern) => {
    const week = arenaWeek("lynnwood", 0);
    const [first] = week.sessions;
    if (!first) throw new Error("fixture");
    if (count) week.going.set(sessionKey(first), goerIds(count));
    const lines = texts(all(week))
      .join("\n")
      .split("\n")
      .filter((l) => l.startsWith("-# "));
    if (!pattern) expect(lines).toEqual([]);
    else {
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(pattern);
      expect((lines[0]?.match(/<@/g) ?? []).length).toBe(Math.min(count, 3));
    }
  });

  it("groups days in the pack zone across the DST weeks and late Sunday night", () => {
    const base = arenaWeek("lynnwood", 0);
    const at = (
      date: string,
      time: string,
      ref: string,
    ): ArenaWeek["sessions"][number] => {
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
    const cases: [string, string[]][] = [
      ["2027-03-08", ["2027-03-14", "2027-03-14", "2027-03-15"]],
      ["2026-10-26", ["2026-11-01", "2026-11-01", "2026-11-01"]],
      ["2026-12-14", ["2026-12-20", "2026-12-20", "2026-12-20"]],
    ];
    for (const [monday, dates] of cases) {
      const times = ["00:30:00", "23:30:00"];
      const sessions = dates
        .slice(0, 2)
        .map((d, i) => at(d, times[i] ?? "12:00:00", `${monday}-${i}`));
      const week = { ...base, monday, today: monday, sessions };
      const blocks = dayBlocks(week);
      expect(blocks.map((b) => b.date)).toEqual([
        ...new Set(dates.slice(0, 2)),
      ]);
      expect(
        blocks.every(
          (b) =>
            b.text.split("\n").length === 2 || b.text.split("\n").length === 3,
        ),
      ).toBe(true);
    }
    const sunday = {
      ...base,
      sessions: [at("2026-12-20", "23:30:00", "late")],
    };
    expect(dayBlocks(sunday).map((b) => b.date)).toEqual(["2026-12-20"]);
    expect(texts(all(sunday))[1]).toContain("**Sun, Dec 20**");
  });

  it("orders same-start sessions by end, then surface, whatever the input order", () => {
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
      mk("1", a.startsAt + 7200, "Rink 1"),
      mk("2", a.startsAt + 3600, "Rink 2"),
      mk("3", a.startsAt + 3600, "Rink 1"),
    ];
    const render = (sessions: typeof list) =>
      dayBlocks({ ...week, sessions })[0]?.text;
    const expected = render(list);
    for (const order of [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
      [2, 0, 1],
    ])
      expect(render(order.map((i) => list[i] as (typeof list)[number]))).toBe(
        expected,
      );
    const lines = (expected ?? "").split("\n").slice(1);
    expect(lines.map((l) => l.split(" · ")[1])).toEqual([
      "Rink 1",
      "Rink 2",
      "Rink 1",
    ]);
  });

  it("every part has its heading and the link, and the button only when last", () => {
    const week = arenaWeek("snoking-renton", 3);
    const [one, two] = parted(week, 2);
    if (!one || !two) throw new Error("parts");
    expect(texts(one)[0]).toBe("### Sno-King Renton");
    expect(json(one)).toContain('"style":5');
    expect(hasButton(one)).toBe(false);
    expect(texts(two)[0]).toBe("### Sno-King Renton · continued");
    expect(json(two)).toContain('"style":5');
    expect(json(two)).toContain(goingButtonId(WEEK_MONDAY, "snoking-renton"));
    expectRich(one);
    expectRich(two);
  });

  it("passes expectRich in every state", () => {
    for (const rink of SEATTLE.rinks) {
      const week = { ...arenaWeek(rink.id, 2) };
      expectRich(all(week));
    }
  });
});

describe("spots", () => {
  const withSpots = (
    rinkId: string,
    spots: (i: number) => { left: number; capacity: number } | undefined,
    now?: number,
  ): ArenaWeek => {
    const week = arenaWeek(rinkId, 0);
    return {
      ...week,
      ...(now !== undefined && { now }),
      sessions: week.sessions.map((s, i) => {
        const value = spots(i);
        return value ? { ...s, spots: value } : s;
      }),
    };
  };
  const lines = (week: ArenaWeek) => texts(all(week)).join("\n").split("\n");

  it("words: none, Full, 1 left, 17 left", () => {
    expect(spotsLabel({})).toBeNull();
    expect(spotsLabel({ spots: { left: 0, capacity: 20 } })).toBe("Full");
    expect(spotsLabel({ spots: { left: 1, capacity: 20 } })).toBe("1 left");
    expect(spotsLabel({ spots: { left: 17, capacity: 20 } })).toBe("17 left");
  });

  it("ends the session line with the spots, after the surface", () => {
    const week = withSpots("kraken", () => ({ left: 17, capacity: 20 }));
    const first = lines(week).find((l) => l.startsWith("<t:"));
    expect(first).toMatch(/^<t:\d+:t> to <t:\d+:t> · Rink 1 · 17 left$/);
  });

  it("shows one spot and Full in bold", () => {
    const one = withSpots("kraken", () => ({ left: 1, capacity: 20 }));
    expect(lines(one).some((l) => l.endsWith(" · 1 left"))).toBe(true);
    const full = withSpots("snoking-kirkland", () => ({
      left: 0,
      capacity: 20,
    }));
    expect(
      lines(full)
        .filter((l) => l.startsWith("<t:"))
        .every((l) => l.endsWith(" · **Full**")),
    ).toBe(true);
    expect(lines(full).find((l) => l.startsWith("<t:"))).toMatch(
      /^<t:\d+:t> to <t:\d+:t> · \*\*Full\*\*$/,
    );
  });

  it("shows no spots for an arena without them", () => {
    for (const id of ["lynnwood", "everett", "olympicview"])
      expect(texts(all(arenaWeek(id, 0))).join("\n")).not.toMatch(/spot|Full/);
  });

  it("shows none for a session that has started", () => {
    const week = withSpots("snoking-kirkland", () => ({
      left: 5,
      capacity: 20,
    }));
    const first = week.sessions[0] as Session;
    const started = { ...week, now: first.startsAt * 1000 };
    const text = dayBlocks(started)[0]?.text.split("\n") ?? [];
    const times = text.filter((l) => l.startsWith("<t:"));
    expect(times[0]).not.toContain("spot");
    expect(times[1]).toContain("5 left");
  });

  it("a split with spots on every session still fits the budget", () => {
    const week = {
      ...arenaWeek("snoking-renton", 3, 97),
      ...{
        sessions: arenaWeek("snoking-renton", 3, 97).sessions.map((s) => ({
          ...s,
          spots: { left: 12, capacity: 20 },
        })),
      },
    };
    const count = partsFor(week, 1);
    for (const message of parted(week, count)) {
      expectRich(message);
      expect(messageSize(message).text).toBeLessThanOrEqual(BUDGET.text);
    }
  });
});

describe("continuation split", () => {
  const within = (message: Message) => {
    const size = messageSize(message);
    expect(size.text).toBeLessThanOrEqual(LIMITS.text);
    expect(size.components).toBeLessThanOrEqual(LIMITS.components);
    return size;
  };

  it("every arena with no goers is one message", () => {
    for (const { id } of SEATTLE.rinks) {
      const week = arenaWeek(id, 0);
      expect(partsFor(week, 1)).toBe(1);
      within(all(week));
    }
  });

  it("Renton with three people on every session is two messages, within the limits, days in order, button on the last", () => {
    const week = arenaWeek("snoking-renton", 3);
    expect(partsFor(week, 1)).toBe(2);
    const groups = splitDays(week, 2);
    expect(groups.flat()).toEqual(dayBlocks(week).map((b) => b.date));
    expect(groups.every((g) => g.length > 0)).toBe(true);
    const messages = parted(week, 2);
    for (const message of messages) within(message);
    expect(hasButton(messages[0] as never)).toBe(false);
    expect(hasButton(messages[1] as never)).toBe(true);
  });

  it("Renton with three shown and +97 more on every session still splits into parts that each fit", () => {
    const week = arenaWeek("snoking-renton", 3, 97);
    const count = partsFor(week, 1);
    expect(count).toBeGreaterThan(1);
    const messages = parted(week, count);
    for (const message of messages) {
      within(message);
      expectRich(message);
    }
    expect(splitDays(week, count).flat()).toEqual(
      dayBlocks(week).map((b) => b.date),
    );
  });

  it("Kirkland and Kraken at the worst load fit their parts", () => {
    for (const id of ["snoking-kirkland", "kraken"]) {
      const week = arenaWeek(id, 3, 97);
      const parts = partsFor(week, 1);
      for (const message of parted(week, parts)) within(message);
    }
  });

  it("Kirkland with three shown fits one message from Wednesday", () => {
    const week = arenaWeek("snoking-kirkland", 3, 0, "2026-12-16");
    expect(partsFor(week, 1)).toBe(1);
    within(all(week));
  });

  it("growing goers from 0 to 3 never reorders days and never lowers the count", () => {
    let previous = 1;
    for (const goers of [0, 1, 2, 3]) {
      const week = arenaWeek("snoking-renton", goers);
      previous = partsFor(week, previous);
      expect(splitDays(week, previous).flat()).toEqual(
        dayBlocks(week).map((b) => b.date),
      );
    }
    expect(previous).toBe(2);
  });

  it("dropping goers keeps the count, and both parts stay non-empty while days >= parts", () => {
    const busy = partsFor(arenaWeek("snoking-renton", 3), 1);
    const quiet = arenaWeek("snoking-renton", 0);
    expect(partsFor(quiet, busy)).toBe(busy);
    for (const days of splitDays(quiet, busy))
      expect(days.length).toBeGreaterThan(0);
  });

  it("on Sunday with parts 2, part 1 renders nothing and part 2 is headed with the name alone", () => {
    const week = arenaWeek("snoking-renton", 3, 0, "2026-12-20");
    expect(splitDays(week, 2)).toEqual([[], ["2026-12-20"]]);
    const [one, two] = rawParts(week, 2);
    expect(one).toBeNull();
    expect(texts(must(two))[0]).toBe("### Sno-King Renton");
    expect(texts(must(two))[1]).toContain("**Sun, Dec 20**");
    expect(json(two)).toContain(goingButtonId(WEEK_MONDAY, "snoking-renton"));
  });

  it("when later parts' days are all past, the last part with content carries the button and 'continued' only follows content", () => {
    const week = arenaWeek("snoking-renton", 3, 97, "2026-12-14");
    const fixed = splitDays(week, 3);
    const later = { ...week, today: fixed[2]?.[0] ?? "2026-12-20" };
    const messages = [1, 2, 3].map((n) =>
      arenaMessage(later, n, 3, fixed[n - 1] ?? []),
    );
    expect(messages[0]).toBeNull();
    expect(messages[1]).toBeNull();
    const last = must(messages[2]);
    expect(texts(last)[0]).toBe("### Sno-King Renton");
    expect(hasButton(last)).toBe(true);
    // Only the first part is gone: the second is headed with the name alone.
    const mid = { ...week, today: fixed[1]?.[0] ?? "2026-12-20" };
    const [a, b, c] = [1, 2, 3].map((n) =>
      arenaMessage(mid, n, 3, fixed[n - 1] ?? []),
    );
    expect(a).toBeNull();
    expect(texts(must(b))[0]).toBe("### Sno-King Renton");
    expect(hasButton(must(b))).toBe(false);
    expect(texts(must(c))[0]).toBe("### Sno-King Renton · continued");
    expect(hasButton(must(c))).toBe(true);
  });

  it("stale and empty states render on one part only when the count is above 1", () => {
    const stale = {
      ...arenaWeek("kraken", 0),
      status: { id: "kraken", fetchedAt: null, stale: false },
    };
    const empty = { ...arenaWeek("kraken", 0), sessions: [] };
    for (const week of [stale, empty]) {
      const out = [1, 2, 3].map((n) => arenaMessage(week, n, 3, []));
      expect(out.filter(Boolean)).toHaveLength(1);
      expect(out[0]).not.toBeNull();
    }
  });

  it("a week with every remaining day past but earlier days had sessions says no sessions, once", () => {
    const week = { ...arenaWeek("lynnwood", 0), today: "2026-12-20" };
    const none = {
      ...week,
      sessions: week.sessions.filter(
        (s) => localDate(s.startsAt, LA) < "2026-12-20",
      ),
    };
    const out = [1, 2].map((n) => arenaMessage(none, n, 2, []));
    expect(texts(must(out[0])).at(-1)).toBe("No Stick and Puck Dec 20");
    expect(out[1]).toBeNull();
  });

  it("every part of a split passes expectRich, and the budget is under the limit", () => {
    const week = arenaWeek("snoking-renton", 3, 97);
    const count = partsFor(week, 1);
    for (const message of parted(week, count)) {
      expectRich(message);
      expect(messageSize(message).text).toBeLessThanOrEqual(BUDGET.text);
    }
    expect(BUDGET.text).toBeLessThan(LIMITS.text);
  });

  it("propagates an error that is not the builder's length validation", () => {
    const week = arenaWeek("lynnwood", 0);
    const broken = { ...week, going: new Map() } as ArenaWeek;
    Object.defineProperty(broken, "rink", {
      get() {
        throw new TypeError("boom");
      },
    });
    expect(() => splitDays(broken, 2)).toThrow("boom");
  });

  it("continues a busy day between sessions and keeps every time and its names together", () => {
    const week = arenaWeek("snoking-renton", 3, 97);
    const huge = {
      ...week,
      sessions: Array.from({ length: 200 }, (_, i) => ({
        ...(week.sessions[0] as (typeof week.sessions)[number]),
        ref: `x${i}`,
        startsAt: (week.sessions[0]?.startsAt ?? 0) + i * 60,
        endsAt: (week.sessions[0]?.endsAt ?? 0) + i * 60,
      })),
    };
    for (const s of huge.sessions) huge.going.set(sessionKey(s), goerIds(3));
    const parts = partsFor(huge, 1);
    expect(parts).toBeGreaterThan(1);
    const messages = parted(huge, parts);
    for (const [index, message] of messages.entries()) {
      within(message);
      expect(hasButton(message)).toBe(index === messages.length - 1);
      expect(texts(message).join("\n")).toContain("**Mon, Dec 14**");
    }
    const rendered = messages.flatMap(texts).join("\n");
    const starts = [...rendered.matchAll(/<t:(\d+):t> to/g)].map((match) =>
      Number(match[1]),
    );
    expect(starts).toEqual(huge.sessions.map((session) => session.startsAt));
  });
});

describe("drop-in lines", () => {
  const S = zonedEpoch("2026-12-14", "10:00:00", LA) ?? 0;
  const E = S + 3600;
  const one = (
    week: ArenaWeek,
    extra: Partial<Session>,
    sessions = 1,
  ): ArenaWeek => ({
    ...week,
    sessions: week.sessions.slice(0, sessions).map((s) => ({
      ...s,
      startsAt: S,
      endsAt: E,
      ...extra,
    })),
  });
  const day = (week: ArenaWeek) => dayBlocks(week)[0]?.text.split("\n") ?? [];
  const base = () => ({
    ...dropInWeek("kraken", 0),
    now: 0,
    today: "2026-12-14",
  });
  const clean = (extra: Partial<Session>) => {
    const week = one(base(), extra);
    const [s] = week.sessions;
    if (s) {
      s.surface = undefined;
      s.spots = undefined;
      s.goalies = undefined;
      s.name = undefined;
      Object.assign(s, extra);
    }
    return week;
  };

  const base2 = () => ({
    ...dropInWeek("kraken", 0),
    now: 0,
    today: "2026-12-14",
  });
  it("a drop-in line names the sheet and the variant", () => {
    const week = {
      ...one(base(), { surface: "Rink 2", name: "Novice" }, 2),
    };
    week.sessions[1] = {
      ...(week.sessions[1] as Session),
      surface: "Rink 1",
      name: "*Lunch*",
      ref: "b",
    };
    const lines = day(week);
    expect(lines).toContain(`<t:${S}:t> to <t:${E}:t> · Rink 2 · Novice`);
    expect(lines.join("\n")).toContain("· Rink 1 · \\*Lunch\\*");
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

  it("the spots line sits beneath the session and above going", () => {
    const week = one(base(), { name: "SKAHL beginner" });
    week.going.set(sessionKey(week.sessions[0] as Session), ["9"]);
    const lines = day(week);
    expect(lines[1]).toBe(`<t:${S}:t> to <t:${E}:t> · Rink 1 · SKAHL beginner`);
    expect(lines[2]).toBe("-# 12 skater spots left · 1 goalie spot left");
    expect(lines[3]).toMatch(/^-# .*Going 1/);
    const started = { ...week, now: (S + 1) * 1000 };
    expect(day(started).join("\n")).not.toContain("spot");
    const bare = clean({});
    expect(day(bare)).toHaveLength(2);
  });

  it("a group session names itself", () => {
    const named = one(base(), { group: "named", name: "SKAHL beginner" });
    expect(day(named)[1]).toBe(
      `<t:${S}:t> to <t:${E}:t> · Rink 1 · SKAHL beginner`,
    );
    const unnamed = clean({ group: "female" });
    expect(day(unnamed)[1]).toBe(`<t:${S}:t> to <t:${E}:t> · Female only`);
    const sp = {
      ...arenaWeek("kraken", 0),
      now: 0,
      today: "2026-12-14",
    };
    const grouped = one(sp, {
      group: "female",
      spots: { left: 17, capacity: 20 },
    });
    expect(day(grouped)[1]).toBe(
      `<t:${S}:t> to <t:${E}:t> · Rink 1 · Female only · 17 left`,
    );
  });

  it("keeps a named skate’s invitation requirement in the message and picker", () => {
    for (const row of [
      {
        name: "SOG 60+",
        group: "45-plus",
        posting: { audience: "invite-only" },
      },
      { name: "Private skate", group: "invite-only" },
    ] as const) {
      const week = one(base(), row);
      const text = day(week)[1];
      expect(text).toContain(row.name);
      expect(text).toContain("Invite only");
      expect(text).not.toContain("45 and over");
      const pick = arenaOptions(week, 0)[0];
      expect(pick?.label).toContain(row.name);
      expect(pick?.description).toContain("Invite only");
    }
  });
  it("shows the posted audience and gear in both Discord views", () => {
    const week = one(
      { ...arenaWeek("kraken", 0), now: 0, today: "2026-12-14" },
      {
        surface: "Rink 1",
        group: "female",
        posting: {
          audience: "women-nonbinary",
          fullGear: true,
          bringPucks: true,
        },
      },
    );
    const text = day(week).join("\n");
    for (const entry of [text, arenaOptions(week, 0)[0]?.description]) {
      expect(entry).toContain("Women, girls and nonbinary players");
      expect(entry).toContain("Full gear · Bring your own pucks");
      expect(entry).not.toContain("Female only");
    }
  });

  it("headings", () => {
    const sp = arenaWeek("kraken", 0);
    const di = dropInWeek("kraken", 0);
    expect(arenaHeading(sp)).toBe("Kraken Community Iceplex");
    expect(arenaHeading({ ...di, titled: true })).toBe(
      "Drop in · Kraken Community Iceplex",
    );
    expect(arenaHeading({ ...sp, titled: true })).toBe(
      "Stick and Puck · Kraken Community Iceplex",
    );
    for (const week of [sp, di])
      expect(texts(all(week))[0]).toBe("### Kraken Community Iceplex");
    const titled = { ...arenaWeek("snoking-renton", 3, 97), titled: true };
    const count = partsFor(titled, 1);
    expect(count).toBeGreaterThan(1);
    const out = parted(titled, count);
    expect(texts(out[0] as Message)[0]).toBe(
      "### Stick and Puck · Sno-King Renton",
    );
    expect(texts(out[1] as Message)[0]).toBe(
      "### Stick and Puck · Sno-King Renton · continued",
    );
  });

  it("no drop-ins this week", () => {
    const week = { ...dropInWeek("olympicview", 0), sessions: [] };
    expect(texts(all(week))).toEqual([
      "### Olympicview Arena",
      "No drop in Dec 14 to 20",
    ]);
    const sp = { ...arenaWeek("olympicview", 0), sessions: [] };
    expect(texts(all(sp)).at(-1)).toBe("No Stick and Puck Dec 14 to 20");
  });

  it("the drop-in button", () => {
    const message = all(dropInWeek("kraken", 0));
    expect(json(message)).toContain(
      '"custom_id":"sp:dropin:2026-12-14:kraken"',
    );
    expect(json(message)).toContain("I’m going");
    expect(goingButtonId("2026-12-14", "kraken")).toBe(
      "sp:going:2026-12-14:kraken",
    );
  });

  it("Sno-King drop-in links its drop-in calendar", () => {
    const week = dropInWeek("snoking-renton", 0);
    const rink = week.rink;
    expect(rink.dropInUrl).toBeTruthy();
    expect(json(all(week))).toContain(`"url":"${rink.dropInUrl}"`);
    expect(json(all(arenaWeek("snoking-renton", 0)))).toContain(
      `"url":"${rink.url}"`,
    );
    const kraken = dropInWeek("kraken", 0);
    expect(json(all(kraken))).toContain(`"url":"${kraken.rink.url}"`);
  });

  it("a full drop-in week fits, split on whole days with each spots and going line kept to its session", () => {
    for (const { id: rinkId } of SEATTLE.rinks.filter((r) => r.dropIn))
      for (const goers of [
        [0, 0],
        [3, 0],
        [3, 97],
      ] as const) {
        const week = dropInWeek(rinkId, goers[0], goers[1]);
        const count = partsFor(week, 1);
        if (rinkId === "snoking-renton" && goers[1] === 97)
          expect(count).toBe(3);
        const split = splitDays(week, count);
        expect(split.flat()).toEqual(dayBlocks(week).map((b) => b.date));
        const lines: string[] = [];
        for (const message of parted(week, count)) {
          expectRich(message);
          const size = messageSize(message);
          expect(size.text).toBeLessThanOrEqual(BUDGET.text);
          expect(size.components).toBeLessThanOrEqual(BUDGET.components);
          for (const block of texts(message).filter((t) =>
            t.startsWith("**"),
          )) {
            const rows = block.split("\n");
            expect(rows[1]).toMatch(/^<t:/);
            lines.push(...rows.slice(1));
          }
        }
        const sessions = lines.filter((l) => l.startsWith("<t:")).length;
        expect(sessions).toBe(week.sessions.length);
        lines.forEach((l, i) => {
          if (l.startsWith("-# ")) expect(lines[i - 1]).toMatch(/^(<t:|-# )/);
        });
        expect(lines.filter((l) => l.includes(" spot")).length).toBe(sessions);
        if (goers[0] + goers[1] > 0)
          expect(lines.filter((l) => l.includes("Going")).length).toBe(
            sessions,
          );
      }
  });

  it("a drop-in continuation is headed with the kind when titled and the name alone otherwise", () => {
    const week = dropInWeek("snoking-renton", 3, 97);
    const out = parted(week, partsFor(week, 1));
    expect(texts(out[0] as Message)[0]).toBe("### Sno-King Renton");
    expect(texts(out[1] as Message)[0]).toBe("### Sno-King Renton · continued");
    const titled = { ...week, titled: true };
    const two = parted(titled, partsFor(titled, 1));
    expect(texts(two[0] as Message)[0]).toBe("### Drop in · Sno-King Renton");
    expect(texts(two[1] as Message)[0]).toBe(
      "### Drop in · Sno-King Renton · continued",
    );
  });

  it("a drop-in arena that did not load says Schedule not available and links its drop-in calendar", () => {
    const week = {
      ...dropInWeek("snoking-renton", 0),
      status: { id: "snoking-renton", fetchedAt: null, stale: false },
    };
    const message = all(week);
    expectRich(message);
    expect(texts(message)).toContain("Schedule not available");
    expect(json(message)).toContain("Arena site");
    expect(json(message)).toContain(`"url":"${week.rink.dropInUrl}"`);
    expect(hasButton(message)).toBe(false);
  });

  it("orders drop-ins at the same time and sheet by name", () => {
    const week = base2();
    const [first] = week.sessions;
    const mk = (name: string | undefined, ref: string): Session => ({
      ...(first as Session),
      name,
      ref,
      surface: undefined,
    });
    for (const order of [
      [mk("Novice", "a"), mk(undefined, "b"), mk("SKAHL beginner", "c")],
      [mk("SKAHL beginner", "c"), mk("Novice", "a"), mk(undefined, "b")],
    ]) {
      const lines = (dayBlocks({ ...week, sessions: order })[0]?.text ?? "")
        .split("\n")
        .filter((l) => l.startsWith("<t:"));
      expect(lines.map((l) => l.split(" · ")[1])).toEqual([
        undefined,
        "Novice",
        "SKAHL beginner",
      ]);
    }
  });
});

describe("the going line on a drop-in", () => {
  const ids = goerIds(10);
  const lineWith = (going: string[], goalies: string[]) => {
    const week = dropInWeek("snoking-renton", 0);
    const [first] = week.sessions;
    if (!first) throw new Error("fixture");
    week.going.set(sessionKey(first), going);
    week.goalies = new Map([[sessionKey(first), goalies]]);
    return {
      week,
      lines: texts(all(week))
        .join("\n")
        .split("\n")
        .filter((l) => l.startsWith("-# ") && l.includes("Going")),
    };
  };
  const at = (n: number) => `<@${ids[n]}>`;

  it("skaters only: as before", () => {
    const { lines } = lineWith([ids[0] as string, ids[1] as string], []);
    expect(lines).toEqual([expect.stringMatching(/Going 2 · <@\d+> <@\d+>$/)]);
    expect(lines[0]).not.toContain("goalie");
  });

  it("goalies only: after the word goalie", () => {
    const { lines } = lineWith([ids[2] as string], [ids[2] as string]);
    expect(lines).toEqual([expect.stringMatching(/Going 1 · goalie /)]);
    expect(lines[0]).toContain(`goalie ${at(2)}`);
  });

  it("both: skaters first, then the goalies; the count is everyone", () => {
    const { lines } = lineWith(
      [ids[0], ids[1], ids[2]] as string[],
      [ids[1]] as string[],
    );
    expect(lines[0]).toMatch(/Going 3 · /);
    expect(lines[0]?.endsWith(`${at(0)} ${at(2)} · goalie ${at(1)}`)).toBe(
      true,
    );
  });

  it("none: no line", () => {
    expect(lineWith([], []).lines).toEqual([]);
  });

  it("long lists of both stay within the budget", () => {
    const week = dropInWeek("snoking-renton", 3, 97);
    for (const [key, users] of week.going)
      week.goalies = new Map([
        ...(week.goalies ?? []),
        [key, users.slice(0, 40)],
      ]);
    const count = partsFor(week, 1);
    for (const message of parted(week, count)) {
      expectRich(message);
      expect(messageSize(message).text).toBeLessThanOrEqual(BUDGET.text);
    }
  });
});
