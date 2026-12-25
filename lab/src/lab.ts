import { DurableObject } from "cloudflare:workers";
import { adultLeagueGame, type Game, SAVES_FROM, seasonOf } from "./allowed";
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
// A saving that broke off is gone within a day, also when the program never starts again.
const SAVING_DAYS = 1;

type State = "saving" | "saved" | "withdrawn" | "expired";
type FilmRow = {
  id: string;
  game: string;
  home: string;
  away: string;
  starts_at: string;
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
};
type LeftOut = {
  team: string;
  number: string;
  from_day: string;
  to_day: string | null;
};
type Removed = { kind: string; place: string; file: string; bytes: number };
/** `left` counts the films a copy of which is still on the Mac. */
export type ServerRemoved = { done: boolean; deleted: number; left: number };
type Answer = { status: number; body: unknown };

/** The index of the films kept for teaching and testing, and of every file made from them. */
export class HoneLab extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS films (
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
        role TEXT NOT NULL CHECK (role IN ('training', 'test')),
        basis TEXT NOT NULL,
        server TEXT CHECK ((server IS NULL) = (basis = 'allow-list')),
        adult INTEGER NOT NULL CHECK (adult = 1),
        state TEXT NOT NULL CHECK (state IN ('saving', 'saved', 'withdrawn', 'expired')),
        saved_at INTEGER,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        film_id TEXT NOT NULL REFERENCES films (id),
        kind TEXT NOT NULL,
        place TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        upload_id TEXT,
        stored_at INTEGER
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
             home, away, role, basis, adult, state, saved_at AS savedAt, expires_at AS expiresAt
           FROM films ORDER BY starts_at, game`,
        )
        .toArray(),
      files: this.sql
        .exec(
          `SELECT files.id, film_id AS film, kind, place, bytes, sha256, stored_at AS storedAt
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
    if (!adultLeagueGame(wanted)) return "not_allowed";
    if (this.isLeftOut(wanted.home.name, wanted.away.name, wanted.start))
      return "left_out";
    const [known] = this.sql
      .exec<{ state: State }>(
        `SELECT state FROM films WHERE game = ?`,
        `${wanted.calendar}:${wanted.game}`,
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

  private async begin(input: unknown) {
    const wanted = game(fields(input, ["game"]).game);
    const refusal = this.refusal(wanted);
    if (refusal) throw new Refusal(refusal);
    const film = crypto.randomUUID();
    const { home, away } = wanted;
    this.sql.exec(
      `INSERT INTO films (id, game, league, division, season, sheet, starts_at, ends_at, home_id, home, away_id, away,
         role, basis, adult, state, saved_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'allow-list', 1, 'saving', NULL, ?)`,
      film,
      `${wanted.calendar}:${wanted.game}`,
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
      wanted.role,
      Date.now() + SAVING_DAYS * DAY,
    );
    await this.schedule();
    return { film };
  }

  private film(film: string): FilmRow {
    const [row] = this.sql
      .exec<FilmRow>(
        `SELECT id, game, home, away, starts_at, state, expires_at FROM films WHERE id = ?`,
        film,
      )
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
    const file = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO files (id, film_id, kind, place, bytes, sha256, upload_id, stored_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      file,
      film.id,
      kind,
      place,
      bytes,
      sha256,
      place === "mac" ? Date.now() : null,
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
    return { file, expiresAt: film.expires_at };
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
      } catch {
        // A part is missing, or a removal ended the upload.
        throw new Refusal("not_joined");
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
      if (!same || !wanted) {
        this.sql.exec(`DELETE FROM files WHERE id = ?`, row.id);
        return false;
      }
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
      await this.env.FILMS.delete(key);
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
    const found = fields(input, ["film", "file", "reason"]);
    const reason = oneOf(found.reason, OPEN_REASONS);
    const film = this.live(id(found.film));
    const row = this.fileOf(film.id, id(found.file));
    if (row.place !== "bucket" || !row.stored_at)
      throw new Refusal("not_found", 404);
    this.write("open", reason, film.id, row.id);
    return { film: film.id, file: row.id };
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
    const removed = await this.erase(film);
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
    const deleted = await this.erase(film.id);
    this.write("remove", reason, film.id, null, deleted.length);
    await this.schedule();
    return {
      film: film.id,
      game: film.game,
      start: film.starts_at,
      deleted,
      mac: this.sql
        .exec<{ id: string }>(
          `SELECT id FROM files WHERE film_id = ? AND place = 'mac'`,
          film.id,
        )
        .toArray()
        .map((row) => row.id),
    };
  }

  /**
   * Everything made from one server's own film. Its corrections and rosters are only ever stored with a film of
   * that server, so they go too. It can be asked for again at any time, and is done once nothing is listed.
   */
  async removeServer(server: string): Promise<ServerRemoved> {
    // All at once and before the first wait: a removal cut short is finished by the alarm.
    this.sql.exec(
      `UPDATE films SET state = 'withdrawn' WHERE server = ?`,
      server,
    );
    const films = this.sql
      .exec<FilmRow>(
        `SELECT id, game, home, away, starts_at, state, expires_at FROM films WHERE server = ?`,
        server,
      )
      .toArray();
    let deleted = 0;
    for (const film of films)
      deleted += (await this.withdraw(film, "server_gone")).deleted.length;
    // A copy on the Mac is gone when the program there says so. Until then its film stays listed.
    this.sql.exec(
      `DELETE FROM films WHERE server = ? AND state = 'withdrawn' AND id NOT IN (SELECT film_id FROM files)`,
      server,
    );
    const { left } = this.sql
      .exec<{ left: number }>(
        `SELECT count(*) AS left FROM films WHERE server = ?`,
        server,
      )
      .one();
    return { done: left === 0, deleted, left };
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
    const known = this.sql
      .exec<{ home: string; away: string }>(`SELECT home, away FROM films`)
      .toArray()
      .some(({ home, away }) =>
        [teamKey(home), teamKey(away)].includes(teamKey(team)),
      );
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
    return { known, removed: await this.withdrawLeftOut(reason) };
  }

  private async withdrawLeftOut(reason: string) {
    const removed = [];
    const films = this.sql
      .exec<FilmRow>(
        `SELECT id, game, home, away, starts_at, state, expires_at FROM films WHERE state <> 'withdrawn' ORDER BY starts_at`,
      )
      .toArray();
    for (const film of films)
      if (this.isLeftOut(film.home, film.away, film.starts_at))
        removed.push(await this.withdraw(film, reason));
    return removed;
  }

  /** The program deleted these files on the Mac. */
  private gone(input: unknown) {
    const { files } = fields(input, ["files"]);
    for (const file of several(files, 1000).map(id)) {
      const [row] = this.sql
        .exec<{ film_id: string }>(
          `DELETE FROM files WHERE id = ? AND place = 'mac' RETURNING film_id`,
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
    } catch {
      // Already joined or ended. What is left of it the bucket's rule ends after a day.
    }
  }

  /** Empties the film's folder in the bucket, by listing it and not by trusting the index. */
  private async erase(film: string): Promise<Removed[]> {
    const rows = this.sql
      .exec<FileRow>(
        `SELECT * FROM files WHERE film_id = ? AND place = 'bucket'`,
        film,
      )
      .toArray();
    for (const row of rows)
      if (row.upload_id) await this.abort(film, row.id, row.upload_id);
    const removed: Removed[] = [];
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
    this.sql.exec(
      `DELETE FROM files WHERE film_id = ? AND place = 'bucket'`,
      film,
    );
    return removed;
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
    else await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 60_000));
  }

  /** Ends what is due and finishes any removal that was cut short. */
  override async alarm() {
    await this.withdrawLeftOut("cut_short");
    const due = this.sql
      .exec<FilmRow>(
        `SELECT id, game, home, away, starts_at, state, expires_at FROM films
         WHERE (state IN ('saving', 'saved') AND expires_at <= ?)
           OR (state IN ('withdrawn', 'expired') AND id IN (SELECT film_id FROM files WHERE place = 'bucket'))`,
        Date.now(),
      )
      .toArray();
    for (const film of due) {
      if (film.state === "saving") {
        await this.forget(film.id);
        continue;
      }
      if (film.state === "saved")
        this.sql.exec(
          `UPDATE films SET state = 'expired' WHERE id = ?`,
          film.id,
        );
      const deleted = await this.erase(film.id);
      this.write(
        "remove",
        film.state === "saved" ? "end_date" : "cut_short",
        film.id,
        null,
        deleted.length,
      );
    }
    await this.schedule();
  }
}
