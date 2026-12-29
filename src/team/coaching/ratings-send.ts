import list from "../../../lab/leagues.json";
import type { Env } from "../../env";
import { iceRink } from "./ice-rinks";
import { assignedNumbers } from "./identity";
import type { RatingCount, RatingRow } from "./rating-row";
import type { Subject } from "./rating-types";
import { chooseRatings } from "./ratings-choice";
import { recordHead, recordPart } from "./record/feet";
import { type Head, type PathRow, RATE } from "./record/form";
import { ownColor } from "./record/grant";
import { madeIn, madeOf } from "./record/making";
import { fixesOf, readOf } from "./record/numbers";
import { within } from "./record/store";
import { archivePrefix } from "./replays";

/** The learning store's `Ratings`: it takes rows and takes them away, and gives back only sums. */
export type RatingStore = {
  put(server: string, rows: RatingRow[]): Promise<{ kept: string[] }>;
  drop(server: string, ids: string[]): Promise<void>;
  counts(): Promise<RatingCount[]>;
};

type Storage = Pick<DurableObjectStorage, "sql" | "kv">;
type Sql = Pick<SqlStorage, "exec">;
type SendEnv = Pick<Env, "HONE_RATINGS" | "HONE_SAVER" | "HONE_FILM">;

/**
 * What of the ratings left this server, and what has to be taken back there. The triggers do it, so that nothing that
 * deletes or changes a rating can forget the store.
 */
export function initRatingsSent(sql: Sql) {
  // ADD COLUMN has no IF NOT EXISTS, so a rerun skips the columns already there.
  for (const column of ["sent_id TEXT", "sent_at INTEGER", "sent_known TEXT"])
    if (
      !has(
        sql,
        "SELECT 1 FROM pragma_table_info('hone_ratings') WHERE name=?",
        column.split(" ")[0] ?? "",
      )
    )
      sql.exec(`ALTER TABLE hone_ratings ADD COLUMN ${column}`);
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_ratings_gone (sent_id TEXT PRIMARY KEY, dropped INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS hone_ratings_choice (
      kind TEXT NOT NULL CHECK (kind IN ('drill','topic')), item TEXT NOT NULL,
      dir INTEGER NOT NULL CHECK (dir IN (-1,0,1)), since INTEGER NOT NULL, rest INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (kind, item)
    ) STRICT;`);
  const gone = (id: string) =>
    `INSERT OR IGNORE INTO hone_ratings_gone(sent_id) VALUES(${id});`;
  const unsent = "UPDATE hone_ratings SET sent_id=NULL,sent_at=NULL WHERE";
  // A replaced row fires no delete trigger.
  const replaced = `(id=NEW.id OR (team_id=NEW.team_id AND person_id=NEW.person_id AND kind=NEW.kind
    AND game=NEW.game AND key=NEW.key)) AND sent_id IS NOT NULL`;
  sql.exec(`CREATE TRIGGER IF NOT EXISTS hone_ratings_sent_deleted AFTER DELETE ON hone_ratings
      WHEN OLD.sent_id IS NOT NULL BEGIN ${gone("OLD.sent_id")} END;
    CREATE TRIGGER IF NOT EXISTS hone_ratings_sent_changed AFTER UPDATE OF verdict,reason ON hone_ratings
      WHEN OLD.sent_id IS NOT NULL AND (OLD.verdict IS NOT NEW.verdict OR OLD.reason IS NOT NEW.reason)
      BEGIN ${gone("OLD.sent_id")} ${unsent} id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS hone_ratings_sent_replaced BEFORE INSERT ON hone_ratings BEGIN
      INSERT OR IGNORE INTO hone_ratings_gone(sent_id) SELECT sent_id FROM hone_ratings WHERE ${replaced};
      ${unsent} ${replaced}; END;
    CREATE TRIGGER IF NOT EXISTS hone_ratings_sent_restored AFTER INSERT ON hone_ratings
      WHEN NEW.sent_id IS NOT NULL BEGIN ${gone("NEW.sent_id")} ${unsent} id=NEW.id; END;`);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A younger rating waits: people change their minds. */
const SETTLED = 3_600;
const MOST = 200;
const NEXT = "ratings-next";

/**
 * Each id is dropped twice, a day apart: a `put` that timed out here may still be on its way, and can arrive after the
 * first `drop`.
 */
async function dropGone(
  sql: Sql,
  store: RatingStore,
  server: string,
  now: number,
) {
  for (;;) {
    const ids = sql
      .exec<{ sent_id: string }>(
        "SELECT sent_id FROM hone_ratings_gone WHERE dropped IS NULL OR dropped<=? LIMIT ?",
        now - DAY / 1000,
        MOST,
      )
      .toArray()
      .map((row) => row.sent_id);
    if (!ids.length) return;
    await within(store.drop(server, ids));
    const these = "sent_id IN (SELECT value FROM json_each(?))";
    sql.exec(
      `DELETE FROM hone_ratings_gone WHERE dropped IS NOT NULL AND ${these}`,
      JSON.stringify(ids),
    );
    sql.exec(
      `UPDATE hone_ratings_gone SET dropped=? WHERE ${these}`,
      now,
      JSON.stringify(ids),
    );
  }
}

/** Takes back every row that matches, to be sent again if it may be. */
function takeBack(sql: Sql, where: string) {
  sql.exec(`INSERT OR IGNORE INTO hone_ratings_gone(sent_id)
    SELECT sent_id FROM hone_ratings WHERE sent_id IS NOT NULL AND ${where}`);
  sql.exec(
    `UPDATE hone_ratings SET sent_id=NULL,sent_at=NULL WHERE sent_id IS NOT NULL AND ${where}`,
  );
}

type Row = {
  row: number;
  id: string;
  team_id: string;
  person_id: string;
  kind: RatingRow["kind"];
  fixture: string | null;
  subject: string;
  verdict: RatingRow["verdict"];
  reason: NonNullable<RatingRow["reason"]> | null;
  role: "player" | "captain" | "coach";
  maker: RatingRow["maker"];
  made: string;
  at: number;
  sent_id: string | null;
  sent_known: Known | null;
};

type Play = Extract<Subject, { kind: "play" }>;
type Known = NonNullable<NonNullable<RatingRow["film"]>["known"]>;
type Job = { id: string; level: string; starts_at: number; request: string };
type Record = { sides: Head["sides"]; paths: PathRow[] };
/** Each film's record is read once in a run. */
type Records = Map<string, Promise<Record | undefined>>;

const jobOf = (sql: Sql, team: string, fixture: string) =>
  sql
    .exec<Job>(
      `SELECT id,level,starts_at,request FROM hone_jobs WHERE team_id=? AND fixture=? AND state='complete'
        ORDER BY active DESC, updated DESC LIMIT 1`,
      team,
      fixture,
    )
    .toArray()[0];

async function readRecord(
  env: SendEnv,
  prefix: string,
): Promise<Record | undefined> {
  const head = await within(recordHead(env.HONE_FILM, prefix));
  const paths =
    head && (await within(recordPart(env.HONE_FILM, prefix, head, "paths")));
  return head && paths
    ? { sides: head.sides, paths: paths as PathRow[] }
    : undefined;
}

/** Who said "Me" to each shift that was on the ice then, and whether they wear the number. */
function claimed(
  sql: Sql,
  team: string,
  job: string,
  number: number,
  moment: number,
) {
  const film = `game-${job}`;
  const [done] = sql
    .exec<{ parts: string }>(
      "SELECT parts FROM hone_path_films WHERE team_id=? AND film=?",
      team,
      film,
    )
    .toArray();
  const parts = done
    ? (JSON.parse(done.parts) as [number, number, number, number][])
    : [];
  const on = new Set(
    parts.flatMap(([shift, , first, last]) =>
      first <= moment && moment <= last ? [shift] : [],
    ),
  );
  // Only "me": the rater's own "Not me" is the same voice as the thumb.
  const taps = sql
    .exec<{ path: number; first: number; person: string; wears: number }>(
      `SELECT t.path,t.first,t.person_id person,EXISTS(SELECT 1 FROM (${assignedNumbers()}) v
            WHERE v.person_id=t.person_id AND v.job=?3 AND v.number%100=?4) wears
        FROM hone_taps t WHERE t.team_id=?1 AND t.film=?2 AND t.answer='me'
          AND t.person_id NOT IN (SELECT person_id FROM lineup_excluded)`,
      team,
      film,
      job,
      number,
    )
    .toArray();
  return [...on].map((shift) => {
    const paths = parts.filter(([of]) => of === shift);
    const said = taps.filter((tap) =>
      paths.some(([, path, first]) => path === tap.path && first === tap.first),
    );
    return {
      paths: paths.map(([, path]) => path),
      people: new Set(said.map((tap) => tap.person)).size,
      wearer: said.some((tap) => tap.wears),
    };
  });
}

/**
 * What the server knows of who wore the number then: a number fix, or "Me". Only where one path there read the number
 * and no two people claim its shift: else it is not clear whom either speaks of.
 */
function knownOf(
  sql: Sql,
  team: string,
  job: string,
  { number, moment }: { number: number; moment: number },
  there: number[],
): Known | undefined {
  const film = `game-${job}`;
  const rows = readOf(sql, team, film);
  const fixes = fixesOf(sql, team, film);
  // Of each path the stretch that holds the moment, else the nearest one: a number is carried past where it was read.
  const away = ([, , , , , first, last]: (typeof rows)[number]) =>
    Math.max(first - moment, moment - last, 0);
  const said = [...new Set(there)].flatMap((path) => {
    const [row] = rows
      .filter((r) => r[0] === path)
      .sort((a, b) => away(a) - away(b));
    if (!row) return [];
    const fix = fixes.find((f) => f.path === path && f.first === row[5]);
    return row[1] === number || fix?.number === number
      ? [{ path, read: row[1], fix }]
      : [];
  });
  const [one] = said;
  if (!one || said.length > 1) return;
  const shifts = claimed(sql, team, job, number, moment).filter((shift) =>
    shift.paths.includes(one.path),
  );
  if (shifts.some((shift) => shift.people > 1)) return;
  if (one.fix?.number === number) return "right";
  // A fix with no number says that they can't tell, which is not a no.
  if (one.fix && one.fix.number !== null) return "wrong";
  return shifts.some((shift) => shift.wearer) ? "right" : undefined;
}

/** What the server knows of a rated "Not me". Nothing at all: the film's record cannot be read. */
async function factsOf(
  sql: Sql,
  env: SendEnv,
  server: string,
  team: string,
  job: Job,
  subject: Play,
  records: Records,
): Promise<{ known?: Known } | undefined> {
  if (job.level !== "own" || !env.HONE_FILM) return;
  const made = madeOf(sql, team, `game-${job.id}`);
  const key = `${job.id}/${made ?? ""}`;
  let reading = records.get(key);
  if (!reading) {
    const prefix = archivePrefix(server, team, job.id, true);
    reading = readRecord(env, madeIn({ prefix, made }));
    records.set(key, reading);
  }
  const record = await reading;
  // Another reading stands since: the numbers are of its paths now.
  if (madeOf(sql, team, `game-${job.id}`) !== made)
    return factsOf(sql, env, server, team, job, subject, records);
  if (!record) return;
  const { sides, paths } = record;
  const own = ownColor(sql, job.id);
  // Fixes and "Me" are of our own sweaters alone, and only our plays have a number.
  if (own === undefined || subject.side !== "us" || subject.number === null)
    return {};
  const moment = Math.floor(subject.at * RATE + 0.5);
  const there = paths.flatMap(([path, , , side, , first, last]) =>
    first <= moment && moment <= last && side && sides[side] === own
      ? [path]
      : [],
  );
  const said = { number: subject.number, moment };
  const known = knownOf(sql, team, job.id, said, there);
  return known ? { known } : {};
}

/** The saved film a rated play is on. Nothing is looked up for or bought. */
async function filmOf(
  env: SendEnv,
  job: Job,
  subject: Play,
): Promise<RatingRow["film"]> {
  const { recording } = JSON.parse(job.request) as {
    recording?: Parameters<typeof iceRink>[0];
  };
  const own = recording && iceRink(recording);
  const place = list.sheets.find(
    ({ venue, surface }) =>
      own?.venueId === String(venue) && own.surfaceId === String(surface),
  );
  if (!place) return undefined;
  const moment = job.starts_at + subject.at;
  const film = await within(
    env.HONE_SAVER.getByName("installation").filmOver(place.id, moment),
  );
  if (!film) return undefined;
  return {
    sheet: place.id,
    start: film.start,
    at: Math.round((moment - film.start) * 10) / 10,
    side: subject.side,
    ...(subject.number !== null ? { number: subject.number } : {}),
    observed: subject.observed,
  };
}

/** A rating as the store may have it: no name, person, team, comment, shown words or exact time. */
async function sentRow(
  sql: Sql,
  env: SendEnv,
  server: string,
  row: Row,
  id: string,
  records: Records,
): Promise<RatingRow> {
  const subject = JSON.parse(row.subject) as Subject;
  const topic =
    (subject.kind === "play" || subject.kind === "habit") &&
    subject.metric !== "all"
      ? subject.metric
      : subject.kind === "review" && subject.topic !== "film"
        ? subject.topic
        : undefined;
  const job =
    subject.kind === "play"
      ? jobOf(sql, row.team_id, subject.fixture)
      : undefined;
  const found =
    subject.kind === "play" && job
      ? await filmOf(env, job, subject)
      : undefined;
  // It is about who wore the number, so it goes with "Not me" alone.
  const facts =
    subject.kind === "play" && job && row.reason === "notMe"
      ? await factsOf(sql, env, server, row.team_id, job, subject, records)
      : undefined;
  // Kept also where there is no film, so that only a change sends the row again.
  row.sent_known = facts?.known ?? null;
  const film = found && { ...found, ...facts };
  const goalie = () =>
    sql
      .exec<{ kind: string }>(
        `SELECT kind FROM player_kinds WHERE person_id=? AND team_id IN (?,'')
          ORDER BY team_id='' LIMIT 1`,
        row.person_id,
        row.team_id,
      )
      .toArray()[0]?.kind === "goalie";
  return {
    id,
    kind: row.kind,
    verdict: row.verdict,
    ...(row.reason ? { reason: row.reason } : {}),
    ...(topic ? { topic } : {}),
    ...(subject.kind === "step"
      ? { step: subject.step, drill: subject.drill }
      : {}),
    maker: row.maker,
    made: row.made,
    month: new Date(row.at * 1000).toISOString().slice(0, 7),
    // Never beside a number: the two would point at one person.
    ...(film?.number === undefined
      ? {
          role:
            row.role === "player" ? (goalie() ? "goalie" : "skater") : "staff",
        }
      : {}),
    ...(film ? { film } : {}),
  };
}

/** Marks the sent plays that are known otherwise by now: a fix or a "Me" came, or was taken back. */
async function recheck(
  sql: Sql,
  env: SendEnv,
  server: string,
  records: Records,
) {
  const rows = sql
    .exec<Row>(
      `SELECT * FROM hone_ratings r WHERE sent_at IS NOT NULL AND kind='play' AND reason='notMe' AND number IS NOT NULL
        AND (sent_known IS NOT NULL OR EXISTS(SELECT 1 FROM hone_jobs j WHERE j.team_id=r.team_id
          AND j.fixture=r.fixture AND j.state='complete' AND (
            EXISTS(SELECT 1 FROM hone_number_fixes f WHERE f.team_id=j.team_id AND f.film='game-'||j.id)
            OR EXISTS(SELECT 1 FROM hone_taps t WHERE t.team_id=j.team_id AND t.film='game-'||j.id AND t.answer='me'))))`,
    )
    .toArray();
  for (const row of rows) {
    const subject = JSON.parse(row.subject) as Subject;
    if (subject.kind !== "play") continue;
    const job = jobOf(sql, row.team_id, subject.fixture);
    const facts =
      job &&
      (await factsOf(sql, env, server, row.team_id, job, subject, records));
    if (facts && (facts.known ?? null) !== row.sent_known)
      sql.exec("UPDATE hone_ratings SET sent_at=NULL WHERE id=?", row.id);
  }
}

/**
 * Takes back what was removed or changed and, with `put`, sends what is new. An id is kept before it leaves, so a lost
 * answer or a restart sends the same row again, and a removal in between still reaches the store.
 */
export async function sendRatings(
  storage: Storage,
  env: SendEnv,
  server: string,
  { put, now }: { put: boolean; now: number },
) {
  const store = env.HONE_RATINGS;
  if (!store) return;
  const { sql } = storage;
  takeBack(sql, "person_id IN (SELECT person_id FROM lineup_excluded)");
  await dropGone(sql, store, server, now);
  if (!put) return;
  const records: Records = new Map();
  await recheck(sql, env, server, records);
  let after = 0;
  for (;;) {
    const rows = sql
      .exec<Row>(
        `SELECT rowid AS row,* FROM hone_ratings WHERE sent_at IS NULL AND at<=? AND rowid>?
          AND person_id NOT IN (SELECT person_id FROM lineup_excluded) ORDER BY rowid LIMIT ?`,
        now - SETTLED,
        after,
        MOST,
      )
      .toArray();
    const last = rows.at(-1);
    if (!last) break;
    after = last.row;
    const out: RatingRow[] = [];
    for (const row of rows) {
      const id = row.sent_id ?? crypto.randomUUID();
      sql.exec("UPDATE hone_ratings SET sent_id=? WHERE id=?", id, row.id);
      row.sent_id = id;
    }
    for (const row of rows)
      out.push(await sentRow(sql, env, server, row, row.sent_id!, records));
    // Taken back or changed while the film was looked up.
    const still = out.filter(
      (row) =>
        sql.exec("SELECT 1 FROM hone_ratings WHERE sent_id=?", row.id).toArray()
          .length,
    );
    if (!still.length) continue;
    const { kept } = await within(store.put(server, still));
    for (const row of rows)
      if (row.sent_id && kept.includes(row.sent_id))
        sql.exec(
          "UPDATE hone_ratings SET sent_at=?,sent_known=? WHERE sent_id=?",
          now,
          row.sent_known,
          row.sent_id,
        );
  }
  await dropGone(sql, store, server, now);
}

/** For a server that is deleted: every row it sent goes. Throws until the store has said so. */
export async function dropAllRatings(
  storage: Storage,
  env: Pick<Env, "HONE_RATINGS">,
  server: string,
) {
  const store = env.HONE_RATINGS;
  if (!store) return;
  takeBack(storage.sql, "1");
  // All of them now, those already dropped once too: there is no later run.
  storage.sql.exec("UPDATE hone_ratings_gone SET dropped=NULL");
  await dropGone(storage.sql, store, server, Math.floor(Date.now() / 1000));
}

const has = (sql: Sql, query: string, ...values: string[]) =>
  !!sql.exec(query, ...values).toArray().length;

/** When the ratings' daily run is due, in milliseconds. `halted`: only what has to be taken back. */
export function ratingsWake(
  storage: Storage,
  env: Pick<Env, "HONE_RATINGS">,
  now: number,
  halted = false,
): number[] {
  const { sql } = storage;
  // The alarm asks this for every server, also for one whose store has no ratings yet.
  if (!has(sql, "SELECT 1 FROM sqlite_master WHERE name='hone_ratings_choice'"))
    return [];
  const due = halted
    ? env.HONE_RATINGS && has(sql, "SELECT 1 FROM hone_ratings_gone LIMIT 1")
    : has(sql, "SELECT 1 FROM hone_ratings LIMIT 1") ||
      has(sql, "SELECT 1 FROM hone_ratings_gone LIMIT 1") ||
      has(sql, "SELECT 1 FROM hone_ratings_choice WHERE dir<>0 LIMIT 1");
  return due ? [Math.max(now + 100, storage.kv.get<number>(NEXT) ?? 0)] : [];
}

/** Once a day from the alarm: the server's own choice, then the store. True when the day's run was one that sends. */
export async function ratingsDay(
  storage: Storage,
  env: SendEnv,
  server: string,
  { halted }: { halted: boolean },
) {
  const now = Date.now();
  const [at] = ratingsWake(storage, env, 0, halted);
  if (at === undefined || at > now) return;
  // Before the work: a run that is cut off or fails is tried again in an hour.
  storage.kv.put(NEXT, now + HOUR);
  try {
    const seconds = Math.floor(now / 1000);
    if (!halted) chooseRatings(storage.sql, seconds);
    await sendRatings(storage, env, server, { put: !halted, now: seconds });
    storage.kv.put(NEXT, now + DAY);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "ratings_day_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  return !halted;
}
