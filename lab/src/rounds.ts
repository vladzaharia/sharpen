import {
  type Answer,
  maxForm,
  type Net,
  type Word,
} from "../../src/team/coaching/places/networks";
import record from "../../video/record-versions.json";
import rules from "../../video/teach/rules.json";
import manifest from "../../video/weights.json";
import type { Learned } from "./lab";
import {
  floorOf,
  isEnough,
  Live,
  type Missing,
  missingOf,
  partOf,
  weightsOf,
} from "./networks";
import {
  type Beside,
  CUTS,
  type Game,
  type Gift,
  type Given,
  type History,
  type Made,
  type Night,
  type Place,
  READING_NEEDS,
  type Role,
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
/** Broken this often in a row, whatever it was, a round stops. */
const BREAKS = 3;
/** So often a round gives way in one night. Every try hands all of its files over again. */
const GIVES = 5;
/** After so many nights without a form, or without a step of a trial, the page says so, and after so many the round ends. */
const LATE = 3;
const NIGHTS = 14;
/** The fewest games that say yes to a network. */
const LEAST = Math.min(...Object.keys(rules.beside.early).map(Number));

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
  /** The number reader that made it, by its hash. */
  readBy: string | null;
  /** Whether its record tells its two teams apart. Null: its head could not be looked at yet. */
  sided: boolean | null;
  savedAt: number;
  /** Whether the app saved it for this alone. The film of a team is no part of a trial. */
  own: boolean;
  /** The networks its reading was ordered with, and by its head what became of each. Null as with `sided`. */
  with: Record<Part, Net>;
  nets: HeadNets | null;
  /** So long its reading took. Null for one from before that was kept. */
  minutes: number | null;
  dressed?: { home: number[]; away: number[] };
  files: Stored[];
};

type RoundState =
  | "open"
  | "passed"
  /** New league games are read with it and the live one. */
  | "trial"
  /** It is live, and the one before it is still read beside it. */
  | "watch"
  | "live"
  /** It was live, and the one before it took its place again. */
  | "back"
  | "failed"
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
  /** The network's form for Apple's chip. */
  form: string | null;
  form_bytes: number | null;
  form_at: number | null;
  /** The last night in which a form was ordered, and how many there were. */
  form_night: string | null;
  form_nights: number;
  /** The last night in which its trial began a step, and how many there were in a row that brought none to its end. */
  still_night: string | null;
  still: number;
  /** When its trial said yes. */
  yes_at: number | null;
  /** What the app counted of its network on the open test set, in percent, and over so many cuts. */
  share: number | null;
  count_cuts: number | null;
  /** The switch that made it live. From then on its files stay. */
  live_at: number | null;
  /** The released network when it began. */
  floor: string | null;
};
/** Why a network that was live went back: a bar of its part. */
export type Why = Exclude<
  Extract<Learned["exceptions"][number], { what: "back" }>["bar"],
  null
>;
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
/**
 * An open try that is no first reading: a turn of a round, its network's form, a second reading with its candidate, or
 * a reading of its trial and the comparison after it.
 */
export type TurnRow = {
  runner: string;
  kind: "turn" | "form" | "record" | "beside" | "compare";
  round: string;
  film_id: string | null;
  /** Whose reading of a trial it is. */
  role: Role | null;
  /** The networks of a reading, as they were when it was ordered. */
  nets: string | null;
  /** The films that were counted before this one, as its comparison is told of them. */
  earlier: string | null;
  night: string;
  began: number;
  until: number;
};
/** What a head says of each network: the hash that ran, `failed`, or `nothing` where it had nothing to do. */
export type HeadNets = Partial<Record<string, string>>;
/** The head of a reading for a trial, and whether the bucket still has the network it was made for. */
export type Looked = { nets: HeadNets; lies: boolean };
export type Next =
  | { do: "turn" | "form"; round: string; until: number }
  | {
      do: "compare";
      round: string;
      film: string;
      earlier: string[];
      until: number;
    }
  /** A reading of a trial, by the network of this role. */
  | {
      do: "beside";
      round: string;
      film: string;
      role: Role;
      nets: Record<Part, Net>;
    }
  | {
      do: "record";
      round: string;
      film: string;
      nets: Record<Part, Net>;
    }
  /** Its reading is thrown away, and it is read anew, with this number reader or the live one. */
  | { do: "anew"; film: string; net: Net | null };
/** One of the readings of a game that are compared. */
type Reading = {
  role: Role;
  net: string;
  made: string | null;
  minutes: number | null;
  files: Stored[];
};
type BesideRow = {
  round: string;
  film: string;
  role: Role;
  net: string;
  made: string;
  minutes: number | null;
  counts: string | null;
};

const listOf = (json: string | null): string[] =>
  json ? JSON.parse(json) : [];
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((one) => b.includes(one));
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

/** So many games of one side are missing for a round. */
type Lack = { side: Side | "trial"; needed: number };
/** So long must games be missing before the page says so, but for exam games. */
const SHORT = 14 * 24 * 60 * 60_000;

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
  // Of a trial.
  "off the roster": "offRoster",
  "agree where sure": "agree",
  open: "open",
};
/** The puck's bars that a trial and a watch count. */
const PUCK_BARS = [
  "seen",
  "tooFast",
  "twoPlaces",
  "outside",
  "hidden",
] as const;
const missed = ({ counted, word }: RoundRow) => {
  const { bars = {} } = JSON.parse(counted ?? "{}") as Partial<Said>;
  const [bar] = Object.entries(bars).find(([, met]) => met === false) ?? [];
  // A trial also names them against the floor, and by far.
  const own = (bar ?? word ?? "").replace(/^floor | by far$/g, "");
  return BARS[own] ?? null;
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
/** What a trial compares of the live network's reading, and of each other one. */
const NUMBERS = ["head.json", "numbers.json", "record.tar", "solver.json"];
const COMPARED: Record<Part, { old: string[]; other: string[] }> = {
  numbers: { old: NUMBERS, other: NUMBERS },
  puck: {
    old: ["head.json", "puck.npz", "periods.json"],
    other: ["head.json"],
  },
};
const netsOf = ({ nets }: TurnRow) =>
  JSON.parse(nets ?? "{}") as Record<Part, Net>;
const headName = (part: Part) => rules.parts[part].weights;
const otherOf = (part: Part): Part => (part === "puck" ? "numbers" : "puck");
/** Choosing and examining go by the numbers that dressed. */
const isYardstick = (part: Part, film: Film) =>
  wholeOf(part, film) !== null && (part === "puck" || !!film.dressed);
const bytesOf = (files: { bytes: number }[]) =>
  files.reduce((sum, { bytes }) => sum + bytes, 0);

export class Rounds {
  readonly live: Live;
  constructor(
    private readonly sql: SqlStorage,
    private readonly shelf: () => Film[],
    private readonly atomic: <T>(run: () => T) => T,
  ) {
    this.live = new Live(sql);
    sql.exec(`
      CREATE TABLE IF NOT EXISTS rounds (
        name TEXT PRIMARY KEY,
        part TEXT NOT NULL CHECK (part IN ('numbers', 'puck')),
        n INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN
          ('open', 'passed', 'trial', 'watch', 'live', 'back', 'failed', 'nothing', 'closed', 'withdrawn', 'stopped')),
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
        form TEXT,
        form_bytes INTEGER,
        form_at INTEGER,
        form_night TEXT,
        form_nights INTEGER NOT NULL DEFAULT 0,
        still_night TEXT,
        still INTEGER NOT NULL DEFAULT 0,
        yes_at INTEGER,
        share REAL,
        count_cuts INTEGER,
        live_at INTEGER,
        floor TEXT,
        UNIQUE (part, n),
        CHECK ((exam IS NULL) = (exam_night IS NULL)),
        CHECK ((share IS NULL) = (count_cuts IS NULL)),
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
        kind TEXT NOT NULL CHECK (kind IN ('turn', 'form', 'record', 'beside', 'compare')),
        round TEXT NOT NULL,
        film_id TEXT CHECK ((film_id IS NULL) = (kind IN ('turn', 'form'))),
        role TEXT CHECK ((role IS NULL) = (kind <> 'beside')),
        nets TEXT CHECK ((nets IS NULL) = (kind NOT IN ('record', 'beside'))),
        earlier TEXT CHECK ((earlier IS NULL) = (kind <> 'compare')),
        night TEXT NOT NULL,
        began INTEGER NOT NULL,
        until INTEGER NOT NULL
      ) STRICT;
      -- The readings of a trial. One has its minutes once it is made, and its counts once its game is compared.
      CREATE TABLE IF NOT EXISTS beside (
        round TEXT NOT NULL,
        film TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('old', 'new', 'floor')),
        net TEXT NOT NULL,
        made TEXT NOT NULL,
        minutes INTEGER,
        counts TEXT,
        PRIMARY KEY (round, film, role)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS lacks (
        part TEXT NOT NULL,
        side TEXT NOT NULL,
        since INTEGER NOT NULL,
        PRIMARY KEY (part, side)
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

  /**
   * The live network, or, where it saw a game taken out since, the newest one that never did and was released or held,
   * and never went back.
   */
  private base(part: Part): NetRow | null {
    const nets = this.sql
      .exec<NetRow>(`SELECT * FROM nets WHERE part = ? ORDER BY at DESC`, part)
      .toArray();
    const at = this.live.of(part).net.sha256;
    const live = nets.find(({ onnx }) => onnx === at);
    if (live?.marked === null) return live;
    if (!live) return null;
    const versions = versionsOf(part);
    const rows = this.rows(part);
    const is = (onnx: string, state: RoundState) =>
      rows.some((row) => row.onnx === onnx && row.state === state);
    return (
      nets.find(
        ({ onnx, marked }) =>
          marked === null &&
          (versions.includes(onnx) || is(onnx, "live")) &&
          !is(onnx, "back"),
      ) ?? null
    );
  }
  private marked(part: Part, onnx: string): boolean {
    return (
      this.sql
        .exec(
          `SELECT 1 FROM nets WHERE part = ? AND onnx = ? AND marked IS NOT NULL`,
          part,
          onnx,
        )
        .toArray().length > 0
    );
  }
  private netRow(part: Part, onnx: string | null): NetRow | undefined {
    return this.sql
      .exec<NetRow>(
        `SELECT * FROM nets WHERE part = ? AND onnx = ?`,
        part,
        onnx,
      )
      .toArray()[0];
  }
  /** What the start of a round was taught on. */
  private taught({
    part,
    base,
  }: Pick<RoundRow, "part" | "base">): string | null {
    return this.netRow(part, base)?.taught ?? null;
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
      const learned = [
        "passed",
        "trial",
        "watch",
        "live",
        "back",
        "failed",
      ].includes(row.state);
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
        // One that is online no longer waits.
        ...((row.state === "passed" || row.state === "trial") && {
          passed: true,
        }),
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
        const { state } = row;
        if (!["open", "passed", "trial", "watch"].includes(state)) continue;
        const floor = weightsOf(part).live;
        if (state !== "open" && row.onnx === floor)
          this.set(row.name, { state: "live" });
        else if (
          ((state === "trial" || state === "watch") &&
            row.floor !== null &&
            row.floor !== floor) ||
          // In its watch a round's network is the base itself.
          (state !== "watch" &&
            (this.base(part)?.onnx !== row.base ||
              (state === "open" && row.program !== LAB_TEACH.program)))
        )
          this.close(row);
      }
  }

  // Going live, and back.

  /** The round's network is live from now on, and watched. Or the first thing that is missing for it. */
  switchTo(name: string): Missing | null {
    return this.atomic(() => {
      this.released();
      const row = this.row(name);
      const { part, onnx, onnx_bytes, form, form_bytes } = row;
      const rows = PARTS.flatMap((one) => this.rows(one));
      const switches = rows.flatMap((one) =>
        one.part === part && one.live_at !== null ? [one.live_at] : [],
      );
      const now = Date.now();
      const missing = missingOf(row, now, {
        said: this.live.said(),
        lastSwitch: switches.length ? Math.max(...switches) : null,
        watched: rows.some(({ state }) => state === "watch"),
        unmarked: !!onnx && !this.marked(part, onnx),
      });
      if (missing || !onnx || !onnx_bytes) return missing;
      const floor = weightsOf(part).live;
      this.live.write(
        part,
        {
          sha256: onnx,
          bytes: onnx_bytes,
          ...(form &&
            form_bytes && { form: { sha256: form, bytes: form_bytes } }),
        },
        floor,
        this.live.of(part).net,
        now,
      );
      this.set(name, { state: "watch", live_at: now });
      return null;
    });
  }
  /** Every network with its yes goes live as soon as nothing is missing for it any more. */
  private switches() {
    const said = this.sql
      .exec<{ name: string }>(
        `SELECT name FROM rounds WHERE state = 'trial' AND yes_at IS NOT NULL ORDER BY yes_at, name`,
      )
      .toArray();
    for (const { name } of said) this.switchTo(name);
  }

  /** The watch of this part is over, and its network stays. False when none is watched. */
  held(part: Part): boolean {
    return this.atomic(() => {
      // A release may have closed the watch since the last question.
      this.released();
      const row = this.rows(part).find(({ state }) => state === "watch");
      if (!row) return false;
      this.set(row.name, { state: "live" });
      const { net, before } = this.live.of(part);
      this.live.write(part, net, weightsOf(part).live, before, Date.now());
      this.switches();
      return true;
    });
  }

  /** The live network makes way for the one before it. False when it is the floor, which nothing takes back. */
  back(part: Part, why: Why | "failed"): boolean {
    return this.atomic(() => {
      const { net, before } = this.live.of(part);
      if (net.sha256 === weightsOf(part).live) return false;
      const row = this.rows(part).findLast(
        ({ onnx, state, live_at }) =>
          onnx === net.sha256 &&
          live_at !== null &&
          (state === "watch" || state === "live"),
      );
      if (!row) return false;
      this.restore(part, before, weightsOf(part).live);
      this.set(row.name, { state: "back", word: why });
      for (const one of this.rows(part))
        if (
          // A trial was held against the network that just went.
          one.state === "trial" ||
          (["open", "passed"].includes(one.state) && one.base === net.sha256)
        )
          this.finish(one, "closed");
      this.switches();
      return true;
    });
  }

  /** The network before is live again, or the floor if that one saw a game taken out since. */
  private restore(part: Part, before: Net | null, floor: string) {
    const to =
      before &&
      (before.sha256 === weightsOf(part).live ||
        !this.marked(part, before.sha256))
        ? before
        : floorOf(part);
    this.live.write(part, to, floor, null, Date.now());
  }

  /** A trial or watch ends without a verdict, and so does a round that stands on what is gone. */
  private close(row: RoundRow) {
    const live = this.live.row(row.part);
    if (row.state === "watch" && live && live.onnx === row.onnx)
      this.restore(
        row.part,
        live.before ? JSON.parse(live.before) : null,
        live.floor,
      );
    this.finish(row, "closed");
  }

  /**
   * Keeps what the app says, and acts on it: "released" ends every trial and watch, and a live network that failed in
   * two films in a row goes back.
   */
  networks({ word, failed, counted }: Word): Answer {
    return this.atomic(() => {
      this.released();
      this.live.hear(word, Date.now());
      if (word === "released")
        for (const part of PARTS)
          for (const row of this.rows(part))
            if (row.state === "trial" || row.state === "watch") this.close(row);
      for (const { part, sha256, inRow } of failed) {
        const which = partOf(part);
        if (inRow >= 2 && this.live.of(which).net.sha256 === sha256)
          this.back(which, "failed");
      }
      if (counted) this.share(counted);
      this.switches();
      return {
        v: 1,
        networks: this.live.answer((part) =>
          this.rows(part).some(({ state }) => state === "watch"),
        ),
        count: this.toCount(),
      };
    });
  }

  /** The number reader that has its yes and is not counted on the open test set of today. */
  private toCount(): Answer["count"] {
    const row = this.rows("numbers").find(
      ({ state, yes_at, share, count_cuts: cuts }) =>
        state === "trial" &&
        yes_at !== null &&
        isEnough({ share, cuts }) === null,
    );
    return row?.onnx && row.onnx_bytes
      ? { sha256: row.onnx, bytes: row.onnx_bytes }
      : null;
  }
  /** The app repeats its last count: it is kept for the network in its trial that it is of, and one too low ends that. */
  private share({ sha256, share, cuts }: NonNullable<Word["counted"]>) {
    const row = this.rows("numbers").find(
      ({ state, onnx }) => state === "trial" && onnx === sha256,
    );
    const enough = isEnough({ share, cuts });
    if (!row || enough === null) return;
    this.set(row.name, { share, count_cuts: cuts });
    if (enough) return;
    this.set(row.name, { word: "open" });
    this.finish(row, "failed");
  }

  /** The next step of teaching, "no_time" when the night is too short for it, or null when nothing is to be done. */
  next(night: Night, now: number, pack: string): Next | "no_time" | null {
    this.switches();
    const films = this.shelf();
    const left = night.until - now;
    const until = Math.min(night.until, now + TURN_MOST);
    let late = false;
    // What waits to go live comes before what is still being taught.
    const underway = this.sql
      .exec<RoundRow>(
        `SELECT * FROM rounds WHERE state IN ('open', 'passed', 'trial') ORDER BY state = 'open', began, part`,
      )
      .toArray();
    const goOn = (row: RoundRow): Next | null => {
      const step =
        row.state === "open"
          ? this.step(row, films, night)
          : (this.toTrial(row, night) ??
            this.trial(this.row(row.name), films, night));
      if (!step) return null;
      const isTurn = typeof step === "string" || step.do === "compare";
      if (left < (isTurn ? TURN_NEEDS : READING_NEEDS)) {
        late = true;
        return null;
      }
      if (typeof step === "string") return { do: step, round: row.name, until };
      return step.do === "compare" ? { ...step, until } : step;
    };
    for (const row of underway) {
      const next = goOn(row);
      if (next) return next;
    }
    for (const part of PARTS) {
      const due = this.due(part, films);
      if (!due || "lacks" in due) continue;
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
      // What the candidate is compared with was made by what the round began on.
      const old = set.find(
        ({ made, readBy }) => made !== record.made || readBy !== row.base,
      );
      if (old) return this.anew(row, old);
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
      if (part !== "numbers") continue;
      if (film.readBy !== row.base) return this.anew(row, film);
      if (againOf(film, row.onnx)) continue;
      // Old and new are compared on readings of one version.
      return film.made === record.made
        ? ({
            do: "record",
            round: row.name,
            film: film.film,
            nets: this.withNew(row),
          } as const)
        : this.anew(row, film);
    }
    return "turn";
  }
  /** The live networks, with the round's own in the place of its part's. */
  private withNew(row: RoundRow) {
    const live = {
      numbers: this.live.of("numbers").net,
      puck: this.live.of("puck").net,
    };
    return { ...live, [row.part]: this.ownOf(row) };
  }
  private ownOf({ onnx, onnx_bytes, form, form_bytes }: RoundRow): Net {
    if (!onnx || !onnx_bytes) throw new Error("The round has no network");
    return {
      sha256: onnx,
      bytes: onnx_bytes,
      ...(form && form_bytes && { form: { sha256: form, bytes: form_bytes } }),
    };
  }
  /**
   * Begins the trial of a round that passed its exam, once its network has all it needs: a number reader also runs on
   * Apple's chip.
   */
  private toTrial(row: RoundRow, night: Night): "form" | null {
    if (row.part === "numbers" && row.state === "trial" && !row.form_at) {
      this.set(row.name, { state: "passed" });
      return this.toTrial(this.row(row.name), night);
    }
    // While the released networks alone may be live, nothing new is tried.
    if (row.state !== "passed" || this.live.said()?.word === "released")
      return null;
    const fails = (word: string) => {
      this.set(row.name, { word });
      this.finish(row, "failed");
      return null;
    };
    if (this.wasTried(row)) return fails("trial");
    if (row.part === "numbers" && row.form_at === null) {
      if (row.form_night === night.day) return null;
      return row.form_nights < NIGHTS ? "form" : fails("form");
    }
    this.set(row.name, {
      state: "trial",
      word: null,
      same: 0,
      done: null,
      whole: null,
    });
    return null;
  }
  /** Whether another round came to the same network, and that one did not stand its trial or its watch. */
  private wasTried({ name, part, onnx }: RoundRow): boolean {
    return (
      this.sql
        .exec(
          `SELECT 1 FROM rounds WHERE part = ? AND onnx = ? AND name <> ? AND (state = 'back'
             OR (state = 'failed' AND EXISTS (SELECT 1 FROM beside WHERE round = name AND counts IS NOT NULL)))`,
          part,
          onnx,
          name,
        )
        .toArray().length > 0
    );
  }

  // The trial of a new network beside the live one.

  /** The next reading or comparison of a trial, or null while no game waits for one. */
  private trial(row: RoundRow, films: Film[], night: Night) {
    if (row.state !== "trial" || row.yes_at !== null) return null;
    if (row.night === night.day && (row.cuts >= CUTS || row.gave_way >= GIVES))
      return null;
    if (row.still >= NIGHTS && row.still_night !== night.day) {
      this.stop(row, "nights");
      return null;
    }
    const { name, part } = row;
    const begun = this.uncounted(name).map(({ film }) => film);
    const gone = begun.filter((one) => !films.some(({ film }) => film === one));
    for (const film of gone) this.forget(name, film);
    // What was begun is brought to its end first.
    const waiting = this.triable(row, films).sort(
      (a, b) =>
        Number(begun.includes(b.film)) - Number(begun.includes(a.film)) ||
        a.savedAt - b.savedAt,
    );
    for (const film of waiting) {
      const fits = this.fits(part, film);
      if (fits === "anew")
        return { do: "anew", film: film.film, net: null } as const;
      if (fits !== "yes") continue;
      const missing = this.readings(row, film).find(
        (one) =>
          one.minutes === null ||
          one.made !== film.made ||
          !one.files.some(({ name }) => name === "head.json"),
      );
      if (!missing)
        return {
          do: "compare",
          round: name,
          film: film.film,
          earlier: this.counted(name).map(({ film }) => film),
        } as const;
      const { role } = missing;
      const net = role === "new" ? this.ownOf(row) : floorOf(part);
      // Only the network of this part differs from the reading that is kept.
      const nets = { ...film.with, [part]: net };
      return {
        do: "beside",
        round: name,
        film: film.film,
        role,
        nets,
      } as const;
    }
    return null;
  }
  /** The games a trial may still count: saved for this after its round began, seen by neither network, and no exam. */
  private triable(row: RoundRow, films: Film[]): Film[] {
    const { part, began } = row;
    const counted = this.counted(row.name).map(({ film }) => film);
    const taught = [this.live.of(part).net.sha256, row.onnx].flatMap((onnx) =>
      listOf(this.netRow(part, onnx)?.taught ?? null),
    );
    return films.filter(
      (film) =>
        film.own &&
        film[part] !== "exam" &&
        film.savedAt > began &&
        !film.rests &&
        !counted.includes(film.film) &&
        !taught.includes(film.game),
    );
  }
  /** Whether the kept reading of a game can be compared. "wait": it is not known yet. */
  private fits(part: Part, film: Film): "yes" | "no" | "wait" | "anew" {
    if (part === "numbers" && !film.dressed) return "no";
    if (!film.read) return "wait";
    const live = (one: Part) => this.live.of(one).net.sha256;
    if (
      film.made !== record.made ||
      film.minutes === null ||
      PARTS.some((one) => film.with[one].sha256 !== live(one))
    )
      return "anew";
    if (!film.nets || film.sided === null) return "wait";
    const other = otherOf(part);
    const ran = film.nets[headName(other)] ?? "";
    const stands =
      film.nets[headName(part)] === live(part) &&
      [live(other), "nothing"].includes(ran) &&
      (part === "puck" || film.sided) &&
      this.keptOf(part, film).length === COMPARED[part].old.length;
    return stands ? "yes" : "no";
  }
  private keptOf(part: Part, { files }: Film): Stored[] {
    return files.filter(
      ({ kind, name }) => kind === "kept" && COMPARED[part].old.includes(name),
    );
  }
  /** The readings of a game that are compared, made or not: by the live network, the new one, and the floor. */
  private readings(row: RoundRow, film: Film): Reading[] {
    const { part } = row;
    const live = this.live.of(part).net.sha256;
    const floor = floorOf(part).sha256;
    const rows = this.uncounted(row.name);
    const beside = (role: Role, net: string): Reading => {
      const made = rows.find(
        (one) => one.film === film.film && one.role === role && one.net === net,
      );
      return {
        role,
        net,
        made: made?.made ?? null,
        minutes: made?.minutes ?? null,
        files: film.files.filter(
          ({ kind, made_by }) => kind === "record" && made_by === net,
        ),
      };
    };
    return [
      {
        role: "old",
        net: live,
        made: film.made,
        minutes: film.minutes,
        files: this.keptOf(part, film),
      },
      beside("new", row.onnx ?? ""),
      ...(live === floor ? [] : [beside("floor", floor)]),
    ];
  }
  private uncounted(round: string): BesideRow[] {
    return this.sql
      .exec<BesideRow>(
        `SELECT * FROM beside WHERE round = ? AND counts IS NULL`,
        round,
      )
      .toArray();
  }
  /** The counted games of a trial, in the order in which they were counted. */
  private counted(round: string) {
    const rows = this.sql
      .exec<BesideRow>(
        `SELECT * FROM beside WHERE round = ? AND counts IS NOT NULL ORDER BY rowid`,
        round,
      )
      .toArray();
    return rows
      .filter(({ role }) => role === "old")
      .map(({ film }) => ({
        film,
        counts: Object.fromEntries(
          rows.flatMap((one) =>
            one.film === film
              ? [[one.role, JSON.parse(one.counts ?? "{}") as object]]
              : [],
          ),
        ),
      }));
  }
  /** Readings of a trial that are not to be counted any more go, of one film or of all. */
  private forget(round: string, film: string | null = null) {
    this.letGo(
      `kind = 'record' AND (film_id, made_by) IN (
         SELECT film, net FROM beside WHERE round = ?1 AND counts IS NULL AND (?2 IS NULL OR film = ?2))`,
      round,
      film,
    );
    this.sql.exec(
      `DELETE FROM beside WHERE round = ?1 AND counts IS NULL AND (?2 IS NULL OR film = ?2)`,
      round,
      film,
    );
  }
  /** So many games a trial still needs beyond those that are counted and those that wait. */
  private short(row: RoundRow, films: Film[]): Lack[] {
    if (row.yes_at !== null) return [];
    const waiting = this.triable(row, films).filter(
      (film) => this.fits(row.part, film) !== "no",
    ).length;
    const open = rules.beside.films - this.counted(row.name).length - waiting;
    // A game in which the live network did not run is counted and decides nothing, so there may be more than so many.
    const needed = Math.max(open, waiting ? 0 : 1);
    return needed > 0 ? [{ side: "trial", needed }] : [];
  }

  private anew({ part, base }: RoundRow, { film }: Film) {
    return { do: "anew", film, net: this.netOf(part, base) } as const;
  }
  /** A network of this part, as the film program is handed it. */
  private netOf(part: Part, sha256: string): Net {
    const known = [this.live.of(part).net, floorOf(part)].find(
      (one) => one.sha256 === sha256,
    );
    if (known) return known;
    const { onnx_bytes, form, form_bytes } = this.sql
      .exec<{
        onnx_bytes: number;
        form: string | null;
        form_bytes: number | null;
      }>(
        `SELECT onnx_bytes, form, form_bytes FROM nets LEFT JOIN rounds USING (part, onnx)
         WHERE part = ? AND onnx = ? ORDER BY form IS NULL LIMIT 1`,
        part,
        sha256,
      )
      .one();
    return {
      sha256,
      bytes: onnx_bytes,
      ...(form && form_bytes && { form: { sha256: form, bytes: form_bytes } }),
    };
  }

  /** The games of the round that is due, which games it still lacks, or null. */
  private due(part: Part, films: Film[]): Due | { lacks: Lack[] } | null {
    const base = this.base(part);
    const rows = this.rows(part);
    if (!LAB_TEACH.program || !base || !this.open(part)) return null;
    const underway = ["open", "passed", "trial", "watch"];
    if (rows.some(({ state }) => underway.includes(state))) {
      const trial = rows.find(({ state }) => state === "trial");
      const lacks = trial ? this.short(trial, films) : [];
      this.lacked(part, lacks);
      return lacks.length ? { lacks } : null;
    }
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
    const aside = part === "numbers" ? this.nextSet(part, films) : null;
    const lacks: Lack[] = [
      { side: "teach", needed: rules.new - teach.filter(isNew).length },
      { side: "choose", needed: choose.length ? 0 : 1 },
      {
        side: "exam",
        needed: this.nextSet(part, films) ? 0 : this.lacking(part, films),
      },
    ];
    const missing = lacks.filter(({ needed }) => needed > 0);
    this.lacked(part, missing);
    // A round of the puck begins without an exam set, one of the numbers does not.
    if (missing.some(({ side }) => part === "numbers" || side !== "exam"))
      return { lacks: missing };
    // A round that stopped or found nothing is not tried again with the same.
    const last = rows.findLast(({ state }) => state !== "closed");
    if (last?.program === LAB_TEACH.program && last.base === base.onnx) {
      const known = [...listOf(last.teach), ...listOf(last.choose)];
      // A round that stopped is tried again once enough games came that were not in it.
      const unknown = [...teach, ...choose].filter(
        ({ game }) => !known.includes(game),
      );
      if (last.state === "stopped" && unknown.length < rules.new) return null;
      if (
        last.state === "nothing" &&
        [...teach, ...choose].every(({ game }) => known.includes(game))
      )
        return null;
    }
    const numbers = (list: Film[]) => list.map(({ game }) => game).sort();
    return { base, teach: numbers(teach), choose: numbers(choose), aside };
  }

  /** Keeps since when each side of a part has too few games. */
  private lacked(part: Part, missing: Lack[]) {
    this.sql.exec(
      `DELETE FROM lacks WHERE part = ? AND side NOT IN (SELECT value FROM json_each(?))`,
      part,
      JSON.stringify(missing.map(({ side }) => side)),
    );
    for (const { side } of missing)
      this.sql.exec(
        `INSERT INTO lacks (part, side, since) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
        part,
        side,
        Date.now(),
      );
  }

  /** A shortage of exam games is named at once, any other when it has lasted. */
  private named(part: Part, missing: Lack[]) {
    const since = new Map(
      this.sql
        .exec<{ side: string; since: number }>(
          `SELECT side, since FROM lacks WHERE part = ?`,
          part,
        )
        .toArray()
        .map((row) => [row.side, row.since]),
    );
    return missing
      .filter(
        ({ side }) =>
          side === "exam" || Date.now() - (since.get(side) ?? 0) >= SHORT,
      )
      .map((lack) => ({ what: "games" as const, part, ...lack }));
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
      `INSERT INTO rounds (name, part, n, state, began, base, base_net, program, judge, package, teach, choose, aside,
         floor)
       VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      weightsOf(part).live,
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
      `INSERT INTO turns (runner, kind, round, film_id, role, nets, earlier, night, began, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      turn.runner,
      turn.kind,
      turn.round,
      turn.film_id,
      turn.role,
      turn.nets,
      turn.earlier,
      turn.night,
      turn.began,
      turn.until,
    );
    // The night is spent as it begins, however it ends.
    if (turn.kind === "form")
      this.sql.exec(
        `UPDATE rounds SET form_night = ?, form_nights = form_nights + 1 WHERE name = ?`,
        turn.night,
        turn.round,
      );
    if (turn.kind === "beside" || turn.kind === "compare")
      this.sql.exec(
        `UPDATE rounds SET still = still + (still_night IS NOT ?1), still_night = ?1 WHERE name = ?2`,
        turn.night,
        turn.round,
      );
    if (turn.kind === "beside")
      this.sql.exec(
        `INSERT OR REPLACE INTO beside (round, film, role, net, made) VALUES (?, ?, ?, ?, ?)`,
        turn.round,
        turn.film_id,
        turn.role,
        netsOf(turn)[this.row(turn.round).part].sha256,
        record.made,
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
  wants({ round, kind, film_id, earlier }: TurnRow): boolean {
    const { state, yes_at } = this.row(round);
    if (kind === "form") return state === "passed";
    if (kind === "turn" || kind === "record") return state === "open";
    const counted = this.counted(round).map(({ film }) => film);
    // A game that is taken out takes its readings along, and the comparison that was told of its counts.
    return (
      state === "trial" &&
      yes_at === null &&
      this.uncounted(round).some(({ film }) => film === film_id) &&
      listOf(earlier).every((film) => counted.includes(film))
    );
  }
  /** The open try, if its round has ended without it. */
  unwanted(): TurnRow | undefined {
    const turn = this.turn();
    return turn && !this.wants(turn) ? turn : undefined;
  }
  /** What the teaching program is told and given, and the films that were opened for it. Null when something is gone. */
  order(
    turn: TurnRow,
  ): { order: TeachOrder; gifts: Gift[]; films: string[] } | null {
    if (!this.wants(turn)) return null;
    const row = this.row(turn.round);
    const { part } = row;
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
    const pair = (of: Omit<NetRow, "part" | "marked">) => ({
      net: give({ net: true, key: netKey(of.net) }, `${part}.safetensors`, {
        bytes: of.net_bytes,
        sha256: of.net,
      }),
      onnx: give({ net: true, key: of.onnx }, `${part}.onnx`, {
        bytes: of.onnx_bytes,
        sha256: of.onnx,
      }),
      taught: listOf(of.taught),
    });
    const always = {
      v: 1,
      round: row.name,
      part,
      night: turn.night,
      until: new Date(turn.until - LAST).toISOString(),
      chip: true,
    } as const;
    if (turn.kind === "form") {
      const own = this.netRow(part, row.onnx);
      if (!own) return null;
      const none = { games: [], history: [], stock: [], lessons: [] };
      return {
        order: { ...always, do: "form", base: pair(own), ...none },
        gifts,
        films,
      };
    }
    if (turn.kind === "compare") {
      const film = shelf.find((one) => one.film === turn.film_id);
      const live = this.netRow(part, this.live.of(part).net.sha256);
      if (!film || !live) return null;
      const all = this.readings(row, film);
      const given = (role: Role) =>
        all
          .filter((one) => one.role === role)
          .flatMap(({ files }) => files)
          .map((file) =>
            give({ key: `${film.film}/${file.id}` }, file.name, file),
          );
      const readings: Beside["readings"] = {};
      for (const { role, net, made, minutes } of all) {
        // The puck's networks are compared on the same looks, so the program opens each.
        const { bytes } = role === "new" ? this.ownOf(row) : floorOf(part);
        const onnx =
          part === "puck" && role !== "old"
            ? give({ net: true, key: net }, `${role}.onnx`, {
                bytes,
                sha256: net,
              })
            : undefined;
        readings[role] = {
          net,
          made: made ?? "",
          minutes,
          ...(onnx && { onnx }),
        };
      }
      const floor = given("floor");
      return {
        order: {
          ...always,
          do: "compare",
          base: pair(live),
          games: [
            {
              game: film.game,
              played: film.played,
              side: film[part],
              from: "league",
              answers: "own",
              files: given("old"),
              again: given("new"),
              ...(floor.length && { floor }),
              ...(film.dressed && { dressed: film.dressed }),
            },
          ],
          history: [],
          stock: [],
          lessons: [],
          beside: {
            stage: "trial",
            readings,
            earlier: this.counted(row.name).map(({ counts }) => counts),
          },
        },
        gifts,
        films: [film.film],
      };
    }
    const base = this.base(part);
    const open = this.open(part);
    if (base?.onnx !== row.base || !open) return null;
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
      ...always,
      do: "round",
      base: pair(base),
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
    if (turn.kind === "beside") {
      if (!COMPARED[row.part].other.includes(made.name)) return "skip";
      const by = netsOf(turn)[row.part].sha256;
      return this.keepFile(turn.film_id ?? "", "record", by, made);
    }
    if (turn.kind === "compare") return "skip";
    if (made.name === "package.json") return "skip";
    if (turn.kind === "form") return this.keepForm(row, made);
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
  private keepForm(
    { name, form, form_at }: RoundRow,
    made: Made,
  ): Place | "wrong" {
    const { sha256, bytes } = made;
    if (made.name !== `${sha256}.coreml` || bytes > maxForm) return "wrong";
    const known = form === sha256;
    if (!known) this.dropForm(name);
    this.set(name, { form: sha256, form_bytes: bytes });
    return { net: true, key: sha256, stored: known && form_at !== null };
  }
  private dropForm(name: string) {
    const { form } = this.row(name);
    if (form) this.leave({ net: true, key: form });
    this.set(name, { form: null, form_bytes: null, form_at: null });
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
    // The readings of a trial lie beside each other, each until it is counted.
    this.letGo(
      `film_id = ?1 AND kind = ?2 AND name = ?3 AND (kind <> 'record' OR made_by = ?4 OR made_by NOT IN (
         SELECT onnx FROM rounds WHERE state IN ('open', 'trial') AND onnx IS NOT NULL
         UNION SELECT net FROM beside WHERE film = ?1 AND counts IS NULL))`,
      film,
      kind,
      name,
      by,
    );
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
      const network = key.startsWith("nets/") ? "net" : "onnx";
      const kind = turn.kind === "form" ? "form" : network;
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
           UNION SELECT 1 FROM rounds
             WHERE (state IN ('open', 'passed', 'trial', 'watch', 'live') OR live_at IS NOT NULL)
             AND (onnx = ?1 OR 'nets/' || net = ?1 OR form = ?1)
           UNION SELECT 1 FROM live WHERE onnx = ?1 OR form = ?1
             OR before ->> '$.sha256' = ?1 OR before ->> '$.form.sha256' = ?1`,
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
  over(turn: TurnRow, end: End, told?: Told, looked?: Looked): RoundRow {
    const wanted = this.wants(turn);
    this.sql.exec(`DELETE FROM turns WHERE runner = ?`, turn.runner);
    // What was begun and did not arrive is made again.
    this.letGo(`kind <> 'kept' AND stored_at IS NULL`);
    this.leaveStates(`round = ? AND stored_at IS NULL`, turn.round);
    const row = this.row(turn.round);
    if (!wanted) return row;
    if (turn.kind === "form") {
      const passed = end.end === "done" && end.said?.state === "passed";
      if (!passed || row.form_at === null) this.dropForm(row.name);
      return this.row(row.name);
    }
    const { cuts, gave_way } =
      row.night === turn.night ? row : { cuts: 0, gave_way: 0 };
    const gaveWay = end.end === "cut" && ["busy", "night"].includes(end.why);
    // What silences the machine is asked again every night, so its nights count.
    const silent = end.end === "cut" && end.why === "silent" && !cuts;
    this.set(row.name, {
      night: turn.night,
      cuts: end.end === "cut" && !gaveWay && !silent ? cuts + 1 : cuts,
      gave_way: gaveWay ? gave_way + 1 : gave_way,
      ...(told && turn.kind === "turn" && { done: told.done, whole: told.of }),
    });
    // What there is of a reading that did not come to its end is made again.
    if (turn.kind === "beside" && end.end !== "done") this.drop(row, turn);
    if (end.end === "failed" || silent) this.trouble(row, end.why);
    else if (turn.kind === "record") this.second(row, turn, end);
    else if (end.end === "done") {
      if (turn.kind === "beside") this.laid(row, turn, end, looked);
      else if (turn.kind === "compare")
        this.compared(row, turn, end.said ?? null);
      else this.settle(row, turn, end.said ?? null);
    }
    return this.row(row.name);
  }
  /** Where the head of a reading for a trial lies, and the network it was made for. */
  looksAt(turn: TurnRow): { head: string; net: string } | null {
    if (turn.kind !== "beside") return null;
    const net = netsOf(turn)[this.row(turn.round).part].sha256;
    const [file] = this.sql
      .exec<{ id: string }>(
        `SELECT id FROM files WHERE film_id = ? AND kind = 'record' AND made_by = ? AND name = 'head.json'
           AND stored_at IS NOT NULL`,
        turn.film_id,
        net,
      )
      .toArray();
    return file ? { head: `${turn.film_id}/${file.id}`, net } : null;
  }
  private drop({ part }: RoundRow, turn: TurnRow) {
    this.letGo(
      `kind = 'record' AND film_id = ? AND made_by = ?`,
      turn.film_id,
      netsOf(turn)[part].sha256,
    );
  }
  /** A reading of a trial is made. It counts for what its head says ran in it. */
  private laid(
    row: RoundRow,
    turn: TurnRow,
    { nets: taken = {} }: { nets?: Record<string, boolean> },
    looked: Looked | undefined,
  ) {
    const { part } = row;
    const film = this.shelf().find((one) => one.film === turn.film_id);
    const nets = netsOf(turn);
    const own = nets[part];
    const files = film?.files.filter(
      ({ kind, made_by }) => kind === "record" && made_by === own.sha256,
    );
    if (!looked || !files) {
      this.drop(row, turn);
      return this.trouble(row, "files");
    }
    if (turn.role === "new" && own.form && taken[own.form.sha256] === false) {
      // The network stays, and is brought into its form anew the next night.
      this.drop(row, turn);
      this.dropForm(row.name);
      this.set(row.name, { state: "passed", form_night: turn.night });
      return;
    }
    const ran = looked.nets[headName(part)];
    const isWhole = files.length === COMPARED[part].other.length;
    const isRefused =
      ran === "failed" ||
      ran === "nothing" ||
      taken[own.sha256] === false ||
      !looked.lies;
    const isThere =
      ran === own.sha256 &&
      (turn.role !== "new" || !own.form || taken[own.form.sha256] === true);
    if (!isThere && !isRefused) {
      // It or its form did not get there, and that says nothing of it. A night has two tries for a poor line.
      this.drop(row, turn);
      this.sql.exec(
        `UPDATE rounds SET cuts = cuts + 1 WHERE name = ?`,
        row.name,
      );
      return;
    }
    if (ran === own.sha256 && !isWhole) {
      this.drop(row, turn);
      return this.trouble(row, "files");
    }
    const other = headName(otherOf(part));
    if (looked.nets[other] !== film?.nets?.[other]) {
      this.drop(row, turn);
      return this.trouble(row, "nets");
    }
    this.sql.exec(
      `UPDATE beside SET minutes = ? WHERE round = ? AND film = ? AND role = ?`,
      Math.round((Date.now() - turn.began) / minute),
      row.name,
      turn.film_id,
      turn.role,
    );
    this.on(row, row.wait);
  }
  /** A game is compared: its counts stay, its other readings go, and the verdict is the program's. */
  private compared(row: RoundRow, turn: TurnRow, said: Said | null) {
    const { name } = row;
    const film = this.shelf().find((one) => one.film === turn.film_id);
    // It expired meanwhile, and another takes its place.
    if (!film) return;
    if (said?.state !== "counted")
      return this.trouble(row, said?.state ?? "answer");
    const { counts = {}, verdict } = said;
    const all = this.readings(row, film);
    const bars = Object.entries(said.bars ?? {});
    const [bar] = bars.find(([, met]) => met === false) ?? [];
    const games = [...this.counted(name).map(({ counts }) => counts), counts];
    // One in which a network that was there before did not run is no evidence.
    const isFair = (game: Record<string, { ran?: unknown } | undefined>) =>
      all.every(({ role }) => role === "new" || game[role]?.ran === true);
    // The program's rules, looked at again: nothing goes live on less.
    const isYes =
      games.filter(isFair).length >= LEAST &&
      bars.length > 0 &&
      bars.every(([, met]) => met === true);
    if (
      !verdict ||
      !all.every(({ role }) => counts[role]) ||
      (verdict === "failed" && !bar) ||
      (verdict === "passed" && !isYes)
    )
      return this.trouble(row, "answer");
    // They go before the rows that name them are counted.
    this.forget(name, film.film);
    for (const { role, net, made, minutes } of all)
      this.sql.exec(
        `INSERT INTO beside (round, film, role, net, made, minutes, counts) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        name,
        film.film,
        role,
        net,
        made,
        minutes,
        JSON.stringify(counts[role]),
      );
    this.on(row, row.wait);
    if (verdict === "on") return;
    if (verdict === "passed") {
      this.set(name, { yes_at: Date.now() });
      this.forget(name);
      this.switches();
      return;
    }
    this.set(name, { word: bar ?? null });
    this.finish(row, "failed");
  }
  private second(row: RoundRow, turn: TurnRow, end: End) {
    const film = this.shelf().find((one) => one.film === turn.film_id);
    if (film && againOf(film, row.onnx)) return this.on(row, row.wait);
    this.letGo(
      `kind = 'record' AND film_id = ? AND made_by = ?`,
      turn.film_id,
      row.onnx,
    );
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
        const isOld = ({ game, made, readBy }: Film) =>
          games.includes(game) && (made !== record.made || readBy !== row.base);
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
          !met.every((one) => one === true)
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
    this.set(name, { wait, word: null, same: 0, still: 0 });
  }
  private trouble(row: RoundRow, word: string) {
    const times = row.same + 1;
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
    this.forget(row.name);
    // A network that was ever live stays with its form: jobs that were made name it.
    if (state === "passed" || row.live_at !== null) return;
    // Another round may have come to the same network, and that one was live.
    const [lived] = this.sql
      .exec(
        `SELECT 1 FROM rounds WHERE part = ? AND onnx = ? AND live_at IS NOT NULL`,
        row.part,
        row.onnx,
      )
      .toArray();
    if (row.form) this.leave({ net: true, key: row.form });
    if (!lived && row.onnx && !versionsOf(row.part).includes(row.onnx))
      this.sql.exec(
        `DELETE FROM nets WHERE part = ? AND onnx = ?`,
        row.part,
        row.onnx,
      );
    this.leaveNets(row.onnx, row.net);
  }

  /** A game is taken out: in the same transaction as its film, nothing goes on that was made with it. */
  takeOut(game: string) {
    for (const part of PARTS) {
      for (const row of this.rows(part))
        if (
          ["open", "passed", "trial"].includes(row.state) &&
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
    // A trial goes on without the game, and a yes it was counted for is taken back until the network went live.
    this.sql.exec(
      `UPDATE rounds SET yes_at = NULL WHERE state = 'trial' AND name IN (
         SELECT round FROM beside JOIN films ON films.id = film WHERE game LIKE '%-' || ?)`,
      game,
    );
    this.sql.exec(
      `DELETE FROM beside WHERE film IN (SELECT id FROM films WHERE game LIKE '%-' || ?)`,
      game,
    );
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
      const lacks = due && "lacks" in due ? this.named(part, due.lacks) : [];
      switch (last?.state) {
        case "failed":
          return [{ what: "failed", part, bar: missed(last) }, ...lacks];
        case "stopped":
          return [{ what: "failed", part, bar: null }, ...lacks];
        case "passed":
          return last.form_at === null && last.form_nights >= LATE
            ? [{ what: "form", part, nights: last.form_nights }]
            : [];
        case "trial":
          return last.still >= LATE
            ? [{ what: "trial", part, nights: last.still }, ...lacks]
            : lacks;
        case "back": {
          const bar = [...Object.values(BARS), ...PUCK_BARS].find(
            (one) => one === last.word,
          );
          return [{ what: "back", part, bar: bar ?? null }, ...lacks];
        }
        case "open": {
          if (last.wait !== "night" || this.nextSet(part, films, last))
            return [];
          const needed = this.lacking(part, films, last);
          return [{ what: "games", part, side: "exam", needed }];
        }
      }
      return lacks;
    });
  }
  /** What a line in the log says of a round that ended. */
  static outcome(row: RoundRow, kind: TurnRow["kind"]) {
    const { part, state, word } = row;
    const isTeaching = kind === "turn" || kind === "record";
    const isOver = ["failed", "stopped"].includes(state);
    if (state === "open" || !(isTeaching || isOver)) return null;
    if (state === "passed") return { part, passed: true, failed_bar: null };
    const failed_bar =
      state === "failed" ? (missed(row) ?? word) : (word ?? state);
    return { part, passed: false, failed_bar };
  }
}
