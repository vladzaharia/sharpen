import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { messageSize } from "../src/discord-layout";
import type { Message } from "../src/protocol";
import { type ArenaWeek, horizonOf } from "../src/stick-puck/arena-week";
import { arenaHash } from "../src/stick-puck/posts";
import { arenaMessage } from "../src/stick-puck/render";
import { localDate } from "../src/stick-puck/time";
import { timesOf } from "../src/stick-puck/times";
import { messageViolations } from "./message-rules";
import { arenaWeek, dropInWeek, WEEK_MONDAY } from "./stick-puck-fixtures";
import {
  drainScale,
  listDays,
  listedFrom,
  scaleCalls,
  scaleFeed,
  startScale,
  useScale,
} from "./support/rink-scale";

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const START = Date.parse("2026-12-01T16:00:00Z");
const T02 = "t02.scale.test";
/** A t02 rink: r40. */
const RINK = "r40";

/** Starts the feed with only the token rinks due, so a test sees their requests alone. */
async function startToken() {
  await startScale();
  await runInDurableObject(scaleFeed(), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE rink_kinds SET next_attempt=? WHERE rink_id<='r30'",
      START + 48 * HOUR,
    );
  });
}
const statusOf = async (monday: string, kind = "stick-puck") =>
  (await scaleFeed().week(monday)).rinks.find(
    (r) => r.id === RINK && r.kind === kind,
  );
const rowsFrom = (day: string) =>
  runInDurableObject(scaleFeed(), (_i, state) =>
    state.storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sessions WHERE rink_id=? AND kind='stick-puck' AND starts_at>=?",
        RINK,
        Date.parse(`${day}T08:00:00Z`) / 1000,
      )
      .one(),
  ).then((row) => row.n);

describe("the listing horizon in the feed", () => {
  useScale({ token: true });

  it("stores where the source lists to, keeps later rows, and follows the horizon", async () => {
    listDays(T02, 9);
    await startToken();
    await drainScale(START + HOUR);
    const first = await scaleFeed().week("2026-12-07");
    const status = await statusOf("2026-12-07");
    expect(status?.listedTo).toBe("2026-12-09");
    // The week of today is listed in full, and so is its stored horizon-free read for a plain rink.
    expect(first.rinks.find((r) => r.id === "r01")?.listedTo).toBeUndefined();
    expect(await rowsFrom("2026-12-10")).toBe(0);

    listDays(T02, 13);
    await drainScale(START + 8 * HOUR);
    const longer = await scaleFeed().week("2026-12-07");
    expect(longer.rinks.find((r) => r.id === RINK)?.listedTo).toBe(
      "2026-12-13",
    );
    expect(longer.version).not.toBe(first.version);
    const stored = await rowsFrom("2026-12-10");
    expect(stored).toBeGreaterThan(0);

    listDays(T02, 9);
    await drainScale(START + 14 * HOUR);
    const shorter = await scaleFeed().week("2026-12-07");
    expect(shorter.rinks.find((r) => r.id === RINK)?.listedTo).toBe(
      "2026-12-09",
    );
    expect(await rowsFrom("2026-12-10")).toBe(stored);
  });

  it("the version only moves with the horizon", async () => {
    listDays(T02, 9);
    await startToken();
    await drainScale(START + HOUR);
    const first = await scaleFeed().week("2026-12-07");
    await drainScale(START + 8 * HOUR);
    const again = await scaleFeed().week("2026-12-07");
    expect(again.rinks.find((r) => r.id === RINK)?.listedTo).toBe("2026-12-09");
    expect(again.version).toBe(first.version);
  });

  it("reads the horizon against the first page's request", async () => {
    listDays(T02, 13);
    await startToken();
    await drainScale(START + HOUR);
    const keys = scaleCalls
      .filter((c) => c.host === T02 && c.path.startsWith("/data/"))
      .map((c) => new URLSearchParams(c.body ?? "").get("nextKey"));
    expect(new Set(keys).size).toBeGreaterThan(1);
    expect(listedFrom.length).toBeGreaterThan(0);
    expect(listedFrom.every((key) => key === keys[0])).toBe(true);
  });

  it("a legacy database keeps its rows and gets the column empty", async () => {
    await runInDurableObject(scaleFeed(), (_i, state) => {
      const sql = state.storage.sql;
      sql.exec("DROP TABLE rink_kinds");
      sql.exec(
        "CREATE TABLE rinks (id TEXT PRIMARY KEY, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0)",
      );
      sql.exec(
        "INSERT INTO rinks VALUES ('r40', 1796300000000, 1796300000000, NULL, 2, 1796999999999)",
      );
    });
    const { RinkFeed } = await import("../src/stick-puck/feed");
    const row = await runInDurableObject(scaleFeed(), (_i, state) => {
      new RinkFeed(state, (_i as unknown as { env: never }).env);
      return state.storage.sql
        .exec<{
          last_success: number;
          failures: number;
          listed_to: string | null;
        }>(
          "SELECT last_success, failures, listed_to FROM rink_kinds WHERE rink_id='r40' AND kind='stick-puck'",
        )
        .one();
    });
    expect(row).toEqual({
      last_success: 1796300000000,
      failures: 2,
      listed_to: null,
    });
  });

  it("an existing database gets the column", async () => {
    await runInDurableObject(scaleFeed(), (_i, state) => {
      const sql = state.storage.sql;
      sql.exec("ALTER TABLE rink_kinds DROP COLUMN listed_to");
      expect(
        sql
          .exec<{ name: string }>("PRAGMA table_info(rink_kinds)")
          .toArray()
          .map((c) => c.name),
      ).not.toContain("listed_to");
    });
    // A new instance runs the constructor's migration on the same storage.
    const { RinkFeed } = await import("../src/stick-puck/feed");
    await runInDurableObject(scaleFeed(), (_i, state) => {
      new RinkFeed(state, (_i as unknown as { env: never }).env);
      expect(
        state.storage.sql
          .exec<{ name: string }>("PRAGMA table_info(rink_kinds)")
          .toArray()
          .map((c) => c.name),
      ).toContain("listed_to");
    });
  });
});

describe("the arena message of a listing horizon", () => {
  const text = (message: Message) => JSON.stringify(message);
  const rules = (message: Message) =>
    expect(messageViolations(message)).toEqual([]);
  /** The week as a source with that horizon returns it: nothing after the last listed day. */
  const withHorizon = (week: ArenaWeek, listedTo: string): ArenaWeek => ({
    ...week,
    sessions: week.sessions.filter(
      (s) => localDate(s.startsAt, week.pack.timeZone) <= listedTo,
    ),
    status: { ...week.status, listedTo },
  });
  /** A day before the week, so the week is one still to come. */
  const EARLY = "2026-12-10";
  const whole = (week: ArenaWeek) => arenaMessage(week);

  it("derives the state from one function", () => {
    const status = (listedTo?: string) => ({ listedTo });
    const early = "2026-12-10";
    const read = (listedTo: string | undefined, today = early) =>
      horizonOf(status(listedTo), WEEK_MONDAY, today);
    expect(read(undefined)).toEqual({ state: "listed" });
    expect(read("2026-12-20")).toEqual({ state: "listed" });
    // Sunday lists the whole week; Monday lists one day; the day before lists none of it.
    expect(read("2026-12-20")).toEqual({ state: "listed" });
    expect(read("2026-12-14")).toEqual({
      state: "partial",
      through: "2026-12-14",
    });
    expect(read("2026-12-13")).toEqual({ state: "not-listed" });
    expect(read("2026-12-16")).toEqual({
      state: "partial",
      through: "2026-12-16",
    });
    // In the week under way the horizon runs from today.
    expect(read("2026-12-16", "2026-12-15")).toEqual({
      state: "partial",
      through: "2026-12-16",
    });
    expect(read("2026-12-20", "2026-12-17")).toEqual({ state: "listed" });
    // A horizon before today is old, not a week that is not listed.
    expect(read("2026-12-15", "2026-12-16")).toEqual({ state: "listed" });
    expect(read("2026-12-13", WEEK_MONDAY)).toEqual({ state: "listed" });
  });

  it("says the arena has not listed it, with the site link and no press, when none of the week is listed", () => {
    const week = withHorizon(arenaWeek("kraken", 0, 0, EARLY), "2026-12-13");
    const message = whole(week);
    rules(message);
    expect(text(message)).toContain(
      "Kraken Community Iceplex has not listed Stick and Puck yet",
    );
    expect(text(message)).toContain("Dec 14 to 20");
    expect(text(message)).toContain('"style":5');
    expect(text(message)).not.toContain('"custom_id"');
  });

  it("shows the listed days, then Listed through, when the week is partly listed", () => {
    const week = withHorizon(arenaWeek("kraken", 0), "2026-12-16");
    const message = whole(week);
    rules(message);
    expect(text(message)).toContain("Listed through Wed, Dec 16");
    expect(new Set(timesOf(week).map(({ date }) => date))).toEqual(
      new Set(["2026-12-14", "2026-12-15", "2026-12-16"]),
    );
    expect(text(message)).toContain('"custom_id"');
  });

  it("a week listed in full reads as before", () => {
    const base = arenaWeek("kraken", 0);
    expect(text(whole(withHorizon(base, "2026-12-20")))).toBe(
      text(whole(base)),
    );
  });

  it("an empty listed part says how far the arena has listed", () => {
    for (const [of, none] of [
      [arenaWeek, "No Stick and Puck"],
      [dropInWeek, "No Drop-in"],
    ] as const) {
      const week = {
        ...withHorizon(of("kraken", 0), "2026-12-16"),
        sessions: [],
      };
      // The rest of the week may still come, so it never says there are none.
      expect(text(whole(week))).not.toContain(none);
      expect(text(whole(week))).toContain("is listed through Wed, Dec 16");
    }
  });

  it("a failed source says the times can't be read, not that none are listed", () => {
    const week = withHorizon(arenaWeek("kraken", 0, 0, EARLY), "2026-12-13");
    const failed = { ...week, status: { ...week.status, fetchedAt: null } };
    expect(text(whole(failed))).toContain("can't be read right now");
    expect(text(whole(failed))).not.toContain("has not listed");
  });

  it("the post is edited as what it shows changes, and only then", () => {
    const early = arenaWeek("kraken", 0, 0, EARLY);
    const at = (listedTo: string, base = early) =>
      arenaHash(withHorizon(base, listedTo));
    // Fully listed: the date a daily horizon has reached is not shown.
    expect(at("2026-12-20")).toBe(at("2026-12-27"));
    expect(at("2026-12-20")).toBe(arenaHash(early));
    // Not listed: nor is how far before the week it stops.
    expect(at("2026-12-12")).toBe(at("2026-12-13"));
    expect(at("2026-12-13")).not.toBe(arenaHash(early));
    // Partly listed: the through-date is shown.
    expect(at("2026-12-16")).toBe(at("2026-12-16"));
    expect(at("2026-12-16")).not.toBe(at("2026-12-17"));
    // Partial to listed changes it once.
    expect(at("2026-12-19")).not.toBe(at("2026-12-20"));
    expect(at("2026-12-20")).toBe(at("2026-12-27"));
    expect(at("2026-12-13")).not.toBe(at("2026-12-16"));
  });

  it("sessions past the through-date neither show nor edit the post", () => {
    const base = arenaWeek("kraken", 0, 0, EARLY);
    const moved = {
      ...base,
      status: { ...base.status, listedTo: "2026-12-16" },
    };
    expect([...new Set(timesOf(moved).map(({ date }) => date))]).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
    ]);
    expect(text(whole(moved))).toContain("Listed through Wed, Dec 16");
    const fewer = withHorizon(base, "2026-12-16");
    expect(arenaHash(moved)).toBe(arenaHash(fewer));
  });

  it("a horizon already behind today is not a week that is not listed", () => {
    const base = arenaWeek("kraken", 0, 0, "2026-12-16");
    const stale = { ...base.status, listedTo: "2026-12-15" };
    const healthy = { ...base, status: stale };
    const shown = text(whole(healthy));
    expect(shown).not.toContain("not listed");
    expect(shown).not.toContain("Listed through");
    expect(timesOf(healthy).map(({ date }) => date)).toContain("2026-12-16");
    for (const status of [
      { ...stale, fetchedAt: null },
      { ...stale, stale: true },
    ])
      expect(text(whole({ ...base, status }))).toContain(
        "can't be read right now",
      );
    expect(arenaHash(healthy)).toBe(arenaHash(base));
  });

  it("keeps a busy, partly listed week within one message's limits", () => {
    const base = withHorizon(arenaWeek("kraken", 6, 4), "2026-12-19");
    const message = whole(base);
    rules(message);
    expect(messageSize(message).text).toBeLessThanOrEqual(4000);
    expect(messageSize(message).components).toBeLessThanOrEqual(40);
    expect(text(message)).toContain("Listed through Sat, Dec 19");
  });
});
