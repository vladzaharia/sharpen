import { isReviewGuild } from "./core/review-scope";
import { DiscordError, discordRequest } from "./discord";
import type { Env } from "./env";
import { isSnowflake } from "./protocol";
import { PACKS } from "./stick-puck/packs/index";
import { runner } from "./team/coaching/jobs";
import { dropAllRatings } from "./team/coaching/ratings-send";
import { againRunner } from "./team/coaching/record/again";
import { bodyRunner } from "./team/coaching/record/bodies";
import { keyOf } from "./team/coaching/resources";
import { teamBroken } from "./team/discord-controls";
import { LEAGUE_SOURCE_IDS } from "./team/league/sources";

/**
 * The records of a server are deleted 90 days after the bot left it. Everything here runs in that
 * server's own object. An answer that is missing or unclear always means that nothing is deleted
 * now: the questions are asked again later.
 */
const DAY = 86_400_000;
export const DELETE_AFTER_MS = 90 * DAY;
/** How long a server that had already left keeps its records from the release that brought this. */
export const ALREADY_GONE_MS = 30 * DAY;
const RETRY_MS = 60 * 60_000;
const FILM_PAGE = 500;
const FILM_PAGES = 20;

/**
 * Every folder of the film bucket that holds a team's files, each followed by the team's key. `lease/` is followed by a
 * job's runner instead and is cleared with the job: stopping it ends its lease, and that deletes the lease's folder.
 */
export const FILM_FOLDERS = [
  "replays",
  "clips",
  "candidates",
  "source",
  "held",
];

/**
 * Stores of what was learned from a server's own film, corrections and rosters. Each entry removes
 * everything made from this server and can run twice.
 */
export const TEACHING_STORES: ((
  env: Env,
  serverId: string,
  teamIds: readonly string[],
) => Promise<void>)[] = [];

/** In this order, from outside to inside: the server's own store holds the names the rest is found by. */
const STEPS = [
  "jobs",
  "film",
  "teaching",
  "logos",
  "equipment",
  "feeds",
  "labels",
  // Whatever a job was still writing when it was stopped.
  "last-film",
  "directory",
  "store",
] as const;
type Step = (typeof STEPS)[number];

export type Deletion = {
  /** The departure this belongs to. */
  since: number;
  /** When the questions were first answered yes. */
  first?: number;
  step?: Step;
  files: number;
  /** Not before this time. */
  next: number;
  /** The directory may already show the server as deleted. */
  recorded?: true;
  counts?: { tables: number; rows: number };
};

type Kv = DurableObjectStorage["kv"];
type Sql = DurableObjectStorage["sql"];

export type DeletionHost = {
  storage: DurableObjectStorage;
  env: Env;
  serverId: string;
  /** Gives the emojis back; true once all of them are. */
  freeLogos(): Promise<boolean>;
  /** Discord says the bot is in the server. */
  returned(): Promise<void>;
};

/** Only the object of a real server may ever delete its records. */
export const deletable = (name: string | undefined, kv: Kv) =>
  name !== undefined &&
  name === kv.get("guild-id") &&
  isSnowflake(name) &&
  !isReviewGuild(name);

/** The bot is still away, since the same moment, and nobody has used the server since. */
export const stillAway = (kv: Kv, since: number) =>
  kv.get("absent-since") === since &&
  (kv.get<number>("last-interaction") ?? 0) <= since;

/** A server that had left before this release counts at least 30 days from it. */
export function keepAlreadyGone(kv: Kv, now: number) {
  if (
    kv.get("absent-since") !== undefined &&
    kv.get("deletion-floor") === undefined
  )
    kv.put("deletion-floor", now + ALREADY_GONE_MS);
}

/** When a departure's records are due, or nothing while the bot is there. */
export function due(kv: Kv) {
  const since = kv.get<number>("absent-since");
  const floor = kv.get<number>("deletion-floor");
  return since === undefined || floor === undefined
    ? undefined
    : Math.max(since + DELETE_AFTER_MS, floor);
}

/** When the deletion next has something to do. The questions are asked on two different days. */
export function deletionWake(kv: Kv): number | undefined {
  const state = kv.get<Deletion>("deletion");
  if (state && state.since !== kv.get("absent-since")) return state.next;
  const at = due(kv);
  if (at === undefined) return;
  return Math.max(
    state?.first === undefined ? at - DAY : Math.max(at, state.first + DAY),
    state?.next ?? 0,
  );
}

const tablesOf = (sql: Sql) =>
  sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*' AND name NOT GLOB 'sqlite_*'",
    )
    .toArray()
    .map(({ name }) => name);

/** Every value the store holds in columns of these names, in whichever table. */
function valuesOf(sql: Sql, columns: readonly string[]) {
  const found = new Set<string>();
  for (const table of tablesOf(sql))
    for (const { name } of sql
      .exec<{ name: string }>(`PRAGMA table_info("${table}")`)
      .toArray())
      if (columns.includes(name))
        for (const { value } of sql.exec<{ value: string }>(
          `SELECT DISTINCT "${name}" AS value FROM "${table}" WHERE "${name}" IS NOT NULL AND "${name}"<>''`,
        ))
          found.add(String(value));
  return found;
}

/** Every equipment pool this server has used. */
export function poolsOf(
  { kv, sql }: DurableObjectStorage,
  serverId: string,
): string[] {
  const link = kv.get<{ from: string; to: string }>("equipment-link");
  return [
    ...new Set([
      `private:${serverId}`,
      kv.get<string>("equipment-pool"),
      kv.get<string>("private-equipment-pool"),
      link?.from,
      link?.to,
      ...valuesOf(sql, ["pool_id"]),
    ]),
  ].filter((pool): pool is string => !!pool);
}

/** Every team the store has ever named, also one removed long ago. */
export function teamIdsOf(sql: Sql) {
  const ids = valuesOf(sql, ["team_id"]);
  for (const { id } of sql.exec<{ id: string }>("SELECT id FROM teams"))
    ids.add(id);
  // Some settings use it for every team.
  ids.delete("*");
  return [...ids];
}

/** The folder of one team's files. Never shorter than the whole key. */
export function filmPrefix(folder: string, serverId: string, teamId: string) {
  if (!folder || !serverId || !teamId)
    throw new Error("A film folder needs its server and its team");
  return `${folder}/${keyOf(serverId, teamId)}/`;
}

const directory = (env: Env) => env.WORKSHOPS.getByName("member-directory");

/** Whether Discord itself says that our bot is not in the server. */
async function discordSays(env: Env, serverId: string) {
  const ask = <T>(path: string) =>
    discordRequest<T>("GET", path, undefined, env.DISCORD_BOT_TOKEN);
  try {
    const application = await ask<{ id?: string }>("/applications/@me");
    if (application?.id !== env.DISCORD_APPLICATION_ID) return "unclear";
  } catch {
    return "unclear";
  }
  try {
    const guild = await ask<{ id?: string }>(`/guilds/${serverId}`);
    return guild?.id === serverId ? "here" : "unclear";
  } catch (error) {
    return error instanceof DiscordError &&
      ((error.status === 404 && error.code === 10004) ||
        (error.status === 403 && error.code === 50001))
      ? "gone"
      : "unclear";
  }
}

type Work = DeletionHost & {
  state: Deletion;
  away(): boolean;
  /** Still away, and the directory still lets the records go. */
  may(): Promise<boolean>;
};

/** Lists each folder until it is empty. False when there is more than one turn's work. */
async function clearTeamFilm(work: Work) {
  const { storage, env, serverId, state, away, may } = work;
  let pages = 0;
  for (const team of teamIdsOf(storage.sql))
    for (const folder of FILM_FOLDERS) {
      const prefix = filmPrefix(folder, serverId, team);
      let previous: string | undefined;
      for (;;) {
        const { objects, truncated } = await env.HONE_FILM.list({
          prefix,
          limit: FILM_PAGE,
        });
        if (!objects.length && truncated === false) break;
        const first = objects[0]?.key;
        if (
          !first ||
          first === previous ||
          objects.some((object) => !object.key.startsWith(prefix))
        )
          throw new Error("Incomplete film cleanup");
        if (pages++ >= FILM_PAGES || !(await may())) return false;
        previous = first;
        await env.HONE_FILM.delete(objects.map((object) => object.key));
        state.files += objects.length;
        if (away()) storage.kv.put("deletion", state);
      }
    }
  return true;
}

const RUN: Record<Exclude<Step, "store">, (work: Work) => Promise<boolean>> = {
  async jobs({ storage, env, serverId }) {
    for (const job of storage.sql
      .exec<{ id: string; team_id: string }>(
        "SELECT id, team_id FROM hone_jobs WHERE state NOT IN ('complete','failed')",
      )
      .toArray()) {
      if (!job.team_id) throw new Error("A film job without its team");
      await runner(env, {
        guildId: serverId,
        teamId: job.team_id,
        id: job.id,
      }).stop();
    }
    for (const row of storage.sql
      .exec<{ film: string; team_id: string }>(
        "SELECT film, team_id FROM hone_bodies WHERE state='running'",
      )
      .toArray())
      await bodyRunner(env, {
        guildId: serverId,
        teamId: row.team_id,
        film: row.film,
      }).stopBody();
    for (const { run } of storage.sql
      .exec<{ run: string }>("SELECT run FROM hone_again WHERE state='running'")
      .toArray())
      await againRunner(env, JSON.parse(run)).yieldAgain();
    return true;
  },
  film: clearTeamFilm,
  async teaching({ storage, env, serverId }) {
    const teams = teamIdsOf(storage.sql);
    for (const forget of TEACHING_STORES) await forget(env, serverId, teams);
    await dropAllRatings(storage, env, serverId);
    return true;
  },
  async logos({ freeLogos }) {
    if (!(await freeLogos())) throw new Error("Emojis remain");
    return true;
  },
  async equipment({ storage, env, serverId }) {
    const { sql } = storage;
    const people = [
      ...valuesOf(sql, ["discord_id", "actor_id", "user_id"]),
    ].filter(isSnowflake);
    for (const pool of poolsOf(storage, serverId))
      await env.EQUIPMENT_POOLS.getByName(pool).leaveForGood(serverId, people);
    return true;
  },
  async feeds({ env, serverId }) {
    for (const pack of Object.keys(PACKS))
      await env.RINK_FEEDS.getByName(pack).forgetServer(serverId);
    for (const source of LEAGUE_SOURCE_IDS)
      await env.LEAGUE_FEEDS.getByName(source).forgetServer(serverId);
    return true;
  },
  async labels({ env, serverId }) {
    await env.WORKSHOPS.getByName("label-directory").forgetLabels(serverId);
    return true;
  },
  "last-film": clearTeamFilm,
  async directory({ storage, env, serverId, state }) {
    const { kv, sql } = storage;
    const tables = tablesOf(sql);
    state.counts = {
      tables: tables.length,
      rows: tables.reduce(
        (sum, table) =>
          sum +
          sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM "${table}"`).one()
            .n,
        0,
      ),
    };
    // Kept before the call: its answer can be lost.
    const before = state.recorded;
    state.recorded = true;
    kv.put("deletion", state);
    const credits = sql
      .exec<{ month: string; granted: number; used: number }>(
        `SELECT month, coalesce(sum(amount) FILTER (WHERE state='granted'),0) granted,
           coalesce(sum(amount) FILTER (WHERE state='used'),0) used
         FROM credit_entries GROUP BY month`,
      )
      .toArray();
    if (
      !(await directory(env).platformDeleted({
        guildId: serverId,
        leftAt: state.since,
        files: state.files,
        ...state.counts,
        credits,
      }))
    ) {
      // Nothing was recorded now; an earlier call whose answer was lost may have been.
      if (!before) delete state.recorded;
      throw new Error("The directory did not take it");
    }
    return true;
  },
};

const failed = (step: string, error: unknown) =>
  console.error(
    JSON.stringify({
      event: "server_deletion_waits",
      step,
      error: error instanceof Error ? error.message : String(error),
    }),
  );

/**
 * One turn of the deletion. True when everything outside the store is gone and the store is next;
 * the questions have then just been answered.
 */
export async function continueDeletion(host: DeletionHost): Promise<boolean> {
  const { storage, env, serverId } = host;
  const { kv } = storage;
  const wake = deletionWake(kv);
  if (wake === undefined || wake > Date.now()) return false;
  const since = kv.get<number>("absent-since");
  const kept = kv.get<Deletion>("deletion");
  if (kept && kept.since !== since) {
    // The bot came back. What is gone outside is gone; the store stays.
    try {
      if (kept.recorded)
        await directory(env).platformDeletionStopped(serverId, kept.since);
      kv.delete("deletion");
    } catch (error) {
      failed("stopped", error);
      kv.put("deletion", { ...kept, next: Date.now() + RETRY_MS });
    }
    return false;
  }
  if (since === undefined) return false;
  const state: Deletion = kept ?? { since, files: 0, next: 0 };
  const away = () => stillAway(kv, since);
  const may = async () =>
    away() &&
    (await directory(env).platformDeletionAsk(serverId, since, false)) &&
    away();
  /** Kept only while this departure is the current one. */
  const save = (change: Partial<Deletion>) => {
    Object.assign(state, change);
    if (kv.get("absent-since") === since) kv.put("deletion", state);
  };
  const later = (ms = RETRY_MS) => {
    save({ next: Date.now() + ms });
    return false;
  };
  try {
    // A server that is held or waits for a pass costs Discord no question.
    if (!(await may())) return later();
    const answer = await discordSays(env, serverId);
    if (answer === "here") {
      if (kv.get("absent-since") === since) await host.returned();
      return false;
    }
    if (answer !== "gone" || !away()) return later();
    const second = state.first !== undefined;
    if (
      second &&
      (!(await directory(env).platformDeletionAsk(serverId, since, true)) ||
        !away())
    )
      return later();
    if (!second) {
      save({ first: Date.now(), next: 0 });
      return false;
    }
    if (teamBroken({ storage }))
      throw new Error("The team records did not start");
    // Written down before anything goes.
    save({ step: state.step ?? STEPS[0], next: 0 });
    for (;;) {
      const step = state.step ?? STEPS[0];
      // An operator can hold it between two steps too.
      if (!(await may())) return later();
      if (step === "store") return true;
      const done = await RUN[step]({ ...host, state, away, may });
      if (!away()) return later();
      if (!done) return later(100);
      save({ step: STEPS[STEPS.indexOf(step) + 1] });
    }
  } catch (error) {
    failed(state.step ?? "questions", error);
    return later();
  }
}

/** The last question, asked in the same turn as the deletion of the store. */
export function storeMayGo(name: string | undefined, kv: Kv) {
  const state = kv.get<Deletion>("deletion");
  const at = due(kv);
  return state?.step === "store" &&
    deletable(name, kv) &&
    stillAway(kv, state.since) &&
    at !== undefined &&
    at <= Date.now()
    ? state
    : undefined;
}
