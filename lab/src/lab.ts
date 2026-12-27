import { DurableObject } from "cloudflare:workers";
import {
  type Game,
  isListed,
  mayBeSaved,
  PURPOSES,
  type Purpose,
  SAVES_FROM,
  seasonOf,
} from "./allowed";
import type { Env } from "./index";
import {
  day,
  fields,
  game,
  hash,
  id,
  KINDS,
  MAX_BYTES,
  OPEN_REASONS,
  OPENS_FOR,
  oneOf,
  PLACES,
  REMOVE_REASONS,
  Refusal,
  several,
  teamKey,
  teamName,
  text,
  whole,
} from "./shape";

const DAY = 86_400_000;
// The bucket's own rule (bucket-rules.json) counts the same days. It may take a day longer to act, so this is 24 months less one.
export const KEEP_DAYS = 729;
// A saving that broke off can be taken up again for a week. After that it ends, also when the program never starts again.
export const SAVING_DAYS = 7;
// A copy on the Mac ends sooner than its film, because the bucket's rule does not reach it.
export const MAC_DAYS = 30;
const SOON = 60_000;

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

/** The index of the films kept for teaching and testing, and of every file made from them. */
export class HoneLab extends DurableObject<Env> {
  private readonly sql: SqlStorage;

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
    `);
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
    if (this.isLeftOut(wanted.home.name, wanted.away.name, wanted.start))
      return "left_out";
    const [known] = this.sql
      .exec<{ state: State }>(
        `SELECT state FROM films WHERE game = ?`,
        `${wanted.calendar}-${wanted.game}`,
      )
      .toArray();
    if (known) return known.state;
    if (Date.now() < SAVES_FROM) return "too_early";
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
      wanted.purpose,
      Date.now(),
      expiresAt,
    );
    await this.schedule();
    return { film, expiresAt };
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
    const found = fields(input, ["film", "kind", "place", "bytes", "sha256"]);
    const film = this.live(id(found.film));
    const kind = oneOf(found.kind, KINDS);
    const place = oneOf(found.place, PLACES);
    const bytes = whole(found.bytes, 1, MAX_BYTES);
    const sha256 = hash(found.sha256);
    // The film itself comes first and once; everything else is made from a saved film.
    const isFilm = kind === "film" && place === "bucket";
    if (isFilm !== (film.state === "saving")) throw new Refusal("wrong_state");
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
      `INSERT INTO files (id, film_id, kind, place, bytes, sha256, upload_id, stored_at, gone_by)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      file,
      film.id,
      kind,
      place,
      bytes,
      sha256,
      place === "bucket" ? null : now,
      goneBy,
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
    const stored = this.ctx.storage.transactionSync(() => {
      const [listed] = this.sql
        .exec<{ state: State }>(
          `SELECT state FROM films JOIN files ON film_id = films.id WHERE files.id = ?`,
          row.id,
        )
        .toArray();
      const wanted = listed?.state === "saving" || listed?.state === "saved";
      if (!same || !wanted) return false;
      this.sql.exec(
        `UPDATE files SET upload_id = NULL, stored_at = ? WHERE id = ?`,
        now,
        row.id,
      );
      if (listed.state === "saving")
        this.sql.exec(
          `UPDATE films SET state = 'saved', saved_at = ?, expires_at = ? WHERE id = ?`,
          now,
          now + KEEP_DAYS * DAY,
          film.id,
        );
      return true;
    });
    if (!stored) {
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
      throw new Refusal(same ? "withdrawn" : "bad_copy");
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
    if (film.state !== "saving") throw new Refusal("wrong_state");
    await this.forget(film.id);
    return {};
  }

  private async forget(film: string) {
    // The rows go last: until the bucket is empty the index still says what to delete.
    this.sql.exec(`UPDATE films SET expires_at = 0 WHERE id = ?`, film);
    await this.schedule();
    const { removed, empty } = await this.erase(film);
    // The alarm goes on with it.
    if (!empty) throw new Refusal("not_empty");
    this.sql.exec(`DELETE FROM files WHERE film_id = ?`, film);
    this.sql.exec(`DELETE FROM films WHERE id = ?`, film);
    this.write("drop", "broke_off", film, null, removed.length);
    await this.schedule();
  }

  private async remove(input: unknown) {
    const found = fields(input, ["film", "reason"]);
    const reason = oneOf(found.reason, REMOVE_REASONS);
    return this.withdraw(this.film(id(found.film)), reason);
  }

  private async withdraw(film: FilmRow, reason: string) {
    this.sql.exec(`UPDATE films SET state = 'withdrawn' WHERE id = ?`, film.id);
    await this.schedule();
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
   * Everything made from one server's own film. Its corrections and rosters are only ever stored with a film of
   * that server, so they go too. It can be asked for again at any time, and is done once the bucket is empty.
   * Copies on the Mac end by themselves, so it does not wait for that computer.
   */
  async removeServer(server: string): Promise<ServerRemoved> {
    // All at once and before the first wait: a removal cut short is finished by the alarm.
    this.sql.exec(
      `UPDATE films SET state = 'withdrawn' WHERE server = ?`,
      server,
    );
    const films = this.sql
      .exec<FilmRow>(`SELECT ${FILM} FROM films WHERE server = ?`, server)
      .toArray();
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
    return { done, deleted, macUntil };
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

  /** The next end date, or in a minute when a removal is under way and may be cut short. */
  private async schedule() {
    const { next } = this.sql
      .exec<{ next: number | null }>(
        `SELECT min(CASE WHEN state IN ('saving', 'saved') THEN expires_at
           WHEN id IN (SELECT film_id FROM files WHERE place = 'bucket') THEN 0 END) AS next FROM films`,
      )
      .one();
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next, Date.now() + SOON));
  }

  /** Ends what is due and finishes any removal that was cut short. */
  override async alarm() {
    // The next time is set before any work, so whatever fails here is tried again.
    await this.ctx.storage.setAlarm(Date.now() + SOON);
    await this.withdrawLeftOut("cut_short");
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
