import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import type { Env } from "../env";
import { budgetValue, MIN_GAP_MS } from "../team/league/feed";
import { allowed, parseRobots, ROBOTS_AGENT } from "../team/league/robots";
import { sha256Hex } from "../team/league/util";
import { ADAPTERS, planPack } from "./adapters";
import { fetchSource } from "./fetch";
import { packOf } from "./packs";
import { addDays, localDate, weekBounds } from "./time";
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
const REFRESH_MS = 6 * HOUR;
const STALE_MS = 24 * HOUR;
const ROBOTS_TTL_MS = 24 * HOUR;
const BACKOFF_FIRST_MS = 15 * MINUTE;
const HORIZON_DAYS = 14;
const DEFAULT_BUDGET = 100;

type Robots = { text: string; readAt: number };
type Budget = { day: string; sent: number; logged?: boolean };
type Cursor = {
  request: SourceRequest;
  rinkIds: string[];
  sessions: Session[];
  from: string;
  to: string;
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
      CREATE TABLE IF NOT EXISTS sessions (rink_id TEXT NOT NULL, ref TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, surface TEXT, PRIMARY KEY(rink_id, ref));
      CREATE TABLE IF NOT EXISTS rinks (id TEXT PRIMARY KEY, last_success INTEGER, last_attempt INTEGER, last_error TEXT, failures INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0);
    `);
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

  private pack(): Pack | undefined {
    const pack = packOf(this.ctx.id.name);
    if (pack)
      for (const rink of pack.rinks)
        this.sql.exec("INSERT OR IGNORE INTO rinks (id) VALUES (?)", rink.id);
    return pack;
  }

  async week(from: string): Promise<WeekSnapshot> {
    const pack = this.pack();
    if (!pack) throw new Error("unknown pack");
    const { start, end } = weekBounds(from, pack.timeZone);
    const now = Date.now();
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
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        ...(row.surface === null ? {} : { surface: row.surface }),
      }));
    const rows = new Map(
      this.sql
        .exec<RinkRow>("SELECT id, last_success FROM rinks")
        .toArray()
        .map((row) => [row.id, row.last_success]),
    );
    const rinks: RinkStatus[] = pack.rinks.map((rink) => {
      const fetchedAt = rows.get(rink.id) ?? null;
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
    if (!this.spent(pack, now) && this.lastSent() + this.gap <= now)
      await this.step(pack, now);
    this.sql.exec(
      "DELETE FROM sessions WHERE ends_at<?",
      Math.floor((now - 14 * DAY) / 1000),
    );
    await this.arm(pack);
  }

  private lastSent() {
    return this.kv.get<number>("lastSent") ?? 0;
  }

  private range(pack: Pack, now: number) {
    const from = localDate(Math.floor(now / 1000), pack.timeZone);
    return { from, to: addDays(from, HORIZON_DAYS) };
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
  private count(pack: Pack, now: number) {
    const budget = this.budget(pack, now);
    this.kv.put("budget", { ...budget, sent: budget.sent + 1 });
    this.kv.put("lastSent", now);
  }

  /** At most one request: a pending cursor, else the first due group. */
  private async step(pack: Pack, now: number): Promise<void> {
    const pending = [...this.kv.list<Cursor>({ prefix: "cursor:" })][0];
    if (pending) return this.send(pack, pending[1], now);
    const range = this.range(pack, now);
    const due = planPack(pack, range).filter((group) =>
      group.rinkIds.every((id) => this.row(id).next_attempt <= now),
    );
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
        { request: group, rinkIds: group.rinkIds, sessions: [], ...range },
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
    this.count(pack, now);
    const result = await fetchSource({
      method: "GET",
      url: `${url.origin}/robots.txt`,
      maxBytes: 500_000,
    });
    if (result.ok) {
      this.kv.put<Robots>(`robots:${url.host}`, {
        text: result.body,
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

  private async send(pack: Pack, cursor: Cursor, now: number): Promise<void> {
    const cursorKey = `cursor:${cursor.request.key}`;
    this.count(pack, now);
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
        ...adapter.parse(rinks, result.body, pack),
      ];
      const next = adapter.next?.(cursor.request, result.body) ?? null;
      if (next) {
        this.kv.put<Cursor>(cursorKey, { ...cursor, request: next, sessions });
        return;
      }
      this.store(pack, cursor, sessions, now);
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
        this.sql.exec(
          "UPDATE rinks SET last_success=?, last_attempt=?, failures=0, next_attempt=?, last_error=NULL WHERE id=?",
          now,
          now,
          now + REFRESH_MS,
          id,
        );
      }
      for (const s of sessions)
        if (s.startsAt >= lo && s.startsAt < hi)
          this.sql.exec(
            "INSERT OR REPLACE INTO sessions (rink_id, ref, starts_at, ends_at, surface) VALUES (?,?,?,?,?)",
            s.rinkId,
            s.ref,
            s.startsAt,
            s.endsAt,
            s.surface ?? null,
          );
      this.kv.delete(`cursor:${cursor.request.key}`);
    });
  }

  /** Keeps the rows; the next try waits 15 min, doubling to 6 h, or the source's Retry-After. */
  private fail(
    pack: Pack,
    rinkIds: string[],
    reason: string,
    retryAfterMs: number | undefined,
    now: number,
  ) {
    for (const id of rinkIds) {
      const failures = this.row(id).failures + 1;
      const wait = Math.max(
        retryAfterMs ?? 0,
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

  private async arm(pack: Pack): Promise<void> {
    const now = Date.now();
    const turn = this.lastSent() + this.gap;
    let at = turn;
    if (![...this.kv.list({ prefix: "cursor:", limit: 1 })].length) {
      const next = this.sql
        .exec<{ next: number }>("SELECT MIN(next_attempt) AS next FROM rinks")
        .one().next;
      at = Math.max(next, turn);
    }
    if (this.spent(pack, now))
      at = Math.max(
        at,
        dayStart(addDays(this.budget(pack, now).day, 1), pack.timeZone) * 1000,
      );
    const when = Math.max(now, at);
    this.kv.put("alarmAt", when);
    await this.ctx.storage.setAlarm(when);
  }
}
