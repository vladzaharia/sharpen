import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import type {
  Answer as LiveNetworks,
  Net,
} from "../../src/team/coaching/places/networks";
import type {
  RatingCount,
  RatingRow,
} from "../../src/team/coaching/rating-row";
import type { Head } from "../../src/team/coaching/record/form";
import type {
  Handed,
  SavedGame,
  SavedSheet,
  Wanted,
} from "../../src/team/coaching/saved-sheet";
import record from "../../video/record-versions.json";
import list from "../leagues.json";
import {
  type CalendarFilm,
  type Game,
  halfHours,
  instantOf,
  isListed,
  type Kept,
  mayBeSaved,
  PURPOSES,
  type Purpose,
  seasonOf,
  WANTED_FROM,
  wantedFilm,
} from "./allowed";
import { type Ask, MAX_BYTES as MAX_ANSWER, readDay } from "./calendar";
import { keyHash } from "./doors";
import type { Env } from "./index";
import { floorOf, weightsOf, wordOf } from "./networks";
import {
  type Beside,
  HEAD_NIGHTS,
  type Idle,
  lessonsOrder,
  type Made,
  type Night,
  nextOrder,
  nightOf,
  type Place,
  READING_NEEDS,
  type Spot,
  type Told,
  TRIES,
  UNMAPPED,
  type Unread,
} from "./orders";
import { casesOf, type Rated, sums, type Tallied } from "./ratings";
import {
  type Film,
  type HeadForms,
  type HeadNets,
  type Looked,
  type Next,
  Rounds,
  type TurnRow,
} from "./rounds";
import {
  PARTS,
  type Part,
  purposeOf,
  type Side,
  type Sides,
  sidesOf,
} from "./rules";
import type { End, Job } from "./runner";
import {
  day,
  type FilmAt,
  fields,
  filmAt,
  GAP,
  game,
  hash,
  id,
  joins,
  KINDS,
  MAX_BYTES,
  OPEN_REASONS,
  OPENS_FOR,
  oneOf,
  type Piece,
  PLACES,
  piece as pieceOf,
  REMOVE_REASONS,
  Refusal,
  seconds,
  several,
  teamKey,
  teamName,
  text,
  whole,
} from "./shape";
import { lateSides, MOST_BYTES, MOST_PIECES, savedSides } from "./sides";

const DAY = 86_400_000;
// The bucket's own rule (bucket-rules.json) counts the same days. It may take a day longer to act, so this is 24 months less one.
export const KEEP_DAYS = 729;
// A saving that broke off can be taken up again for a week. After that it ends, also when the program never starts again.
const SAVING_DAYS = 7;
// A copy on the Mac ends sooner than its film, because the bucket's rule does not reach it.
const MAC_DAYS = 30;
const SOON = 60_000;
/** After so many nights in which it only ever silenced the machine, a film rests. */
const QUIET = 3;
/** So often an order may fail to reach its try. */
const SENDS = 3;
/** Every part of a piece but its last is exactly this long. */
export const MAX_PART = 64 * 1024 * 1024;
/** Seconds a piece may reach past the kept time: cut pictures do not end on the second. */
const SLACK = 1;
const ZONE = "America/Los_Angeles";

type Cut = Pick<Piece, "at" | "offset" | "length">;

/** The most between the two starts of one game. */
const MOVED = 3 * 3_600_000;
const meeting = ({ start, home, away }: SavedGame) => ({
  start: start.slice(0, 16),
  at: Date.parse(`${start.slice(0, 16)}Z`),
  teams: [teamKey(home), teamKey(away)],
});
type Meeting = ReturnType<typeof meeting>;

/**
 * The place of each game's film, -1 for none. Two teams do not meet twice within hours, and one team does not play two
 * games at once. So a film is a game's when both names and the day agree, and the starts to three hours; or the start to
 * the minute and one name, and neither other name is known from anywhere else. Exactly one film and one game, or nothing.
 */
function filmsOf(games: SavedGame[], films: SavedGame[]): number[] {
  const given = games.map(meeting);
  const held = films.map(meeting);
  const known = (list: Meeting[], than: Meeting, name?: string) =>
    list.some((one) => one !== than && one.teams.some((team) => team === name));
  const same = (game: Meeting, film: Meeting) => {
    if (
      game.start.slice(0, 10) !== film.start.slice(0, 10) ||
      Math.abs(game.at - film.at) > MOVED ||
      [game, film].some(({ teams }) => teams[0] === teams[1])
    )
      return false;
    const [ours, ...more] = game.teams.filter((t) => !film.teams.includes(t));
    const theirs = film.teams.find((t) => !game.teams.includes(t));
    return (
      !ours ||
      (!more.length &&
        game.start === film.start &&
        !known(held, film, ours) &&
        !known(given, game, theirs))
    );
  };
  const fit = given.map((game) =>
    held.flatMap((film, place) => (same(game, film) ? [place] : [])),
  );
  return fit.map(([film = -1, ...more]) =>
    !more.length && fit.filter((places) => places.includes(film)).length === 1
      ? film
      : -1,
  );
}

/** When a piece begins and ends, and when the kept time does, in seconds. */
function timesOf(kept: Kept, piece: Cut) {
  const first = instantOf(kept.start) / 1000;
  const last = instantOf(kept.end) / 1000;
  const from = first + piece.offset;
  return { first, last, from, until: from + piece.length };
}

/** Whether a piece has what is kept of its half hour. */
function covers(kept: Kept, piece: Cut): boolean {
  const { first, last, from, until } = timesOf(kept, piece);
  return (
    from <= Math.max(first, piece.at) + GAP &&
    until >= Math.min(last, piece.at + 1800) - GAP
  );
}

/** The store's own look at the calendar: the caller's word does not count. */
const askCalendar: Ask = async (url) => {
  const answer = await fetch(url, {
    headers: {
      Accept: "application/vnd.api+json",
      "User-Agent": "sharpen-hone-lab",
    },
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  if (!answer.ok) {
    await answer.body?.cancel();
    return null;
  }
  const body = await answer.text();
  return body.length > MAX_ANSWER ? null : body;
};

/** An event the list wants, as the store read it at `begin`. */
type Event = CalendarFilm & { home: string; away: string };
type Refused = { state: "refused"; why: string };
const refused = (why: string): Refused => ({ state: "refused", why });

type State = "saving" | "saved" | "withdrawn" | "expired";
type FilmRow = {
  id: string;
  game: string;
  home: string;
  away: string;
  starts_at: string;
  purpose: Purpose;
  state: State;
  expires_at: number;
};
type FileRow = {
  id: string;
  film_id: string;
  kind: string;
  place: string;
  bytes: number;
  sha256: string;
  upload_id: string | null;
  stored_at: number | null;
  gone_by: number | null;
  piece_at: number | null;
  piece_offset: number | null;
  piece_length: number | null;
};
/** What became of reading a film, one row for each film ever handed out. */
type ReadingRow = {
  film_id: string;
  package: string;
  /** Failed tries with this film program. */
  tries: number;
  night: string;
  /** Interrupted in this night. */
  cuts: number;
  /** The object that has the try, while there is one. */
  runner: string | null;
  began: number;
  until: number;
  read_at: number | null;
  reader: string | null;
  judge: string | null;
  /** So many nights in a row the machine fell silent over it, and in nothing else; and the last of them. */
  quiet: number;
  quiet_night: string | null;
};
type NightRow = {
  day: string;
  until: number;
  films: number;
  turns: number;
  minutes: number;
  gave_way: number;
  idle_why: Idle | null;
};
/** What kept a network from going live, or took it back. */
export type Bar =
  | "answered"
  | "sure"
  | "offRoster"
  | "agree"
  | "open"
  | "seen"
  | "tooFast"
  | "twoPlaces"
  | "outside"
  | "hidden"
  /** Too few of its games were better. */
  | "better"
  /** It fell far behind in one game. */
  | "fall"
  | "longer"
  | "complete"
  | "ran"
  | "form"
  /** It was tried before. */
  | "again"
  /** For 14 nights it got no step further. */
  | "stuck";
/** What the app shows its operators: numbers and fixed words. */
export type Learned = {
  night: {
    /** Its end, in epoch milliseconds. */
    until: number;
    films: number;
    gaveWay: number;
    teaching: { part: Part; done: number; of: number }[];
  } | null;
  exceptions: /** `trial`: it had passed its exam, and did not go live after all. */
  (
    | { what: "failed"; part: Part; bar: Bar | null; trial?: true }
    | { what: "back"; part: Part; bar: Bar | null }
    /** It has no network or open set to start from. */
    | { what: "empty"; part: Part }
    | { what: "long"; films: number }
    | {
        what: "games";
        part: Part;
        side: Side | Beside["stage"];
        needed: number;
      }
    /** So many nights its form for Apple's chip was tried, and none came. */
    | { what: "form"; part: Part; nights: number }
    /** So many nights in a row its teaching, its trial or its watch got no step further. */
    | { what: "teaching" | Beside["stage"]; part: Part; nights: number }
    /** The yes of a number reader has waited three nights for its count. */
    | { what: "uncounted" }
    /** On so many days in a row an exception stopped what belongs to this part. */
    | { what: "broken"; part: Part; nights: number }
    /** So many exam and choosing games count as without a head, since the bucket did not give it for days. */
    | { what: "heads"; missing: number }
  )[];
  /** The trials and watches underway: so many games said something. `passed`: the trial said yes. */
  beside?: {
    part: Part;
    stage: Beside["stage"];
    done: number;
    of: number;
    passed?: true;
  }[];
  /** Since when film has waited with none read. Null while nothing waits. A film that failed too often does not. */
  stuck: number | null;
  /** Why the last night read nothing. */
  why?: Idle;
};
type LeftOut = {
  team: string;
  number: string;
  from_day: string;
  to_day: string | null;
};
type Removed = { kind: string; place: string; file: string; bytes: number };
/** `done` means the bucket is empty. `macUntil` is the day by which the last copy on the Mac ends, or null without one. */
export type ServerRemoved = {
  done: boolean;
  deleted: number;
  macUntil: string | null;
  /** The ratings of that server that were deleted. */
  ratings: number;
};
type Answer = { status: number; body: unknown };

const FILMS_TABLE = `
  CREATE TABLE films (
    id TEXT PRIMARY KEY,
    game TEXT NOT NULL UNIQUE,
    league TEXT NOT NULL,
    division TEXT NOT NULL,
    season TEXT NOT NULL,
    sheet INTEGER NOT NULL,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    home_id INTEGER NOT NULL,
    home TEXT NOT NULL,
    away_id INTEGER NOT NULL,
    away TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('training', 'test', 'scouting')),
    asked_at INTEGER NOT NULL,
    basis TEXT NOT NULL,
    server TEXT CHECK ((server IS NULL) = (basis = 'allow-list')),
    adult INTEGER NOT NULL CHECK (adult = 1),
    state TEXT NOT NULL CHECK (state IN ('saving', 'saved', 'withdrawn', 'expired')),
    saved_at INTEGER,
    expires_at INTEGER NOT NULL
  ) STRICT
`;

/** The league's own number of a game. */
const numberOf = (game: string) => game.slice(game.lastIndexOf("-") + 1);

/** The rules may have named its game or day after it was saved. */
const mayRead = (film: Pick<FilmRow, "game" | "starts_at">) =>
  sidesOf(numberOf(film.game), film.starts_at.slice(0, 10)) !== null;

/** One line of the log: fixed words and numbers. */
const tell = (event: string, facts: object) =>
  console.log(JSON.stringify({ event, ...facts }));

type Readable = Unread & {
  saved_at: number;
  /** `allow-list`: saved for this alone, and for no team. */
  basis: string;
  read_at: number | null;
  reader: string | null;
  judge: string | null;
  made: string | null;
  minutes: number | null;
};

const FILM = "id, game, home, away, starts_at, purpose, state, expires_at";

/** R2's own words for an upload that is over or was sent wrong. Every other error may pass by itself. */
const lost = (error: unknown) =>
  /\((10011|10024|10025|10048)\)/.test(String(error));

/** One part of an upload. An upload that is over is refused, so that the program begins another. */
export async function sendPart(
  films: R2Bucket,
  key: string,
  upload: string,
  number: number,
  body: ReadableStream | string,
): Promise<R2UploadedPart> {
  try {
    return await films
      .resumeMultipartUpload(key, upload)
      .uploadPart(number, body);
  } catch (error) {
    throw lost(error) ? new Refusal("not_joined") : error;
  }
}

/** Whether a record's head names the colors of both teams, and what it says of the networks that made it. */
type Looks = { sided: boolean; nets: HeadNets; forms: HeadForms };
function looksOf(text: string): Looks {
  try {
    const head = JSON.parse(text) as Partial<Pick<Head, "sides">> & {
      nets?: HeadNets;
      forms?: HeadForms;
    };
    const { a, b } = head.sides ?? {};
    return {
      sided: typeof a === "number" && typeof b === "number",
      nets: head.nets ?? {},
      forms: head.forms ?? {},
    };
  } catch {
    return { sided: false, nets: {}, forms: {} };
  }
}

/** The index of the films kept for teaching and testing, and of every file made from them. */
export class HoneLab extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly rounds: Rounds;
  /** By the head's file, which never changes: what it says. */
  private readonly heads = new Map<string, Looks>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.makeFilms();
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        film_id TEXT NOT NULL REFERENCES films (id),
        kind TEXT NOT NULL,
        place TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        upload_id TEXT,
        stored_at INTEGER,
        gone_by INTEGER CHECK ((gone_by IS NULL) = (place = 'bucket'))
      ) STRICT;
      CREATE INDEX IF NOT EXISTS files_by_film ON files (film_id);
      CREATE TABLE IF NOT EXISTS wanted (
        film_id TEXT PRIMARY KEY,
        sheet INTEGER NOT NULL,
        start INTEGER NOT NULL,
        event TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS left_out (
        team TEXT NOT NULL,
        number TEXT NOT NULL,
        from_day TEXT NOT NULL,
        to_day TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        action TEXT NOT NULL,
        reason TEXT NOT NULL,
        film_id TEXT,
        file_id TEXT,
        files INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ratings (
        server TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        verdict TEXT NOT NULL CHECK (verdict IN ('up', 'down')),
        reason TEXT,
        topic TEXT,
        step TEXT,
        drill TEXT,
        maker TEXT NOT NULL CHECK (maker IN ('tracking', 'rules', 'hosted')),
        made TEXT NOT NULL,
        month TEXT NOT NULL,
        role TEXT,
        film_id TEXT,
        at REAL,
        side TEXT,
        number INTEGER,
        observed INTEGER,
        known TEXT CHECK (known IN ('wrong', 'right')),
        PRIMARY KEY (server, id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS ratings_by_film ON ratings (film_id);
      CREATE TABLE IF NOT EXISTS dressed (film_id TEXT PRIMARY KEY, numbers TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS sides (
        film_id TEXT PRIMARY KEY,
        numbers TEXT NOT NULL CHECK (numbers IN ('teach', 'choose', 'exam')),
        puck TEXT NOT NULL CHECK (puck IN ('teach', 'choose', 'exam'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS readings (
        film_id TEXT PRIMARY KEY,
        package TEXT NOT NULL,
        tries INTEGER NOT NULL,
        night TEXT NOT NULL,
        cuts INTEGER NOT NULL,
        runner TEXT UNIQUE,
        began INTEGER NOT NULL,
        until INTEGER NOT NULL,
        read_at INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS nights (
        day TEXT PRIMARY KEY,
        until INTEGER NOT NULL,
        films INTEGER NOT NULL DEFAULT 0,
        minutes INTEGER NOT NULL DEFAULT 0,
        gave_way INTEGER NOT NULL DEFAULT 0,
        idle_why TEXT,
        told INTEGER NOT NULL DEFAULT 0
      ) STRICT;
    `);
    // A film from before pieces is one file, and has none of these.
    const columns = this.sql.exec(`PRAGMA table_info(files)`).toArray();
    if (!columns.some(({ name }) => name === "piece_at"))
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(`
          ALTER TABLE files ADD COLUMN piece_at INTEGER;
          ALTER TABLE files ADD COLUMN piece_offset REAL;
          ALTER TABLE files ADD COLUMN piece_length REAL;
        `);
      });
    // What the film program calls a file it made.
    if (!columns.some(({ name }) => name === "name"))
      this.sql.exec(`ALTER TABLE files ADD COLUMN name TEXT`);
    // The form of a lesson, or the network of a second reading (rounds.ts).
    this.addColumn("files", "made_by", "TEXT");
    // In how many nights in a row a head could not be read, and the last of them.
    this.addColumn("files", "missed", "INTEGER NOT NULL DEFAULT 0");
    this.addColumn("files", "missed_night", "TEXT");
    // The version of the record a reading was made with.
    this.addColumn("readings", "made", "TEXT");
    // The number reader a reading was made with, and the one it is to be read anew with, each as its `Net`.
    this.addColumn("readings", "reader", "TEXT");
    this.addColumn("readings", "wanted", "TEXT");
    // Until now the released one read everything.
    this.sql.exec(
      `UPDATE readings SET reader = ? WHERE reader IS NULL`,
      JSON.stringify(floorOf("numbers")),
    );
    this.addColumn("readings", "quiet", "INTEGER NOT NULL DEFAULT 0");
    this.addColumn("readings", "quiet_night", "TEXT");
    // The judge of the puck a reading was made with, as `reader`, and how long it took.
    this.addColumn("readings", "judge", "TEXT");
    this.addColumn("readings", "minutes", "INTEGER");
    this.addColumn("nights", "turns", "INTEGER NOT NULL DEFAULT 0");
    this.rounds = new Rounds(
      this.sql,
      () => this.shelf(),
      (run) => ctx.storage.transactionSync(run),
    );
    this.settleSides();
    if (!this.ctx.storage.kv.get("reading_since"))
      this.ctx.storage.kv.put("reading_since", Date.now());
  }

  private addColumn(table: string, name: string, type: string) {
    const columns = this.sql.exec(`PRAGMA table_info(${table})`).toArray();
    if (!columns.some((column) => column.name === name))
      this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }

  /** The films saved before sides were written down. */
  private settleSides() {
    const films = this.sql
      .exec<{ id: string; game: string; starts_at: string }>(
        `SELECT id, game, starts_at FROM films
         WHERE purpose <> 'scouting' AND id NOT IN (SELECT film_id FROM sides)`,
      )
      .toArray();
    for (const { id, game, starts_at } of films) {
      const sides = sidesOf(numberOf(game), starts_at.slice(0, 10));
      if (sides) this.settle(id, sides);
    }
    this.settleSaved();
    this.settleListed();
  }
  /** Once: the films the app saved before they had sides. */
  private settleSaved() {
    const { kv } = this.ctx.storage;
    if (kv.get("saved_sided")) return;
    this.ctx.storage.transactionSync(() => {
      const films = this.sql
        .exec<{ id: string; game: string; starts_at: string; event: string }>(
          `SELECT id, game, starts_at, event FROM films JOIN wanted ON film_id = id
           WHERE id NOT IN (SELECT film_id FROM sides)`,
        )
        .toArray();
      for (const { id, game, starts_at, event } of films) {
        const { type } = JSON.parse(event) as Event;
        const day = starts_at.slice(0, 10);
        const sides = lateSides(type, numberOf(game), day);
        if (sides) this.settle(id, sides);
      }
      kv.put("saved_sided", true);
    });
  }
  /** Once: the listed league games that were saved for scouting before the app saved any. A session has no side. */
  private settleListed() {
    const { kv } = this.ctx.storage;
    if (kv.get("listed_sided")) return;
    this.ctx.storage.transactionSync(() => {
      const films = this.sql
        .exec<{ id: string; game: string; starts_at: string }>(
          `SELECT id, game, starts_at FROM films
           WHERE purpose = 'scouting' AND id NOT IN (SELECT film_id FROM sides)
             AND id NOT IN (SELECT film_id FROM wanted)`,
        )
        .toArray();
      for (const { id, game, starts_at } of films) {
        const number = numberOf(game);
        const listed = list.scouting.find((one) => String(one.game) === number);
        const day = starts_at.slice(0, 10);
        const sides = listed && lateSides(listed.type, number, day);
        if (sides) this.settle(id, sides);
      }
      kv.put("listed_sided", true);
    });
  }
  private settle(film: string, { numbers, puck }: Sides) {
    this.sql.exec(
      `INSERT INTO sides (film_id, numbers, puck) VALUES (?, ?, ?)`,
      film,
      numbers,
      puck,
    );
  }

  private makeFilms() {
    const [made] = this.sql
      .exec<{ sql: string }>(
        `SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'films'`,
      )
      .toArray();
    if (!made) this.sql.exec(FILMS_TABLE);
    // The first table knew no scouting, and a check cannot be changed in place: the table is made again with its rows.
    else if (!made.sql.includes("'scouting'"))
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(`
          PRAGMA defer_foreign_keys = ON;
          CREATE TABLE films_before AS SELECT * FROM films;
          DROP TABLE films;
          ${FILMS_TABLE};
          INSERT INTO films SELECT * FROM films_before;
          DROP TABLE films_before;
        `);
      });
  }

  /** The one way in. A refusal comes back as its fixed word. */
  async run(action: string, input: unknown): Promise<Answer> {
    try {
      return { status: 200, body: await this.act(action, input) };
    } catch (error) {
      if (error instanceof Refusal)
        return { status: error.status, body: { error: error.code } };
      throw error;
    }
  }

  private act(action: string, input: unknown): unknown {
    switch (action) {
      case "status":
        return this.status(input);
      case "log":
        return this.history(input);
      case "check":
        return this.check(input);
      case "usable":
        return this.usable(input);
      case "begin":
        return this.begin(input);
      case "file":
        return this.file(input);
      case "part":
        return this.part(input);
      case "finish":
        return this.finish(input);
      case "open":
        return this.open(input);
      case "change":
        return this.change(input);
      case "drop":
        return this.drop(input);
      case "remove":
        return this.remove(input);
      case "leave-out":
        return this.leaveOut(input);
      case "gone":
        return this.gone(input);
      case "cases":
        return this.cases(input);
      case "sheets":
        return this.sheets(input);
      case "nets":
        return this.nets(input);
      default:
        throw new Refusal("not_found", 404);
    }
  }

  private status(input: unknown) {
    fields(input, []);
    return {
      now: Date.now(),
      films: this.sql
        .exec(
          `SELECT id, game, league, division, season, sheet, starts_at AS start, ends_at AS end,
             home, away, purpose, asked_at AS askedAt, basis, adult, state, saved_at AS savedAt, expires_at AS expiresAt
           FROM films ORDER BY starts_at, game`,
        )
        .toArray(),
      files: this.sql
        .exec(
          `SELECT files.id, film_id AS film, kind, place, bytes, sha256, stored_at AS storedAt, gone_by AS goneBy
           FROM files JOIN films ON films.id = film_id ORDER BY films.starts_at, kind, files.id`,
        )
        .toArray(),
      leftOut: this.leftOutRows(),
    };
  }

  private history(input: unknown) {
    fields(input, []);
    return this.sql
      .exec(
        `SELECT at, action, reason, film_id AS film, file_id AS file, files FROM log ORDER BY id DESC LIMIT 1000`,
      )
      .toArray();
  }

  private write(
    action: string,
    reason: string,
    film: string | null,
    file: string | null = null,
    files: number | null = null,
  ) {
    this.sql.exec(
      `INSERT INTO log (at, action, reason, film_id, file_id, files) VALUES (?, ?, ?, ?, ?, ?)`,
      Date.now(),
      action,
      reason,
      film,
      file,
      files,
    );
  }

  private leftOutRows(): LeftOut[] {
    return this.sql
      .exec<LeftOut>(
        `SELECT team, number, from_day, to_day FROM left_out ORDER BY team, from_day`,
      )
      .toArray();
  }

  /** Nobody can say from a list which player skated, so the whole game stays out. */
  private isLeftOut(home: string, away: string, start: string): boolean {
    const teams = [teamKey(home), teamKey(away)];
    const played = start.slice(0, 10);
    return this.leftOutRows().some(
      (row) =>
        teams.includes(teamKey(row.team)) &&
        row.from_day <= played &&
        (row.to_day === null || played <= row.to_day),
    );
  }

  /** Why this game may not be saved, or null. */
  private refusal(wanted: Game): string | null {
    if (!mayBeSaved(wanted)) return "not_allowed";
    if (
      wanted.purpose !== "scouting" &&
      !sidesOf(String(wanted.game), wanted.start.slice(0, 10))
    )
      return "never";
    if (this.isLeftOut(wanted.home.name, wanted.away.name, wanted.start))
      return "left_out";
    const [known] = this.sql
      .exec<{ state: State }>(
        `SELECT state FROM films WHERE game = ?`,
        `${wanted.calendar}-${wanted.game}`,
      )
      .toArray();
    if (known) return known.state;
    return null;
  }

  private check(input: unknown) {
    const { games } = fields(input, ["games"]);
    return several(games, 100).map((wanted) => this.refusal(game(wanted)));
  }

  /**
   * Whether a game may still be worked on for this one purpose, asked before anything of it is taken in elsewhere.
   * Only `usable: true` is a yes. An error or no answer is a no.
   */
  private usable(input: unknown) {
    const { game, purpose } = fields(input, ["game", "purpose"]);
    const wanted = oneOf(purpose, PURPOSES);
    const [row] = this.sql
      .exec<FilmRow>(
        `SELECT ${FILM} FROM films WHERE game = ?`,
        text(game, /^[a-z0-9-]{1,40}-\d{1,10}$/),
      )
      .toArray();
    if (
      row?.state !== "saved" ||
      row.purpose !== wanted ||
      row.expires_at <= Date.now() ||
      this.isLeftOut(row.home, row.away, row.starts_at)
    )
      return { usable: false };
    return { usable: true, film: row.id, expiresAt: row.expires_at };
  }

  private async begin(input: unknown) {
    const wanted = game(fields(input, ["game"]).game);
    const refusal = this.refusal(wanted);
    if (refusal) throw new Refusal(refusal);
    const film = crypto.randomUUID();
    const expiresAt = Date.now() + SAVING_DAYS * DAY;
    const { home, away } = wanted;
    // The game's number says what it is for, not the one who saves it.
    const sides =
      wanted.purpose === "scouting"
        ? null
        : sidesOf(String(wanted.game), wanted.start.slice(0, 10));
    const purpose = sides ? purposeOf(sides) : wanted.purpose;
    this.sql.exec(
      `INSERT INTO films (id, game, league, division, season, sheet, starts_at, ends_at, home_id, home, away_id, away,
         purpose, asked_at, basis, adult, state, saved_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'allow-list', 1, 'saving', NULL, ?)`,
      film,
      `${wanted.calendar}-${wanted.game}`,
      wanted.calendar,
      [...new Set([home.division, away.division])].join(","),
      seasonOf(wanted),
      wanted.sheet,
      wanted.start,
      wanted.end,
      home.id,
      home.name,
      away.id,
      away.name,
      purpose,
      Date.now(),
      expiresAt,
    );
    if (sides) this.settle(film, sides);
    await this.schedule();
    return { film, expiresAt, purpose };
  }

  // What the app's binding calls (`Saving` in index.ts). None of it is at the public address. A refusal is a word.

  /** The stored pieces of a film, in the order they were played. */
  private pieces(film: string): FileRow[] {
    return this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE film_id = ? AND kind = 'film' AND place = 'bucket' AND stored_at IS NOT NULL
         ORDER BY piece_at`,
        film,
      )
      .toArray();
  }

  /** The film on this sheet at this start, saved by the app or by the program on the Mac. */
  private filmOn({ sheet, start }: FilmAt) {
    const local = Temporal.Instant.fromEpochMilliseconds(start * 1000)
      .toZonedDateTimeISO(ZONE)
      .toPlainDateTime()
      .toString({ smallestUnit: "second" });
    // The program on the Mac saves a listed session from its kept start, which may be after the calendar's.
    const kept = list.scouting.find(
      (one) => one.sheet === sheet && one.listed?.start === local,
    )?.start;
    const [row] = this.sql
      .exec<FilmRow & { event: string | null }>(
        `SELECT ${FILM}, event FROM films LEFT JOIN wanted ON film_id = id
         WHERE films.sheet = ?1 AND (wanted.start = ?2 OR (wanted.start IS NULL AND starts_at IN (?3, ?4)))`,
        sheet,
        start,
        local,
        kept ?? local,
      )
      .toArray();
    return row;
  }

  /** What a film the store knows answers to being begun. */
  private begun(row: FilmRow & { event: string | null }) {
    if (this.isLeftOut(row.home, row.away, row.starts_at))
      return refused("left_out");
    if (row.state === "withdrawn" || row.state === "expired")
      return refused(row.state);
    if (row.expires_at <= Date.now()) return refused("expired");
    if (row.purpose !== "scouting") return refused("other_purpose");
    if (row.state === "saved") return { state: "saved" as const };
    // A saving of the program on the Mac is its own.
    return row.event ? { state: "open" as const } : refused("taken");
  }

  async beginPieces(input: unknown) {
    const film = filmAt(input);
    const known = this.filmOn(film);
    if (known) return this.begun(known);
    const day = Temporal.Instant.fromEpochMilliseconds(film.start * 1000)
      .toZonedDateTimeISO(ZONE)
      .toPlainDate();
    const found = await readDay(day, askCalendar, WANTED_FROM);
    if (!found) return refused("no_calendar");
    // Asked again in between.
    const since = this.filmOn(film);
    if (since) return this.begun(since);
    const onSheet = (one: { start: string }) => {
      try {
        return instantOf(one.start) === film.start * 1000;
      } catch {
        return false;
      }
    };
    const wanted = found.films.find(
      (one) => one.sheet === film.sheet && onSheet(one),
    );
    if (!wanted) return refused(found.refused.find(onSheet)?.why ?? "unlisted");
    // What the calendar says is kept for the film's life, so it is read once nothing can move any more.
    if (wanted.endsAt > Date.now()) return refused("time");
    // A session's two sides are its colors, as the program on the Mac names them.
    const sides =
      wanted.colors ?? wanted.teams.map(({ id }) => found.names.get(id));
    const [home, away] = sides.map((name) => {
      try {
        return name === undefined ? null : teamName(name);
      } catch {
        return null;
      }
    });
    // Without both names nobody who is left out could be found in it.
    if (!home || !away) return refused("no_names");
    if (this.isLeftOut(home, away, wanted.start)) return refused("left_out");
    const game = `${wanted.calendar}-${wanted.game}`;
    if (this.sql.exec(`SELECT 1 FROM films WHERE game = ?`, game).toArray()[0])
      return refused("taken");
    const { kept: _kept, colors: _colors, endsAt: _endsAt, ...judged } = wanted;
    const event: Event = { ...judged, home, away };
    const id = crypto.randomUUID();
    const [first, second = first] = event.teams;
    const leagues = new Set(
      event.teams.map((team) => team.league ?? event.league),
    );
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO films (id, game, league, division, season, sheet, starts_at, ends_at, home_id, home, away_id, away,
           purpose, asked_at, basis, adult, state, saved_at, expires_at)
         VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, 'scouting', ?, 'allow-list', 1, 'saving', NULL, ?)`,
        id,
        game,
        event.calendar,
        [...leagues].join(","),
        event.sheet,
        event.start,
        event.end,
        first?.id ?? 0,
        event.home,
        second?.id ?? 0,
        event.away,
        Date.now(),
        Date.now() + SAVING_DAYS * DAY,
      );
      this.sql.exec(
        `INSERT INTO wanted (film_id, sheet, start, event) VALUES (?, ?, ?, ?)`,
        id,
        film.sheet,
        film.start,
        JSON.stringify(event),
      );
      const day = event.start.slice(0, 10);
      const sides = savedSides(event.type, String(wanted.game), day);
      if (sides) this.settle(id, sides);
    });
    await this.schedule();
    return { state: "open" as const };
  }

  /** The list's rules and the people left out, again. A film that no longer passes goes with all its pieces. */
  private async still(at: FilmAt) {
    const row = this.filmOn(at);
    if (!row?.event) return refused(row ? "taken" : "not_begun");
    const event = JSON.parse(row.event) as Event;
    const judged = wantedFilm(event);
    const leftOut = this.isLeftOut(event.home, event.away, event.start);
    if (leftOut || !judged.ok) {
      if (row.state !== "withdrawn")
        await this.withdraw(row, leftOut ? "person_asked" : "wrong_game");
      return refused(
        leftOut ? "left_out" : judged.ok ? "unlisted" : judged.why,
      );
    }
    const answer = this.begun(row);
    return answer.state === "refused"
      ? answer
      : { state: answer.state, row, kept: judged.kept };
  }

  async piece(input: unknown, given: unknown) {
    const film = filmAt(input);
    const wanted = pieceOf(given);
    const found = await this.still(film);
    if (found.state === "refused") return found;
    const { row, kept } = found;
    const { from, until, first, last } = timesOf(kept, wanted);
    // Nothing from before or after the kept time, and little from outside this half hour.
    if (
      !halfHours(film.sheet, kept).some(({ at }) => at === wanted.at * 1000) ||
      wanted.length <= 0 ||
      from < Math.max(first - SLACK, wanted.at - GAP) ||
      until > Math.min(last + SLACK, wanted.at + 1800 + GAP)
    )
      return refused("outside");
    // What is stored covers its half hour, so a second copy of it is not needed.
    const stored = this.pieces(row.id);
    if (stored.some((one) => one.piece_at === wanted.at))
      return { state: "have" as const };
    if (found.state === "saved") return refused("saved");
    if (!covers(kept, wanted)) return refused("short");
    // An upload of this half hour that broke off is replaced.
    for (const old of this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE film_id = ? AND piece_at = ? AND stored_at IS NULL`,
        row.id,
        wanted.at,
      )
      .toArray())
      await this.discard(old);
    this.live(row.id);
    const token = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO files (id, film_id, kind, place, bytes, sha256, piece_at, piece_offset, piece_length)
       VALUES (?, ?, 'film', 'bucket', ?, ?, ?, ?, ?)`,
      token,
      row.id,
      wanted.bytes,
      wanted.sha256,
      wanted.at,
      wanted.offset,
      wanted.length,
    );
    const { uploadId } = await this.env.FILMS.createMultipartUpload(
      `${row.id}/${token}`,
    );
    const listed = this.sql.exec(
      `UPDATE files SET upload_id = ? WHERE id = ? RETURNING id`,
      uploadId,
      token,
    );
    if (!listed.toArray().length) {
      await this.abort(row.id, token, uploadId);
      return refused("replaced");
    }
    return { state: "upload" as const, token };
  }

  private async discard(row: FileRow) {
    // Taken from a `finish` under way before the first wait. One it has stored stays.
    const taken = this.sql.exec(
      `UPDATE files SET upload_id = NULL WHERE id = ? AND stored_at IS NULL RETURNING id`,
      row.id,
    );
    if (!taken.toArray().length) return;
    if (row.upload_id) await this.abort(row.film_id, row.id, row.upload_id);
    await this.env.FILMS.delete(`${row.film_id}/${row.id}`);
    this.sql.exec(`DELETE FROM files WHERE id = ?`, row.id);
  }

  private tokenRow(token: unknown): FileRow | undefined {
    return this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE id = ? AND piece_at IS NOT NULL`,
        id(token),
      )
      .toArray()[0];
  }

  /** Where one part of a piece goes, and how long it has to be. */
  partOf(token: unknown, number: unknown) {
    const row = this.tokenRow(token);
    if (!row) return refused("not_found");
    try {
      this.live(row.film_id);
    } catch (error) {
      if (error instanceof Refusal) return refused(error.code);
      throw error;
    }
    if (!row.upload_id || row.stored_at) return refused("wrong_state");
    const part = whole(number, 1, Math.ceil(row.bytes / MAX_PART));
    return {
      state: "upload" as const,
      key: `${row.film_id}/${row.id}`,
      upload: row.upload_id,
      length: Math.min(MAX_PART, row.bytes - (part - 1) * MAX_PART),
    };
  }

  async finishPiece(token: unknown, etags: unknown) {
    const row = this.tokenRow(token);
    // Gone, or being discarded.
    if (!row || (!row.upload_id && !row.stored_at))
      return { state: "again" as const };
    try {
      await this.finish({
        film: row.film_id,
        file: row.id,
        parts: several(etags, 1000).map((etag, at) => ({
          partNumber: at + 1,
          etag,
        })),
      });
      return { state: "have" as const };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // Another upload of this half hour was stored first.
      if (error.code === "twin") return { state: "have" as const };
      // The copy is not the piece, or its upload is gone: it is offered again.
      return ["bad_copy", "not_joined", "not_found", "replaced"].includes(
        error.code,
      )
        ? { state: "again" as const }
        : refused(error.code);
    }
  }

  /** Saved once every half hour of the kept time is stored and read back, and each joins the next. */
  async done(input: unknown) {
    const film = filmAt(input);
    const found = await this.still(film);
    if (found.state === "refused") return found;
    const { row, kept } = found;
    if (found.state === "saved") return { state: "saved" as const };
    const stored = this.pieces(row.id);
    const missing = halfHours(film.sheet, kept).some(
      ({ at }) =>
        !stored.some(
          (one) =>
            one.piece_at === at / 1000 &&
            covers(kept, {
              at: one.piece_at,
              offset: one.piece_offset ?? 0,
              length: one.piece_length ?? 0,
            }),
        ),
    );
    if (missing) return refused("incomplete");
    // Judged only here: a piece that was paid for is kept, also beside a hole.
    const apart = stored.some((one, n) => {
      const before = stored[n - 1];
      return (
        before &&
        !joins(
          (before.piece_offset ?? 0) + (before.piece_length ?? 0),
          one.piece_offset ?? 0,
        )
      );
    });
    if (apart) return refused("apart");
    for (const open of this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE film_id = ? AND stored_at IS NULL`,
        row.id,
      )
      .toArray())
      await this.discard(open);
    this.live(row.id);
    // The bucket counts from each object's own day, so the film ends with its oldest piece.
    this.sql.exec(
      `UPDATE films SET state = 'saved', saved_at = ?1,
         expires_at = (SELECT min(stored_at) FROM files WHERE film_id = ?2) + ?3
       WHERE id = ?2`,
      Date.now(),
      row.id,
      KEEP_DAYS * DAY,
    );
    await this.schedule();
    return { state: "saved" as const };
  }

  /** The film a review may see: for scouting, not ended, and nobody in it left out. */
  private shown(input: unknown) {
    const at = filmAt(input);
    const row = this.filmOn(at);
    if (
      row?.purpose !== "scouting" ||
      (row.state !== "saved" && row.state !== "saving") ||
      row.expires_at <= Date.now() ||
      this.isLeftOut(row.home, row.away, row.starts_at)
    )
      return null;
    return { at, row };
  }

  look(input: unknown) {
    const found = this.shown(input);
    if (!found) return { state: "no" as const, pieces: [] as Piece[] };
    const { at, row } = found;
    const { ends_at } = this.sql
      .exec<{ ends_at: string }>(
        `SELECT ends_at FROM films WHERE id = ?`,
        row.id,
      )
      .one();
    const pieces: Piece[] = this.pieces(row.id).map((one) => ({
      // A film from before pieces is one piece, from its start to its end.
      at: one.piece_at ?? at.start,
      offset: one.piece_offset ?? 0,
      length:
        one.piece_length ??
        (instantOf(ends_at) - instantOf(row.starts_at)) / 1000 -
          (one.piece_offset ?? 0),
      bytes: one.bytes,
      sha256: one.sha256,
    }));
    return { state: row.state as "saved" | "saving", pieces };
  }

  /** The object of one piece of a saved film, written down when it is read from its first byte. */
  readable(input: unknown, at: unknown, fromStart: boolean) {
    const found = this.shown(input);
    if (found?.row.state !== "saved") return refused("not_saved");
    const wanted = whole(at, 1, 1e11);
    const row = this.pieces(found.row.id).find(
      (one) => (one.piece_at ?? found.at.start) === wanted,
    );
    if (!row) return refused("not_found");
    if (fromStart) this.write("open", "scout", found.row.id, row.id);
    return { state: "read" as const, key: `${found.row.id}/${row.id}` };
  }

  // What the app's binding `Ratings` calls, and the one look at it from the public address (`cases`).

  putRatings(server: string, rows: RatingRow[]): { kept: string[] } {
    const kept: string[] = [];
    this.ctx.storage.transactionSync(() => {
      for (const row of rows)
        if (this.putRating(server, row)) kept.push(row.id);
    });
    return { kept };
  }

  /** False for a rating of film that was taken out: it is not stored, and what stood under its id goes. */
  private putRating(server: string, row: RatingRow): boolean {
    const found = row.film && this.filmOn(row.film);
    if (
      found &&
      (found.state === "withdrawn" ||
        this.isLeftOut(found.home, found.away, found.starts_at))
    ) {
      this.dropRating(server, row.id);
      return false;
    }
    // Film the store does not hold, or no longer: the rating counts, and nothing of the film is kept.
    const held =
      found &&
      (found.state === "saving" || found.state === "saved") &&
      found.expires_at > Date.now()
        ? found.id
        : null;
    const film = held ? row.film : undefined;
    this.sql.exec(
      `INSERT OR REPLACE INTO ratings (server, id, kind, verdict, reason, topic, step, drill, maker, made, month, role,
         film_id, at, side, number, observed, known)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      server,
      row.id,
      row.kind,
      row.verdict,
      row.reason ?? null,
      row.topic ?? null,
      row.step ?? null,
      row.drill ?? null,
      row.maker,
      row.made,
      row.month,
      row.role ?? null,
      held,
      film?.at ?? null,
      film?.side ?? null,
      film?.number ?? null,
      film ? Number(film.observed) : null,
      film?.known ?? null,
    );
    return true;
  }

  private dropRating(server: string, rating: string) {
    this.sql.exec(
      `DELETE FROM ratings WHERE server = ? AND id = ?`,
      server,
      rating,
    );
  }

  dropRatings(server: string, ids: string[]) {
    this.ctx.storage.transactionSync(() => {
      for (const one of ids) this.dropRating(server, one);
    });
  }

  countRatings(): RatingCount[] {
    return sums(
      this.sql
        .exec<Tallied>(
          `SELECT kind, made, verdict, reason, count(*) AS n FROM ratings
           GROUP BY kind, made, verdict, reason ORDER BY kind, made`,
        )
        .toArray(),
    );
  }

  private cases(input: unknown) {
    fields(input, []);
    return casesOf(
      this.sql
        .exec<Rated>(
          `SELECT ratings.server, verdict, reason, topic, maker, role, film_id AS film, films.game,
             films.purpose, substr(films.starts_at, 1, 10) AS day, at, side, number, observed, known
           FROM ratings JOIN films ON films.id = film_id
           WHERE films.state IN ('saving', 'saved') AND films.expires_at > ?`,
          Date.now(),
        )
        .toArray(),
    );
  }

  // What the app's binding `Sheets` calls, and the look at it from the public address (`sheets`).

  /** The films of league games: here, and with nobody left out. A session's two sides are one team of the calendar. */
  private tieable() {
    return this.sql
      .exec<{
        id: string;
        game: string;
        start: string;
        home: string;
        away: string;
        numbers: string | null;
      }>(
        `SELECT id, game, starts_at AS start, home, away, numbers FROM films LEFT JOIN dressed ON film_id = id
         WHERE state IN ('saving', 'saved') AND expires_at > ? AND home_id <> away_id ORDER BY game`,
        Date.now(),
      )
      .toArray()
      .filter((row) => !this.isLeftOut(row.home, row.away, row.start));
  }

  wantsSheets(games: SavedGame[]): Wanted {
    const films = this.tieable();
    const lacks = (place: number) => films[place]?.numbers === null;
    return {
      films: films.filter((_, place) => lacks(place)).length,
      games: filmsOf(games, films).flatMap((film, i) =>
        lacks(film) ? [i] : [],
      ),
    };
  }

  putSheets(games: SavedGame[], sheets: Handed[]) {
    const films = this.tieable();
    const places = filmsOf(games, films);
    for (const { game: place, sheet } of sheets) {
      const game = games[place];
      const film = films[places[place] ?? -1];
      if (!game || !film) continue;
      const { home, away } = sheet;
      // The calendar and the league may each call another team the home team.
      const turned =
        teamKey(film.home) === teamKey(game.away) ||
        teamKey(film.away) === teamKey(game.home);
      this.sql.exec(
        `INSERT OR REPLACE INTO dressed (film_id, numbers) VALUES (?, ?)`,
        film.id,
        JSON.stringify(turned ? { home: away, away: home } : { home, away }),
      );
    }
  }

  private sheets(input: unknown) {
    fields(input, []);
    return this.tieable().flatMap(({ game, numbers }) =>
      numbers ? [{ game, ...(JSON.parse(numbers) as SavedSheet) }] : [],
    );
  }

  private undress(film: string) {
    this.sql.exec(`DELETE FROM dressed WHERE film_id = ?`, film);
  }

  /** The film has ended: its ratings stay as counts, with nothing of the film. */
  private detachRatings(film: string) {
    this.sql.exec(
      `UPDATE ratings SET film_id = NULL, at = NULL, side = NULL, number = NULL, observed = NULL, known = NULL
         WHERE film_id = ?`,
      film,
    );
  }

  private film(film: string): FilmRow {
    const [row] = this.sql
      .exec<FilmRow>(`SELECT ${FILM} FROM films WHERE id = ?`, film)
      .toArray();
    if (!row) throw new Refusal("not_found", 404);
    return row;
  }

  /** The film, if files may still be made from it or read. */
  private live(film: string): FilmRow {
    const row = this.film(film);
    if (row.state === "withdrawn" || row.state === "expired")
      throw new Refusal(row.state);
    if (row.expires_at <= Date.now()) throw new Refusal("expired");
    if (this.isLeftOut(row.home, row.away, row.starts_at))
      throw new Refusal("left_out");
    return row;
  }

  private fileOf(film: string, file: string): FileRow {
    const [row] = this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE id = ? AND film_id = ?`,
        file,
        film,
      )
      .toArray();
    if (!row) throw new Refusal("not_found", 404);
    return row;
  }

  /** Every file is listed before its first byte is written. */
  private async file(input: unknown) {
    // Only a film says how far into its game its first picture is.
    const late = typeof input === "object" && !!input && "offset" in input;
    const found = fields(input, [
      "film",
      "kind",
      "place",
      "bytes",
      "sha256",
      ...(late ? ["offset"] : []),
    ]);
    const film = this.live(id(found.film));
    const kind = oneOf(found.kind, KINDS);
    const place = oneOf(found.place, PLACES);
    const bytes = whole(found.bytes, 1, MAX_BYTES);
    const sha256 = hash(found.sha256);
    // The film itself comes first and once; everything else is made from a saved film.
    const isFilm = kind === "film" && place === "bucket";
    if (isFilm !== (film.state === "saving")) throw new Refusal("wrong_state");
    if (late && !isFilm) throw new Refusal("bad_request");
    const offset = late ? seconds(found.offset) : null;
    // An upload that broke off is replaced: a film being saved has one file.
    if (isFilm) {
      if (!(await this.erase(film.id)).empty) throw new Refusal("not_empty");
      // It may have been taken out in between.
      this.live(film.id);
    }
    const file = crypto.randomUUID();
    const now = Date.now();
    const goneBy =
      place === "bucket"
        ? null
        : place === "mac"
          ? Math.min(film.expires_at, now + MAC_DAYS * DAY)
          : film.expires_at;
    this.sql.exec(
      `INSERT INTO files (id, film_id, kind, place, bytes, sha256, upload_id, stored_at, gone_by, piece_offset)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      file,
      film.id,
      kind,
      place,
      bytes,
      sha256,
      place === "bucket" ? null : now,
      goneBy,
      offset,
    );
    if (place === "bucket") {
      const { uploadId } = await this.env.FILMS.createMultipartUpload(
        `${film.id}/${file}`,
      );
      const kept = this.sql.exec(
        `UPDATE files SET upload_id = ? WHERE id = ? RETURNING id`,
        uploadId,
        file,
      );
      // Taken out in between: nothing may go into this upload.
      if (!kept.toArray().length) {
        await this.abort(film.id, file, uploadId);
        throw new Refusal("withdrawn");
      }
    }
    return { file, expiresAt: goneBy ?? film.expires_at };
  }

  private part(input: unknown) {
    const found = fields(input, ["film", "file"]);
    const film = this.live(id(found.film));
    const row = this.fileOf(film.id, id(found.file));
    if (!row.upload_id || row.stored_at) throw new Refusal("wrong_state");
    return { upload: row.upload_id };
  }

  /** Joins the parts and reads the whole file back before it counts as stored. */
  private async finish(input: unknown) {
    const found = fields(input, ["film", "file", "parts"]);
    const film = this.live(id(found.film));
    const row = this.fileOf(film.id, id(found.file));
    if (row.stored_at) return this.finished(film.id);
    if (!row.upload_id) throw new Refusal("wrong_state");
    const parts = several(found.parts, 1000).map((part) => {
      const { partNumber, etag } = fields(part, ["partNumber", "etag"]);
      return {
        partNumber: whole(partNumber, 1, 1000),
        etag: text(etag, /^[\x21-\x7e]{1,400}$/),
      };
    });
    const key = `${film.id}/${row.id}`;
    // An answer lost on the way is asked for again: then the object is already there.
    if (!(await this.env.FILMS.head(key)))
      try {
        await this.env.FILMS.resumeMultipartUpload(key, row.upload_id).complete(
          parts,
        );
      } catch (error) {
        // A part is missing, or the upload has ended. Any other failure may pass, so it can be asked for again.
        throw lost(error) ? new Refusal("not_joined") : error;
      }
    const same = await this.holds(key, row);
    const now = Date.now();
    const fault = this.ctx.storage.transactionSync(() => {
      const [listed] = this.sql
        .exec<{
          state: State;
          upload_id: string | null;
          stored_at: number | null;
        }>(
          `SELECT state, upload_id, stored_at FROM films
           LEFT JOIN files ON film_id = films.id AND files.id = ? WHERE films.id = ?`,
          row.id,
          film.id,
        )
        .toArray();
      if (listed?.state !== "saving" && listed?.state !== "saved")
        return same ? "withdrawn" : "bad_copy";
      // Asked twice at once: the other one stored it.
      if (listed.stored_at) return null;
      if (!same) return "bad_copy";
      // A half hour is stored once.
      const twin =
        row.piece_at !== null &&
        this.pieces(film.id).some((one) => one.piece_at === row.piece_at);
      if (twin) return "twin";
      // `discard` has taken it, or has deleted its row.
      if (!listed.upload_id) return "replaced";
      this.sql.exec(
        `UPDATE files SET upload_id = NULL, stored_at = ? WHERE id = ?`,
        now,
        row.id,
      );
      // A film in pieces is saved by `done`.
      if (listed.state === "saving" && row.piece_at === null)
        this.sql.exec(
          `UPDATE films SET state = 'saved', saved_at = ?, expires_at = ? WHERE id = ?`,
          now,
          now + KEEP_DAYS * DAY,
          film.id,
        );
      return null;
    });
    if (fault) {
      // The row goes last, so that nothing in the bucket is ever unlisted. A removal in between may have taken it.
      this.sql.exec(
        `INSERT OR IGNORE INTO files (id, film_id, kind, place, bytes, sha256) SELECT ?, id, ?, ?, ?, ? FROM films WHERE id = ?`,
        row.id,
        row.kind,
        row.place,
        row.bytes,
        row.sha256,
        film.id,
      );
      await this.schedule();
      await this.env.FILMS.delete(key);
      this.sql.exec(`DELETE FROM files WHERE id = ?`, row.id);
      throw new Refusal(fault);
    }
    await this.schedule();
    return this.finished(film.id);
  }

  private finished(film: string) {
    return { expiresAt: this.film(film).expires_at };
  }

  private async holds(key: string, row: FileRow): Promise<boolean> {
    const object = await this.env.FILMS.get(key);
    if (!object) return false;
    if (object.size !== row.bytes) {
      await object.body.cancel();
      return false;
    }
    const stream = new crypto.DigestStream("SHA-256");
    await object.body.pipeTo(stream);
    const found = [...new Uint8Array(await stream.digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    return found === row.sha256;
  }

  private open(input: unknown) {
    const found = fields(input, ["film", "file", "reason", "purpose"]);
    const reason = oneOf(found.reason, OPEN_REASONS);
    const purpose = oneOf(found.purpose, PURPOSES);
    const film = this.live(id(found.film));
    if (film.purpose !== purpose || !OPENS_FOR[purpose].includes(reason))
      throw new Refusal("wrong_purpose");
    // A film for scouting may be taught on, but never one that is an exam.
    const sides = this.sidesOf(film.id);
    if (reason === "train" && sides && PARTS.some((p) => sides[p] === "exam"))
      throw new Refusal("wrong_side");
    const row = this.fileOf(film.id, id(found.file));
    if (row.place !== "bucket" || !row.stored_at)
      throw new Refusal("not_found", 404);
    this.write("open", reason, film.id, row.id);
    return { film: film.id, file: row.id };
  }

  /** A saved game is asked for again, for the other purpose. It takes the place of the first. */
  private change(input: unknown) {
    const found = fields(input, ["film", "purpose"]);
    const purpose = oneOf(found.purpose, PURPOSES);
    const film = this.live(id(found.film));
    if (film.state !== "saved") throw new Refusal("wrong_state");
    if (film.purpose === purpose) throw new Refusal("same_purpose");
    if (film.purpose === "scouting") throw new Refusal("wrong_purpose");
    if (purpose === "scouting" && !isListed(film.game))
      throw new Refusal("not_allowed");
    const sides = this.sidesOf(film.id);
    if (purpose !== "scouting" && (!sides || purposeOf(sides) !== purpose))
      throw new Refusal("wrong_side");
    // A model may have learned from a film that was opened, so it can no longer be a fair test.
    if (purpose === "test" && this.wasOpened(film.id))
      throw new Refusal("opened");
    this.sql.exec(
      `UPDATE films SET purpose = ?, asked_at = ? WHERE id = ?`,
      purpose,
      Date.now(),
      film.id,
    );
    this.write("change", purpose, film.id);
    return {};
  }

  private wasOpened(film: string): boolean {
    return (
      this.sql
        .exec(
          `SELECT 1 FROM log WHERE film_id = ? AND action = 'open' LIMIT 1`,
          film,
        )
        .toArray().length > 0
    );
  }

  /** Takes back a saving that broke off, so the game can be saved again. */
  private async drop(input: unknown) {
    const film = this.film(id(fields(input, ["film"]).film));
    // A film the app is saving has no folder on the Mac, and its pieces are paid for.
    const inPieces = this.sql
      .exec(`SELECT 1 FROM wanted WHERE film_id = ?`, film.id)
      .toArray().length;
    if (film.state !== "saving" || inPieces) throw new Refusal("wrong_state");
    await this.forget(film.id);
    return {};
  }

  private async forget(film: string) {
    // The rows go last: until the bucket is empty the index still says what to delete.
    this.sql.exec(`UPDATE films SET expires_at = 0 WHERE id = ?`, film);
    this.undress(film);
    await this.schedule();
    const { removed, empty } = await this.erase(film);
    // The alarm goes on with it.
    if (!empty) throw new Refusal("not_empty");
    this.sql.exec(`DELETE FROM files WHERE film_id = ?`, film);
    this.sql.exec(`DELETE FROM films WHERE id = ?`, film);
    this.sql.exec(`DELETE FROM sides WHERE film_id = ?`, film);
    this.sql.exec(`DELETE FROM wanted WHERE film_id = ?`, film);
    this.detachRatings(film);
    this.write("drop", "broke_off", film, null, removed.length);
    await this.schedule();
  }

  private async remove(input: unknown) {
    const found = fields(input, ["film", "reason"]);
    const reason = oneOf(found.reason, REMOVE_REASONS);
    return this.withdraw(this.film(id(found.film)), reason);
  }

  private async withdraw(film: FilmRow, reason: string) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE films SET state = 'withdrawn' WHERE id = ?`,
        film.id,
      );
      this.sql.exec(`DELETE FROM ratings WHERE film_id = ?`, film.id);
      this.undress(film.id);
      this.rounds.takeOut(numberOf(film.game));
    });
    await this.schedule();
    await this.stop(film.id);
    await this.stopTurn();
    await this.clear();
    const { removed, empty } = await this.erase(film.id);
    if (empty || removed.length)
      this.write("remove", reason, film.id, null, removed.length);
    await this.schedule();
    return {
      film: film.id,
      game: film.game,
      start: film.starts_at,
      done: empty,
      deleted: removed,
      mac: this.outside(film.id, "mac"),
      label: this.outside(film.id, "label"),
    };
  }

  /** The listed files this Worker cannot delete itself. */
  private outside(film: string, place: string): string[] {
    return this.sql
      .exec<{ id: string }>(
        `SELECT id FROM files WHERE film_id = ? AND place = ?`,
        film,
        place,
      )
      .toArray()
      .map((row) => row.id);
  }

  /**
   * The server's ratings, and everything made from its own film. Its corrections and rosters are only ever stored with
   * a film of that server, so they go too. It can be asked for again at any time, and is done once the bucket is empty.
   * Copies on the Mac end by themselves, so it does not wait for that computer.
   */
  async removeServer(server: string): Promise<ServerRemoved> {
    // All at once and before the first wait: a removal cut short is finished by the alarm.
    const { ratings, films } = this.ctx.storage.transactionSync(() => {
      const ratings = this.sql
        .exec(`DELETE FROM ratings WHERE server = ? RETURNING id`, server)
        .toArray().length;
      this.sql.exec(
        `UPDATE films SET state = 'withdrawn' WHERE server = ?`,
        server,
      );
      const films = this.sql
        .exec<FilmRow>(`SELECT ${FILM} FROM films WHERE server = ?`, server)
        .toArray();
      for (const { game } of films) this.rounds.takeOut(numberOf(game));
      return { ratings, films };
    });
    let deleted = 0;
    let done = true;
    for (const film of films) {
      const answer = await this.withdraw(film, "server_gone");
      deleted += answer.deleted.length;
      done &&= answer.done;
    }
    // While a copy is on the Mac its film stays listed, until the program there says it is gone.
    this.sql.exec(
      `DELETE FROM films WHERE server = ? AND state = 'withdrawn' AND id NOT IN (SELECT film_id FROM files)`,
      server,
    );
    const { until } = this.sql
      .exec<{ until: number | null }>(
        `SELECT max(gone_by) AS until FROM files JOIN films ON films.id = film_id WHERE server = ?`,
        server,
      )
      .one();
    const macUntil =
      until === null ? null : new Date(until).toISOString().slice(0, 10);
    return { done, deleted, macUntil, ratings };
  }

  /** From now on, and for every game already saved. Only the team, the number and the dates are kept. */
  private async leaveOut(input: unknown) {
    const found = fields(input, ["team", "number", "from", "to", "reason"]);
    const reason = oneOf(found.reason, REMOVE_REASONS);
    const team = teamName(found.team);
    const number = text(found.number, /^\d{1,2}$/);
    const from = day(found.from);
    const to = found.to === null ? null : day(found.to);
    if (to !== null && to < from) throw new Refusal("bad_request", 400);
    const teams = this.sql
      .exec<{ name: string }>(
        `SELECT home AS name FROM films UNION SELECT away FROM films ORDER BY name`,
      )
      .toArray()
      .map(({ name }) => name);
    const known = teams.some((name) => teamKey(name) === teamKey(team));
    // From here on no film of that team is used, and no round goes on that was made with one.
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO left_out (team, number, from_day, to_day)
         SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (
           SELECT 1 FROM left_out WHERE team = ?1 AND number = ?2 AND from_day = ?3 AND to_day IS ?4)`,
        team,
        number,
        from,
        to,
      );
      this.write("leave_out", reason, null);
      for (const film of this.sql
        .exec<FilmRow>(`SELECT ${FILM} FROM films`)
        .toArray())
        if (this.isLeftOut(film.home, film.away, film.starts_at))
          this.rounds.takeOut(numberOf(film.game));
    });
    const removed = await this.withdrawLeftOut(reason);
    return { known, teams: known ? [] : teams, removed };
  }

  /** Also the films taken out earlier whose files are not all gone. */
  private async withdrawLeftOut(reason: string) {
    const removed = [];
    const films = this.sql
      .exec<FilmRow>(
        `SELECT ${FILM} FROM films WHERE state <> 'withdrawn'
           OR id IN (SELECT film_id FROM files WHERE place = 'bucket') ORDER BY starts_at`,
      )
      .toArray();
    for (const film of films)
      if (this.isLeftOut(film.home, film.away, film.starts_at))
        removed.push(await this.withdraw(film, reason));
    return removed;
  }

  /** These files on the Mac are deleted. */
  private gone(input: unknown) {
    const { files } = fields(input, ["files"]);
    for (const file of several(files, 1000).map(id)) {
      const [row] = this.sql
        .exec<{ film_id: string }>(
          `DELETE FROM files WHERE id = ? AND place <> 'bucket' RETURNING film_id`,
          file,
        )
        .toArray();
      if (row) this.write("remove", "mac_copy", row.film_id, file, 1);
    }
    return {};
  }

  // What a machine of our own is given to read (doors.ts), and what comes back (runner.ts). None of it is an entrypoint.

  private sidesOf(film: string): Sides | undefined {
    return this.sql
      .exec<Sides>(`SELECT numbers, puck FROM sides WHERE film_id = ?`, film)
      .toArray()[0];
  }

  /** The league films of which no reading is kept. */
  private unread(night?: Night) {
    return this.leagueFilms(night).filter(({ read_at }) => read_at === null);
  }
  /** The league films, each for its side alone: a film with a side may be one for scouting too. */
  private leagueFilms(night?: Night): Readable[] {
    type Row = Omit<Readable, "tries" | "cuts" | "pieces"> &
      Pick<FilmRow, "home" | "away" | "purpose"> & {
        file: string;
        bytes: number;
        sha256: string;
        piece_offset: number | null;
        piece_length: number | null;
        package: string | null;
        tries: number | null;
        night: string | null;
        cuts: number | null;
      };
    const rows = this.sql
      .exec<Row>(
        `SELECT films.id AS film, game, sheet, starts_at, ends_at, home, away, purpose, saved_at, basis,
           sides.numbers, sides.puck, files.id AS file, bytes, sha256, piece_offset, piece_length,
           readings.package, tries, readings.night, cuts, read_at, made, reader, judge, readings.minutes
         FROM films JOIN sides ON sides.film_id = films.id
           JOIN files ON files.film_id = films.id AND kind = 'film' AND place = 'bucket' AND stored_at IS NOT NULL
           LEFT JOIN readings ON readings.film_id = films.id
         WHERE state = 'saved' AND expires_at > ?
         ORDER BY films.id, piece_at`,
        Date.now(),
      )
      .toArray()
      .filter(
        (row) =>
          (row.purpose === "scouting" || row.purpose === purposeOf(row)) &&
          mayRead(row) &&
          !this.isLeftOut(row.home, row.away, row.starts_at),
      );
    const films = new Map<string, Row[]>();
    for (const row of rows)
      films.set(row.film, [...(films.get(row.film) ?? []), row]);
    return [...films.values()]
      .filter(
        (pieces) =>
          pieces.length <= MOST_PIECES &&
          pieces.reduce((sum, { bytes }) => sum + bytes, 0) <= MOST_BYTES,
      )
      .map((pieces) => {
        const row = pieces[0] as Row;
        const length =
          (instantOf(row.ends_at) - instantOf(row.starts_at)) / 1000;
        return {
          ...row,
          pieces: pieces.map((one) => ({
            file: one.file,
            bytes: one.bytes,
            sha256: one.sha256,
            offset: one.piece_offset ?? 0,
            // A film of the Mac is one file, of which no length is written down.
            seconds: one.piece_length ?? length - (one.piece_offset ?? 0),
            ...(one.piece_length === null && { nominal: true as const }),
          })),
          tries: UNMAPPED.includes(row.sheet)
            ? TRIES
            : row.package === this.env.HONE_PACKAGE
              ? (row.tries ?? 0)
              : 0,
          cuts: night && row.night === night.day ? (row.cuts ?? 0) : 0,
        };
      });
  }

  /** Games with a side that are never read: more pieces or bytes than the film program takes. */
  private tooLong(): Learned["exceptions"] {
    const { films } = this.sql
      .exec<{ films: number }>(
        `SELECT count(*) AS films FROM (
           SELECT 1 FROM films JOIN sides ON sides.film_id = films.id
             JOIN files ON files.film_id = films.id AND kind = 'film' AND place = 'bucket' AND stored_at IS NOT NULL
           WHERE state = 'saved' AND expires_at > ?
           GROUP BY films.id HAVING count(*) > ? OR sum(bytes) > ?)`,
        Date.now(),
        MOST_PIECES,
        MOST_BYTES,
      )
      .one();
    return films ? [{ what: "long", films }] : [];
  }

  /** The league films as the rounds see them. */
  private shelf(): Film[] {
    const files = this.sql
      .exec<Film["files"][number] & { film_id: string; missed: number }>(
        `SELECT film_id, id, kind, name, bytes, sha256, made_by, missed FROM files
         WHERE kind IN ('kept', 'lesson', 'record') AND stored_at IS NOT NULL ORDER BY name`,
      )
      .toArray();
    const sheets = this.sql
      .exec<{ film_id: string; numbers: string }>(`SELECT * FROM dressed`)
      .toArray();
    return this.leagueFilms().map((row) => {
      const sheet = sheets.find(({ film_id }) => film_id === row.film);
      const { home, away } = JSON.parse(
        sheet?.numbers ?? "{}",
      ) as Partial<SavedSheet>;
      const own = files.filter(({ film_id }) => film_id === row.film);
      const head = own.find(
        ({ kind, name }) => kind === "kept" && name === "head.json",
      );
      const isMissing = !head || head.missed >= HEAD_NIGHTS;
      const looks = head && this.heads.get(head.id);
      const netOf = (net: string | null, part: Part) =>
        net ? (JSON.parse(net) as Net) : floorOf(part);
      return {
        film: row.film,
        game: numberOf(row.game),
        played: row.starts_at.slice(0, 10),
        numbers: row.numbers,
        puck: row.puck,
        read: row.read_at !== null,
        readAt: row.read_at,
        rests: row.read_at === null && row.tries >= TRIES,
        made: row.made,
        readBy: row.reader && (JSON.parse(row.reader) as Net).sha256,
        sided: isMissing ? false : (looks?.sided ?? null),
        nets: isMissing ? {} : (looks?.nets ?? null),
        forms: isMissing ? {} : (looks?.forms ?? null),
        savedAt: row.saved_at,
        own: row.basis === "allow-list",
        with: {
          numbers: netOf(row.reader, "numbers"),
          puck: netOf(row.judge, "puck"),
        },
        minutes: row.minutes,
        ...(home &&
          away && {
            dressed: {
              home: [...home.skaters, ...home.goalies],
              away: [...away.skaters, ...away.goalies],
            },
          }),
        files: own,
      };
    });
  }

  /**
   * Looks into the heads of the exam and choosing games, of those a trial or watch may count, and of the last one read:
   * whether the record tells the two teams apart, and which networks made it, in which form. The head as it was kept says it, never a second reading with a candidate.
   * One that cannot be read now is looked at again next time, and a night in which it was needed is counted.
   */
  private async lookForSides(night?: string) {
    const heads = this.sql
      .exec<{ id: string; key: string }>(
        `SELECT files.id, film_id || '/' || files.id AS key FROM files JOIN sides USING (film_id)
           JOIN films ON films.id = film_id
         WHERE kind = 'kept' AND name = 'head.json' AND stored_at IS NOT NULL AND (numbers <> 'teach'
           OR EXISTS (SELECT 1 FROM rounds WHERE rounds.state IN ('passed', 'trial', 'watch') AND began < films.saved_at)
           OR film_id = (SELECT film_id FROM readings JOIN sides USING (film_id) WHERE read_at IS NOT NULL ORDER BY read_at DESC LIMIT 1))`,
      )
      .toArray();
    for (const { id, key } of heads) {
      if (this.heads.has(id)) continue;
      try {
        const head = await this.env.FILMS.get(key);
        this.heads.set(id, looksOf((await head?.text()) ?? ""));
        this.sql.exec(
          `UPDATE files SET missed = 0, missed_night = NULL WHERE id = ? AND missed > 0`,
          id,
        );
      } catch {
        console.error("bucket_failed");
        if (night)
          this.sql.exec(
            `UPDATE files SET missed = missed + 1, missed_night = ?1 WHERE id = ?2 AND missed_night IS NOT ?1`,
            night,
            id,
          );
      }
    }
  }

  /** The machine asks: which film program it should have, and the object of the try that is its own. */
  async work({
    state,
    package: has,
  }: {
    state: string;
    package: string | null;
  }): Promise<{ package: string; runner?: string }> {
    const own = this.env.HONE_PACKAGE;
    const now = Date.now();
    const [open] = this.sql
      .exec<{ runner: string }>(
        `SELECT runner FROM readings WHERE runner IS NOT NULL UNION SELECT runner FROM turns`,
      )
      .toArray();
    if (open) {
      const sent = await this.sendOrder(open.runner);
      return { package: own, ...(sent && { runner: open.runner }) };
    }
    const night = nightOf(now);
    if (!night || state !== "free" || !own || !has) return { package: own };
    this.sql.exec(
      `INSERT OR IGNORE INTO nights (day, until) VALUES (?, ?)`,
      night.day,
      night.until,
    );
    // Another film program gets no work; the next ask with this one writes over it.
    if (has !== own) {
      this.sql.exec(
        `UPDATE nights SET idle_why = 'behind' WHERE day = ?`,
        night.day,
      );
      await this.schedule();
      return { package: own };
    }
    await this.clear();
    await this.lookForSides(night.day);
    const runner = this.env.LAB_RUNNERS.newUniqueId().toString();
    const idle = this.ctx.storage.transactionSync(() =>
      this.plan(night, now, runner),
    );
    this.sql.exec(
      `UPDATE nights SET idle_why = ? WHERE day = ?`,
      idle,
      night.day,
    );
    await this.schedule();
    if (idle) return { package: own };
    const sent = await this.sendOrder(runner);
    return { package: own, ...(sent && { runner }) };
  }

  /** Writes down what this try is for, or says why there is nothing. A film goes first, then an open round, then a new one. */
  private plan(night: Night, now: number, runner: string): Idle | null {
    const own = this.env.HONE_PACKAGE;
    // Another question has got a try meanwhile.
    if (this.tries()) return "no_film";
    this.rounds.released();
    let film = nextOrder(this.unread(night), now, night);
    if (typeof film === "string") {
      // What is deleted by name must be gone before it can be made again.
      const next = this.rounds.leaving().length
        ? null
        : this.rounds.next(night, now, own, (turn) =>
            this.beginTurn(turn, night, now, runner),
          );
      if (next === "no_time") return next;
      if (next && next.do !== "anew") return null;
      const stale = next?.film ?? this.rounds.stale();
      if (!stale || night.until - now < READING_NEEDS) return film;
      this.rounds.letGo(`film_id = ?`, stale);
      this.sql.exec(
        `UPDATE readings SET read_at = NULL, tries = 0, wanted = ? WHERE film_id = ?`,
        next?.net ? JSON.stringify(next.net) : null,
        stale,
      );
      film = nextOrder(this.unread(night), now, night);
    }
    if (typeof film === "string") return film;
    this.sql.exec(
      `INSERT INTO readings (film_id, package, tries, night, cuts, runner, began, until, made, reader, judge)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (film_id) DO UPDATE SET package = excluded.package, tries = excluded.tries, night = excluded.night,
           cuts = excluded.cuts, runner = excluded.runner, began = excluded.began, until = excluded.until, made = excluded.made,
           reader = coalesce(wanted, excluded.reader), judge = excluded.judge,
           quiet = CASE package WHEN excluded.package THEN quiet ELSE 0 END`,
      film.film,
      own,
      film.tries,
      night.day,
      film.cuts,
      runner,
      now,
      night.until,
      record.made,
      JSON.stringify(this.rounds.live.of("numbers").net),
      JSON.stringify(this.rounds.live.of("puck").net),
    );
    this.opened(film.film, film.pieces[0]?.file);
    return null;
  }
  /** The log says that this film was given out. */
  private opened(film: string, file: string | null = null) {
    // By its side: a film for scouting may be an exam as well.
    const sides = this.sidesOf(film);
    const purpose = sides ? purposeOf(sides) : this.film(film).purpose;
    this.write("open", purpose === "test" ? "test" : "train", film, file);
  }
  private beginTurn(
    next: Exclude<Next, { do: "anew" }>,
    night: Night,
    began: number,
    runner: string,
  ) {
    const turn: TurnRow = {
      runner,
      kind: next.do,
      round: next.round,
      film_id: "film" in next ? next.film : null,
      role: next.do === "beside" ? next.role : null,
      nets: "nets" in next ? JSON.stringify(next.nets) : null,
      earlier: "earlier" in next ? JSON.stringify(next.earlier) : null,
      night: night.day,
      began,
      until: "until" in next ? next.until : night.until,
    };
    this.rounds.begunTurn(turn);
    const films =
      turn.nets && turn.film_id
        ? [turn.film_id]
        : (this.rounds.order(turn)?.films ?? []);
    for (const film of new Set(films)) this.opened(film);
  }
  /** Whether a try is open. */
  private tries(): boolean {
    return (
      this.sql
        .exec(
          `SELECT 1 FROM readings WHERE runner IS NOT NULL UNION SELECT 1 FROM turns`,
        )
        .toArray().length > 0
    );
  }

  private runnerOf(runner: string) {
    const { LAB_RUNNERS } = this.env;
    return LAB_RUNNERS.get(LAB_RUNNERS.idFromString(runner));
  }
  private readingOf(runner: string): ReadingRow | undefined {
    return this.sql
      .exec<ReadingRow>(`SELECT * FROM readings WHERE runner = ?`, runner)
      .toArray()[0];
  }
  /** What the try has to do. Null when that is not to be had any more, undefined for a try that is over. */
  private jobOf(runner: string): Job | null | undefined {
    const reading = this.readingOf(runner);
    const turn = this.rounds.turn(runner);
    const row = reading ?? turn;
    if (!row) return undefined;
    const { until } = row;
    if (turn && !turn.nets) {
      const made = this.rounds.order(turn);
      return (
        made && { kind: "teach", order: made.order, gifts: made.gifts, until }
      );
    }
    const film = (turn ? this.leagueFilms() : this.unread()).find(
      (one) => one.film === row.film_id,
    );
    if (!film || (turn && !this.rounds.wants(turn))) return null;
    // Frozen into the job: whatever is switched later, every step of it names these.
    const nets = turn?.nets
      ? (JSON.parse(turn.nets) as Record<Part, Net>)
      : {
          numbers: reading?.reader
            ? (JSON.parse(reading.reader) as Net)
            : this.rounds.live.of("numbers").net,
          puck: reading?.judge
            ? (JSON.parse(reading.judge) as Net)
            : this.rounds.live.of("puck").net,
        };
    const order = lessonsOrder(
      film,
      nets,
      turn ? [this.rounds.keeps(turn)] : [...PARTS],
    );
    const gifts = order.whole.map((given, at) => ({
      key: `${film.film}/${film.pieces[at]?.file}`,
      given,
    }));
    return { kind: "film", order, gifts, until };
  }
  /** Sends the try its order, again after an answer that was lost. False when it ended instead. */
  private async sendOrder(runner: string): Promise<boolean> {
    const { kv } = this.ctx.storage;
    try {
      const job = this.jobOf(runner);
      if (job === undefined) return false;
      if (job) {
        await this.runnerOf(runner).start(job);
        kv.delete("unsent");
        return true;
      }
    } catch (error) {
      const unsent = kv.get<{ runner: string; times: number }>("unsent");
      const times = unsent?.runner === runner ? unsent.times + 1 : 1;
      kv.put("unsent", { runner, times });
      if (times < SENDS) throw error;
      kv.delete("unsent");
    }
    // It may not be read any more, or cannot be sent. No other film waits for it.
    try {
      if (await this.runnerOf(runner).stop()) return false;
    } catch {
      console.error("runner_failed");
    }
    await this.over(runner, { end: "cut", why: "stopped" });
    return false;
  }
  /** Ends the try of a film that was taken out. A machine that has it hears of it with its next message. */
  private async stop(film: string) {
    const [row] = this.sql
      .exec<{ runner: string | null }>(
        `SELECT runner FROM readings WHERE film_id = ?`,
        film,
      )
      .toArray();
    if (row?.runner) await this.stopTry(row.runner);
  }
  /** The same for the turn or the second reading of a round that has ended. */
  private async stopTurn() {
    const turn = this.rounds.unwanted();
    if (turn) await this.stopTry(turn.runner);
  }
  private async stopTry(runner: string) {
    try {
      // One that has not begun never does: its film is not to be had any more.
      if (!(await this.runnerOf(runner).stop()))
        await this.over(runner, { end: "cut", why: "stopped" });
    } catch {
      console.error("runner_failed");
    }
  }

  /** The film of a try, while something may still be made from it. */
  private reads(runner: string): string | null {
    const read = this.readingOf(runner)?.film_id;
    const sides = read && this.sidesOf(read);
    if (!sides) return null;
    try {
      const film = this.live(read);
      return (film.purpose === "scouting" ||
        film.purpose === purposeOf(sides)) &&
        mayRead(film)
        ? film.id
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Lists a file the program made, before its first byte is written. Asked again, it is the same file. Null: its film or
   * round is gone. "skip": it is not kept. "wrong": it was not to be made.
   */
  keep(runner: string, made: Made): Place | "skip" | "wrong" | null {
    return this.ctx.storage.transactionSync(() => {
      const turn = this.rounds.turn(runner);
      if (turn) return this.rounds.keep(turn, made);
      const film = this.reads(runner);
      return film ? this.rounds.keepFile(film, "kept", null, made) : null;
    });
  }

  /** The bucket has the file and has checked its hash. */
  kept(runner: string, spot: Spot): boolean {
    const turn = this.rounds.turn(runner);
    if (turn)
      return this.ctx.storage.transactionSync(() =>
        this.rounds.kept(turn, spot),
      );
    const film = this.reads(runner);
    if (!film) return false;
    return (
      this.sql
        .exec(
          `UPDATE files SET stored_at = coalesce(stored_at, ?) WHERE id = ? AND film_id = ? RETURNING id`,
          Date.now(),
          spot.key.slice(film.length + 1),
          film,
        )
        .toArray().length > 0
    );
  }

  /** Deletes those of a try's files that are not listed any more. */
  async sweep(spots: Spot[]): Promise<void> {
    for (const spot of spots)
      if (!this.rounds.isKept(spot)) await this.bucket(spot).delete(spot.key);
  }
  private bucket({ net }: Spot) {
    return net ? this.env.HONE_WEIGHTS : this.env.FILMS;
  }

  /** Deletes what the rounds have let go. What fails here is tried again by the alarm, and waits for an open turn to end. */
  private async clear() {
    if (this.rounds.turn()) return;
    try {
      for (const spot of this.rounds.leaving()) {
        await this.sweep([spot]);
        this.rounds.left(spot);
      }
    } catch {
      console.error("bucket_failed");
    }
  }

  /** A try is over, and nothing of it is written any more. Told twice, it counts once. */
  async over(runner: string, end: End, told?: Told): Promise<void> {
    const turn = this.rounds.turn(runner);
    if (turn) return this.overTurn(turn, end, told);
    const row = this.readingOf(runner);
    if (!row) return;
    const film = this.film(row.film_id);
    // Taken out in the last moment, it is not read.
    const done = end.end === "done" && this.reads(runner) !== null;
    if (!done) await this.unkeep(film);
    if (!this.readingOf(runner)) return;
    const now = Date.now();
    const minutes = Math.round((now - row.began) / 60_000);
    const failed = end.end === "failed";
    const silent = end.end === "cut" && end.why === "silent";
    const again = row.quiet_night === row.night;
    // A night counts by its first silence, and not at all once anything else came of the film in it.
    const quiet = silent ? row.quiet + (again ? 0 : 1) : 0;
    const rests = quiet >= QUIET;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE readings SET runner = NULL, read_at = ?, tries = CASE WHEN ? THEN ${TRIES} ELSE tries + ? END,
           cuts = cuts + ?, quiet = ?, quiet_night = ?, wanted = CASE WHEN ? THEN NULL ELSE wanted END, minutes = ?
         WHERE runner = ?`,
        done ? now : null,
        rests ? 1 : 0,
        failed ? 1 : 0,
        end.end === "cut" ? 1 : 0,
        rests ? 0 : quiet,
        row.night,
        done ? 1 : 0,
        done ? minutes : null,
        runner,
      );
      this.sql.exec(
        `UPDATE nights SET films = films + ?, minutes = minutes + ?, gave_way = gave_way + ? WHERE day = ?`,
        done ? 1 : 0,
        minutes,
        end.end === "cut" && end.why === "busy" ? 1 : 0,
        row.night,
      );
    });
    const game = numberOf(film.game);
    if (done) {
      const { bytes } = this.sql
        .exec<{ bytes: number }>(
          `SELECT coalesce(sum(bytes), 0) AS bytes FROM files WHERE film_id = ? AND kind = 'kept'`,
          film.id,
        )
        .one();
      tell("lessons_kept", { game, minutes, mb: Math.round(bytes / 1e6) });
    } else if (end.end !== "done" && (failed || rests))
      tell("lessons_failed", { game, why: end.why });
    await this.clear();
    await this.schedule();
  }

  /** What the head of a reading for a trial or watch says, once it lies there. */
  private async headOf(turn: TurnRow): Promise<Looked | undefined> {
    const spot = this.rounds.looksAt(turn);
    if (!spot) return;
    // It is held against the head of the kept reading, which a restart forgot.
    await this.lookForSides();
    const head = await this.env.FILMS.get(spot.head);
    if (!head) return;
    const { nets, forms } = looksOf(await head.text());
    return {
      nets,
      forms,
      lies: !!(await this.env.HONE_WEIGHTS.head(spot.net)),
    };
  }

  /** The same for a turn of a round, or a second reading for it. */
  private async overTurn(turn: TurnRow, end: End, told?: Told) {
    const looked = end.end === "done" ? await this.headOf(turn) : undefined;
    // Told twice, the other one was faster.
    if (!this.rounds.turn(turn.runner)) return;
    const minutes = Math.round((Date.now() - turn.began) / 60_000);
    const done = end.end === "done" ? 1 : 0;
    const isTurn = turn.nets === null;
    const round = this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE nights SET films = films + ?, turns = turns + ?, minutes = minutes + ?, gave_way = gave_way + ? WHERE day = ?`,
        isTurn ? 0 : done,
        isTurn ? done : 0,
        minutes,
        end.end === "cut" && end.why === "busy" ? 1 : 0,
        turn.night,
      );
      return this.rounds.over(turn, end, told, looked);
    });
    const { part } = round;
    const why = end.end === "done" ? (end.said?.state ?? null) : end.why;
    if (isTurn)
      tell("turn_over", {
        part,
        step: told?.step ?? null,
        done: told?.done ?? 0,
        of: told?.of ?? 0,
        why,
      });
    const outcome = Rounds.outcome(round, turn.kind);
    if (outcome) tell("round_over", outcome);
    await this.clear();
    await this.schedule();
  }

  /**
   * Lays down where the rounds of a part begin: the network that is online, in teaching form too, what it was taught on,
   * the open set, and the exams that were opened by hand.
   */
  private async nets(input: unknown) {
    const found = fields(input, [
      "part",
      "net",
      "onnx",
      "taught",
      "open",
      "used",
    ]);
    const part = oneOf(found.part, PARTS);
    const [net, onnx, open] = [found.net, found.onnx, found.open].map(hash) as [
      string,
      string,
      string,
    ];
    const numbers = (list: unknown, max: number) =>
      several(list, max).map((one) => text(one, /^\d{1,12}$/));
    const taught = numbers(found.taught, 1000);
    const used = several(found.used, 100).map((one) => {
      const use = fields(one, ["games", "night"]);
      const games = numbers(use.games, 20);
      if (!games.length) throw new Refusal("bad_request", 400);
      return { games, night: day(use.night) };
    });
    if (onnx !== weightsOf(part).live) throw new Refusal("not_live");
    const sizes = [];
    for (const key of [`nets/${net}`, onnx, `sets/${part}/${open}`]) {
      const head = await this.env.HONE_WEIGHTS.head(key);
      if (!head) throw new Refusal("not_found", 404);
      sizes.push(head.size);
    }
    const [net_bytes = 0, onnx_bytes = 0, bytes = 0] = sizes;
    const row = { part, net, net_bytes, onnx, onnx_bytes, taught };
    const said = this.rounds.begin(row, { sha256: open, bytes }, used);
    if (!said) throw new Refusal("wrong_state");
    return { used: said };
  }

  /** Deletes what a try that broke off has left, or the whole folder of a film that was taken out meanwhile. */
  private async unkeep(film: FilmRow) {
    if (film.state !== "saved") {
      if (!(await this.erase(film.id)).empty) throw new Error("Not empty");
      return;
    }
    const files = this.sql
      .exec<{ id: string }>(
        `SELECT id FROM files WHERE film_id = ? AND kind = 'kept'`,
        film.id,
      )
      .toArray();
    if (!files.length) return;
    await this.env.FILMS.delete(files.map(({ id }) => `${film.id}/${id}`));
    this.sql.exec(
      `DELETE FROM files WHERE film_id = ? AND kind = 'kept'`,
      film.id,
    );
  }

  /** One line for each night that is over and in which the machine asked. */
  private tellNights() {
    const nights = this.sql
      .exec<NightRow>(
        `UPDATE nights SET told = 1 WHERE told = 0 AND until <= ?
         RETURNING day, until, films, turns, minutes, gave_way, idle_why`,
        Date.now(),
      )
      .toArray();
    for (const { films, turns, minutes, gave_way, idle_why } of nights)
      tell("night_over", {
        films,
        turns,
        minutes,
        given_back: gave_way,
        idle_why,
      });
  }

  /** The app's question for the live networks, which also tells what it has to say of them. */
  async networks(said: unknown): Promise<LiveNetworks> {
    const answer = this.rounds.networks(wordOf(said));
    await this.stopTurn();
    await this.clear();
    await this.schedule();
    return answer;
  }

  /** What the app may know of it. It asks every day, so a missing key is told here, once a day. */
  async learned(): Promise<Learned> {
    await this.lookForSides();
    const today = new Date().toISOString().slice(0, 10);
    const { kv } = this.ctx.storage;
    if (!keyHash(this.env) && kv.get("keyless") !== today) {
      kv.put("keyless", today);
      tell("no_key", {});
    }
    // A release since the last night has settled what waited for its review.
    this.ctx.storage.transactionSync(() => this.rounds.released());
    const [night] = this.sql
      .exec<NightRow>(`SELECT * FROM nights ORDER BY day DESC LIMIT 1`)
      .toArray();
    const waiting = this.unread()
      .filter(({ tries }) => tries < TRIES)
      .map(({ saved_at }) => saved_at);
    const { read } = this.sql
      .exec<{ read: number | null }>(
        `SELECT max(read_at) AS read FROM readings`,
      )
      .one();
    const { missing } = this.sql
      .exec<{ missing: number }>(
        `SELECT count(*) AS missing FROM files WHERE missed >= ${HEAD_NIGHTS}`,
      )
      .one();
    const since = kv.get<number>("reading_since") ?? 0;
    return {
      night: night
        ? {
            until: night.until,
            films: night.films,
            gaveWay: night.gave_way,
            teaching: this.rounds.teaching(night.day),
          }
        : null,
      exceptions: [
        ...this.rounds.exceptions(),
        ...this.tooLong(),
        ...(missing ? [{ what: "heads" as const, missing }] : []),
      ],
      beside: this.rounds.beside(),
      stuck: waiting.length
        ? Math.max(since, read ?? 0, Math.min(...waiting))
        : null,
      ...(night?.idle_why && !night.films && !night.turns
        ? { why: night.idle_why }
        : {}),
    };
  }

  private async abort(film: string, file: string, upload: string) {
    try {
      await this.env.FILMS.resumeMultipartUpload(
        `${film}/${file}`,
        upload,
      ).abort();
    } catch (error) {
      // Already joined or ended is as good. What is left of it the bucket's rule ends after a day.
      if (!lost(error)) throw error;
    }
  }

  /**
   * Empties the film's folder in the bucket, by listing it and not by trusting the index. When the bucket fails,
   * the rows stay, so the index still says that something is to be deleted.
   */
  private async erase(
    film: string,
  ): Promise<{ removed: Removed[]; empty: boolean }> {
    const rows = this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE film_id = ? AND place = 'bucket'`,
        film,
      )
      .toArray();
    const removed: Removed[] = [];
    try {
      for (const row of rows)
        if (row.upload_id) await this.abort(film, row.id, row.upload_id);
      for (;;) {
        const { objects } = await this.env.FILMS.list({ prefix: `${film}/` });
        if (!objects.length) break;
        await this.env.FILMS.delete(objects.map(({ key }) => key));
        for (const { key, size } of objects) {
          const file = key.slice(film.length + 1);
          removed.push({
            kind: rows.find((row) => row.id === file)?.kind ?? "unlisted",
            place: "bucket",
            file,
            bytes: size,
          });
        }
      }
    } catch {
      console.error("bucket_failed");
      return { removed, empty: false };
    }
    this.sql.exec(
      `DELETE FROM files WHERE film_id = ? AND place = 'bucket'`,
      film,
    );
    return { removed, empty: true };
  }

  /** The next end date or end of a night, or in a minute when a removal is under way and may be cut short. */
  private async schedule() {
    const { film } = this.sql
      .exec<{ film: number | null }>(
        `SELECT min(CASE WHEN state IN ('saving', 'saved') THEN expires_at
           WHEN id IN (SELECT film_id FROM files WHERE place = 'bucket'
             UNION SELECT film_id FROM readings WHERE runner IS NOT NULL) THEN 0 END) AS film
         FROM films`,
      )
      .one();
    const { night } = this.sql
      .exec<{ night: number | null }>(
        `SELECT min(until) AS night FROM nights WHERE told = 0`,
      )
      .one();
    // While a turn is open, its end clears up.
    const soon = this.rounds.turn()
      ? this.rounds.unwanted()
      : this.rounds.leaving().length;
    const next = Math.min(
      film ?? Infinity,
      night ?? Infinity,
      soon ? 0 : Infinity,
    );
    if (next === Infinity) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next, Date.now() + SOON));
  }

  /** Ends what is due and finishes any removal that was cut short. */
  override async alarm() {
    // The next time is set before any work, so whatever fails here is tried again.
    await this.ctx.storage.setAlarm(Date.now() + SOON);
    this.tellNights();
    await this.stopTurn();
    await this.clear();
    await this.withdrawLeftOut("cut_short");
    for (const film of this.sql
      .exec<{ id: string }>(
        `SELECT id FROM films JOIN readings ON film_id = id
         WHERE runner IS NOT NULL AND state IN ('withdrawn', 'expired')`,
      )
      .toArray())
      await this.stop(film.id);
    const due = this.sql
      .exec<FilmRow>(
        `SELECT ${FILM} FROM films
         WHERE (state IN ('saving', 'saved') AND expires_at <= ?)
           OR (state IN ('withdrawn', 'expired') AND id IN (SELECT film_id FROM files WHERE place = 'bucket'))`,
        Date.now(),
      )
      .toArray();
    // One film that cannot be deleted now does not hold up the others.
    for (const film of due)
      try {
        await this.end(film);
      } catch {
        console.error("removal_failed");
      }
    await this.schedule();
  }

  private async end(film: FilmRow) {
    if (film.state === "saving") return this.forget(film.id);
    if (film.state === "saved")
      this.sql.exec(`UPDATE films SET state = 'expired' WHERE id = ?`, film.id);
    this.undress(film.id);
    // A film that was taken out has lost its ratings already.
    this.detachRatings(film.id);
    await this.stop(film.id);
    const { removed, empty } = await this.erase(film.id);
    if (empty || removed.length)
      this.write(
        "remove",
        film.state === "saved" ? "end_date" : "cut_short",
        film.id,
        null,
        removed.length,
      );
  }
}
