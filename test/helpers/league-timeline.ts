import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import type { Core, Module } from "../../src/core/module";
import type { LeagueFeed } from "../../src/team/league/feed";
import { requestReplan } from "../../src/team/league/jobs";
import type { FeedResponse } from "../../src/team/league/provider";
import { teamModule } from "../../src/team/module";
import { admin, guildId, workshop } from "../helpers";
import { outbound } from "../setup";

/**
 * The league replay harness (L00): a Workshop and the real `LeagueFeed` over a
 * fixture league server, driven by a fake clock. Nothing is stubbed between the
 * two objects: requests, the feed's spacing and budget, deliveries and the job
 * planner all run as in production; only `fetch` is the fixture site.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Tuesday 1 January 2030, 12:00 league time. */
export const START = Date.UTC(2030, 0, 1, 20);
const ORIGIN = "https://krakenhockeyleague.com";
const WWW = "https://www.krakenhockeyleague.com";
export const TEAM = "t1";
const KV_PREFIXES = [
  "league-fail:",
  "league-logo-try:",
  "league-sync-now:",
  "sheet-pages:",
] as const;

export type Reply = {
  status?: number;
  body?: string | Uint8Array;
  type?: string;
};

/** The fixture league site: one reply per path and query, a 404 for any other path of the league, nothing for any other host. */
export class Site {
  private routes = new Map<string, Reply>();
  /** Paths fetched since the last `drain()`, in order; robots.txt is counted apart. */
  fetched: string[] = [];
  robots = 0;
  /** Paths asked for that no route answered. */
  unrouted: string[] = [];

  serve(path: string, reply: Reply | string) {
    this.routes.set(path, typeof reply === "string" ? { body: reply } : reply);
  }
  remove(path: string) {
    this.routes.delete(path);
  }

  install() {
    outbound.mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === `${WWW}/robots.txt` || url === `${ORIGIN}/robots.txt`) {
        this.robots++;
        return new Response("User-agent: *\nAllow: /\n");
      }
      if (!url.startsWith(`${ORIGIN}/`))
        throw new Error("Unexpected network request in test");
      const path = url.slice(ORIGIN.length);
      this.fetched.push(path);
      const reply = this.routes.get(path);
      if (!reply) {
        this.unrouted.push(path);
        return new Response("", { status: 404 });
      }
      return new Response(reply.body ?? "", {
        status: reply.status ?? 200,
        headers: reply.type ? { "Content-Type": reply.type } : {},
      });
    });
  }

  drain() {
    const fetched = this.fetched;
    this.fetched = [];
    return fetched;
  }
}

/** Every delivery the feed makes to the Workshop's team module, so a test can deliver it again. */
export type Delivery = { jobId: string; response: FeedResponse };

type JobRow = {
  id: string;
  kind: string;
  payload: string;
  due_at: number;
  cls: number;
  state: string;
  request_key: string | null;
};

export type Snapshot = {
  step: string;
  now: string;
  jobs: {
    id: string;
    kind: string;
    payload: unknown;
    due_at: number;
    cls: number;
    state: string;
    request_key: string | null;
  }[];
  kv: Record<string, unknown>;
  feed: {
    queue: {
      key: string;
      job_id: string;
      cls: number;
      due_at: number;
      held: number;
    }[];
    responses: { key: string; status: number }[];
    deliveries: number;
    sent: number;
    robots: number;
    fetched: string[];
  };
};

const feedStub = () =>
  env.LEAGUE_FEEDS.getByName("khl") as DurableObjectStub<LeagueFeed>;

const alarmOf = (stub: DurableObjectStub) =>
  runInDurableObject(stub, (_, state) => state.storage.getAlarm());

/** The team module with its league hook tapped: the same module, every delivery recorded. */
export function tappedTeamModule(deliveries: Delivery[]): Module {
  return {
    ...teamModule,
    league: (core, jobId, response) => {
      deliveries.push({ jobId, response });
      return teamModule.league?.(core, jobId, response);
    },
  };
}

export class Timeline {
  readonly site = new Site();

  /** `deliveries` is the list the tapped team module records into (see `tappedTeamModule`). */
  constructor(readonly deliveries: Delivery[]) {}

  /** A fresh server with Teams on, one team and its link to the league season, confirmed at the start. */
  async link(
    link: {
      leagueRef: string;
      seasonRef: string;
      teamRef: string;
      sync?: "auto" | "manual";
    },
    at = START,
  ) {
    vi.setSystemTime(at);
    this.site.install();
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO teams (id, name) VALUES (?, 'Scrooge McPuck')",
        TEAM,
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'khl', ?, ?, ?, 'm', ?, ?)",
        TEAM,
        link.leagueRef,
        link.seasonRef,
        link.teamRef,
        Math.floor(at / 1000),
        link.sync ?? "auto",
      );
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      });
      requestReplan({ storage: state.storage } as Core, Math.floor(at / 1000));
    });
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
  }

  /**
   * Runs both objects' alarms, in time order, up to `until`, then sets the
   * clock to `until`. The Workshop's alarm runs the league tick; the feed's
   * sends, spaces and delivers. The first pass runs the Workshop unasked,
   * so a step starts with a tick even when its alarm is not yet due.
   */
  async settle(until: number, tickFirst = true) {
    if (Date.now() < until) vi.setSystemTime(Date.now());
    if (tickFirst) await runDurableObjectAlarm(workshop());
    for (let i = 0; i < 3000; i++) {
      const next = [await alarmOf(feedStub()), await alarmOf(workshop())]
        .filter((at): at is number => at !== null && at <= until)
        .sort((a, b) => a - b)[0];
      if (next === undefined) break;
      if (next > Date.now()) vi.setSystemTime(next);
      const feedAt = await alarmOf(feedStub());
      if (feedAt !== null && feedAt <= Date.now())
        await runDurableObjectAlarm(feedStub());
      const shopAt = await alarmOf(workshop());
      if (shopAt !== null && shopAt <= Date.now())
        await runDurableObjectAlarm(workshop());
      if (i === 2999) throw new Error("The league never settled");
    }
    if (Date.now() < until) vi.setSystemTime(until);
  }

  /** Delivers again every response the feed delivered so far, as a duplicate or late delivery. */
  async redeliver(deliveries = [...this.deliveries]) {
    for (const { jobId, response } of deliveries)
      await workshop().leagueResponse(jobId, structuredClone(response));
  }

  /** Both objects restart over the same storage. */
  async restart() {
    await evictDurableObject(workshop());
    await evictDurableObject(feedStub());
  }

  /** Sync Now for the team, as the team page sends it. */
  syncNow(requestId: string) {
    return workshop().submitTeam(admin, {
      action: "sync-now",
      teamId: TEAM,
      requestId,
    });
  }

  /** What the step left behind, in a stable order. */
  async snapshot(step: string): Promise<Snapshot> {
    const shop = await runInDurableObject(workshop(), (_, state) => {
      const jobs = state.storage.sql
        .exec<JobRow>(
          "SELECT id, kind, payload, due_at, cls, state, request_key FROM league_jobs ORDER BY id",
        )
        .toArray()
        .map((row) => ({
          ...row,
          payload: JSON.parse(row.payload) as unknown,
        }));
      // Game ids are random: the snapshot names a game by its league reference instead.
      const ids = state.storage.sql
        .exec<{ id: string; game_ref: string | null }>(
          "SELECT id, game_ref FROM games",
        )
        .toArray();
      const kv: Record<string, unknown> = {};
      for (const prefix of KV_PREFIXES)
        for (const [key, value] of state.storage.kv.list({ prefix }))
          kv[key] = prefix === "sheet-pages:" ? stagedHashes(value) : value;
      return { jobs, ids, kv: Object.fromEntries(Object.entries(kv).sort()) };
    });
    const feed = await runInDurableObject(feedStub(), (_, state) => {
      const sql = state.storage.sql;
      return {
        queue: sql
          .exec<{
            key: string;
            job_id: string;
            cls: number;
            due_at: number;
            held: number;
          }>(
            "SELECT key, job_id, cls, due_at, held FROM queue ORDER BY key, job_id",
          )
          .toArray(),
        responses: sql
          .exec<{ key: string; status: number }>(
            "SELECT key, status FROM responses ORDER BY key",
          )
          .toArray(),
        deliveries: sql
          .exec<{ n: number }>("SELECT COUNT(*) n FROM deliveries")
          .one().n,
        sent: sql
          .exec<{ n: number }>("SELECT COALESCE(SUM(count), 0) n FROM budget")
          .one().n,
      };
    });
    const fetched = this.site.drain();
    let text = JSON.stringify({
      step,
      now: new Date(Date.now()).toISOString(),
      jobs: shop.jobs,
      kv: shop.kv,
      feed: { ...feed, robots: this.site.robots, fetched },
    });
    for (const { id, game_ref } of shop.ids)
      text = text.replaceAll(id, `game-${game_ref ?? "local"}`);
    const result = JSON.parse(text) as Snapshot;
    result.jobs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    result.feed.queue.sort((a, b) =>
      `${a.key}${a.job_id}` < `${b.key}${b.job_id}` ? -1 : 1,
    );
    result.kv = Object.fromEntries(Object.entries(result.kv).sort());
    return result;
  }
}

/** The staged pages of a game as the hashes of their bodies: the pages themselves are large and parsed. */
function stagedHashes(value: unknown) {
  const staged = value as Record<string, { hash: string } | undefined>;
  return Object.fromEntries(
    Object.entries(staged).map(([name, page]) => [name, page?.hash ?? null]),
  );
}

/** A snapshot as the committed fixture holds it. */
export const printed = (snapshot: Snapshot) =>
  `${JSON.stringify(snapshot, null, 2)}\n`;
