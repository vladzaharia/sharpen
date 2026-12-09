import { describe, expect, it } from "vitest";
import { messageSize } from "../src/discord-layout";
import { daysmart } from "../src/stick-puck/adapters/daysmart";
import { LIMITS, partsFor, splitDays } from "../src/stick-puck/layout";
import { SEATTLE } from "../src/stick-puck/packs";
import {
  type ArenaWeek,
  arenaMessage,
  dayBlocks,
  dayLabel,
  goingButtonId,
  weekRange,
} from "../src/stick-puck/render";
import { sessionKey } from "../src/stick-puck/types";
import { expectRich } from "./discord-expect";
import {
  arenaWeek,
  goerIds,
  krakenDoc,
  WEEK_MONDAY,
} from "./stick-puck-fixtures";

const texts = (message: ReturnType<typeof arenaMessage>): string[] => {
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
const json = (value: unknown) => JSON.stringify(value);
const hasButton = (message: ReturnType<typeof arenaMessage>) =>
  json(message).includes('"custom_id"');
const all = (week: ArenaWeek) => {
  const days = dayBlocks(week).map((b) => b.date);
  return arenaMessage(week, 1, 1, days);
};
const parted = (week: ArenaWeek, parts: number) =>
  splitDays(week, parts).map((days, i) =>
    arenaMessage(week, i + 1, parts, days),
  );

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
    const sessions = daysmart.parse([rink], json(krakenDoc()), SEATTLE);
    return {
      pack: SEATTLE,
      rink,
      monday: "2026-11-30",
      today: "2026-11-30",
      sessions,
      status: { id: "kraken", fetchedAt: 1, stale: false },
      going: new Map<string, string[]>(),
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

  it("Renton shows Small Ice on a day it also runs Large Ice", () => {
    const week = arenaWeek("snoking-renton", 0);
    const text = texts(all(week)).join("\n");
    expect(text).toContain(" · Small Ice");
    expect(text).toContain(" · Large Ice");
    const mondayOnly = dayBlocks({
      ...week,
      sessions: week.sessions.filter((s) => s.ref.endsWith("-0-0")),
    });
    expect(mondayOnly[0]?.text).not.toContain(" · ");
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
  });

  it("past days drop from Wednesday", () => {
    const week = arenaWeek("lynnwood", 0, 0, "2026-12-16");
    const dates = dayBlocks(week).map((b) => b.date);
    expect(dates[0]).toBe("2026-12-16");
    expect(dates).not.toContain("2026-12-15");
    const over = { ...week, today: "2026-12-21" };
    expect(texts(all(over)).at(-1)).toBe("No Stick and Puck Dec 14 to 20");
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

describe("continuation split", () => {
  const within = (message: ReturnType<typeof arenaMessage>) => {
    const size = messageSize(message);
    expect(size.text).toBeLessThanOrEqual(LIMITS.text);
    expect(size.components).toBeLessThanOrEqual(LIMITS.components);
    return size;
  };

  it("every arena with no goers is one message", () => {
    for (const id of [
      "snoking-renton",
      "snoking-kirkland",
      "snoking-snoqualmie",
      "kraken",
      "lynnwood",
      "everett",
      "olympicview",
    ]) {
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

  it("on Sunday with parts 2, part 1 is empty and part 2 holds Sunday", () => {
    const week = arenaWeek("snoking-renton", 3, 0, "2026-12-20");
    expect(splitDays(week, 2)).toEqual([[], ["2026-12-20"]]);
    const [one, two] = parted(week, 2);
    expect(texts(one as never)).toEqual(["### Sno-King Renton"]);
    expect(texts(two as never)[1]).toContain("**Sun, Dec 20**");
  });

  it("throws when one day alone breaks a limit", () => {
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
    expect(() => partsFor(huge, 1)).toThrow("stick-puck arena does not fit");
  });
});
