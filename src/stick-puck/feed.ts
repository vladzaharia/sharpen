import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import type { Env } from "../env";
import { budgetValue, MIN_GAP_MS } from "../team/league/feed";
import { allowed, parseRobots, ROBOTS_AGENT } from "../team/league/robots";
import { sha256Hex } from "../team/league/util";
import { ADAPTERS, planPack } from "./adapters";
import { fetchSource } from "./fetch";
import { packOf } from "./packs";
import {
  addDays,
  FEED_HORIZON_DAYS,
  localDate,
  mondayOf,
  weekBounds,
} from "./time";
import type {
  Pack,
  RinkStatus,
  Session,
  SourceRequest,
  WeekSnapshot,
} from "./types";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PRUNE_MS = 14 * DAY;
const REFRESH_MS = 6 * HOUR;
/** A source whose sessions carry spots is asked every hour, every 2 hours when a refresh took more than one page. */
const SPOTS_REFRESH_MS = HOUR;
const SPOTS_PAGED_REFRESH_MS = 2 * HOUR;
const STALE_MS = 24 * HOUR;
const ROBOTS_TTL_MS = 24 * HOUR;
const BACKOFF_FIRST_MS = 15 * MINUTE;
const DEFAULT_BUDGET = 100;
const CURSOR_TTL_MS = HOUR;
const WINDOW_WEEKS = 8;

type Robots = { text: string; readAt: number };
type Budget = { day: string; sent: number; logged?: boolean };
type Cursor = {
  request: SourceRequest;
  rinkIds: string[];
  sessions: Session[];
  pages?: number;
  from: string;
  to: string;
  startedAt?: number;
};
type RinkRow = {
  id: string;
  last_success: number | null;
  next_attempt: number;
  failures: number;
};
type SessionRow = {
  rink_id: string;
  ref: string;
  starts_at: number;
  ends_at: number;
  surface: string | null;
  spots_left: number | null;
  spots_capacity: number | null;
};

const log = (event: string, fields: Record<string, unknown>) =>
  console.warn(JSON.stringify({ event, ...fields }));

/** Epoch seconds of 00:00 on a pack-local date. */
const dayStart = (date: string, timeZone: string) =>
  Math.floor(
    Temporal.PlainDate.from(date).toZonedDateTime(timeZone).epochMilliseconds /
      1000,
  );

/** One per pack, named by pack id: fetches the rinks politely and serves week snapshots. */
export class RinkFeed extends DurableObject<Env> {
  private running: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (rink_id TEXT NOT NULL, ref TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, surface TEXT, spots_left INTEGER, spots_capacity INTEGER, PRIMARY KEY(rink_id, ref));
      CREATE TABLE IF NOT EXISTS rinks (id TEXT PRIMARY KEY, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0);
    `);
    // Tables made before spots lack the columns.
    const columns = ctx.storage.sql
      .exec<{ name: string }>("PRAGMA table_info(sessions)")
      .toArray()
      .map((c) => c.name);
    for (const column of ["spots_left", "spots_capacity"])
      if (!columns.includes(column))
        ctx.storage.sql.exec(
          `ALTER TABLE sessions ADD COLUMN ${column} INTEGER`,
        );
  }

  private get sql() {
    return this.ctx.storage.sql;
  }
  private get kv() {
    return this.ctx.storage.kv;
  }
  private get on() {
    return this.env.RINK_FETCH === "on";
  }
  private get gap() {
    return MIN_GAP_MS;
  }

  /** The spacing after a request to the host: the constant, or its robots.txt Crawl-delay when longer. */
  private hostGap(host: string) {
    const robots = this.kv.get<Robots>(`robots:${host}`);
    const delay = robots
      ? (parseRobots(robots.text, ROBOTS_AGENT).crawlDelayMs ?? 0)
      : 0;
    return Math.max(this.gap, delay);
  }

  /** When the host may be sent to again. */
  private hostReady(host: string) {
    return (this.kv.get<number>(`sentAt:${host}`) ?? 0) + this.hostGap(host);
  }

  /** Loads the pack; rinks that left it lose their rows and sessions. */
  private pack(): Pack | undefined {
    const pack = packOf(this.ctx.id.name);
    if (pack) {
      for (const rink of pack.rinks)
        this.sql.exec("INSERT OR IGNORE INTO rinks (id) VALUES (?)", rink.id);
      const marks = pack.rinks.map(() => "?").join(",");
      const ids = pack.rinks.map((rink) => rink.id);
      this.sql.exec(
        `DELETE FROM sessions WHERE rink_id NOT IN (${marks})`,
        ...ids,
      );
      this.sql.exec(`DELETE FROM rinks WHERE id NOT IN (${marks})`, ...ids);
    }
    return pack;
  }

  async week(from: string): Promise<WeekSnapshot> {
    const pack = this.pack();
    if (!pack) throw new Error("unknown pack");
    const { start, end } = weekBounds(from, pack.timeZone);
    const now = Date.now();
    const today = localDate(Math.floor(now / 1000), pack.timeZone);
    const away = Temporal.PlainDate.from(from).since(mondayOf(today)).days;
    if (Math.abs(away) > WINDOW_WEEKS * 7)
      throw new Error(`too far from today: ${from}`);
    const fetched =
      from <= this.range(pack, now).to &&
      end > Math.floor((now - PRUNE_MS) / 1000);
    const sessions: Session[] = this.sql
      .exec<SessionRow>(
        "SELECT * FROM sessions WHERE starts_at>=? AND starts_at<? ORDER BY starts_at, rink_id, ref",
        start,
        end,
      )
      .toArray()
      .map((row) => ({
        rinkId: row.rink_id,
        ref: row.ref,
        kind: "stick-puck" as const,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        ...(row.surface === null ? {} : { surface: row.surface }),
        ...(row.spots_left === null || row.spots_capacity === null
          ? {}
          : { spots: { left: row.spots_left, capacity: row.spots_capacity } }),
      }));
    const rows = new Map(
      this.sql
        .exec<RinkRow>("SELECT id, last_success FROM rinks")
        .toArray()
        .map((row) => [row.id, row.last_success]),
    );
    const rinks: RinkStatus[] = pack.rinks.map((rink) => {
      const fetchedAt = fetched ? (rows.get(rink.id) ?? null) : null;
      return {
        id: rink.id,
        fetchedAt,
        stale: fetchedAt !== null && now - fetchedAt > STALE_MS,
      };
    });
    const version = sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([
          sessions.map((s) => [
            s.rinkId,
            s.ref,
            s.startsAt,
            s.endsAt,
            s.surface ?? null,
            s.spots ? [s.spots.left, s.spots.capacity] : null,
          ]),
          rinks.map((r) => [r.id, r.fetchedAt !== null, r.stale]),
        ]),
      ),
    );
    if (this.on && (await this.ctx.storage.getAlarm()) === null)
      await this.arm(pack);
    return { from, sessions, rinks, version };
  }

  async alarm(): Promise<void> {
    if (!this.running)
      this.running = this.pass().finally(() => {
        this.running = undefined;
      });
    await this.running;
  }

  private async pass(): Promise<void> {
    if (!this.on) return;
    const pack = this.pack();
    if (!pack) return;
    const now = Date.now();
    const before = this.lastSent();
    try {
      if (!this.spent(pack, now) && before + this.gap <= now)
        await this.step(pack, now);
      this.sql.exec(
        "DELETE FROM sessions WHERE ends_at<?",
        Math.floor((now - PRUNE_MS) / 1000),
      );
    } finally {
      await this.arm(pack, this.lastSent() === before ? now + this.gap : 0);
    }
  }

  private lastSent() {
    return this.kv.get<number>("lastSent") ?? 0;
  }

  private range(pack: Pack, now: number) {
    const from = localDate(Math.floor(now / 1000), pack.timeZone);
    return { from, to: addDays(from, FEED_HORIZON_DAYS) };
  }

  private budget(pack: Pack, now: number): Budget {
    const day = localDate(Math.floor(now / 1000), pack.timeZone);
    const stored = this.kv.get<Budget>("budget");
    return stored?.day === day ? stored : { day, sent: 0 };
  }

  private spent(pack: Pack, now: number): boolean {
    const budget = this.budget(pack, now);
    const limit = budgetValue(this.env.RINK_DAILY_BUDGET, DEFAULT_BUDGET);
    if (budget.sent < limit) return false;
    if (!budget.logged) {
      this.kv.put("budget", { ...budget, logged: true });
      log("rink_budget_exhausted", { pack: pack.id });
    }
    return true;
  }

  /** Counts a request against the day and the spacing before it is sent. */
  private count(pack: Pack, now: number, host: string) {
    const budget = this.budget(pack, now);
    this.kv.put("budget", { ...budget, sent: budget.sent + 1 });
    this.kv.put("lastSent", now);
    this.kv.put(`sentAt:${host}`, now);
  }

  /** The pending paging cursor; one older than an hour, or for a rink that left the pack, is dropped so its request restarts at page 1. */
  private cursor(pack: Pack, now: number): Cursor | undefined {
    for (const [key, cursor] of this.kv.list<Cursor>({ prefix: "cursor:" })) {
      if (
        now - (cursor.startedAt ?? 0) <= CURSOR_TTL_MS &&
        cursor.rinkIds.every((id) => pack.rinks.some((r) => r.id === id))
      )
        return cursor;
      this.kv.delete(key);
    }
    return undefined;
  }

  /** Each request group with the earliest time it can be sent: when its latest rink is due and its host has had its spacing. */
  private groups(pack: Pack, now: number) {
    // Drop-in requests wait for the packages that store and show them.
    return planPack(pack, this.range(pack, now))
      .filter((group) => group.kinds.includes("stick-puck"))
      .map((group) => ({
        group,
        at: Math.max(
          ...group.rinkIds.map((id) => this.row(id).next_attempt),
          this.hostReady(new URL(group.url).host),
        ),
      }));
  }

  /** At most one request: a pending cursor, else the first due group. */
  private async step(pack: Pack, now: number): Promise<void> {
    const pending = this.cursor(pack, now);
    if (pending) return this.send(pack, pending, now);
    const range = this.range(pack, now);
    const due = this.groups(pack, now)
      .filter(({ at }) => at <= now)
      .map(({ group }) => group);
    for (const group of due) {
      const url = new URL(group.url);
      const robots = this.kv.get<Robots>(`robots:${url.host}`);
      if (!robots || now - robots.readAt > ROBOTS_TTL_MS)
        return this.readRobots(pack, url, due, now);
      if (
        !allowed(
          parseRobots(robots.text, ROBOTS_AGENT),
          url.pathname + url.search,
        )
      ) {
        this.fail(pack, group.rinkIds, "robots", undefined, now);
        continue;
      }
      return this.send(
        pack,
        {
          request: group,
          rinkIds: group.rinkIds,
          sessions: [],
          startedAt: now,
          ...range,
        },
        now,
      );
    }
  }

  private row(id: string): RinkRow {
    return this.sql.exec<RinkRow>("SELECT * FROM rinks WHERE id=?", id).one();
  }

  private async readRobots(
    pack: Pack,
    url: URL,
    due: SourceRequest[],
    now: number,
  ): Promise<void> {
    this.count(pack, now, url.host);
    const followed = this.kv.get<string>(`robotsRedirect:${url.host}`);
    this.kv.delete(`robotsRedirect:${url.host}`);
    const result = await fetchSource({
      method: "GET",
      url: followed ?? `${url.origin}/robots.txt`,
      maxBytes: 500_000,
    });
    if (result.ok) {
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: result.body,
        readAt: now,
      });
      return;
    }
    if (result.location) {
      const target = this.sameHost(url, result.location);
      if (target && !followed) {
        this.kv.put(`robotsRedirect:${url.host}`, target);
        return;
      }
      // Any other redirect blocks the host until the next robots check.
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: "User-agent: *\nDisallow: /\n",
        readAt: now,
      });
      return;
    }
    const status = Number(/^status (\d+)$/.exec(result.reason)?.[1]);
    if (status >= 400 && status < 500 && status !== 429) {
      this.kv.put<Robots>(`robots:${url.host}`, { text: "", readAt: now });
      return;
    }
    for (const group of due)
      if (new URL(group.url).host === url.host)
        this.fail(
          pack,
          group.rinkIds,
          "robots unavailable",
          result.retryAfterMs,
          now,
        );
  }

  /** The redirect target when it is https on the same host, else null. */
  private sameHost(url: URL, location: string): string | null {
    try {
      const target = new URL(location, url);
      return target.protocol === "https:" &&
        target.host === url.host &&
        !target.username &&
        !target.password
        ? target.href
        : null;
    } catch {
      return null;
    }
  }

  private async send(pack: Pack, cursor: Cursor, now: number): Promise<void> {
    const cursorKey = `cursor:${cursor.request.key}`;
    this.count(pack, now, new URL(cursor.request.url).host);
    const result = await fetchSource(cursor.request);
    if (!result.ok) {
      this.kv.delete(cursorKey);
      return this.fail(
        pack,
        cursor.rinkIds,
        result.reason,
        result.retryAfterMs,
        now,
      );
    }
    try {
      const rinks = pack.rinks.filter((r) => cursor.rinkIds.includes(r.id));
      const adapter = ADAPTERS[rinks[0]?.source.adapter ?? "bond"];
      const sessions = [
        ...cursor.sessions,
        // Grouped sessions (youth, female) stay out until the feed stores them per server.
        ...adapter
          .parse(rinks, result.body, pack, ["stick-puck"])
          .filter((s) => !s.group),
      ];
      const next = adapter.next?.(cursor.request, result.body) ?? null;
      const pages = (cursor.pages ?? 0) + 1;
      if (next) {
        this.kv.put<Cursor>(cursorKey, {
          ...cursor,
          request: next,
          sessions,
          pages,
        });
        return;
      }
      this.store(pack, { ...cursor, pages }, sessions, now);
    } catch {
      this.kv.delete(cursorKey);
      this.fail(pack, cursor.rinkIds, "unreadable", undefined, now);
    }
  }

  private store(pack: Pack, cursor: Cursor, sessions: Session[], now: number) {
    const lo = dayStart(cursor.from, pack.timeZone);
    const hi = dayStart(addDays(cursor.to, 1), pack.timeZone);
    this.ctx.storage.transactionSync(() => {
      for (const id of cursor.rinkIds) {
        this.sql.exec(
          "DELETE FROM sessions WHERE rink_id=? AND starts_at>=? AND starts_at<?",
          id,
          lo,
          hi,
        );
        const rink = pack.rinks.find((r) => r.id === id);
        const refresh =
          rink && ADAPTERS[rink.source.adapter].reportsSpots
            ? (cursor.pages ?? 1) > 1
              ? SPOTS_PAGED_REFRESH_MS
              : SPOTS_REFRESH_MS
            : REFRESH_MS;
        this.sql.exec(
          "UPDATE rinks SET last_success=?, last_attempt=?, failures=0, next_attempt=?, last_error=NULL WHERE id=?",
          now,
          now,
          now + refresh,
          id,
        );
      }
      for (const s of sessions)
        if (s.startsAt >= lo && s.startsAt < hi)
          this.sql.exec(
            "INSERT OR REPLACE INTO sessions (rink_id, ref, starts_at, ends_at, surface, spots_left, spots_capacity) VALUES (?,?,?,?,?,?,?)",
            s.rinkId,
            s.ref,
            s.startsAt,
            s.endsAt,
            s.surface ?? null,
            s.spots?.left ?? null,
            s.spots?.capacity ?? null,
          );
      this.kv.delete(`cursor:${cursor.request.key}`);
    });
  }

  /** Keeps the rows; the next try waits 15 min, doubling to 6 h, or the source's Retry-After. A spots source waits at least its hour, so failures never make it busier than success. */
  private fail(
    pack: Pack,
    rinkIds: string[],
    reason: string,
    retryAfterMs: number | undefined,
    now: number,
  ) {
    for (const id of rinkIds) {
      const failures = this.row(id).failures + 1;
      const rink = pack.rinks.find((r) => r.id === id);
      const floor =
        rink && ADAPTERS[rink.source.adapter].reportsSpots
          ? SPOTS_REFRESH_MS
          : 0;
      const wait = Math.max(
        retryAfterMs ?? 0,
        floor,
        Math.min(REFRESH_MS, BACKOFF_FIRST_MS * 2 ** (failures - 1)),
      );
      this.sql.exec(
        "UPDATE rinks SET last_attempt=?, last_error=?, failures=?, next_attempt=? WHERE id=?",
        now,
        reason,
        failures,
        now + wait,
        id,
      );
    }
    log("rink_source_failed", { pack: pack.id, rinks: rinkIds, reason });
  }

  /** Wakes at the earliest request that can be sent. `floor` is the soonest it may wake when the pass sent nothing. */
  private async arm(pack: Pack, floor = 0): Promise<void> {
    const now = Date.now();
    const turn = this.lastSent() + this.gap;
    let at = turn;
    try {
      const pending = this.cursor(pack, now);
      if (pending)
        at = Math.max(turn, this.hostReady(new URL(pending.request.url).host));
      else
        at = Math.max(
          turn,
          Math.min(...this.groups(pack, now).map((entry) => entry.at)),
        );
    } catch {
      // A planning failure must not leave the object without an alarm.
      at = Math.max(turn, now + BACKOFF_FIRST_MS);
    }
    if (!Number.isFinite(at)) at = now + REFRESH_MS;
    if (this.spent(pack, now))
      at = Math.max(
        at,
        dayStart(addDays(this.budget(pack, now).day, 1), pack.timeZone) * 1000,
      );
    const when = Math.max(now, at, floor);
    this.kv.put("alarmAt", when);
    await this.ctx.storage.setAlarm(when);
  }
}
