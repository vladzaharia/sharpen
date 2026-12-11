import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import type { Core, Module, Post } from "../../src/core/module";
import { recordVerified } from "../../src/core/slots";
import type { Settings } from "../../src/settings";
import { leagueAlert } from "../../src/team/league/alerts";
import type { LeagueFeed } from "../../src/team/league/feed";
import { requestReplan } from "../../src/team/league/jobs";
import type { FeedResponse } from "../../src/team/league/provider";
import { CADENCE_KEY } from "../../src/team/league/retire";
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
const DISCORD = "https://discord.com/api/v10/";
export const TEAM = "t1";
const ALERTS_CHANNEL = "300000000000000001";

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
  /** Discord calls, as method and path, in order. */
  discord: string[] = [];

  serve(path: string, reply: Reply | string) {
    this.routes.set(path, typeof reply === "string" ? { body: reply } : reply);
  }
  remove(path: string) {
    this.routes.delete(path);
  }

  install() {
    outbound.mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === `${WWW}/robots.txt` || url === `${ORIGIN}/robots.txt`) {
        this.robots++;
        return new Response("User-agent: *\nAllow: /\n");
      }
      if (url.startsWith(DISCORD)) {
        // Discord takes every message the alerts send (a new one gets the next id) and lists nothing.
        const method = (
          input instanceof Request ? input.method : (init?.method ?? "GET")
        ).toUpperCase();
        const path = url.slice(DISCORD.length);
        this.discord.push(`${method} ${path}`);
        if (method === "GET")
          return Response.json(path.endsWith("/emojis") ? { items: [] } : []);
        const id = String(900000000000000000n + BigInt(this.discord.length));
        return Response.json({ id, channel_id: path.split("/")[1] ?? "" });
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

type Row = Record<string, unknown>;

export type Snapshot = {
  step: string;
  now: string;
  /** Each object's next alarm, as a time, or null when none is armed. */
  alarms: { shop: string | null; feed: string | null };
  jobs: Row[];
  /** Every key of the Workshop's KV that the league reads or writes; staged sheet pages keep their parsed pages. */
  kv: Record<string, unknown>;
  /** What deliveries wrote: one entry per table, rows in a stable order. */
  domain: Record<string, Row[]>;
  /** The team's alerts, with the message each one renders. */
  alerts: Row[];
  /** Discord calls since the last snapshot. */
  discord: string[];
  feed: {
    kv: Record<string, unknown>;
    queue: Row[];
    responses: Row[];
    /** Rows waiting to be delivered again after a failed delivery. */
    deliveries: Row[];
    /** What the feed delivered to the Workshop since the last snapshot, in order. */
    delivered: Row[];
    budget: Row[];
    reserves: Row[];
    servers: Row[];
    robots: number;
    fetched: string[];
    /** Paths the fixture site has no route for: each answered 404. */
    unrouted: string[];
  };
};

/** Tables a league delivery writes, each with the columns it is ordered by. */
const DOMAIN_TABLES: [table: string, order: string][] = [
  ["teams", "id"],
  ["league_seasons", "rowid"],
  ["league_teams", "season_ref, league_team_ref"],
  ["league_players", "player_ref"],
  ["league_roster", "season_ref, league_team_ref, player_ref"],
  ["player_league_links", "player_ref"],
  ["link_suggestions", "kind, target_ref"],
  ["games", "rowid"],
  ["game_changes", "id"],
  ["game_player_stats", "game_ref, player_ref"],
  ["game_goals", "game_ref, seq"],
  ["league_review", "kind, subject, field"],
  ["league_suspension_rows", "rowid"],
  ["suspensions", "rowid"],
  ["suspension_games", "rowid"],
  ["league_sync_log", "id"],
];

const UUID =
  /\b(?!00000000-)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

const iso = (ms: number | null) =>
  ms === null ? null : new Date(ms).toISOString();

/** A row as JSON can hold it: a blob becomes its length. */
const plain = (row: Row): Row =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      value instanceof ArrayBuffer ? { bytes: value.byteLength } : value,
    ]),
  );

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
  private discordSeen = 0;
  private deliveredSeen = 0;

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
      sql.exec("INSERT INTO teams (id, name) VALUES (?, 'Pucks')", TEAM);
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
      // An alerts channel, so a failed sync raises its alert.
      const settings = state.storage.kv.get<Settings>("settings");
      state.storage.kv.put("settings", {
        ...settings,
        timeZone: "America/Los_Angeles",
        team: { ...settings?.team, alertsChannelId: ALERTS_CHANNEL },
      });
      recordVerified(state.storage, [ALERTS_CHANNEL]);
      requestReplan({ storage: state.storage } as Core, Math.floor(at / 1000));
    });
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
  }

  /**
   * Runs both objects' alarms, in time order, up to `until`, then sets the
   * clock to `until`. The Workshop's alarm runs the league tick; the feed's
   * sends, spaces and delivers. Nothing runs unless its alarm is armed and due.
   */
  async settle(until: number) {
    await this.advance(until, false);
    if (Date.now() < until) vi.setSystemTime(until);
  }

  /**
   * Runs alarms in time order until the Workshop's first due tick by `until`
   * has run, so its requests are queued in the feed and not yet sent. False
   * when no tick was due.
   */
  tick(until: number) {
    return this.advance(until, true);
  }

  private async advance(until: number, stopAfterTick: boolean) {
    for (let i = 0; i < 3000; i++) {
      const next = [await alarmOf(feedStub()), await alarmOf(workshop())]
        .filter((at): at is number => at !== null && at <= until)
        .sort((a, b) => a - b)[0];
      if (next === undefined) return false;
      if (next > Date.now()) vi.setSystemTime(next);
      const feedAt = await alarmOf(feedStub());
      if (feedAt !== null && feedAt <= Date.now())
        await runDurableObjectAlarm(feedStub());
      const shopAt = await alarmOf(workshop());
      if (shopAt !== null && shopAt <= Date.now()) {
        await runDurableObjectAlarm(workshop());
        if (stopAfterTick) return true;
      }
    }
    throw new Error("The league never settled");
  }

  /** Delivers again the given responses, as a duplicate or late delivery. */
  async redeliver(deliveries: Delivery[]) {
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

  /** A manager's Check again on the game the league calls `gameRef`, as the game page sends it. */
  async checkAgain(requestId: string, gameRef: string) {
    const id = await runInDurableObject(
      workshop(),
      (_, state) =>
        state.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM games WHERE game_ref = ? LIMIT 1",
            gameRef,
          )
          .one().id,
    );
    return workshop().submitTeam(admin, {
      action: "game-check-again",
      id,
      requestId,
    });
  }

  /**
   * A deploy that still has the old cadence's jobs queued: the retirement has not run, and each given id is a job
   * of the team in the given state, the waiting one with a request in the feed's queue.
   */
  async deployWithOldJobs(
    jobs: { id: string; kind: string; state: "due" | "waiting" }[],
  ) {
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.delete(CADENCE_KEY);
      for (const job of jobs)
        state.storage.sql.exec(
          "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, request_key, updated_at) VALUES (?, ?, ?, ?, ?, 2, ?, ?, ?)",
          job.id,
          TEAM,
          job.kind,
          JSON.stringify({
            provider: "khl",
            leagueRef: "9941",
            seasonRef: "2132",
            leagueTeamRef: "9939",
          }),
          Math.floor(Date.now() / 1000),
          job.state,
          job.state === "waiting" ? `old-${job.id}` : null,
          Math.floor(Date.now() / 1000),
        );
    });
    // A restart on the new code arms the alarm from what is stored.
    await runInDurableObject(workshop(), (instance) =>
      (instance as unknown as { schedule(): Promise<void> }).schedule(),
    );
  }

  /** What the step left behind, in a stable order. */
  async snapshot(step: string): Promise<Snapshot> {
    const shop = await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const all = (query: string) =>
        sql
          .exec(query)
          .toArray()
          .map((row) => plain(row as Row));
      const exists = (table: string) =>
        sql
          .exec(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            table,
          )
          .toArray().length > 0;
      const jobs = all(
        "SELECT id, team_id, kind, payload, due_at, cls, state, request_key, attempts, last_error, requested_by FROM league_jobs ORDER BY id",
      ).map((row) => ({ ...row, payload: JSON.parse(String(row.payload)) }));
      // Game ids are random: a game is named by its league reference and its place among the games with that reference.
      const games = sql
        .exec<{ id: string; game_ref: string | null }>(
          "SELECT id, game_ref FROM games ORDER BY rowid",
        )
        .toArray();
      const domain: Record<string, Row[]> = {};
      for (const [table, order] of DOMAIN_TABLES)
        if (exists(table))
          domain[table] = all(`SELECT * FROM ${table} ORDER BY ${order}`);
      domain.logo_images = all(
        "SELECT hash, content_type, length(bytes) AS bytes, created_at FROM logo_images ORDER BY hash",
      );
      const core = { storage: state.storage } as Core;
      const alerts = sql
        .exec<Post>("SELECT * FROM posts WHERE module = 'team' ORDER BY id")
        .toArray()
        .map((post) => ({
          id: post.id,
          kind: post.kind,
          channel_id: post.channel_id,
          subject: (post as unknown as Row).subject,
          active: post.active,
          publish_at: post.publish_at,
          expires_at: post.expires_at,
          message_id: post.message_id,
          published_revision: post.published_revision,
          attempts: post.attempts,
          message:
            post.kind === "league-alert"
              ? leagueAlert.render(core, post)
              : null,
        }));
      const kv: Record<string, unknown> = {};
      // The retirement marker is set on the first plan of every server, so it says nothing about a step.
      for (const [key, value] of state.storage.kv.list())
        if (
          (key.startsWith("league") || key.startsWith("sheet-pages:")) &&
          key !== CADENCE_KEY
        )
          kv[key] = value;
      return { jobs, games, domain, alerts, kv };
    });
    const feed = await runInDurableObject(feedStub(), (_, state) => {
      const sql = state.storage.sql;
      const all = (query: string) =>
        sql
          .exec(query)
          .toArray()
          .map((row) => plain(row as Row));
      const kv: Record<string, unknown> = {};
      for (const [key, value] of state.storage.kv.list()) kv[key] = value;
      return {
        kv,
        queue: all(
          "SELECT guild_id, key, job_id, request, cls, due_at, enqueued_at, held FROM queue ORDER BY key, job_id",
        ).map((row) => ({ ...row, request: JSON.parse(String(row.request)) })),
        responses: all(
          "SELECT key, url, status, etag, last_modified, length(body) AS body_bytes, body_hash, fetched_at, expires_at FROM responses ORDER BY key",
        ),
        deliveries: all(
          "SELECT guild_id, job_id, key, response, next_attempt, attempts FROM deliveries ORDER BY job_id, key",
        ).map(({ response, ...row }) => ({
          ...row,
          response: summarize(JSON.parse(String(response))),
        })),
        budget: all("SELECT * FROM budget ORDER BY day, guild_id, cls"),
        reserves: all("SELECT * FROM reserves ORDER BY 1, 2"),
        servers: all("SELECT * FROM servers ORDER BY 1"),
      };
    });
    const alarms = {
      shop: iso(await alarmOf(workshop())),
      feed: iso(await alarmOf(feedStub())),
    };
    const fetched = this.site.drain();
    const unrouted = this.site.unrouted;
    this.site.unrouted = [];
    const discord = this.site.discord.slice(this.discordSeen);
    this.discordSeen = this.site.discord.length;
    const delivered = this.deliveries
      .slice(this.deliveredSeen)
      .map(({ jobId, response }) => ({
        jobId,
        response: summarize(response as unknown as Row),
      }));
    this.deliveredSeen = this.deliveries.length;
    let text = JSON.stringify({
      step,
      now: new Date(Date.now()).toISOString(),
      alarms,
      jobs: shop.jobs,
      kv: sortKeys(shop.kv),
      domain: shop.domain,
      alerts: shop.alerts,
      discord,
      feed: {
        ...feed,
        delivered,
        kv: sortKeys(feed.kv),
        robots: this.site.robots,
        fetched,
        unrouted,
      },
    });
    const seen = new Map<string, number>();
    for (const { id, game_ref } of shop.games) {
      const ref = game_ref ?? "local";
      const n = (seen.get(ref) ?? 0) + 1;
      seen.set(ref, n);
      text = text.replaceAll(id, `game-${ref}#${n}`);
    }
    // Any other random id: named by where it first shows, after the rows are in a stable order.
    const others = new Map<string, string>();
    text = text.replace(UUID, (id) => {
      if (!others.has(id)) others.set(id, `id-${others.size + 1}`);
      return others.get(id) as string;
    });
    return JSON.parse(text) as Snapshot;
  }
}

/** A delivered response without its body: the body is the fixture page, and its hash names it. */
function summarize(response: Row): Row {
  const { body, ...rest } = response;
  return {
    ...rest,
    body: typeof body === "string" ? { chars: body.length } : (body ?? null),
  };
}

const sortKeys = (record: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

/** A snapshot as the committed fixture holds it. */
export const printed = (snapshot: Snapshot) =>
  `${JSON.stringify(snapshot, null, 2)}\n`;
