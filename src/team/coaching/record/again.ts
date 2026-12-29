// Films whose record an older film program made are read again at night: the Workshop's side. Here is which film is
// due, when, and what becomes of its row. The work is the runner's (`again-work.ts`), and only the machine of our own
// does it: nothing here holds or spends money, and nobody is told.

import { Temporal } from "@js-temporal/polyfill";
import manifest from "../../../../video/weights.json";
import type { Core } from "../../../core/module";
import type { Env } from "../../../env";
import { DEFAULT_TIMEZONE } from "../../../zones";
import { lineupSettings } from "../../smartmatch/method";
import { iceRink } from "../ice-rinks";
import { storedSheets } from "../job-sheets";
import { privateSession } from "../jobs";
import type { LiveNet, TaughtPart } from "../places/networks";
import {
  manifestBytes,
  replayPartLimit,
  validReplayManifest,
} from "../replay-format";
import { filmReady, keyOf } from "../resources";
import type { TeamSheet } from "../scout-side";
import { recordOnly } from "../storage";
import type { JerseyColors } from "../video-api";
import {
  type Again,
  closedAgain,
  reserveAgain,
  type Stopped,
  switchFilm,
} from "./again-switch";
import type { NumberRow } from "./carry";
import { type Head, headKey, readHead } from "./form";
import type { CountedFor } from "./grant";
import { madeIn, madeOf } from "./making";
import { storeWait, within } from "./store";
import { dueParts, versionsNow } from "./versions";

type Sql = Pick<SqlStorage, "exec">;

/** What films are held against, by part: the network of the last settled answer. `held`: nothing is due for this
 * part, as a new one is on trial or the list leaves it out. `released`: since when only released networks are taken. */
export type Settled = Partial<
  Record<TaughtPart, { sha256: string; since: number; held?: true }>
> & { released?: number };
/** What a head without `nets` was made with: the released networks of December 2026. */
const first: Record<TaughtPart, string> = {
  numbers: "1eecce6077ba547a7fbfb4548873f9f2427d7b94ee8dc9e1d1de67f06bb352f9",
  "puck-judge":
    "d34d590ff3ee91a3b3350ba05186cfb23527df4afd7b71acbf2b5fd1178cc089",
};
const taught = Object.keys(first) as TaughtPart[];
type Spent = { until: number; ms: number };
const netsAtNight = 2 * 60 * 60_000;

const standing = (settled: Settled, part: TaughtPart) =>
  settled[part] ?? { sha256: manifest[part].live, since: 0 };
/** A part the list leaves out stays as it was, and no film is due for it, unless the word is "released". */
function lastSettled(
  before: Settled = {},
  nets: LiveNet[],
  released?: number,
): Settled {
  const parts = taught.map((part) => {
    const row = nets.find((n) => n.part === part);
    if (row?.settled)
      return [part, { sha256: row.net.sha256, since: row.since }];
    if (!row && released !== undefined) return [part, standing({}, part)];
    return [part, { ...standing(before, part), held: true }];
  });
  return {
    ...Object.fromEntries(parts),
    ...(released !== undefined && { released }),
  };
}
function otherNets(settled: Settled) {
  const other = taught.flatMap((part) => {
    const { sha256, since } = standing(settled, part);
    return sha256 === first[part] && !since ? [] : [[part, sha256, since]];
  });
  return other.length ? other : undefined;
}
/** `nothing` is never due, and `failed` not where only the released network is left to try. */
const netsDue = (made: Head["nets"], settled: Settled) =>
  taught.some((part) => {
    const now: { sha256: string; held?: true } = standing(settled, part);
    const ran = made ? made[part] : first[part];
    if (now.held || ran === undefined || ran === "nothing") return false;
    return (
      ran !== now.sha256 &&
      !(ran === "failed" && now.sha256 === manifest[part].live)
    );
  });

/** Longer films would need more of the Workshop's memory at the switch than it has. */
export const longest = 90 * 60;
/**
 * What a film takes, for each second of it. A scrimmage of 72 minutes took 0.51 with its
 * skeletons, its goal posts looked for in the film's order. The rest is room.
 */
const pace = 0.65;
const maxTries = 3;
/** A start that was lost is sent again. The runner knows a try it already has. */
const resend = 300;
/** While something else comes first, or a file could not be read. */
const later = 600;
/** Films looked at in one alarm. */
const looks = 10;

/**
 * A film without a row has not been looked at. `versions`: the numbers of the film code the row speaks of; under others the
 * film is new again. `rests`: it is as new as it can be, or cannot be read, or failed too often.
 */
export function initAgain(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_again (
    team_id TEXT NOT NULL, film TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('waiting','running','rests')),
    versions TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, run TEXT,
    PRIMARY KEY(team_id,film),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  )`);
}

/** How often a film was given back as busy after it began reading. */
export function initAgainBusy(sql: Sql) {
  if (
    !sql
      .exec("SELECT 1 FROM pragma_table_info('hone_again') WHERE name='busy'")
      .toArray().length
  )
    sql.exec(
      "ALTER TABLE hone_again ADD COLUMN busy INTEGER NOT NULL DEFAULT 0",
    );
}

/** One try, `made` its name and that of its folder. */
export type AgainJob = Again & {
  /** The end of the night, in milliseconds. */
  until: number;
  seconds: number;
  startsAt: number;
  kind: string;
  /** Stick & puck or a drop-in, which is no game of the team. */
  openIce?: true;
  side: unknown;
  colors?: JerseyColors;
  rink: { venue: string; surface: string };
  /** Its networks, frozen with the order. None: the released ones. */
  nets?: LiveNet[];
  /** The ones the earlier tries broke with, left out of this last one. */
  doubted?: LiveNet[];
  /** The learned ones any try of this film had, as "part:hash". */
  had?: string[];
};
/** Why a try ended without a new record. `stopped` is no failure of the film; `busy`, a machine that gave a film back
 * after it began reading, is none until the film has come back too often. */
export type AgainEnd = "stopped" | "busy" | "failed" | "never" | "gone";
/** From this return on, each one counts as a try: a film may itself be what the machine runs out of. */
const maxBusy = 3;
export type AgainUpdate =
  | { action: "enter" }
  /** Asked with the order, and kept nowhere. */
  | { action: "sheets" }
  /** Before every step that writes files. */
  | { action: "write" }
  | { action: "closed"; rows: NumberRow[] }
  | {
      action: "switch";
      revision: string;
      closed: number[];
      rows: NumberRow[];
    }
  | { action: "end"; why: AgainEnd };
export type AgainAnswer =
  | { go: boolean }
  | { sheets: TeamSheet[] | null }
  | { own: CountedFor }
  | { revision: string; closed: number[] }
  | { done: true }
  | Stopped
  /** The row is of another try, or of none. */
  | { over: true };

/** From 1:00 to 7:00 Pacific time, in milliseconds: the night that is, or the next one. */
export function nightOf(now: number) {
  const on = (day: Temporal.PlainDate) => {
    const at = (hour: number) =>
      day.toZonedDateTime({
        timeZone: DEFAULT_TIMEZONE,
        plainTime: new Temporal.PlainTime(hour),
      }).epochMilliseconds;
    return { from: at(1), until: at(7) };
  };
  const today = Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(DEFAULT_TIMEZONE)
    .toPlainDate();
  const night = on(today);
  return now < night.until ? night : on(today.add({ days: 1 }));
}
/** Whether a film that begins now ends before the night does. */
export const fitsNight = (seconds: number, now: number, until: number) =>
  now + seconds * pace * 1000 <= until;
/** In seconds, as every time in the row. */
function nextNight(now: number) {
  const night = nightOf(now);
  return (night.from > now ? night.from : nightOf(night.until).from) / 1000;
}

type Row = { team_id: string; film: string };
/** What a row speaks of: the numbers of the film code, each network that is not the first one, and since when only
 * released ones are taken: a film that rested under the other word is looked at again. */
const numbersNow = (settled: Settled = {}) => {
  const nets = otherNets(settled);
  const { released } = settled;
  return JSON.stringify({
    ...versionsNow(),
    ...(nets && { nets }),
    ...(released !== undefined && { released }),
  });
};

/** All a waiting row keeps of the try before. */
type Kept = Pick<AgainJob, "had">;
const hadOf = (run: string | null): Kept | undefined => {
  const had = run ? (JSON.parse(run) as Kept).had : undefined;
  return had && { had };
};
function put(
  sql: Sql,
  { team_id, film }: Row,
  state: "waiting" | "running" | "rests",
  {
    at = 0,
    tries = 0,
    run,
  }: { at?: number; tries?: number; run?: AgainJob | Kept },
  versions: string,
) {
  sql.exec(
    `INSERT INTO hone_again(team_id,film,state,versions,tries,next_at,run) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(team_id,film) DO UPDATE SET state=excluded.state,versions=excluded.versions,tries=excluded.tries,
        next_at=excluded.next_at,run=excluded.run,
        busy=CASE WHEN hone_again.versions=excluded.versions THEN hone_again.busy ELSE 0 END`,
    team_id,
    film,
    state,
    versions,
    tries,
    at,
    run ? JSON.stringify(run) : null,
  );
}

type Waiting = Row & {
  tries: number;
  next_at: number;
  request: string;
  starts_at: number;
  kind: string;
  /** While it waits: what is kept of the tries before. */
  run: string | null;
};
/** The films that may be due, the newest first. Of scouting nothing is kept that a person reads. */
function waiting(
  sql: Sql,
  versions: string,
  now?: number,
): Waiting | undefined {
  return sql
    .exec<Waiting>(
      `SELECT * FROM (SELECT f.team_id,f.film,j.request,j.starts_at,j.kind,
          CASE WHEN a.versions=?1 THEN a.tries ELSE 0 END tries,CASE WHEN a.versions=?1 THEN a.next_at ELSE 0 END next_at,
          CASE WHEN a.versions=?1 THEN a.run END run
        FROM hone_path_films f JOIN hone_jobs j ON j.id=f.job AND j.team_id=f.team_id
        LEFT JOIN hone_again a ON a.team_id=f.team_id AND a.film=f.film
        WHERE j.level='own' AND j.state='complete' AND NOT ${recordOnly("j")}
          AND CASE WHEN json_valid(j.coverage) THEN j.coverage->'$.replay.record' IS NOT NULL END
          AND (a.versions IS NOT ?1 OR a.state='waiting'))
        WHERE ?2 IS NULL OR next_at<=?2
        ORDER BY ${now === undefined ? "next_at," : ""}starts_at DESC,film LIMIT 1`,
      versions,
      now ?? null,
    )
    .toArray()[0];
}
/** Both open the places of two readings in the Workshop's memory, which holds that once, never twice. */
const opening = new WeakSet<DurableObjectStorage>();
async function alone<T>(storage: DurableObjectStorage, work: () => Promise<T>) {
  if (opening.has(storage)) return { refused: "busy" } as const;
  opening.add(storage);
  try {
    return await work();
  } finally {
    opening.delete(storage);
  }
}

const underWay = (sql: Sql) =>
  sql
    .exec<Row & { next_at: number; run: string }>(
      "SELECT team_id,film,next_at,run FROM hone_again WHERE state='running'",
    )
    .toArray()[0];

/** Everything a person waits for comes first: reviews, scouting, and the first skeletons of a film. */
const quiet = (sql: Sql, now: number) =>
  !sql
    .exec(
      `SELECT 1 FROM hone_jobs WHERE state IN ('reserved','running') UNION ALL
        SELECT 1 FROM hone_bodies WHERE state='running' OR (state='waiting' AND stale=0 AND next_at<=?) LIMIT 1`,
      now,
    )
    .toArray().length;

const hasAgain = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_again'",
    )
    .toArray().length > 0;

export function againWake(
  sql: Sql,
  now = Date.now(),
  settled?: Settled,
  learning = false,
) {
  if (!hasAgain(sql)) return [];
  const running = underWay(sql);
  if (running) return [running.next_at * 1000];
  const next = waiting(sql, numbersNow(settled));
  if (!next)
    // A network may change under films that rest: each night they are looked for again.
    return learning &&
      sql.exec("SELECT 1 FROM hone_again LIMIT 1").toArray().length
      ? [nextNight(now) * 1000]
      : [];
  const at = Math.max(nightOf(now).from, next.next_at * 1000);
  if (at > now) return [at];
  return [quiet(sql, now / 1000) ? now : now + later * 1000];
}

export const filmFolder = ({
  guildId,
  teamId,
  film,
}: Pick<Again, "guildId" | "teamId" | "film">) =>
  `replays/${keyOf(guildId, teamId)}/${film}/`;

/**
 * What the files say: the length of a film that is due, or that it never is. It throws when they cannot be read.
 * A film four times as wide as high loses numbers when its stored pieces are read again, so it never is. A raise of the
 * skeletons for its shape is for the job of its bodies alone: "bodies".
 */
async function look(
  bucket: R2Bucket,
  guild: string,
  { team_id, film }: Row,
  made: string | undefined,
  settled: Settled,
) {
  const prefix = filmFolder({ guildId: guild, teamId: team_id, film });
  const read = async (key: string) => {
    const file = await bucket.get(key);
    if (!file) return;
    if (file.size > manifestBytes) {
      await file.body.cancel();
      return;
    }
    return file.arrayBuffer();
  };
  const [index, head] = await within(
    Promise.all([
      // The film's own: what a later reading marks in its index is no word on the movie.
      read(`${prefix}index.json`),
      read(headKey(madeIn({ prefix, made }))),
    ]),
    AbortSignal.timeout(storeWait),
  );
  if (!index || !head) return;
  try {
    const film: unknown = JSON.parse(new TextDecoder().decode(index));
    if (!validReplayManifest(film)) return;
    const { versions, nets } = readHead(head);
    if (
      film.view?.join() === "180,45" &&
      dueParts(versions, "4:1").includes("skeletons")
    )
      return "bodies" as const;
    if (
      !film.lens ||
      film.view ||
      film.seconds > longest ||
      film.parts.length > replayPartLimit ||
      film.parts.some((part) => part.plain)
    )
      return;
    const code = dueParts(versions).length > 0;
    if (!code && !netsDue(nets, settled)) return;
    return { seconds: film.seconds, forNets: !code };
  } catch {
    return;
  }
}

/** Only film of a rink's own camera goes to our machine, and only where the rink is known. It goes under the names the
 * building uses, like every order. What the first order said of the film is said again: the search follows and reads the
 * players of a game, a scrimmage and open ice each in its own way. */
function orderOf({ request, starts_at: startsAt, kind }: Waiting) {
  const { recording, feeds, assignment, sessionId } = JSON.parse(request);
  const sheet = recording && iceRink(recording);
  if (!sheet || feeds?.length) return;
  const { venue, surface } = sheet;
  return {
    startsAt,
    kind,
    ...(sessionId && { openIce: true }),
    side: assignment?.expectedSide,
    ...(!privateSession(kind) && { colors: assignment?.colors }),
    rink: { venue, surface },
  } as Pick<
    AgainJob,
    "startsAt" | "kind" | "openIce" | "side" | "colors" | "rink"
  >;
}

export const againRunner = (
  env: Pick<Env, "HONE_RUNNERS">,
  { guildId, teamId, film, made }: Again,
) =>
  // Of one try alone: an object gets the machine once.
  env.HONE_RUNNERS.getByName(`${keyOf(guildId, teamId)}:again:${film}:${made}`);

/** One film at a time. Every way out of a step leaves a row that waits, so the same film is not looked at in a circle. */
export async function deliverAgain(core: Core) {
  const guild = core.league?.guildId;
  const { env, storage } = core;
  const { sql } = storage;
  if (!guild || !env) return;
  let nets: LiveNet[] | undefined;
  let settled: Settled = {};
  let listed = true;
  for (let n = 0; n < looks; n++) {
    const now = Date.now();
    const seconds = Math.floor(now / 1000);
    const running = underWay(sql);
    if (running) {
      if (running.next_at > seconds) return;
      sql.exec(
        "UPDATE hone_again SET next_at=? WHERE state='running'",
        seconds + resend,
      );
      const job: AgainJob = JSON.parse(running.run);
      return againRunner(env, job).startAgain(job);
    }
    const night = nightOf(now);
    if (now < night.from || !quiet(sql, seconds)) return;
    // Once a delivery: the list a new order takes, and what the films are held against.
    if (!nets) {
      const before = storage.kv.get<Settled>("again-nets");
      try {
        const installation = env.HONE_COORDINATOR.getByName("installation");
        const released = await installation.netsReleased();
        nets = await installation.netsNow();
        settled = lastSettled(before, nets, released);
        storage.kv.put("again-nets", settled);
      } catch {
        // No list: the released networks, and what was held against stays.
        nets = [];
        listed = false;
        settled = before ?? {};
      }
    }
    const versions = numbersNow(settled);
    const next = waiting(sql, versions, seconds);
    if (!next) return;
    const { team_id, film, tries } = next;
    const order = orderOf(next);
    const made = madeOf(sql, team_id, film);
    const ready =
      filmReady(env) && lineupSettings(sql, team_id).honePlusEnabled;
    let found: Awaited<ReturnType<typeof look>>;
    let read = true;
    if (ready && order)
      try {
        found = await look(env.HONE_FILM, guild, next, made, settled);
      } catch {
        read = false;
      }
    const job = storage.transactionSync(() => {
      const at = Math.floor(Date.now() / 1000);
      // The files took their time: another alarm, a review or another reading may have come meanwhile.
      if (
        underWay(sql) ||
        !quiet(sql, at) ||
        waiting(sql, versions, at)?.film !== film ||
        madeOf(sql, team_id, film) !== made
      )
        return;
      const last = hadOf(next.run);
      const wait = (when: number) =>
        put(sql, next, "waiting", { at: when, tries, run: last }, versions);
      // Films read again for a network alone have two hours of a night.
      const kept = storage.kv.get<Spent>("again-nets-night");
      const spent = kept?.until === night.until ? kept.ms : 0;
      if (!ready) wait(nextNight(now));
      else if (!read) wait(at + later);
      else if (found === "bodies") {
        // Given up while the program could not cut such a film.
        sql.exec(
          "UPDATE hone_bodies SET state='waiting',tries=0,next_at=? WHERE team_id=? AND film=? AND state='without'",
          at,
          team_id,
          film,
        );
        put(sql, next, "rests", {}, versions);
      } else if (!order || !found) put(sql, next, "rests", {}, versions);
      // Without a list, reading a film again for its network is reading for nothing.
      else if (found.forNets && !listed) wait(at + later);
      else if (
        !fitsNight(found.seconds, Date.now(), night.until) ||
        (found.forNets && spent + found.seconds * pace * 1000 > netsAtNight)
      )
        wait(nextNight(now));
      else {
        if (found.forNets)
          storage.kv.put<Spent>("again-nets-night", {
            until: night.until,
            ms: spent + found.seconds * pace * 1000,
          });
        // The last try goes without the learned networks the earlier ones had:
        // if it finishes, they were why those did not.
        const had = (tries && last?.had) || [];
        const name = (n: LiveNet) => `${n.part}:${n.net.sha256}`;
        const learned = (nets ?? []).filter((n) => n.net.sha256 !== n.floor);
        const doubted =
          tries >= maxTries - 1
            ? learned.filter((n) => had.includes(name(n)))
            : [];
        const has = [...new Set([...had, ...learned.map(name)])];
        if (doubted.length)
          console.log(JSON.stringify({ event: "film_networks_released" }));
        const run: AgainJob = {
          guildId: guild,
          teamId: team_id,
          film,
          made: crypto.randomUUID().replaceAll("-", "").slice(0, 12),
          until: night.until,
          seconds: found.seconds,
          ...order,
          nets: nets?.filter((n) => !doubted.includes(n)),
          ...(doubted.length && { doubted }),
          ...(has.length && { had: has }),
        };
        put(sql, next, "running", { at: at + resend, tries, run }, versions);
        return run;
      }
    });
    if (job) return againRunner(env, job).startAgain(job);
    // A store that does not answer is not asked for the next film in the same alarm.
    if (!read) return;
  }
}

/** What the runner says of its try, and asks for it. Said again, everything is answered as before. */
export async function commitAgain(
  storage: DurableObjectStorage,
  bucket: R2Bucket,
  enabled: boolean,
  again: Again,
  update: AgainUpdate,
): Promise<AgainAnswer> {
  const { sql } = storage;
  const { teamId, film, made } = again;
  const mine = () => {
    const [row] = sql
      .exec<{
        versions: string;
        tries: number;
        busy: number;
        run: string | null;
      }>(
        "SELECT versions,tries,busy,run FROM hone_again WHERE team_id=? AND film=? AND state='running'",
        teamId,
        film,
      )
      .toArray();
    return row?.run && JSON.parse(row.run).made === made ? row : undefined;
  };
  // Under the numbers it began with: if others came meanwhile, the film is due for those.
  const settle = (why?: AgainEnd, row = mine()) =>
    storage.transactionSync(() => {
      if (!row) return;
      const busy = row.busy + (why === "busy" ? 1 : 0);
      const failed = why === "failed" || (why === "busy" && busy >= maxBusy);
      const tries = row.tries + (failed ? 1 : 0);
      const waits =
        why === "stopped" ||
        ((why === "busy" || why === "failed") && tries < maxTries);
      if (why === "gone")
        sql.exec(
          "DELETE FROM hone_again WHERE team_id=? AND film=?",
          teamId,
          film,
        );
      else {
        put(
          sql,
          { team_id: teamId, film },
          waits ? "waiting" : "rests",
          {
            at: waits ? nextNight(Date.now()) : 0,
            tries,
            run: waits ? hadOf(row.run) : undefined,
          },
          row.versions,
        );
        sql.exec(
          "UPDATE hone_again SET busy=? WHERE team_id=? AND film=?",
          busy,
          teamId,
          film,
        );
      }
      console.log(
        JSON.stringify({ event: "film_again_ended", code: why ?? "new" }),
      );
    });
  // It stands: the answer to the switch was lost.
  if (madeOf(sql, teamId, film) === made) {
    settle();
    return { done: true };
  }
  if (!mine()) return { over: true };
  if (
    update.action !== "end" &&
    !(enabled && lineupSettings(sql, teamId).honePlusEnabled)
  ) {
    settle("stopped");
    return { over: true };
  }
  switch (update.action) {
    case "enter":
      return { go: quiet(sql, Math.floor(Date.now() / 1000)) };
    case "sheets": {
      const { id } = sql
        .exec<{ id: string }>(
          "SELECT job id FROM hone_path_films WHERE team_id=? AND film=?",
          teamId,
          film,
        )
        .one();
      const ticket = { guildId: again.guildId, teamId, id };
      return { sheets: storedSheets(storage, ticket) };
    }
    case "write":
      return reserveAgain(storage, again, Date.now());
    case "closed":
      return alone(storage, () =>
        closedAgain(storage, bucket, again, update.rows),
      );
    case "switch": {
      const { revision, closed, rows } = update;
      // The switch writes the film's line anew, and this row goes with the old one.
      const row = mine();
      const answer = await alone(storage, () =>
        switchFilm(
          storage,
          bucket,
          again,
          { revision, closed, rows },
          Date.now(),
        ),
      );
      if ("refused" in answer) return answer;
      settle(undefined, row);
      return { done: true };
    }
    case "end":
      settle(update.why);
      return { over: true };
  }
}
