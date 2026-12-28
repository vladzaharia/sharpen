import record from "../../video/record-versions.json";
import rules from "../../video/teach/rules.json";
import manifest from "../../video/weights.json";
import type { Learned } from "./lab";
import {
  CUTS,
  type Game,
  type Gift,
  type Given,
  type History,
  type Made,
  type Night,
  type Place,
  READING_NEEDS,
  type Said,
  type Spot,
  type TeachOrder,
  type Told,
} from "./orders";
import { PARTS, type Part, type Side } from "./rules";
import type { End } from "./runner";

// Rounds of teaching: when one is due, what each turn is given, and what its answer means. All of it follows from
// rules.json and the rows here. The teaching program (video/teach) looks at the same rules again.

const minute = 60_000;
/** A turn is begun only with this much of the night left, and takes at most the other. */
const TURN_NEEDS = 30 * minute;
const TURN_MOST = 110 * minute;
/** The program ends this long before its lease, so that the state it leaves still arrives. */
const LAST = 10 * minute;
/** The most a turn brings along: 5 GB take a home line about an hour. */
const BRING = 5_000_000_000;
/** The choosing games are brought whole with every turn, so there are few. */
const CHOOSE = 3;
/** Broken this often the same way, a round stops. */
const BREAKS = 3;
/** So often a round gives way in one night. Every try hands all of its files over again. */
const GIVES = 5;

/** Put in by the build (version.ts): the teaching program, empty while there is none, and the form of its lessons. */
declare const LAB_TEACH: { program: string; forms: Record<Part, number> };

export type Stored = {
  id: string;
  kind: string;
  name: string;
  bytes: number;
  sha256: string;
  /** A lesson's form, or the network of a second reading. */
  made_by: string | null;
};
/** A saved league film that may be used, with what was made of it. */
export type Film = Record<Part, Side> & {
  film: string;
  /** The league's number of its game. */
  game: string;
  played: string;
  read: boolean;
  /** No reading of it comes any more with this film program. */
  rests: boolean;
  /** The version of the record its reading was made with. */
  made: string | null;
  /** Whether its record tells its two teams apart. Null: its head could not be looked at yet. */
  sided: boolean | null;
  dressed?: { home: number[]; away: number[] };
  files: Stored[];
};

type RoundState =
  | "open"
  | "passed"
  | "live"
  | "failed"
  | "refused"
  /** The program found too little to learn from. */
  | "nothing"
  /** A release or an expired film ended it. */
  | "closed"
  /** A game was taken out. */
  | "withdrawn"
  /** Broken too often. */
  | "stopped";
type RoundRow = {
  name: string;
  part: Part;
  n: number;
  state: RoundState;
  began: number;
  ended: number | null;
  base: string;
  base_net: string;
  program: string;
  judge: string;
  package: string;
  teach: string;
  choose: string;
  /** The games of its exam, set aside as it began. Numbers alone. */
  aside: string | null;
  taught_on: string | null;
  onnx: string | null;
  onnx_bytes: number | null;
  onnx_at: number | null;
  net: string | null;
  net_bytes: number | null;
  net_at: number | null;
  form: string | null;
  form_bytes: number | null;
  form_at: number | null;
  exam: string | null;
  exam_night: string | null;
  wait: "reading" | "exam" | "night" | null;
  /** The choosing games the program found worth a second reading. */
  again: string | null;
  word: string | null;
  same: number;
  night: string | null;
  cuts: number;
  gave_way: number;
  done: number | null;
  whole: number | null;
  counted: string | null;
};
/** An exam that was opened: its games, and the night. */
type Use = { games: string[]; night: string };
type StateRow = { n: number; bytes: number; sha256: string };
type NetRow = {
  part: Part;
  onnx: string;
  onnx_bytes: number;
  net: string;
  net_bytes: number;
  taught: string;
  marked: number | null;
};
/** What a new round is made with. `aside` for numbers alone. */
type Due = {
  base: NetRow;
  teach: string[];
  choose: string[];
  aside: string[] | null;
};
/** An open try that is no first reading: a turn of a round, or a second reading with its candidate. */
export type TurnRow = {
  runner: string;
  kind: "turn" | "record";
  round: string;
  film_id: string | null;
  night: string;
  began: number;
  until: number;
};
export type Next =
  | { do: "turn"; round: string; until: number }
  | { do: "record"; round: string; film: string }
  /** Its reading is thrown away, and it is read anew. */
  | { do: "anew"; film: string };

const listOf = (json: string | null): string[] =>
  json ? JSON.parse(json) : [];
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((one) => b.includes(one));
export const weightsOf = (part: Part) =>
  manifest[rules.parts[part].weights as "numbers" | "puck-judge"];
const versionsOf = (part: Part) => Object.keys(weightsOf(part).versions);
const netKey = (sha: string) => `nets/${sha}`;

/**
 * The exam set whose turn it is, or null: `rules.next_set` of the program, which asks for its games by the same rule.
 * `stock` holds the exam games that can be read, the oldest first.
 */
export function nextSet(used: string[][], stock: string[]): string[] | null {
  const last = used.at(-1);
  if (
    last?.length === rules.set &&
    last.every((game) => stock.includes(game)) &&
    used.filter((set) => same(set, last)).length < rules.uses
  )
    return last;
  const free = stock.filter((game) => !used.flat().includes(game));
  return free.length >= rules.set ? free.slice(0, rules.set).sort() : null;
}

/** The bars by the words of the teaching program. */
const BARS: Record<
  string,
  Extract<Learned["exceptions"][number], { what: "failed" }>["bar"]
> = {
  "cuts answered +10": "answered",
  "sure time +2": "sure",
  "off the roster not higher": "offRoster",
  "hidden looks agree": "agree",
  "the open exam": "open",
};
const missed = ({ counted }: RoundRow) => {
  const { bars = {} } = JSON.parse(counted ?? "{}") as Partial<Said>;
  const [bar] = Object.entries(bars).find(([, met]) => !met) ?? [];
  return bar === undefined ? null : (BARS[bar] ?? null);
};

/** Everything a part needs of a game to teach from it, or null while something is missing. */
function wholeOf(part: Part, { read, files }: Film): Stored[] | null {
  const kept = files.filter(({ kind }) => kind === "kept");
  const need =
    part === "numbers"
      ? /^(head\.json|numbers\.json|crops\.jsonl|solver\.json|record\.tar|numbers-\d+\.tar)$/
      : /^(puck\.npz|periods\.json)$/;
  const has = kept.filter(({ name }) => need.test(name));
  const cuts = has.filter(({ name }) => /^numbers-\d/.test(name)).length;
  const others = has.length - cuts;
  const whole = part === "numbers" ? others === 5 && cuts > 0 : others === 2;
  return read && whole ? has : null;
}
const lessonName = (part: Part, game: string) => `${part}/lesson-${game}.tar`;
const lessonOf = (part: Part, { game, files }: Film) =>
  files.find(
    ({ kind, name, made_by }) =>
      kind === "lesson" &&
      name === lessonName(part, game) &&
      made_by === String(LAB_TEACH.forms[part]),
  );
/** The second reading with this candidate: both files, or null. */
function againOf({ files }: Film, onnx: string | null): Stored[] | null {
  const found = files.filter(
    ({ kind, made_by }) => kind === "record" && made_by === onnx,
  );
  return found.length === SECOND.length ? found : null;
}
/** What is kept of a second reading. */
const SECOND = ["record.tar", "solver.json"];
/** Choosing and examining go by the numbers that dressed. */
const isYardstick = (part: Part, film: Film) =>
  wholeOf(part, film) !== null && (part === "puck" || !!film.dressed);
const bytesOf = (files: { bytes: number }[]) =>
  files.reduce((sum, { bytes }) => sum + bytes, 0);

export class Rounds {
  constructor(
    private readonly sql: SqlStorage,
    private readonly shelf: () => Film[],
  ) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS rounds (
        name TEXT PRIMARY KEY,
        part TEXT NOT NULL CHECK (part IN ('numbers', 'puck')),
        n INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN
          ('open', 'passed', 'live', 'failed', 'refused', 'nothing', 'closed', 'withdrawn', 'stopped')),
        began INTEGER NOT NULL,
        ended INTEGER,
        base TEXT NOT NULL,
        base_net TEXT NOT NULL,
        program TEXT NOT NULL,
        judge TEXT NOT NULL,
        package TEXT NOT NULL,
        teach TEXT NOT NULL,
        choose TEXT NOT NULL,
        aside TEXT CHECK (aside IS NULL OR part = 'numbers'),
        taught_on TEXT,
        onnx TEXT,
        onnx_bytes INTEGER,
        onnx_at INTEGER,
        net TEXT,
        net_bytes INTEGER,
        net_at INTEGER,
        form TEXT,
        form_bytes INTEGER,
        form_at INTEGER,
        exam TEXT,
        exam_night TEXT,
        wait TEXT CHECK (wait IN ('reading', 'exam', 'night')),
        again TEXT,
        word TEXT,
        same INTEGER NOT NULL DEFAULT 0,
        night TEXT,
        cuts INTEGER NOT NULL DEFAULT 0,
        gave_way INTEGER NOT NULL DEFAULT 0,
        done INTEGER,
        whole INTEGER,
        counted TEXT,
        UNIQUE (part, n),
        CHECK ((exam IS NULL) = (exam_night IS NULL)),
        CHECK ((state = 'open') = (ended IS NULL))
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS rounds_open ON rounds (part) WHERE state = 'open';
      CREATE TABLE IF NOT EXISTS states (
        round TEXT NOT NULL,
        n INTEGER NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        stored_at INTEGER,
        PRIMARY KEY (round, n)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS nets (
        part TEXT NOT NULL,
        onnx TEXT NOT NULL,
        onnx_bytes INTEGER NOT NULL,
        net TEXT NOT NULL,
        net_bytes INTEGER NOT NULL,
        taught TEXT NOT NULL,
        marked INTEGER,
        at INTEGER NOT NULL,
        PRIMARY KEY (part, onnx)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sets (
        part TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        bytes INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS turns (
        runner TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('turn', 'record')),
        round TEXT NOT NULL,
        film_id TEXT CHECK ((film_id IS NULL) = (kind = 'turn')),
        night TEXT NOT NULL,
        began INTEGER NOT NULL,
        until INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS leaving (
        net INTEGER NOT NULL,
        key TEXT NOT NULL,
        PRIMARY KEY (net, key)
      ) STRICT;
    `);
  }

  private rows(part: Part): RoundRow[] {
    return this.sql
      .exec<RoundRow>(`SELECT * FROM rounds WHERE part = ? ORDER BY n`, part)
      .toArray();
  }
  private row(name: string): RoundRow {
    return this.sql
      .exec<RoundRow>(`SELECT * FROM rounds WHERE name = ?`, name)
      .one();
  }
  private set(name: string, values: Partial<RoundRow>) {
    const keys = Object.keys(values);
    this.sql.exec(
      `UPDATE rounds SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE name = ?`,
      ...Object.values(values),
      name,
    );
  }
  /** The files of these rows are deleted later, by `clear` of the store. */
  private leave(...spots: Spot[]) {
    for (const { net, key } of spots)
      this.sql.exec(
        `INSERT OR IGNORE INTO leaving (net, key) VALUES (?, ?)`,
        net ? 1 : 0,
        key,
      );
  }
  private leaveNets(...shas: (string | null)[]) {
    for (const sha of shas)
      if (sha)
        this.leave({ net: true, key: sha }, { net: true, key: netKey(sha) });
  }

  // What a turn starts from.

  /** The network that is online, or the newest before it that never saw a game taken out since. */
  private base(part: Part): NetRow | null {
    const nets = this.sql
      .exec<NetRow>(`SELECT * FROM nets WHERE part = ? ORDER BY at DESC`, part)
      .toArray();
    const live = nets.find(({ onnx }) => onnx === weightsOf(part).live);
    if (live?.marked === null) return live;
    const versions = versionsOf(part);
    return (
      (live &&
        nets.find(
          ({ onnx, marked }) => marked === null && versions.includes(onnx),
        )) ??
      null
    );
  }
  /** What the start of a round was taught on. */
  private taught({
    part,
    base,
  }: Pick<RoundRow, "part" | "base">): string | null {
    const [net] = this.sql
      .exec<{ taught: string }>(
        `SELECT taught FROM nets WHERE part = ? AND onnx = ?`,
        part,
        base,
      )
      .toArray();
    return net?.taught ?? null;
  }
  private open(part: Part) {
    return this.sql
      .exec<{ sha256: string; bytes: number }>(
        `SELECT sha256, bytes FROM sets WHERE part = ?`,
        part,
      )
      .toArray()[0];
  }
  /**
   * Lays down where the rounds of a part begin. Its files are in the bucket already. `used` are the exams that were
   * opened by hand: each counts like one of a round. Says which of them are new and which were there, or null while a
   * round is open.
   */
  begin(
    net: Omit<NetRow, "marked" | "taught"> & { taught: string[] },
    set: { sha256: string; bytes: number },
    used: Use[],
  ): { entered: Use[]; there: Use[] } | null {
    const { part, onnx } = net;
    if (this.rows(part).some(({ state }) => state === "open")) return null;
    const now = Date.now();
    // What it was taught once stays known, whoever enters it again.
    const before = listOf(this.taught({ part, base: onnx }));
    const taught = [...new Set([...before, ...net.taught])].sort();
    this.sql.exec(
      `INSERT INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (part, onnx) DO UPDATE SET net = excluded.net, net_bytes = excluded.net_bytes, taught = excluded.taught`,
      part,
      onnx,
      net.onnx_bytes,
      net.net,
      net.net_bytes,
      JSON.stringify(taught),
      now,
    );
    // A game of it may have been taken out before it was entered.
    this.sql.exec(
      `UPDATE nets SET marked = coalesce(marked, ?) WHERE part = ? AND onnx = ? AND EXISTS (
         SELECT 1 FROM json_each(taught) JOIN films ON films.game LIKE '%-' || value WHERE films.state = 'withdrawn')`,
      now,
      part,
      onnx,
    );
    this.sql.exec(
      `INSERT INTO sets (part, sha256, bytes) VALUES (?, ?, ?)
       ON CONFLICT (part) DO UPDATE SET sha256 = excluded.sha256, bytes = excluded.bytes`,
      part,
      set.sha256,
      set.bytes,
    );
    const entered: Use[] = [];
    const there: Use[] = [];
    for (const use of used) {
      const { night } = use;
      const games = [...new Set(use.games)].sort();
      const known = this.rows(part);
      const exam = JSON.stringify(games);
      const isThere = known.some(
        (row) => row.exam === exam && row.exam_night === night,
      );
      (isThere ? there : entered).push({ games, night });
      if (isThere) continue;
      const n = (known.at(-1)?.n ?? 0) + 1;
      this.sql.exec(
        `INSERT INTO rounds (name, part, n, state, began, ended, base, base_net, program, judge, package, teach, choose,
           onnx, exam, exam_night)
         VALUES (?1, ?2, ?3, 'closed', ?4, ?4, ?5, ?6, '', ?7, '', '[]', '[]', ?5, ?8, ?9)`,
        `${part}-${n}`,
        part,
        n,
        now,
        onnx,
        net.net,
        rules.judge,
        exam,
        night,
      );
    }
    return { entered, there };
  }

  private history(part: Part): History[] {
    const { marked } = this.sql
      .exec<{ marked: number | null }>(
        `SELECT max(marked) AS marked FROM nets WHERE part = ?`,
        part,
      )
      .one();
    return this.rows(part).map((row) => {
      const learned = ["passed", "live", "refused", "failed"].includes(
        row.state,
      );
      // Since the start went back to an older network, what the newer one was taught counts as never had.
      const had = learned && !(marked !== null && (row.ended ?? 0) <= marked);
      return {
        round: row.name,
        part,
        night: row.exam_night ?? new Date(row.began).toISOString().slice(0, 10),
        games: had ? listOf(row.taught_on ?? row.teach) : [],
        base: row.base_net,
        ...(row.exam && {
          exam: listOf(row.exam),
          candidate: row.onnx as string,
        }),
        // One that is online waits for no review.
        ...(row.state === "passed" && { passed: true }),
        ...(row.state === "refused" && { refused: true }),
      };
    });
  }
  /**
   * The exam games that can be read. A number reader shows nothing on a game whose teams were not told apart: a round is
   * begun only with games that have both sides, and keeps those it began with.
   */
  private stock(part: Part, films: Film[], round?: RoundRow) {
    const isAside = ({ game, sided }: Film) =>
      round ? listOf(round.aside).includes(game) : !!sided;
    const taught = listOf(this.base(part)?.taught ?? null);
    return films
      .filter(
        (film) =>
          film[part] === "exam" &&
          isYardstick(part, film) &&
          (part === "puck" || isAside(film)) &&
          !taught.includes(film.game),
      )
      .map(({ game, played }) => ({ game, played }))
      .sort(
        (a, b) =>
          a.played.localeCompare(b.played) || a.game.localeCompare(b.game),
      );
  }
  private used(part: Part) {
    return this.rows(part).flatMap(({ exam }) => (exam ? [listOf(exam)] : []));
  }
  private nextSet(part: Part, films: Film[], round?: RoundRow) {
    const stock = this.stock(part, films, round).map(({ game }) => game);
    return nextSet(this.used(part), stock);
  }
  /** So many games are missing for another exam set. */
  private lacking(part: Part, films: Film[], round?: RoundRow) {
    const used = this.used(part).flat();
    const free = this.stock(part, films, round).filter(
      ({ game }) => !used.includes(game),
    );
    return rules.set - free.length;
  }
  private examined(part: Part, night: string) {
    return this.rows(part).some(({ exam_night }) => exam_night === night);
  }

  // What comes next.

  /** What a release has changed: a candidate that is online now, and rounds that stand on what is gone. */
  released() {
    for (const part of PARTS)
      for (const row of this.rows(part)) {
        const passed = row.state === "passed";
        if (row.state !== "open" && !passed) continue;
        if (passed && row.onnx === weightsOf(part).live)
          this.set(row.name, { state: "live" });
        else if (
          this.base(part)?.onnx !== row.base ||
          (!passed && row.program !== LAB_TEACH.program)
        )
          this.finish(row, "closed");
      }
  }

  /** The next step of teaching, "no_time" when the night is too short for it, or null when nothing is to be done. */
  next(night: Night, now: number, pack: string): Next | "no_time" | null {
    const films = this.shelf();
    const left = night.until - now;
    const turn = (round: string): Next => ({
      do: "turn",
      round,
      until: Math.min(night.until, now + TURN_MOST),
    });
    let late = false;
    const open = this.sql
      .exec<RoundRow>(
        `SELECT * FROM rounds WHERE state = 'open' ORDER BY began, part`,
      )
      .toArray();
    const goOn = (row: RoundRow) => {
      const step = this.step(row, films, night);
      if (!step) return null;
      if (left >= (step === "turn" ? TURN_NEEDS : READING_NEEDS))
        return step === "turn" ? turn(row.name) : step;
      late = true;
      return null;
    };
    for (const row of open) {
      const next = goOn(row);
      if (next) return next;
    }
    for (const part of PARTS) {
      const due = this.due(part, films);
      if (!due || "needed" in due) continue;
      if (left < TURN_NEEDS) late = true;
      else {
        const next = goOn(this.row(this.begun(part, due, now, pack)));
        if (next) return next;
      }
    }
    return late ? "no_time" : null;
  }

  private step(row: RoundRow, films: Film[], night: Night) {
    const { part } = row;
    const rests = row.cuts >= CUTS || row.gave_way >= GIVES;
    if (row.night === night.day && rests) return null;
    const of = (game: string) => films.find((film) => film.game === game);
    const wanted =
      row.wait === "reading"
        ? listOf(row.again)
        : row.wait === "exam"
          ? listOf(row.exam)
          : [];
    const games = [row.teach, row.choose, row.aside, row.exam].flatMap(listOf);
    const set =
      part === "numbers"
        ? listOf(row.exam ?? row.aside).flatMap((game) => of(game) ?? [])
        : [];
    // Read anew, a game may have lost its sides and shows nothing: no exam is held with it. One that was written down
    // stays spent. Before that, a game that cannot be read any more ends the round as well.
    const isLost = ({ read, rests, sided }: Film) =>
      read ? sided === false : rests && !row.exam;
    // A film that expired is gone from a round that was made with it.
    if (!games.every(of) || set.some(isLost)) {
      this.finish(row, "closed");
      return null;
    }
    if (set.some(({ read, sided }) => read && sided === null)) return null;
    if (!row.exam) {
      // They are read with the version of today before their use is spent.
      if (set.some(({ read }) => !read)) return null;
      const old = set.find(({ made }) => made !== record.made);
      if (old) return { do: "anew", film: old.film } as const;
    }
    if (row.wait === "night")
      return this.examined(part, night.day) || !this.nextSet(part, films, row)
        ? null
        : "turn";
    for (const film of wanted.flatMap((game) => of(game) ?? [])) {
      if (!film.read) {
        // It is read anew before anything else, unless it rests.
        if (film.rests) this.stop(row, "reading");
        return null;
      }
      if (part !== "numbers" || againOf(film, row.onnx)) continue;
      // Old and new are compared on readings of one version.
      return film.made === record.made
        ? ({ do: "record", round: row.name, film: film.film } as const)
        : ({ do: "anew", film: film.film } as const);
    }
    return "turn";
  }

  /** The games of the round that is due, how many games with both sides it still needs, or null. */
  private due(part: Part, films: Film[]): Due | { needed: number } | null {
    const base = this.base(part);
    const rows = this.rows(part);
    if (!LAB_TEACH.program || !base || !this.open(part)) return null;
    if (rows.some(({ state }) => state === "open" || state === "passed"))
      return null;
    // Nothing begins, and no exam set is left behind, on what is not known yet.
    if (
      part === "numbers" &&
      films.some(({ numbers, sided }) => numbers !== "teach" && sided === null)
    )
      return null;
    const taught = listOf(base.taught);
    const had = [
      ...taught,
      ...this.history(part).flatMap(({ games }) => games),
    ];
    const isNew = ({ game }: Film) => !had.includes(game);
    const byDay = (a: Film, b: Film) => a.played.localeCompare(b.played);
    const choose = films
      .filter(
        (film) =>
          film[part] === "choose" &&
          isYardstick(part, film) &&
          (part === "puck" || film.sided) &&
          !taught.includes(film.game),
      )
      .sort(byDay)
      .slice(-CHOOSE);
    let room =
      BRING - bytesOf(choose.flatMap((film) => wholeOf(part, film) ?? []));
    const teach = films
      .filter((film) => film[part] === "teach")
      // What does not find room belongs to the next round, so the new ones come first.
      .sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || byDay(a, b))
      .filter((film) => {
        const lesson = lessonOf(part, film);
        const files = lesson ? [lesson] : wholeOf(part, film);
        if (!files || bytesOf(files) > room) return false;
        room -= bytesOf(files);
        return true;
      });
    if (part === "puck" && !choose.length) return null;
    if (teach.filter(isNew).length < rules.new) return null;
    // A round that stopped or found nothing is not tried again with the same.
    const last = rows.findLast(({ state }) => state !== "closed");
    if (last?.program === LAB_TEACH.program && last.base === base.onnx) {
      const known = [...listOf(last.teach), ...listOf(last.choose)];
      if (last.state === "stopped") return null;
      if (
        last.state === "nothing" &&
        [...teach, ...choose].every(({ game }) => known.includes(game))
      )
        return null;
    }
    const aside = part === "numbers" ? this.nextSet(part, films) : null;
    if (part === "numbers" && !(aside && choose.length))
      return {
        needed:
          (aside ? 0 : this.lacking(part, films)) + (choose.length ? 0 : 1),
      };
    const numbers = (list: Film[]) => list.map(({ game }) => game).sort();
    return { base, teach: numbers(teach), choose: numbers(choose), aside };
  }

  private begun(
    part: Part,
    { base, teach, choose, aside }: Due,
    now: number,
    pack: string,
  ): string {
    const n = (this.rows(part).at(-1)?.n ?? 0) + 1;
    const name = `${part}-${n}`;
    this.sql.exec(
      `INSERT INTO rounds (name, part, n, state, began, base, base_net, program, judge, package, teach, choose, aside)
       VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      name,
      part,
      n,
      now,
      base.onnx,
      base.net,
      LAB_TEACH.program,
      rules.judge,
      pack,
      JSON.stringify(teach),
      JSON.stringify(choose),
      aside && JSON.stringify(aside),
    );
    return name;
  }

  /** A film whose lesson the program cannot read any more, and whose cuts are gone. One at a time, when nothing else is to do. */
  stale(): string | null {
    if (!LAB_TEACH.program || !this.base("numbers")) return null;
    const film = this.shelf().find(
      (one) =>
        one.numbers === "teach" &&
        one.read &&
        one.files.some(
          ({ name }) => name === lessonName("numbers", one.game),
        ) &&
        !lessonOf("numbers", one) &&
        !wholeOf("numbers", one),
    );
    return film?.film ?? null;
  }

  // One turn.

  begunTurn(turn: TurnRow) {
    this.sql.exec(
      `INSERT INTO turns (runner, kind, round, film_id, night, began, until) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      turn.runner,
      turn.kind,
      turn.round,
      turn.film_id,
      turn.night,
      turn.began,
      turn.until,
    );
  }
  turn(runner?: string): TurnRow | undefined {
    return this.sql
      .exec<TurnRow>(
        `SELECT * FROM turns WHERE ?1 IS NULL OR runner = ?1`,
        runner ?? null,
      )
      .toArray()[0];
  }
  /** Whether what the try makes is still wanted. */
  wants({ round }: TurnRow): boolean {
    return this.row(round).state === "open";
  }
  /** The open try, if its round has ended without it. */
  unwanted(): TurnRow | undefined {
    const turn = this.turn();
    return turn && !this.wants(turn) ? turn : undefined;
  }
  /** The network a second reading is made with. */
  candidate(round: string): { sha256: string; bytes: number } | null {
    const { state, onnx, onnx_bytes, onnx_at } = this.row(round);
    return state === "open" && onnx && onnx_bytes && onnx_at
      ? { sha256: onnx, bytes: onnx_bytes }
      : null;
  }

  /** What the teaching program is told and given, and the films that were opened for it. Null when something is gone. */
  order(
    turn: TurnRow,
  ): { order: TeachOrder; gifts: Gift[]; films: string[] } | null {
    const row = this.row(turn.round);
    const { part } = row;
    const base = this.base(part);
    const open = this.open(part);
    if (row.state !== "open" || base?.onnx !== row.base || !open) return null;
    const shelf = this.shelf();
    const gifts: Gift[] = [];
    const films: string[] = [];
    const give = (
      spot: Spot,
      name: string,
      { bytes, sha256 }: { bytes: number; sha256: string },
    ): Given => {
      const given = { file: gifts.length, name, bytes, sha256 };
      gifts.push({ ...spot, given });
      return given;
    };
    const lessons: Given[] = [];
    let gone = false;
    const game = (number: string, side: Side): Game => {
      const film = shelf.find((one) => one.game === number);
      const given = (files: Stored[]) =>
        files.map((file) =>
          give({ key: `${film?.film}/${file.id}` }, file.name, file),
        );
      const lesson = film && side !== "exam" && lessonOf(part, film);
      if (lesson)
        lessons.push(
          give(
            { key: `${film.film}/${lesson.id}` },
            `lesson-${number}.tar`,
            lesson,
          ),
        );
      const files =
        film && !(lesson && side === "teach") && wholeOf(part, film);
      if (!film || !(files || lesson)) gone = true;
      else films.push(film.film);
      const again = film && side !== "teach" && againOf(film, row.onnx);
      return {
        game: number,
        played: film?.played ?? "",
        side,
        from: "league",
        answers: "own",
        files: files ? given(files) : [],
        ...(again && row.onnx && { again: given(again), again_with: row.onnx }),
        ...(film?.dressed && { dressed: film.dressed }),
      };
    };
    const [state] = this.sql
      .exec<StateRow>(
        `SELECT n, bytes, sha256 FROM states WHERE round = ? AND stored_at IS NOT NULL ORDER BY n DESC LIMIT 1`,
        row.name,
      )
      .toArray();
    const order: TeachOrder = {
      v: 1,
      round: row.name,
      part,
      do: "round",
      night: turn.night,
      until: new Date(turn.until - LAST).toISOString(),
      chip: true,
      base: {
        net: give({ net: true, key: netKey(base.net) }, `${part}.safetensors`, {
          bytes: base.net_bytes,
          sha256: base.net,
        }),
        onnx: give({ net: true, key: base.onnx }, `${part}.onnx`, {
          bytes: base.onnx_bytes,
          sha256: base.onnx,
        }),
        taught: listOf(base.taught),
      },
      open: give(
        { net: true, key: `sets/${part}/${open.sha256}` },
        "open.tar",
        open,
      ),
      games: [
        ...listOf(row.teach).map((one) => game(one, "teach")),
        ...listOf(row.choose).map((one) => game(one, "choose")),
      ],
      // The use stands in the history before a game of it is handed out: both come from this row.
      ...(row.exam &&
        row.onnx && {
          exam: {
            candidate: row.onnx,
            games: listOf(row.exam).map((one) => game(one, "exam")),
          },
        }),
      history: this.history(part),
      stock: this.stock(part, shelf, row),
      lessons,
      ...(state && {
        state: give(
          { key: `rounds/${row.name}/state-${state.n}` },
          `state-${state.n}`,
          state,
        ),
      }),
    };
    return gone ? null : { order, gifts, films };
  }

  /** Where a file of a turn goes. "skip": it is not kept. "wrong": it was not to be made. */
  keep(turn: TurnRow, made: Made): Place | "skip" | "wrong" | null {
    if (!this.wants(turn)) return null;
    const row = this.row(turn.round);
    if (turn.kind === "record") {
      if (!SECOND.includes(made.name)) return "skip";
      return this.keepFile(turn.film_id ?? "", "record", row.onnx, made);
    }
    if (made.name === "package.json") return "skip";
    const [, state] = /^state-(\d{1,6})$/.exec(made.name) ?? [];
    if (state) return this.keepState(row.name, Number(state), made);
    const [, game] = /^lesson-(\d{1,12})\.tar$/.exec(made.name) ?? [];
    if (game) {
      const film = this.shelf().find((one) => one.game === game);
      const known = [...listOf(row.teach), ...listOf(row.choose)];
      if (!known.includes(game)) return "wrong";
      // It expired meanwhile.
      if (!film) return "skip";
      const form = String(LAB_TEACH.forms[row.part]);
      const name = lessonName(row.part, game);
      return this.keepFile(film.film, "lesson", form, { ...made, name });
    }
    const [, ending] =
      /^[a-z-]{1,40}\.(onnx|safetensors)$/.exec(made.name) ?? [];
    if (!ending) return "wrong";
    const kind = ending === "onnx" ? "onnx" : "net";
    // An exam decides one network and no other.
    if (kind === "onnx" && row.exam && row.onnx !== made.sha256) return "wrong";
    const known = row[kind] === made.sha256;
    if (!known) this.leaveNets(row[kind]);
    this.set(row.name, {
      [kind]: made.sha256,
      [`${kind}_bytes`]: made.bytes,
      ...(!known && { [`${kind}_at`]: null }),
    });
    return {
      net: true,
      key: kind === "onnx" ? made.sha256 : netKey(made.sha256),
      stored: known && row[`${kind}_at`] !== null,
    };
  }
  private keepState(round: string, n: number, { bytes, sha256 }: Made): Place {
    const { stored_at } = this.sql
      .exec<{ stored_at: number | null }>(
        `INSERT INTO states (round, n, bytes, sha256) VALUES (?, ?, ?, ?)
         ON CONFLICT (round, n) DO UPDATE SET bytes = excluded.bytes, sha256 = excluded.sha256,
           stored_at = CASE WHEN sha256 = excluded.sha256 THEN stored_at END
         RETURNING stored_at`,
        round,
        n,
        bytes,
        sha256,
      )
      .one();
    return { key: `rounds/${round}/state-${n}`, stored: stored_at !== null };
  }
  /** Lists a file made from a film. Another one of its name makes way for it. */
  keepFile(
    film: string,
    kind: "kept" | "lesson" | "record",
    by: string | null,
    { name, bytes, sha256 }: Made,
  ): Place {
    const [known] = this.sql
      .exec<{ id: string; stored_at: number | null }>(
        `SELECT id, stored_at FROM files WHERE film_id = ? AND kind = ? AND name = ? AND sha256 = ? AND made_by IS ?`,
        film,
        kind,
        name,
        sha256,
        by,
      )
      .toArray();
    if (known)
      return { key: `${film}/${known.id}`, stored: known.stored_at !== null };
    this.letGo(`film_id = ? AND kind = ? AND name = ?`, film, kind, name);
    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO files (id, film_id, kind, place, bytes, sha256, name, made_by) VALUES (?, ?, ?, 'bucket', ?, ?, ?, ?)`,
      id,
      film,
      kind,
      bytes,
      sha256,
      name,
      by,
    );
    return { key: `${film}/${id}`, stored: false };
  }
  /** These files made from films are listed no more, and deleted later. */
  letGo(which: string, ...values: (string | null)[]) {
    const gone = this.sql
      .exec<{ key: string }>(
        `DELETE FROM files WHERE kind IN ('kept', 'lesson', 'record') AND ${which} RETURNING film_id || '/' || id AS key`,
        ...values,
      )
      .toArray();
    this.leave(...gone);
  }

  /** The bucket has the file and has checked its hash. */
  kept(turn: TurnRow, { net, key }: Spot): boolean {
    if (!this.wants(turn)) return false;
    const now = Date.now();
    if (net) {
      const kind = key.startsWith("nets/") ? "net" : "onnx";
      const found = this.sql.exec(
        `UPDATE rounds SET ${kind}_at = coalesce(${kind}_at, ?) WHERE name = ? AND ${kind} = ? RETURNING name`,
        now,
        turn.round,
        key.replace("nets/", ""),
      );
      return found.toArray().length > 0;
    }
    const [, n] = /^rounds\/.*\/state-(\d+)$/.exec(key) ?? [];
    if (n) {
      const found = this.sql
        .exec(
          `UPDATE states SET stored_at = coalesce(stored_at, ?) WHERE round = ? AND n = ? RETURNING n`,
          now,
          turn.round,
          Number(n),
        )
        .toArray();
      this.leaveStates(
        `round = ?1 AND n NOT IN (SELECT n FROM states WHERE round = ?1 AND stored_at IS NOT NULL ORDER BY n DESC LIMIT 2)`,
        turn.round,
      );
      return found.length > 0;
    }
    const [film = "", id = ""] = key.split("/");
    const [file] = this.sql
      .exec<{ kind: string; name: string }>(
        `UPDATE files SET stored_at = coalesce(stored_at, ?) WHERE id = ? AND film_id = ? RETURNING kind, name`,
        now,
        id,
        film,
      )
      .toArray();
    // A lesson is all a teaching game is needed for. Its cuts are eight times as large.
    if (file?.kind === "lesson" && file.name.startsWith("numbers/"))
      this.letGo(
        `film_id = ? AND name GLOB 'numbers-[0-9]*.tar'
           AND film_id IN (SELECT film_id FROM sides WHERE numbers = 'teach')`,
        film,
      );
    return !!file;
  }
  private leaveStates(which: string, round: string) {
    const gone = this.sql
      .exec<{ key: string }>(
        `DELETE FROM states WHERE ${which} RETURNING 'rounds/' || round || '/state-' || n AS key`,
        round,
      )
      .toArray();
    this.leave(...gone);
  }

  /** Whether a row still names what lies there. */
  isKept({ net, key }: Spot): boolean {
    const [film = "", id = ""] = key.split("/");
    if (!net)
      return (
        this.sql
          .exec(
            `SELECT 1 FROM files WHERE film_id = ?1 AND id = ?2
             UNION SELECT 1 FROM states WHERE 'rounds/' || round || '/state-' || n = ?3`,
            film,
            id,
            key,
          )
          .toArray().length > 0
      );
    const listed = Object.values(manifest).some(({ versions }) =>
      Object.entries(
        versions as Record<string, { chip?: { sha256: string } }>,
      ).some(([sha, { chip }]) => sha === key || chip?.sha256 === key),
    );
    return (
      listed ||
      this.sql
        .exec(
          `SELECT 1 FROM nets WHERE onnx = ?1 OR 'nets/' || net = ?1
           UNION SELECT 1 FROM rounds WHERE state IN ('open', 'passed', 'live')
             AND (onnx = ?1 OR form = ?1 OR 'nets/' || net = ?1)`,
          key,
        )
        .toArray().length > 0
    );
  }
  leaving(): Spot[] {
    return this.sql
      .exec<{ net: number; key: string }>(`SELECT net, key FROM leaving`)
      .toArray()
      .map(({ net, key }) => ({ ...(net && { net: true as const }), key }));
  }
  left({ net, key }: Spot) {
    this.sql.exec(
      `DELETE FROM leaving WHERE net = ? AND key = ?`,
      net ? 1 : 0,
      key,
    );
  }

  // How a turn ends.

  /** The try is over: its row goes, and the round takes its next step or ends. Returns the round as it is then. */
  over(turn: TurnRow, end: End, told?: Told): RoundRow {
    this.sql.exec(`DELETE FROM turns WHERE runner = ?`, turn.runner);
    // What was begun and did not arrive is made again.
    this.letGo(`kind <> 'kept' AND stored_at IS NULL`);
    this.leaveStates(`round = ? AND stored_at IS NULL`, turn.round);
    const row = this.row(turn.round);
    if (row.state !== "open") return row;
    const { cuts, gave_way } =
      row.night === turn.night ? row : { cuts: 0, gave_way: 0 };
    const gaveWay = end.end === "cut" && ["busy", "night"].includes(end.why);
    // What silences the machine is asked again every night, so its nights count.
    const silent = end.end === "cut" && end.why === "silent" && !cuts;
    this.set(row.name, {
      night: turn.night,
      cuts: end.end === "cut" && !gaveWay && !silent ? cuts + 1 : cuts,
      gave_way: gaveWay ? gave_way + 1 : gave_way,
      ...(told && { done: told.done, whole: told.of }),
    });
    if (end.end === "failed" || silent) this.trouble(row, end.why);
    else if (turn.kind === "record") this.second(row, turn, end);
    else if (end.end === "done") this.settle(row, turn, end.said ?? null);
    return this.row(row.name);
  }
  private second(row: RoundRow, turn: TurnRow, end: End) {
    const film = this.shelf().find((one) => one.film === turn.film_id);
    if (film && againOf(film, row.onnx)) return this.on(row, row.wait);
    this.letGo(`kind = 'record' AND film_id = ?`, turn.film_id);
    if (end.end === "done") this.trouble(row, "files");
  }

  private settle(row: RoundRow, turn: TurnRow, said: Said | null) {
    if (!said) return this.trouble(row, "answer");
    const { part } = row;
    const { before, after, bars, taught_on } = said;
    const counted = JSON.stringify({ before, after, bars });
    const given = listOf(row.teach);
    // Only games that were given can have taught.
    if (taught_on?.some((game) => !given.includes(game)))
      return this.trouble(row, "answer");
    const learned = taught_on && { taught_on: JSON.stringify(taught_on) };
    const isLaid = (sha?: string) =>
      sha !== undefined && sha === row.onnx && row.onnx_at !== null;
    switch (said.state) {
      case "nothing":
        return this.finish(row, "nothing");
      case "goes on": {
        const { newer } = this.sql
          .exec<{ newer: number }>(
            `SELECT count(*) AS newer FROM states WHERE round = ? AND stored_at >= ?`,
            row.name,
            turn.began,
          )
          .one();
        return newer ? this.on(row, null) : this.trouble(row, "still");
      }
      case "waits":
        return this.on(row, "night");
      case "wants reading": {
        const { games = [], candidate } = said.wants ?? {};
        const choose = listOf(row.choose);
        const fits =
          row.wait !== "reading" &&
          part === "numbers" &&
          isLaid(candidate) &&
          games.length &&
          games.every((game) => choose.includes(game));
        if (!fits) return this.trouble(row, "wants");
        // The program leaves out those with too little in them.
        this.set(row.name, { again: JSON.stringify(games) });
        return this.on(row, "reading");
      }
      case "wants exam": {
        const { games = [], candidate } = said.wants ?? {};
        const fits =
          !row.exam &&
          candidate &&
          (part === "puck" || isLaid(candidate)) &&
          !this.examined(part, turn.night) &&
          same(games, this.nextSet(part, this.shelf(), row) ?? []);
        if (!fits) return this.trouble(row, "wants");
        const isOld = ({ game, made }: Film) =>
          games.includes(game) && made !== record.made;
        // A release came during the turn: they are read anew first, and nothing is spent.
        if (part === "numbers" && this.shelf().some(isOld))
          return this.on(row, null);
        // Written before a game of the exam is handed out. From here on it is spent.
        this.set(row.name, {
          onnx: candidate,
          exam: JSON.stringify([...games].sort()),
          exam_night: turn.night,
        });
        return this.on(row, "exam");
      }
      case "passed": {
        const met = Object.values(bars ?? {});
        const { onnx, onnx_bytes, onnx_at, net, net_bytes, net_at } = row;
        const isWhole =
          onnx && onnx_bytes && onnx_at && net && net_bytes && net_at;
        if (
          !row.exam ||
          !isWhole ||
          !taught_on?.length ||
          !met.length ||
          !met.every(Boolean)
        )
          return this.trouble(row, "package");
        const base = listOf(this.base(part)?.taught ?? null);
        this.sql.exec(
          `INSERT OR IGNORE INTO nets (part, onnx, onnx_bytes, net, net_bytes, taught, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          part,
          onnx,
          onnx_bytes,
          net,
          net_bytes,
          JSON.stringify([...new Set([...base, ...taught_on])].sort()),
          Date.now(),
        );
        this.set(row.name, { ...learned, counted });
        return this.finish(row, "passed");
      }
      case "failed":
        this.set(row.name, { ...learned, counted });
        return this.finish(row, "failed");
      default:
        return this.trouble(row, said.state);
    }
  }
  /** It went on: what broke before counts no more. */
  private on({ name }: RoundRow, wait: RoundRow["wait"]) {
    this.set(name, { wait, word: null, same: 0 });
  }
  private trouble(row: RoundRow, word: string) {
    const times = row.word === word ? row.same + 1 : 1;
    this.set(row.name, { word, same: times });
    // Whatever broke, a night has two tries for it.
    this.sql.exec(`UPDATE rounds SET cuts = cuts + 1 WHERE name = ?`, row.name);
    if (times >= BREAKS) this.stop(row, word);
  }
  private stop(row: RoundRow, word: string) {
    this.set(row.name, { word });
    this.finish(row, "stopped");
  }
  private finish(row: RoundRow, state: RoundState) {
    this.set(row.name, { state, ended: row.ended ?? Date.now() });
    this.leaveStates(`round = ?`, row.name);
    if (state === "passed") return;
    if (row.onnx && !versionsOf(row.part).includes(row.onnx))
      this.sql.exec(
        `DELETE FROM nets WHERE part = ? AND onnx = ?`,
        row.part,
        row.onnx,
      );
    this.leaveNets(row.onnx, row.net, row.form);
  }

  /** A game is taken out: in the same transaction as its film, nothing goes on that was made with it. */
  takeOut(game: string) {
    for (const part of PARTS) {
      for (const row of this.rows(part))
        if (
          (row.state === "open" || row.state === "passed") &&
          [row.teach, row.choose, row.aside, row.exam, this.taught(row)].some(
            (list) => listOf(list).includes(game),
          )
        )
          this.finish(row, "withdrawn");
      // What is online stays, and the next round starts from one that never saw the game.
      this.sql.exec(
        `UPDATE nets SET marked = coalesce(marked, ?)
         WHERE part = ? AND EXISTS (SELECT 1 FROM json_each(taught) WHERE value = ?)`,
        Date.now(),
        part,
        game,
      );
    }
  }

  // What others may know of it.

  teaching(night: string): NonNullable<Learned["night"]>["teaching"] {
    return this.sql
      .exec<{ part: Part; done: number; of: number }>(
        `SELECT part, done, whole AS of FROM rounds
         WHERE night = ? AND done IS NOT NULL ORDER BY part, n`,
        night,
      )
      .toArray();
  }
  exceptions(): Learned["exceptions"] {
    const films = this.shelf();
    return PARTS.flatMap((part): Learned["exceptions"] => {
      const rows = this.rows(part).filter(
        ({ state }) => !["nothing", "closed", "withdrawn"].includes(state),
      );
      const last = rows.at(-1);
      // Its network was never entered, or none is left that never saw a game taken out.
      if (LAB_TEACH.program && !this.base(part))
        return [{ what: "failed", part, bar: null }];
      const due = this.due(part, films);
      const lacks =
        due && "needed" in due
          ? [{ what: "games" as const, needed: due.needed }]
          : [];
      switch (last?.state) {
        case "failed":
          return [{ what: "failed", part, bar: missed(last) }, ...lacks];
        case "stopped":
          return [{ what: "failed", part, bar: null }];
        case "passed":
          return [{ what: "review", part }];
        case "open": {
          if (last.wait !== "night" || this.nextSet(part, films, last))
            return [];
          return [{ what: "games", needed: this.lacking(part, films, last) }];
        }
      }
      return lacks;
    });
  }
  /** What a line in the log says of a round that ended. */
  static outcome(row: RoundRow) {
    if (row.state === "open") return null;
    const { part, state, word } = row;
    if (state === "passed") return { part, passed: true, failed_bar: null };
    const failed_bar = state === "failed" ? missed(row) : (word ?? state);
    return { part, passed: false, failed_bar };
  }

  /** The oldest candidate that waits for its review: numbers alone, and no game. */
  waiting() {
    this.released();
    const [row] = this.sql
      .exec<RoundRow>(
        `SELECT * FROM rounds WHERE state = 'passed' ORDER BY ended LIMIT 1`,
      )
      .toArray();
    if (!row) return null;
    return {
      part: rules.parts[row.part].weights,
      base: row.base,
      // Not the same after a game was taken out: then the round began from an older one.
      live: weightsOf(row.part).live,
      sha256: row.onnx,
      bytes: row.onnx_bytes,
      judge: row.judge,
      package: row.package,
      games: listOf(row.taught_on).length,
      ...(JSON.parse(row.counted ?? "{}") as object),
      form: row.form_at ? { sha256: row.form, bytes: row.form_bytes } : null,
    };
  }
  private passed(onnx: string): RoundRow | undefined {
    // The release that took it may be the one that asks.
    this.released();
    return this.sql
      .exec<RoundRow>(
        `SELECT * FROM rounds WHERE state = 'passed' AND onnx = ?`,
        onnx,
      )
      .toArray()[0];
  }
  isWaiting(onnx: string): boolean {
    return !!this.passed(onnx);
  }
  /** Lists the form for the chip before its first byte. One that is there stays: "other". */
  form(onnx: string, sha256: string, bytes: number) {
    const row = this.passed(onnx);
    if (!row) return "gone";
    if (row.form_at) return row.form === sha256 ? "stored" : "other";
    if (row.form !== sha256) this.leaveNets(row.form);
    this.set(row.name, { form: sha256, form_bytes: bytes });
    return "lay";
  }
  formLaid(onnx: string, sha256: string): boolean {
    const row = this.passed(onnx);
    if (row?.form !== sha256) return false;
    this.set(row.name, { form_at: row.form_at ?? Date.now() });
    return true;
  }
  /** Whether this candidate is refused, now or before. */
  refuse(onnx: string): boolean {
    const row = this.passed(onnx);
    if (row) this.finish(row, "refused");
    return (
      this.sql
        .exec(`SELECT 1 FROM rounds WHERE state = 'refused' AND onnx = ?`, onnx)
        .toArray().length > 0
    );
  }
}
