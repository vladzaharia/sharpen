/** Saves the listed film: finds it in the rink's calendar, has it bought at night, and counts every minute.
 * A film is known by its sheet and start, a half hour by its sheet and start as well. No name of a person is here. */
import { DurableObject } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
import list from "../../../lab/leagues.json";
import type { Env } from "../../env";
import { canonicalBlocks } from "./coordinator";
import { type Film, unlistedLeagues, wantedFilms } from "./film-list";
import { type FilmAt, type Piece, pieceGap } from "./film-store";
import { iceRink } from "./ice-rinks";
import type { Dispatch } from "./jobs";
import { within } from "./record/store";
import { liveBarnAccess } from "./resources";
import type { SaveOrder } from "./save-work";
import { maySignIn, signInDay } from "./sign-in-hold";

const minute = 60;
const hour = 3600;
const day = 24 * hour;
const half = 1800;
/** Minutes LiveBarn counts for a half hour. */
const price = 30;
export const monthLimit = 3600;
/** What stays in the year's balance for the reviews. */
export const yearRest = 2000;
/** Minutes a month for half hours that were paid for and lost. */
export const againLimit = 90;
/** LiveBarn has a film whole two hours after its end. */
const ready = 2 * hour;
const anyHourFrom = 25 * day;
const lastDay = 28 * day;
/** The store drops a film nobody finished after this. */
const storeKeeps = 7 * day;
/** How long a review waits for a film, from its end. */
const reviewWaits = 12 * hour;
/** After a night that broke off, or a film that was not there. */
const pause = 12 * hour;
const runTime = 6 * hour;
/** The last purchase of a run leaves this for the cut and the way to the store. */
const lastClaim = 90 * minute;
/** So long a charge may take to show in the balance. */
const settles = hour;
/** So long a film waits for a neighbour in the same half hour that the store does not take yet. */
const neighbourWaits = 3 * day;
/** Half hours in one order of the container. */
const mostHalves = 48;

type FilmRow = {
  sheet: number;
  start: number;
  game: number;
  teams: string;
  day: string;
  since: number;
  until: number;
  /** Who gives way when the month is short: 0 sessions, 1 listed leagues, 2 a listed team elsewhere. */
  rank: number;
  state: "wanted" | "saved" | "failed" | "out";
  /** When the store began it. From then on its times hold. */
  opened: number | null;
  waited: number;
  next: number;
  why: string | null;
};
type HalfRow = {
  sheet: number;
  at: number;
  state: "open" | "claimed" | "charged" | "stored" | "lost";
  run: string;
  key: string;
  remaining: number;
  claimed: number;
};
type Run = { id: string; until: number; seq: number; order: SaveOrder };
/** A half hour as the container says it. */
export type SaidHalf = {
  sheet: number;
  at: number;
  state: string;
  minutes?: number;
  error?: string;
};
export type SaveEnd = { error?: string; yielded?: boolean };
export type Stored =
  | { state: "stored"; film: FilmAt; since: number; pieces: Piece[] }
  | { state: "coming" | "no" };

const now = () => Math.floor(Date.now() / 1000);
const monthOf = (at: number) => signInDay(at * 1000).slice(0, 7);
const isNight = (at: number) => {
  const { hour } = Temporal.Instant.fromEpochMilliseconds(
    at * 1000,
  ).toZonedDateTimeISO("America/Los_Angeles");
  return hour >= 23 || hour < 7;
};
const dayPlus = (date: string, days: number) =>
  Temporal.PlainDate.from(date).add({ days }).toString();
const startOf = (film: Film) =>
  Temporal.PlainDateTime.from(film.start).toZonedDateTime("America/Los_Angeles")
    .epochMilliseconds / 1000;
const sinceOf = (film: Film) =>
  Temporal.PlainDateTime.from(film.kept.start).toZonedDateTime(
    "America/Los_Angeles",
  ).epochMilliseconds / 1000;
const halvesOf = ({ since, until }: Pick<FilmRow, "since" | "until">) => {
  const halves: number[] = [];
  for (let at = since - (since % half); at < until; at += half) halves.push(at);
  return halves;
};
const rankOf = (film: Film) => {
  if (film.type !== list.type) return 0;
  return film.teams.some(({ league }) =>
    list.wanted.leagues.some(({ id }) => id === league),
  )
    ? 1
    : 2;
};
/** The store will never take these. */
const gone = ["left_out", "withdrawn", "other_purpose"];
/** The store may take these later. */
const later = [
  "adults",
  "no_calendar",
  "no_names",
  "shared",
  "sheet",
  "store_silent",
  "taken",
  "time",
  "unlisted",
];
/** So many films in a row without an answer: the store itself is silent. */
const mostSilent = 3;

/**
 * Whether this server may have the saved film of this sheet for this job: today's rule by team, always held against the
 * sheet its own recording names. Nothing asks the saver or the store for a review before it.
 */
export function mayHaveFilm(job: Dispatch, sheet: number): boolean {
  const { recording } = job.request;
  const own = recording && iceRink(recording);
  const place = list.sheets.find(({ id }) => id === sheet);
  if (
    !own ||
    !place ||
    own.venueId !== String(place.venue) ||
    own.surfaceId !== String(place.surface)
  )
    return false;
  const blocks = halvesOf({ since: job.startsAt, until: job.endsAt });
  return (
    canonicalBlocks(job, {
      state: "recording",
      key: "saved",
      venue: own.venueId,
      surface: own.surfaceId,
      // The saved film is the panorama.
      view: "pano",
      blocks,
    }).length > 0
  );
}

/** The saved film for a review, once the rule above says yes. */
export async function savedFilm(
  env: Pick<Env, "HONE_SAVER">,
  job: Dispatch,
): Promise<Stored> {
  const { recording } = job.request;
  const own = recording && iceRink(recording);
  const place = list.sheets.find(
    ({ venue, surface }) =>
      own?.venueId === String(venue) && own.surfaceId === String(surface),
  );
  if (!place || !mayHaveFilm(job, place.id)) return { state: "no" };
  return env.HONE_SAVER.getByName("installation").lookFor(
    place.id,
    job.startsAt,
    job.endsAt,
  );
}

/** What a review reads from the store. The offsets are on its own clock, and the quote is what buying would have cost. */
export type SavedFilm = {
  film: FilmAt;
  pieces: Piece[];
  quote: Dispatch["quote"];
};
/** MAX_INPUTS and MAX_BYTES of the film program. */
const mostInputs = 12;
const mostBytes = 8 * 1024 ** 3;

/** The pieces with a part of this job's time, or nothing if the film program cannot take them. */
export function forReview(
  { film, since, pieces }: Extract<Stored, { state: "stored" }>,
  job: Dispatch,
): SavedFilm | null {
  const mine = pieces
    .map((piece) => ({
      ...piece,
      offset: Math.round((since - job.startsAt + piece.offset) * 1000) / 1000,
    }))
    .filter(
      ({ offset, length }) =>
        offset < job.endsAt - job.startsAt && offset + length > 0,
    );
  const bytes = mine.reduce((sum, piece) => sum + piece.bytes, 0);
  return mine.length &&
    mine.length + job.request.feeds.length <= mostInputs &&
    bytes <= mostBytes
    ? { film, pieces: mine, quote: job.quote }
    : null;
}

/** One whole piece on its way to the film program. The rule is asked again each time, with the quote it judges by. */
export async function readSaved(
  env: Pick<Env, "HONE_STORE">,
  job: Dispatch,
  { film, quote }: SavedFilm,
  { at, bytes }: Piece,
): Promise<ReadableStream> {
  if (!mayHaveFilm({ ...job, quote }, film.sheet))
    throw new Error("not_allowed");
  const stream = await within(env.HONE_STORE.read(film, at));
  return stream.pipeThrough(new FixedLengthStream(bytes));
}

/** For the operator. Times are seconds since 1970. */
export type SavedMonth = {
  /** "2027-01" */
  month: string;
  saved: number;
  failed: number;
  minutes: number;
  limit: number;
  last: {
    why: string;
    start: number | null;
    first: number;
    last: number;
    times: number;
  } | null;
  unlisted: string[];
};

type Days = Map<string, Film[] | null>;

export class HoneSaver extends DurableObject<Env> {
  private awake = false;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS films(
        sheet INTEGER NOT NULL, start INTEGER NOT NULL, game INTEGER NOT NULL, teams TEXT NOT NULL,
        day TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER NOT NULL, rank INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'wanted', opened INTEGER, waited INTEGER NOT NULL DEFAULT 0,
        next INTEGER NOT NULL DEFAULT 0, why TEXT, PRIMARY KEY(sheet, start));
      CREATE TABLE IF NOT EXISTS halves(
        sheet INTEGER NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL, run TEXT NOT NULL, key TEXT NOT NULL,
        remaining INTEGER NOT NULL, claimed INTEGER NOT NULL, PRIMARY KEY(sheet, at));
      CREATE TABLE IF NOT EXISTS pieces(
        sheet INTEGER NOT NULL, start INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(sheet, start, at));
      CREATE TABLE IF NOT EXISTS debits(
        sheet INTEGER NOT NULL, at INTEGER NOT NULL, time INTEGER NOT NULL, month TEXT NOT NULL,
        minutes INTEGER NOT NULL, PRIMARY KEY(sheet, at, time));
      CREATE TABLE IF NOT EXISTS reasons(
        id TEXT PRIMARY KEY, why TEXT NOT NULL, start INTEGER, first INTEGER NOT NULL,
        last INTEGER NOT NULL, times INTEGER NOT NULL)`);
  }
  private get kv() {
    return this.ctx.storage.kv;
  }
  private rows<T extends Record<string, SqlStorageValue>>(
    sql: string,
    ...values: SqlStorageValue[]
  ) {
    return this.ctx.storage.sql.exec<T>(sql, ...values).toArray();
  }
  private run() {
    return this.kv.get<Run>("run");
  }
  private film(sheet: number, start: number) {
    return this.rows<FilmRow>(
      "SELECT * FROM films WHERE sheet=? AND start=?",
      sheet,
      start,
    )[0];
  }
  private halfAt(sheet: number, at: number) {
    return this.rows<HalfRow>(
      "SELECT * FROM halves WHERE sheet=? AND at=?",
      sheet,
      at,
    )[0];
  }
  private wanted() {
    return this.rows<FilmRow>(
      "SELECT * FROM films WHERE state='wanted' ORDER BY start, sheet",
    );
  }
  private lacks(film: FilmRow) {
    const has = new Set(
      this.rows<{ at: number }>(
        "SELECT at FROM pieces WHERE sheet=? AND start=?",
        film.sheet,
        film.start,
      ).map(({ at }) => at),
    );
    return halvesOf(film).filter((at) => !has.has(at));
  }
  private spent(month: string) {
    return (
      this.rows<{ minutes: number }>(
        "SELECT coalesce(sum(minutes),0) minutes FROM debits WHERE month=?",
        month,
      )[0]?.minutes ?? 0
    );
  }
  private paid(sheet: number, at: number) {
    return this.rows("SELECT 1 FROM debits WHERE sheet=? AND at=?", sheet, at)
      .length;
  }
  /** Whether a half hour may be paid for: the first time, or once more within the month's 90 minutes. */
  private payable(sheet: number, at: number) {
    const times = this.paid(sheet, at);
    if (times !== 1) return times === 0;
    const again =
      this.rows<{ minutes: number }>(
        `SELECT coalesce(sum(minutes),0) minutes FROM debits d WHERE month=?
         AND EXISTS(SELECT 1 FROM debits e WHERE e.sheet=d.sheet AND e.at=d.at AND e.time<d.time)`,
        monthOf(now()),
      )[0]?.minutes ?? 0;
    return again + price <= againLimit;
  }
  /** Whether these half hours cannot all be bought any more: the raw one is gone, or it was lost too often. */
  private over(film: FilmRow, lacks: number[]) {
    return lacks.some(
      (at) =>
        this.halfAt(film.sheet, at)?.state === "stored" ||
        !this.payable(film.sheet, at),
    );
  }
  /** When it was first and last so, and how often: said again within one run, it is once. */
  private note(id: string, why: string, start: number | null = null) {
    this.rows(
      `INSERT INTO reasons VALUES(?1,?2,?3,?4,?4,1) ON CONFLICT(id) DO UPDATE SET
         first=iif(why=?2,first,?4), times=iif(why=?2,times+(?4>=last+1800),1), why=?2, last=?4`,
      id,
      why,
      start,
      now(),
    );
  }
  private set(film: FilmRow, state: FilmRow["state"], why: string | null) {
    this.rows(
      "UPDATE films SET state=?, why=? WHERE sheet=? AND start=?",
      state,
      why,
      film.sheet,
      film.start,
    );
    if (why) this.note(`${film.sheet}-${film.start}`, why, film.start);
  }

  /** Every hour. A second wake while one works does nothing, and neither does one while a run is under way. */
  async wake() {
    if (this.awake || this.env.HONE_PROCESSING !== "on") return;
    if (!liveBarnAccess(this.env)) return;
    this.awake = true;
    try {
      const run = this.run();
      if (run && now() < run.until + 1800) {
        // The runner may never have heard of it. One that did changes nothing.
        await this.send(run);
        return;
      }
      if (run) this.close(run, [], { error: "stopped" });
      const days: Days = new Map();
      await this.find(days);
      this.giveUp();
      await this.newLeagues();
      await this.settle();
      await this.plan(days);
    } finally {
      this.awake = false;
    }
  }

  private async read(days: Days, dates: Iterable<string>) {
    for (const date of dates) {
      if (days.has(date)) continue;
      const { films, refused, unknown } = await wantedFilms(date, date);
      days.set(date, unknown.length ? null : films);
      for (const { game, start, why } of refused) {
        const id = `game-${game}`;
        // The calendar read again is not a second failure.
        if (
          this.rows("SELECT 1 FROM reasons WHERE id=? AND why=?", id, why)
            .length
        )
          continue;
        this.note(
          id,
          why,
          Temporal.PlainDateTime.from(start).toZonedDateTime(
            "America/Los_Angeles",
          ).epochMilliseconds / 1000,
        );
      }
      if (!unknown.length) this.enter(date, films);
    }
  }

  private async find(days: Days) {
    const at = now();
    const today = signInDay(at * 1000);
    // The hour before midnight belongs to the night that follows.
    const night = isNight(at) && signInDay((at + hour) * 1000);
    const far = night && this.kv.get("looked") !== night;
    const dates = Array.from({ length: far ? 29 : 4 }, (_, n) =>
      dayPlus(today, -n),
    );
    await this.read(days, dates);
    if (far && dates.every((date) => days.get(date)))
      this.kv.put("looked", night);
  }

  /** One day of the calendar. Only what has ended is written down, and what the store began is never changed. */
  private enter(date: string, films: Film[], all = false) {
    this.ctx.storage.transactionSync(() => {
      const listed = new Set(films.map((f) => `${f.sheet}-${startOf(f)}`));
      for (const film of this.wanted())
        if (
          film.day === date &&
          film.opened === null &&
          !listed.has(`${film.sheet}-${film.start}`)
        )
          this.rows(
            "DELETE FROM films WHERE sheet=? AND start=?",
            film.sheet,
            film.start,
          );
      for (const film of films) {
        const until = film.endsAt / 1000;
        if (!all && until > now()) continue;
        const start = startOf(film);
        const since = sinceOf(film);
        const teams = film.teams
          .map(({ id }) => id)
          .sort((a, b) => a - b)
          .join(",");
        const known = this.film(film.sheet, start);
        if (known) {
          if (known.state === "wanted" && known.opened === null)
            this.rows(
              "UPDATE films SET game=?, teams=?, since=?, until=? WHERE sheet=? AND start=?",
              film.game,
              teams,
              since,
              until,
              film.sheet,
              start,
            );
          continue;
        }
        // The same teams on the same day are one film: the calendar was changed after we began.
        const twin = this.rows(
          "SELECT 1 FROM films WHERE day=? AND teams=? LIMIT 1",
          date,
          teams,
        ).length;
        const short = halvesOf({ since, until }).some(
          (at) => Math.min(until, at + half) - Math.max(since, at) < minute,
        );
        this.rows(
          "INSERT INTO films(sheet,start,game,teams,day,since,until,rank) VALUES(?,?,?,?,?,?,?,?)",
          film.sheet,
          start,
          film.game,
          teams,
          date,
          since,
          until,
          rankOf(film),
        );
        const row = this.film(film.sheet, start);
        if (row && twin) this.set(row, "out", "changed");
        // One minute of a half hour is the least the container cuts.
        else if (row && short) this.set(row, "failed", "time");
      }
    });
  }

  private giveUp() {
    const at = now();
    for (const film of this.wanted())
      if (film.opened !== null && at >= film.opened + storeKeeps)
        this.set(film, "failed", film.why ?? "incomplete");
      else if (at >= film.start + lastDay)
        this.set(film, "failed", film.why ?? "not_ready");
  }

  private async newLeagues() {
    const kept = this.kv.get<{ at: number; names: string[] }>("leagues");
    if (kept && now() < kept.at + 7 * day) return;
    const found = await unlistedLeagues(signInDay(Date.now()));
    if (found)
      this.kv.put("leagues", {
        at: now(),
        names: found.map(({ name }) => name),
      });
  }

  /** What the store has holds: a word of it may have been lost on the way here. Only while no run is under way. */
  private async settle() {
    for (const film of this.wanted()) {
      if (film.opened === null) continue;
      const { sheet, start } = film;
      try {
        if (!(await this.begin(film))) continue;
        const { pieces } = await within(
          this.env.HONE_STORE.look({ sheet, start }),
        );
        const ats = pieces.map(({ at }) => at);
        this.ctx.storage.transactionSync(() => {
          this.rows(
            "DELETE FROM pieces WHERE sheet=? AND start=?",
            sheet,
            start,
          );
          for (const at of ats)
            this.rows("INSERT INTO pieces VALUES(?,?,?)", sheet, start, at);
        });
        await this.finish(film);
      } catch {
        // The next wake asks again.
      }
    }
  }

  /** Whether the store takes pieces of this film now. */
  private async begin(film: FilmRow) {
    const { sheet, start } = film;
    const answer = await within(this.env.HONE_STORE.begin({ sheet, start }));
    if (answer.state === "open") {
      this.rows(
        "DELETE FROM reasons WHERE id=? AND why='store_silent'",
        `${sheet}-${start}`,
      );
      this.rows(
        "UPDATE films SET opened=coalesce(opened,?), why=? WHERE sheet=? AND start=?",
        now(),
        film.why && later.includes(film.why) ? null : film.why,
        sheet,
        start,
      );
      return true;
    }
    if (answer.state === "refused") this.refused(film, answer.why);
    else this.saved(film);
    return false;
  }
  /** The same before a run. The store's seven days begin with `begin`, so a film it has never refused is only looked for. */
  private async takes(film: FilmRow) {
    const { sheet, start, opened, why } = film;
    if (opened === null && !(why && later.includes(why))) {
      const { state } = await within(
        this.env.HONE_STORE.look({ sheet, start }),
      );
      if (state === "no") return true;
    }
    return this.begin(film);
  }
  private saved(film: FilmRow) {
    this.set(film, "saved", null);
    this.rows("DELETE FROM reasons WHERE id=?", `${film.sheet}-${film.start}`);
  }
  /** The store said nothing about this film. The next wake asks about it before anybody signs in. */
  private silent(film: FilmRow) {
    this.refused(film, "store_silent");
  }
  /** Whether a half hour shared with this film may still get an answer about it. */
  private mayAnswer({ sheet, start }: FilmRow) {
    return this.rows(
      "SELECT 1 FROM reasons WHERE id=? AND why='store_silent' AND first>?",
      `${sheet}-${start}`,
      now() - neighbourWaits,
    ).length;
  }
  private refused(film: FilmRow, why: string) {
    if (!later.includes(why)) return this.stop(film, why);
    this.rows(
      "UPDATE films SET why=? WHERE sheet=? AND start=?",
      why,
      film.sheet,
      film.start,
    );
    this.note(`${film.sheet}-${film.start}`, why, film.start);
  }
  /** This film goes no further. A word nobody knows never leads to another purchase. */
  private stop(film: FilmRow, why: string) {
    console.warn(JSON.stringify({ event: "film_save_stopped", why }));
    this.set(film, gone.includes(why) ? "out" : "failed", why);
  }
  private async finish(film: FilmRow) {
    if (this.lacks(film).length) return;
    const { sheet, start } = film;
    const answer = await within(this.env.HONE_STORE.done({ sheet, start }));
    if (answer.state === "saved") this.saved(film);
    // A piece is not there after all: the next wake reads what the store has.
    else if (answer.why !== "incomplete") this.refused(film, answer.why);
  }

  private async plan(days: Days) {
    const at = now();
    const rest = this.kv.get<number>("rest") ?? 0;
    const due = this.wanted().filter(
      (film) =>
        film.next <= at &&
        film.until + ready <= at &&
        this.mayBuyNow(film, at) &&
        at >= rest + (film.waited ? ready : pause),
    );
    if (!due.length) return;
    const left = Math.floor((monthLimit - this.spent(monthOf(at))) / price);
    if (left < 1) return this.note("month_full", "month_full");
    if (!(await maySignIn(this.env)))
      return this.note("run-sign_in_refused", "sign_in_refused");
    const needs = new Set(
      due.flatMap((f) => this.lacks(f).map((at) => `${f.sheet}-${at}`)),
    );
    const scarce = needs.size > left;
    due.sort(
      (a, b) =>
        Number(a.why === "store_silent") - Number(b.why === "store_silent") ||
        b.waited - a.waited ||
        (scarce ? a.rank - b.rank : 0) ||
        a.start - b.start,
    );
    const order: SaveOrder = [];
    // Asked before anybody signs in, and once for each film.
    const asked = new Map<string, Promise<boolean>>();
    let silent = 0;
    const takes = (film: FilmRow) => {
      const id = `${film.sheet}-${film.start}`;
      const answer =
        asked.get(id) ??
        this.takes(film).then(
          (taken) => {
            silent = 0;
            return taken;
          },
          () => {
            silent++;
            this.silent(film);
            return false;
          },
        );
      asked.set(id, answer);
      return answer;
    };
    for (const film of due) {
      if (silent >= mostSilent) break;
      const lacks = this.lacks(film);
      if (this.over(film, lacks)) {
        this.set(film, "failed", film.why ?? "lost");
        continue;
      }
      const fresh = lacks.filter(
        (at) => !order.some((h) => h.sheet === film.sheet && h.at === at),
      );
      if (order.length + fresh.length > left) {
        this.note("month_full", "month_full");
        continue;
      }
      if (order.length + fresh.length > mostHalves) continue;
      // The calendar once more, with the days around: what touches the same half hour is cut from it too.
      const around = [-1, 0, 1].map((n) => dayPlus(film.day, n));
      await this.read(
        days,
        around.filter((date) => date <= signInDay(at * 1000)),
      );
      const near = around.flatMap((date) => days.get(date) ?? []);
      if (around.some((date) => days.get(date) === null)) continue;
      const listed = (f: FilmRow) =>
        near.some((n) => n.sheet === f.sheet && startOf(n) === f.start);
      if (!listed(film)) continue;
      const running = near.some(
        (n) =>
          n.sheet === film.sheet &&
          n.endsAt / 1000 + ready > at &&
          halvesOf({ since: sinceOf(n), until: n.endsAt / 1000 }).some((at) =>
            lacks.includes(at),
          ),
      );
      if (running) continue;
      const place = list.sheets.find(({ id }) => id === film.sheet);
      if (!place) continue;
      const shares = this.wanted().filter(
        (f) =>
          f.sheet === film.sheet &&
          f.start !== film.start &&
          listed(f) &&
          this.lacks(f).some((at) => lacks.includes(at)),
      );
      const stuck: number[] = [];
      for (const other of shares)
        if (
          !(await takes(other)) &&
          this.film(other.sheet, other.start)?.state === "wanted"
        )
          stuck.push(other.start);
      // Silence is no refusal: the store may take that film after all.
      if (shares.some((other) => this.mayAnswer(other))) continue;
      // Bought now, the half hour would lack that film for good. So it waits, but not until this one is lost too.
      if (stuck.length && !film.waited && at < film.until + neighbourWaits)
        continue;
      if (!(await takes(film))) continue;
      for (const at of fresh)
        order.push({
          sheet: film.sheet,
          venue: place.venue,
          surface: place.surface,
          at,
          films: this.wanted()
            .filter(
              (f) =>
                f.sheet === film.sheet &&
                !stuck.includes(f.start) &&
                this.lacks(f).includes(at) &&
                listed(f),
            )
            .map((f) => ({ start: f.start, from: f.since, to: f.until })),
        });
    }
    if (!order.length || this.run()) return;
    const run: Run = {
      id: crypto.randomUUID(),
      until: now() + runTime,
      seq: 0,
      order,
    };
    this.kv.put("run", run);
    await this.send(run);
  }
  /** A film a review waits for at any hour, the others at night, and at any hour once they grow old. */
  private mayBuyNow(film: FilmRow, at: number) {
    return !!film.waited || isNight(at) || at >= film.start + anyHourFrom;
  }
  private async send({ id, until, order }: Run) {
    const taken = await this.env.HONE_RUNNERS.getByName("saver").startSave({
      run: id,
      until: until * 1000,
      order,
    });
    if (!taken && this.run()?.id === id) this.kv.delete("run");
  }

  /** Asked before the password is handed out. */
  isRun(id: string) {
    return this.run()?.id === id;
  }

  /**
   * May this half hour be bought? The row is written before the answer. "stop": nothing more is bought in this run.
   * The same question of the same container, asked again after a lost answer, has the same answer.
   */
  async claim(
    id: string,
    seq: number,
    key: string,
    sheet: number,
    at: number,
    remaining: number,
  ): Promise<"buy" | "skip" | "stop"> {
    const mine = () => {
      const run = this.run();
      return run?.id === id && seq >= run.seq ? run : undefined;
    };
    const run = mine();
    const asked = run?.order.find((h) => h.sheet === sheet && h.at === at);
    if (!run || !asked) return "stop";
    const films = () =>
      asked.films
        .map(({ start }) => this.film(sheet, start))
        .filter((film) => film?.state === "wanted") as FilmRow[];
    const again = this.halfAt(sheet, at);
    if (again?.state === "claimed" && again.run === id && again.key === key)
      return "buy";
    if (now() > run.until - lastClaim) return "stop";
    // The container cuts by the order. A film whose times were changed since waits for the next one.
    if (
      films().some((film) =>
        asked.films.some(
          ({ start, from, to }) =>
            start === film.start && (from !== film.since || to !== film.until),
        ),
      )
    )
      return "skip";
    if (!films().some((film) => this.mayBuyNow(film, now()))) return "skip";
    if (!this.settleClaims(remaining)) return "stop";
    this.kv.put("balance", remaining);
    let taken = 0;
    for (const film of films()) {
      let open: boolean;
      try {
        open = await this.begin(film);
      } catch {
        // Only this half hour is left out: the run goes on with the others.
        this.silent(film);
        return "skip";
      }
      if (open) taken++;
      // Bought now, the half hour would lack this film for good.
      else if (this.film(sheet, film.start)?.state === "wanted") return "skip";
    }
    if (!taken) return "skip";
    return this.ctx.storage.transactionSync(() => {
      const current = mine();
      if (!current) return "stop";
      const row = this.halfAt(sheet, at);
      if (row?.state === "claimed" && row.run === id && row.key === key)
        return "buy";
      if (this.rows("SELECT 1 FROM halves WHERE state='claimed'").length)
        return "stop";
      if (row?.state === "charged" || row?.state === "stored") return "skip";
      if (!this.payable(sheet, at)) return "skip";
      const full =
        this.spent(monthOf(now())) + price > monthLimit
          ? "month_full"
          : remaining - price < yearRest
            ? "year_low"
            : null;
      if (full) {
        this.note(full, full);
        this.kv.put("rest", now());
        return "stop";
      }
      this.kv.put<Run>("run", { ...current, seq });
      this.rows(
        "INSERT OR REPLACE INTO halves VALUES(?,?,'claimed',?,?,?,?)",
        sheet,
        at,
        id,
        key,
        remaining,
        now(),
      );
      return "buy";
    });
  }

  /** A claim whose end nobody told: LiveBarn's balance decides. False while it cannot yet. */
  private settleClaims(remaining: number) {
    return this.ctx.storage.transactionSync(() => {
      for (const row of this.rows<HalfRow>(
        "SELECT * FROM halves WHERE state='claimed'",
      )) {
        if (now() < row.claimed + settles) return false;
        if (row.remaining === remaining) this.mark(row, "open");
        else {
          // Reviews may have spent it. Then it counts as ours: better one lost than one bought twice.
          this.charge(row, price);
          this.mark(row, "lost");
        }
      }
      return true;
    });
  }
  private mark(row: HalfRow, state: HalfRow["state"]) {
    this.rows(
      "UPDATE halves SET state=? WHERE sheet=? AND at=?",
      state,
      row.sheet,
      row.at,
    );
  }
  /** Once for each claim. */
  private charge(row: HalfRow, minutes: number) {
    const [added] = this.rows(
      "INSERT OR IGNORE INTO debits VALUES(?,?,?,?,?) RETURNING 1",
      row.sheet,
      row.at,
      row.claimed,
      monthOf(now()),
      minutes,
    );
    const balance = this.kv.get<number>("balance");
    if (added && balance !== undefined)
      this.kv.put("balance", balance - minutes);
  }

  /** What the container says of its half hours. A debit counts whenever it is told, a release only in its turn. */
  heard(id: string, seq: number, halves: SaidHalf[]) {
    this.ctx.storage.transactionSync(() => {
      const run = this.run();
      const current = run?.id === id && seq >= run.seq;
      if (run && current) this.kv.put<Run>("run", { ...run, seq });
      for (const said of halves) {
        const row = this.halfAt(said.sheet, said.at);
        if (row?.run !== id || row.state !== "claimed") continue;
        if (["bought", "offered", "stored", "lost"].includes(said.state)) {
          this.charge(row, said.minutes ?? price);
          // Of a run that was given up, nothing comes any more.
          this.mark(
            row,
            said.state === "lost" || run?.id !== id ? "lost" : "charged",
          );
        } else if (current && ["due", "skipped"].includes(said.state))
          this.mark(row, "open");
      }
      for (const said of halves) {
        const row = this.halfAt(said.sheet, said.at);
        if (row?.run === id && row.state === "charged" && said.state === "lost")
          this.mark(row, "lost");
      }
    });
  }

  /** The store has the pieces of these films, or refused one for good. Said before the container deletes them. */
  async stored(
    id: string,
    sheet: number,
    at: number,
    starts: number[],
    refused: { start: number; why: string }[],
  ) {
    this.ctx.storage.transactionSync(() => {
      const row = this.halfAt(sheet, at);
      if (row?.run === id && row.state !== "stored") {
        this.charge(row, price);
        this.mark(row, "stored");
      }
      for (const start of starts)
        this.rows(
          "INSERT OR IGNORE INTO pieces VALUES(?,?,?)",
          sheet,
          start,
          at,
        );
      for (const { start, why } of refused) {
        const film = this.film(sheet, start);
        if (film?.state === "wanted") this.stop(film, why);
      }
    });
    for (const start of starts) {
      const film = this.film(sheet, start);
      if (film?.state !== "wanted") continue;
      try {
        await this.finish(film);
      } catch {
        // The next wake asks again.
      }
    }
  }

  /** The run's last word. */
  ended(id: string, seq: number, halves: SaidHalf[], end: SaveEnd) {
    this.heard(id, seq, halves);
    const run = this.run();
    if (run?.id === id) this.close(run, halves, end);
  }
  private close(run: Run, halves: SaidHalf[], { error, yielded }: SaveEnd) {
    this.ctx.storage.transactionSync(() => {
      // Paid for, and the container is gone. What is only claimed waits for the balance.
      this.rows(
        "UPDATE halves SET state='lost' WHERE run=? AND state='charged'",
        run.id,
      );
      for (const said of halves) {
        if (said.state !== "skipped") continue;
        const asked = run.order.find(
          (h) => h.sheet === said.sheet && h.at === said.at,
        );
        const silent = asked?.films.some(
          ({ start }) => this.film(said.sheet, start)?.why === "store_silent",
        );
        for (const { start } of asked?.films ?? [])
          this.rows(
            `UPDATE films SET next=?+(CASE waited WHEN 1 THEN ? ELSE ? END), why=coalesce(?,why)
             WHERE sheet=? AND start=? AND state='wanted'`,
            now(),
            // The next hour asks the store again, without a sign-in.
            silent ? 0 : ready,
            silent ? 0 : pause,
            said.error ?? null,
            said.sheet,
            start,
          );
        for (const { start } of asked?.films ?? [])
          if (said.error && this.film(said.sheet, start)?.state === "wanted")
            this.note(`${said.sheet}-${start}`, said.error, start);
      }
      // Without a place nothing was tried: the next hour asks again.
      if ((error && error !== "busy") || yielded) this.kv.put("rest", now());
      if (error) this.note(`run-${error}`, error);
      // A run that went well ends what stood in the way of those before.
      else if (!yielded) this.rows("DELETE FROM reasons WHERE id LIKE 'run-%'");
      this.kv.delete("run");
    });
  }

  /** The saved film of this sheet at this second, if the store holds one. It reads and nothing else. */
  filmOver(sheet: number, at: number): { start: number } | null {
    const [film] = this.rows<{ start: number }>(
      "SELECT start FROM films WHERE sheet=? AND state='saved' AND since<=? AND until>=? ORDER BY start",
      sheet,
      at,
      at,
    );
    return film ? { start: film.start } : null;
  }

  /** For a review, only through `savedFilm`. "coming": it is bought next, and the review waits. */
  async lookFor(sheet: number, from: number, to: number): Promise<Stored> {
    const covers = (since: number, until: number) =>
      since <= from + minute && until >= to - minute;
    const find = () =>
      this.rows<FilmRow>(
        "SELECT * FROM films WHERE sheet=? AND since<=? AND until>=? ORDER BY state='wanted' DESC",
        sheet,
        from + minute,
        to - minute,
      );
    let films = find();
    if (!films.length) {
      const date = signInDay(from * 1000);
      const { films: listed, unknown } = await wantedFilms(date, date);
      if (!unknown.length) this.enter(date, listed, true);
      films = find();
    }
    const saved = films.find(({ state }) => state === "saved");
    if (saved)
      return (await this.kept(saved, saved.since, covers)) ?? { state: "no" };
    const coming = films.find(({ state }) => state === "wanted");
    if (coming) {
      // The Mac's program may have saved it.
      const kept = await this.kept(coming, coming.since, covers);
      if (kept) this.saved(coming);
      if (kept) return kept;
    }
    const at = now();
    const lacks = coming ? this.lacks(coming) : [];
    const minutes = price * lacks.length;
    if (
      !coming ||
      this.env.HONE_PROCESSING !== "on" ||
      !liveBarnAccess(this.env) ||
      at >= coming.until + reviewWaits ||
      this.over(coming, lacks) ||
      this.spent(monthOf(at)) + minutes > monthLimit ||
      // As LiveBarn last said it, less what was bought since.
      (this.kv.get<number>("balance") ?? Infinity) - minutes < yearRest ||
      !(await maySignIn(this.env))
    )
      return { state: "no" };
    this.rows(
      "UPDATE films SET waited=1 WHERE sheet=? AND start=?",
      sheet,
      coming.start,
    );
    return { state: "coming" };
  }
  private async kept(
    { sheet, start }: FilmAt,
    since: number,
    covers: (since: number, until: number) => boolean,
  ): Promise<Stored | null> {
    const film = { sheet, start };
    const { state, pieces } = await within(this.env.HONE_STORE.look(film));
    if (state !== "saved") return null;
    const sorted = pieces
      .map(({ at, offset, length, bytes, sha256 }) => ({
        at,
        offset,
        length,
        bytes,
        sha256,
      }))
      .sort((a, b) => a.offset - b.offset);
    const [first] = sorted;
    if (!first) return null;
    let end = first.offset + first.length;
    for (const { offset, length } of sorted.slice(1)) {
      if (offset > end + 2 * pieceGap) return null;
      end = Math.max(end, offset + length);
    }
    return covers(since + first.offset, since + end)
      ? { state: "stored", film, since, pieces: sorted }
      : null;
  }

  /** The operator's line. */
  month(): SavedMonth {
    const month = monthOf(now());
    const count = (state: string) =>
      this.rows<{ start: number }>(
        "SELECT start FROM films WHERE state=?",
        state,
      ).filter(({ start }) => monthOf(start) === month).length;
    const [last] = this.rows<{
      why: string;
      start: number | null;
      first: number;
      last: number;
      times: number;
    }>(
      "SELECT why, start, first, last, times FROM reasons ORDER BY last DESC, rowid DESC LIMIT 1",
    );
    return {
      month,
      saved: count("saved"),
      failed: count("failed"),
      minutes: this.spent(month),
      limit: monthLimit,
      last:
        last && monthOf(last.last) === month
          ? // Which film the store will never take, and why, can be a person's wish.
            { ...last, why: gone.includes(last.why) ? "not_saved" : last.why }
          : null,
      unlisted: this.kv.get<{ names: string[] }>("leagues")?.names ?? [],
    };
  }
}
