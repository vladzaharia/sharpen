// The form of a game's record, and the checks every file of it passes.
// video/vision/record/form.py holds the same types, limits and checks. A change
// goes into both, and into the made-up record both are tested on.
import { BODIES, bodyFits, bodyMoments, maxBodyMoments } from "./body";

export const READ_PARTS = ["places", "puck", "answers", "skeletons"] as const;
export type ReadPart = (typeof READ_PARTS)[number];
/** The numbers of a film's reading, a part each. An old record carries none: 0. */
export type Versions = Record<ReadPart, number>;
export type Side = "a" | "b" | null;
/** other: a coach on the ice. */
export type Kind = "skater" | "goalie" | "official" | "other" | "unknown";
export type XY = [x: number, y: number];
export type Made = {
  /** 12 hex digits of the hash of `of` and `from`. */
  make: string;
  of: Record<string, string>;
  /** The makes it was worked out from. */
  from: Record<string, string>;
  /** Minutes, or 1. */
  files: number;
};
type Parts = { places: Made; movement: Made; paths: Made } & Partial<
  Record<PartName, Made>
>;
export type Head = {
  v: 1;
  seconds: number;
  rate: 10;
  looks: 5;
  rink: {
    id: string;
    version: number;
    /** Feet, as everything here. */
    length: number;
    width: number;
    goals: [XY, XY];
    blue: [number, number];
    /** Nine dots, by x then y. */
    dots: XY[];
    off: { middle: number; ends: number };
  };
  /** Feet and radians. */
  cam: {
    at: [number, number, number];
    yaw: number;
    pitch: number;
    roll: number;
    off: number;
  };
  sides: { a: number | null; b: number | null };
  /** A side's true color as a hex. It is drawn and nothing else: the code in `sides` decides. */
  kits?: { a?: string; b?: string };
  parts: Parts;
  prior?: Parts;
  /** Only with a puck part: the share of play in which it is there, and whether it is drawn unasked. */
  puck?: { there: number; steady: boolean };
  /** The numbers it was made with. None: an old record. */
  versions?: Versions;
  /**
   * Each network the store may change: the hash of the one that ran, "failed", or
   * "nothing" where nothing asked it. None at all: an old record.
   */
  nets?: { numbers?: string; "puck-judge"?: string };
  /** Only from a machine with a graphics chip: whether the network ran on it to the end. */
  forms?: { numbers: boolean };
};
/** The head as a reader gets it: nothing of how a part was made. */
export type SentHead = Omit<
  Head,
  "parts" | "prior" | "versions" | "nets" | "forms"
> & {
  parts: { places: { files: number } } & Partial<
    Record<PartName, { files: number }>
  >;
};
/**
 * A path in one minute. Places are tenths of a foot: the first whole, then steps.
 * How: s seen, w worked out, f filled in, - no place (steps and off are 0).
 */
export type PathMinute = {
  id: number;
  from: number;
  x: number[];
  y: number[];
  how: string;
  off: number[];
};
/** Tenths of a foot a second, and of that each second. */
export type MoveMinute = {
  id: number;
  from: number;
  speed: (number | null)[];
  speedOff: (number | null)[];
  accel: (number | null)[];
  accelOff: (number | null)[];
};
/** How sure is 0 to 100. First and last are moments of the game. */
export type PathRow = [
  id: number,
  kind: Kind,
  kindSure: number,
  side: Side,
  sideSure: number,
  first: number,
  last: number,
];
/** A way nobody saw. Tenths of a foot: the first whole, then steps. */
export type Fill = { from: number; x: number[]; y: number[] };
/**
 * One person from stepping on to stepping off: stretches of paths, and the way
 * between. Every moment from on to off lies in one part or in one fill.
 */
export type Shift = {
  id: number;
  side: Side;
  kind: Kind;
  on: number;
  off: number;
  /** First and last are moments of the game. */
  parts: [path: number, first: number, last: number][];
  /** How sure, 0 to 100, and for how many moments. Nothing: not told. */
  sure: [sure: number, moments: number][];
  fill: Fill[];
  /** Only as sent, to a page that asks: the viewer's own. */
  mine?: true;
};
export type Clock = {
  /** left: who defends the left net. */
  periods: { from: number; to: number; left: Side }[];
  /** dot: its place in `rink.dots`. */
  stops: {
    from: number;
    to: number;
    dot: number | null;
    why: (typeof WHY)[number] | null;
    sure: number;
  }[];
};
/** What the film's board showed for some pictures in a row: a value, or why there is none. */
export type Shown = [pictures: number, value: number | (typeof UNREAD)[number]];
/** What the rink's scoreboard showed. With a reason in `why` nothing else is known. */
export type Scoreboard = {
  v: 1;
  /** For the whole film. */
  why: (typeof NO_BOARD)[number] | null;
  /** Moments of the pictures: the first whole, then steps. */
  at: number[];
  /** Seconds left. */
  clock: Shown[];
  period: Shown[];
  home: Shown[];
  guest: Shown[];
  /** The moment the clock left 18:00, and the period as the board showed it. */
  periods: { at: number; period: number | null }[];
  changes: {
    /** Of the board, never of the league's sheet. */
    side: "home" | "guest";
    from: number;
    to: number;
    /** The last moment with the old score, and the first with the new one. */
    after: number;
    by: number;
    /** Seconds left at both. */
    clock: [after: number | null, by: number | null];
    /** Whether the clock ran between them. Null: it is not known at one of them. */
    ran: boolean | null;
    period: number | null;
  }[];
};
export type PlayKind = keyof typeof PLAYS;
export type Role = (typeof PLAYS)[PlayKind]["who"][number];
export type Value = (typeof PLAYS)[PlayKind]["values"][number];
export type Play = {
  kind: PlayKind;
  from: number;
  to: number;
  side: Side;
  /** The path it judges, or the team. */
  about: number | null;
  who: Partial<Record<Role, number>>;
  /** `_ft` is tenths of a foot, `_s` tenths of a second, yes is 1. */
  values: Partial<Record<Value, number>>;
  seen: number;
};
/**
 * What was counted for each shift and for the team. As the job sends it, shift 0 is side a and shift -1 side b, for it
 * does not know which is ours. As it is stored, only our shifts are left and shift 0 is our team.
 * Period 0: not known. A key is a place in `keys`. No share and no average.
 */
export type Tally = {
  /** The version of stats.json. */
  list: number;
  /** Names of sums, in the order of stats.json. */
  keys: string[];
  rows: [
    shift: number,
    period: number,
    key: number,
    top: number,
    bottom: number,
  ][];
  /** How many values lie in each step of the number. */
  bins: [shift: number, period: number, key: number, counts: number[]][];
};
/** One number of stats.json. */
export type Stat = {
  id: string;
  name: string;
  /** Its row in the catalogue. */
  row: number;
  /** ratio: the first sum's mean over the second's. best: the highest tops. */
  kind: "share" | "count" | "mean" | "middle" | "ratio" | "best";
  /** Keys of a tally. None: read from the shifts, once it is known whose they are. */
  sums: string[];
  unit: string;
  about: "player" | "pair" | "line" | "goalie" | "team" | "scout";
  /** Moments or chances of each sum, below which nothing is said. */
  least: number;
  needs: PartName[];
  /** Every threshold. `_s` is seconds, `_ft` feet, `_ft_s` feet a second. */
  limits: Record<string, number>;
  /** How much people differ: points for a share or ratio, else a part of the usual value. */
  spread: number;
  /** Where each of the 16 counts begins. The last has no end. */
  steps?: number[];
};
export type StatList = {
  version: number;
  /** What the top and the bottom of each sum count. */
  sums: { key: string; top: string; bottom: string }[];
  stats: Stat[];
};
/**
 * The puck in one minute. A moment in no run has no place. Places are tenths of
 * a foot: the first whole, then steps. How: s seen, w worked out. Sure is 0 to
 * 100, speed tenths of a foot a second, free the chance nobody has it.
 */
export type PuckMinute = {
  runs: {
    from: number;
    x: number[];
    y: number[];
    how: string;
    sure: number[];
    speed: (number | null)[];
    free: number[];
  }[];
  /** Who could have it. First and last are moments of the minute. */
  who: [first: number, last: number, path: number, chance: number][];
  bends: [
    at: number,
    x: number,
    y: number,
    why: (typeof BENDS)[number],
    path: number | null,
  ][];
};
const ANSWERS = ["onTime", "recovery", "change", "pass"] as const;
const FACTS = ["feet", "took", "back"] as const;
/**
 * What the tracking says of one moment. says: 1 yes, 0 no, null not told. Weak: it
 * hangs on a guess and is never an answer by itself.
 */
export type Answer = {
  kind: (typeof ANSWERS)[number];
  /** Moment of the game. */
  at: number;
  path: number;
  shift: number | null;
  says: 0 | 1 | null;
  sure: number;
  weak: boolean;
  /** took is in tenths of a second. */
  facts: Partial<Record<(typeof FACTS)[number], number>>;
};
/** Each has a line in PARTS. */
export type PartName =
  | "places"
  | "body"
  | "movement"
  | "paths"
  | "shifts"
  | "clock"
  | "plays"
  | "tally"
  | "puck"
  | "scoreboard"
  | "answers";
/** A part's files by minute, one file at 0. Unknown on purpose: ask openRecord. */
export type Loaded = Partial<Record<PartName, Record<number, unknown>>>;

export const RATE = 10;
export const MINUTE = 60 * RATE;
export const headBytes = 16 * 1024;
/** Packed, everything together. */
export const recordBytes = 16 * 1024 ** 2;
const maxParts = 16;
const maxOf = 16; // Versions a make names.
const maxMinutes = 240;
const maxInMinute = 400;
const maxAtOnce = 40;
// Moments, over all paths of a minute.
const maxValues = 30_000;
const maxPaths = 20_000;
const maxPlays = 2_000;
const maxAnswers = 5_000;
const maxStops = 400;
const maxPeriods = 8;
const maxKeys = 200;
const maxRows = 40_000;
const maxBins = 6_000;
// Counts of a middle, and its steps.
const bins = 16;
const maxSum = 10_000_000;
const maxShifts = 4_000;
// Stretches of paths in a shift, and ways between.
const maxInShift = 1_000;
// Stretches of one path, and of all.
const maxOfPath = 400;
const maxStretches = 20_000;
// Of the puck in a minute: no more than its moments can make.
const maxRuns = MINUTE / 2;
const maxWho = 4 * MINUTE;
const maxBends = MINUTE;
/** The largest number a path can have. */
export const maxId = 2 ** 31 - 1;
/**
 * The highest code of a side. Up to 16 it is a shirt's color. 17 and 18 are the darker and the lighter of two teams whose
 * cloth has no color's name of its own: they tell the sides apart and are never shown. In sync with `UNNAMED` of the
 * film's form.
 */
export const maxSide = 18;
// Of the scoreboard: one in two seconds.
const maxPictures = maxMinutes * 30;
const maxChanges = 100;
const maxClock = 99 * 60 + 59;

const KINDS = ["skater", "goalie", "official", "other", "unknown"] as const;
const WHY = ["goal", "offside", "icing", "frozen", "period", "other"] as const;
const YES_NO = ["open", "net_side", "attacked"];
const BENDS = ["touch", "board", "net"] as const;
const NO_BOARD = ["no_board", "not_found", "not_followed", "dark"] as const;
const UNREAD = ["dark", "unsure", "stands", "before", "after"] as const;
/** The names each kind of play may hold, and the role it judges. */
export const PLAYS = {
  entry: {
    about: null,
    who: ["lead", "defender"],
    values: ["attackers", "defenders", "gap_ft", "zone_s"],
  },
  support: {
    about: null,
    who: ["lead", "mate"],
    values: ["apart_ft", "angle", "open"],
  },
  forecheck: {
    about: null,
    who: ["turns", "first", "second", "high"],
    values: ["in_zone", "first_ft", "second_ft", "high_ft"],
  },
  backcheck: {
    about: "back",
    who: ["late", "back"],
    values: ["behind_ft", "net_side", "took_s"],
  },
  change: {
    about: null,
    who: [
      ...(["off1", "off2", "off3", "off4", "off5", "off6"] as const),
      ...(["on1", "on2", "on3", "on4", "on5", "on6"] as const),
    ],
    values: ["off", "on", "cover", "attacked"],
  },
  // Attacks and pressure are examples, never counts: told only where the puck was seen, and
  // one battle may be several. One attack may be two with an unseen turnover between, so its
  // length is not to be used either. `held` is the mean chance, of 100, that who is said to
  // have had the puck had it, not how often such a play is right.
  attack: { about: null, who: [], values: ["ended", "held"] },
  pressure: {
    about: null,
    who: ["carrier", "presser"],
    values: ["gap_ft", "held"],
  },
} as const;

type Row = Record<string, unknown>;
const refused = () => new Error("Not a game record");

const row = (v: unknown): v is Row =>
  !!v && typeof v === "object" && !Array.isArray(v);
const number = (v: unknown, low: number, high: number): v is number =>
  typeof v === "number" && v >= low && v <= high;
const int = (v: unknown, low: number, high: number): v is number =>
  number(v, low, high) && Number.isInteger(v);
const list = (v: unknown, most: number): v is unknown[] =>
  Array.isArray(v) && v.length <= most;
const text = (v: unknown, form: RegExp): v is string =>
  typeof v === "string" && form.test(v);
const oneOf = (v: unknown, words: readonly unknown[]) => words.includes(v);
const side = (v: unknown) => oneOf(v, ["a", "b", null]);
const once = (ids: unknown[]) => new Set(ids).size === ids.length;
function fields(v: unknown, ...names: string[]): v is Row {
  return (
    row(v) &&
    Object.keys(v).length === names.length &&
    names.every((name) => Object.hasOwn(v, name))
  );
}

const MAKE = /^[0-9a-f]{12}$/;
const PART = /^[a-z]{1,16}$/;
const WORD = /^[A-Za-z0-9._:+-]{1,64}$/;
const NAME = /^[A-Za-z0-9._-]{1,128}$/;
const KEY = /^[a-z][a-z0-9_]{0,31}$/;

type AnyHead = Head | SentHead;
const moments = (head: AnyHead) => head.parts.places.files * MINUTE;

/** The head a job sends. A tally entry out of form costs what was counted, never the record. */
export function jobHead(v: unknown): Head | undefined {
  if (validHead(v)) return v;
  if (!row(v) || !row(v.parts)) return;
  const { tally: _, ...parts } = v.parts;
  const without = { ...v, parts };
  return validHead(without) ? without : undefined;
}

function made(v: unknown) {
  return (
    fields(v, "make", "of", "from", "files") &&
    text(v.make, MAKE) &&
    row(v.of) &&
    Object.keys(v.of).length <= maxOf &&
    Object.entries(v.of).every(([k, w]) => text(k, WORD) && text(w, WORD)) &&
    row(v.from) &&
    Object.keys(v.from).length <= maxParts &&
    Object.entries(v.from).every(([k, m]) => text(k, PART) && text(m, MAKE)) &&
    int(v.files, 1, maxMinutes)
  );
}

const filesOf = (name: PartName, seconds: number) =>
  PARTS[name].minutes ? Math.ceil(seconds / 60) : 1;

function parts(v: unknown, seconds: number) {
  if (
    !row(v) ||
    Object.keys(v).length > maxParts ||
    !["places", "movement", "paths"].every((name) => Object.hasOwn(v, name)) ||
    !Object.entries(v).every(([name, one]) => text(name, PART) && made(one))
  )
    return false;
  const all = v as Record<string, Made>;
  return Object.entries(all).every(
    ([name, one]) =>
      // A part of a later version is left alone.
      !isPart(name) ||
      (one.files === filesOf(name, seconds) &&
        Object.entries(one.from).every(
          ([k, make]) => Object.hasOwn(all, k) && all[k]?.make === make,
        ) &&
        (PARTS[name].needs ?? []).every((k) => Object.hasOwn(one.from, k))),
  );
}

const point = (v: unknown, length: number, width: number): v is XY =>
  list(v, 2) &&
  v.length === 2 &&
  number(v[0], 0, length) &&
  number(v[1], 0, width);

function rink(v: unknown) {
  if (
    !fields(
      v,
      ...["id", "version", "length", "width"],
      ...["goals", "blue", "dots", "off"],
    ) ||
    !text(v.id, NAME) ||
    !int(v.version, 1, 1_000_000)
  )
    return false;
  const { length, width, goals, blue, dots, off } = v;
  if (!number(length, 170, 215) || !number(width, 75, 105)) return false;
  const on = (p: unknown): p is XY => point(p, length, width);
  return (
    list(goals, 2) &&
    goals.length === 2 &&
    on(goals[0]) &&
    on(goals[1]) &&
    goals[0][0] < goals[1][0] &&
    list(blue, 2) &&
    blue.length === 2 &&
    number(blue[0], 0, length) &&
    number(blue[1], 0, length) &&
    blue[0] < blue[1] &&
    list(dots, 9) &&
    dots.length === 9 &&
    dots.every(on) &&
    dots.every((b, i) => {
      const a = dots[i - 1];
      return !a || a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    }) &&
    fields(off, "middle", "ends") &&
    number(off.middle, 0, 100) &&
    number(off.ends, 0, 100)
  );
}

const cam = (v: unknown) =>
  fields(v, "at", "yaw", "pitch", "roll", "off") &&
  list(v.at, 3) &&
  v.at.length === 3 &&
  v.at.every((n) => number(n, -1000, 1000)) &&
  [v.yaw, v.pitch, v.roll].every((n) => number(n, -6.3, 6.3)) &&
  number(v.off, 0, 100);

const kits = (v: unknown, sides: Record<string, unknown>) =>
  row(v) &&
  Object.entries(v).every(
    ([k, c]) =>
      (k === "a" || k === "b") &&
      sides[k] !== null &&
      typeof c === "string" &&
      /^#[0-9a-f]{6}$/.test(c),
  );

/** What is said of the puck, only where there is a puck part. */
const figure = (v: unknown, parts: unknown) =>
  fields(v, "there", "steady") &&
  number(v.there, 0, 1) &&
  typeof v.steady === "boolean" &&
  row(parts) &&
  Object.hasOwn(parts, "puck");

const versions = (v: unknown) =>
  fields(v, ...READ_PARTS) &&
  Object.values(v).every((n) => int(n, 0, 1_000_000));

const nets = (v: unknown) =>
  row(v) &&
  Object.entries(v).every(
    ([part, sha]) =>
      (part === "numbers" || part === "puck-judge") &&
      typeof sha === "string" &&
      /^([0-9a-f]{64}|failed|nothing)$/.test(sha),
  );

const forms = (v: unknown) =>
  fields(v, "numbers") && typeof v.numbers === "boolean";

function validBase(v: unknown): v is Row & { seconds: number } {
  return (
    row(v) &&
    fields(
      v,
      ...["v", "seconds", "rate", "looks", "rink", "cam", "sides", "parts"],
      ...(Object.hasOwn(v, "prior") ? ["prior"] : []),
      ...(Object.hasOwn(v, "kits") ? ["kits"] : []),
      ...(Object.hasOwn(v, "puck") ? ["puck"] : []),
      ...(Object.hasOwn(v, "versions") ? ["versions"] : []),
      ...(Object.hasOwn(v, "nets") ? ["nets"] : []),
      ...(Object.hasOwn(v, "forms") ? ["forms"] : []),
    ) &&
    v.v === 1 &&
    v.rate === RATE &&
    v.looks === 5 &&
    number(v.seconds, 0.001, maxMinutes * 60) &&
    rink(v.rink) &&
    cam(v.cam) &&
    fields(v.sides, "a", "b") &&
    [v.sides.a, v.sides.b].every((c) => c === null || int(c, 1, maxSide)) &&
    (!Object.hasOwn(v, "kits") || kits(v.kits, v.sides)) &&
    (!Object.hasOwn(v, "puck") || figure(v.puck, v.parts)) &&
    (!Object.hasOwn(v, "versions") || versions(v.versions)) &&
    (!Object.hasOwn(v, "nets") || nets(v.nets)) &&
    (!Object.hasOwn(v, "forms") || forms(v.forms))
  );
}

/** A part of a later version is left alone. */
export function validHead(v: unknown): v is Head {
  return (
    validBase(v) &&
    parts(v.parts, v.seconds) &&
    (!Object.hasOwn(v, "prior") || parts(v.prior, v.seconds)) &&
    JSON.stringify(v).length <= headBytes
  );
}

/**
 * The tally is for the figures made here, only a drawing opens bodies, and no
 * page shows the answers or the scoreboard yet. None is sent as it lies, and the
 * page is not told of them: one that is already open would lose the record over a
 * part it does not know.
 */
export const isSent = (
  name: unknown,
): name is Exclude<PartName, "tally" | "body" | "answers" | "scoreboard"> =>
  isPart(name) &&
  name !== "tally" &&
  name !== "answers" &&
  name !== "scoreboard" &&
  !PARTS[name].drawing;

export function sentHead(head: Head): SentHead {
  const {
    parts,
    prior: _,
    versions: __,
    nets: ___,
    forms: ____,
    ...rest
  } = head;
  const known = Object.entries(parts).filter(([name]) => isSent(name));
  return {
    ...rest,
    parts: Object.fromEntries(
      known.map(([name, { files }]) => [name, { files }]),
    ) as SentHead["parts"],
  };
}

export function validSentHead(v: unknown): v is SentHead {
  if (
    !validBase(v) ||
    Object.hasOwn(v, "prior") ||
    Object.hasOwn(v, "versions") ||
    Object.hasOwn(v, "nets") ||
    Object.hasOwn(v, "forms") ||
    !row(v.parts)
  )
    return false;
  const { seconds } = v;
  return (
    Object.hasOwn(v.parts, "places") &&
    Object.entries(v.parts).every(
      ([name, one]) =>
        isSent(name) &&
        fields(one, "files") &&
        one.files === filesOf(name, seconds),
    )
  );
}

/**
 * Counts before content: how many paths, how many moments, how many at once.
 * `first` gives a list of a row that has a value for every moment.
 */
function pathsOfMinute(
  v: unknown,
  first: (row: Row) => unknown,
  moments = MINUTE,
  most = maxValues,
): v is Row[] {
  if (!list(v, maxInMinute)) return false;
  let total = 0;
  const change = new Array<number>(moments + 1).fill(0);
  for (const one of v) {
    if (!row(one) || !int(one.id, 1, maxId) || !int(one.from, 0, moments - 1))
      return false;
    const values = first(one);
    if (!list(values, moments - one.from) || !values.length) return false;
    total += values.length;
    const end = one.from + values.length;
    change[one.from] = (change[one.from] ?? 0) + 1;
    change[end] = (change[end] ?? 0) - 1;
  }
  let here = 0;
  return (
    total <= most &&
    change.every((n) => {
      here += n;
      return here <= maxAtOnce;
    }) &&
    once(v.map((one) => (one as Row).id))
  );
}

const line = (v: unknown, size: number, low: number, high: number) =>
  list(v, size) && v.length === size && v.every((n) => int(n, low, high));

function steps(v: unknown, size: number, feet: number) {
  if (!list(v, size) || v.length !== size) return false;
  let at = 0;
  return v.every((step) => {
    if (!Number.isInteger(step)) return false;
    at += step as number;
    return at >= -500 && at <= (feet + 50) * 10;
  });
}

const places = (v: unknown, head: AnyHead) =>
  pathsOfMinute(v, (one) => one.x) &&
  v.every((one) => {
    const size = (one.x as unknown[]).length;
    return (
      fields(one, "id", "from", "x", "y", "how", "off") &&
      steps(one.x, size, head.rink.length) &&
      steps(one.y, size, head.rink.width) &&
      typeof one.how === "string" &&
      one.how.length === size &&
      /^[swf-]+$/.test(one.how) &&
      line(one.off, size, 0, 999) &&
      [...one.how].every((how, i) => {
        const [x, y, off] = [one.x, one.y, one.off].map(
          (values) => (values as number[])[i],
        );
        return how === "-" ? !x && !y && off === 0 : off !== 0;
      })
    );
  });

/** A value and how far off it may be are known together or not at all. */
const pair = (
  values: unknown,
  off: unknown,
  size: number,
  low: number,
  high: number,
) =>
  list(values, size) &&
  list(off, size) &&
  values.length === size &&
  off.length === size &&
  values.every((v, i) =>
    v === null ? off[i] === null : int(v, low, high) && int(off[i], 0, 999),
  );

const movement = (v: unknown) =>
  pathsOfMinute(v, (one) => one.speed) &&
  v.every((one) => {
    const size = (one.speed as unknown[]).length;
    return (
      fields(
        one,
        ...["id", "from", "speed", "speedOff", "accel", "accelOff"],
      ) &&
      pair(one.speed, one.speedOff, size, 0, 400) &&
      pair(one.accel, one.accelOff, size, -600, 600)
    );
  });

/** A reader may be given fewer paths, never other ones. No speed without a place. */
function movementFits(files: Record<number, unknown>, parts: Loaded) {
  return Object.entries(files).every(([n, rows]) => {
    const near = (parts.places?.[Number(n)] ?? []) as PathMinute[];
    const ways = new Map(near.map((way) => [way.id, way]));
    return (rows as MoveMinute[]).every((row) => {
      const way = ways.get(row.id);
      return (
        way?.from === row.from &&
        way.x.length === row.speed.length &&
        row.speed.every(
          (speed, i) =>
            way.how[i] !== "-" || (speed === null && row.accel[i] === null),
        )
      );
    });
  });
}

function paths(v: unknown, head: AnyHead) {
  const last = moments(head) - 1;
  return (
    list(v, maxPaths) &&
    v.every(
      (one) =>
        list(one, 7) &&
        one.length === 7 &&
        int(one[0], 1, maxId) &&
        oneOf(one[1], KINDS) &&
        int(one[2], 0, 100) &&
        side(one[3]) &&
        int(one[4], 0, 100) &&
        int(one[6], 0, last) &&
        int(one[5], 0, one[6]),
    ) &&
    once(v.map((one) => (one as unknown[])[0]))
  );
}

type Span = [first: number, last: number];
/** No two at one moment. */
const apart = (spans: Span[]) =>
  [...spans]
    .sort((a, b) => a[0] - b[0])
    .every((span, i, all) => i === 0 || (all[i - 1] as Span)[1] < span[0]);
const total = (counts: number[]) => counts.reduce((sum, n) => sum + n, 0);

function shift(v: unknown, head: AnyHead): v is Shift {
  if (
    !fields(
      v,
      ...["id", "side", "kind", "on"],
      ...["off", "parts", "sure", "fill"],
      ...(Object.hasOwn(v ?? {}, "mine") ? ["mine"] : []),
    ) ||
    (Object.hasOwn(v, "mine") && v.mine !== true) ||
    !int(v.id, 1, maxId) ||
    !side(v.side) ||
    !oneOf(v.kind, KINDS) ||
    !int(v.off, 0, moments(head) - 1) ||
    !int(v.on, 0, v.off) ||
    !list(v.parts, maxInShift) ||
    !v.parts.length ||
    !list(v.fill, maxInShift)
  )
    return false;
  const { on, off, parts, fill, sure } = v;
  const size = off - on + 1;
  if (
    !parts.every(
      (part) =>
        line(part, 3, 0, maxId) &&
        int((part as number[])[0], 1, maxId) &&
        int((part as number[])[2], on, off) &&
        int((part as number[])[1], on, (part as number[])[2] as number),
    ) ||
    !fill.every(
      (way) =>
        fields(way, "from", "x", "y") &&
        int(way.from, on, off) &&
        list(way.x, off - way.from + 1) &&
        way.x.length > 0 &&
        steps(way.x, way.x.length, head.rink.length) &&
        steps(way.y, way.x.length, head.rink.width),
    )
  )
    return false;
  const spans = [
    ...(parts as Shift["parts"]).map(([, a, b]): Span => [a, b]),
    ...(fill as Fill[]).map((w): Span => [w.from, w.from + w.x.length - 1]),
  ];
  return (
    apart(spans) &&
    total(spans.map(([a, b]) => b - a + 1)) === size &&
    list(sure, size) &&
    sure.every(
      (run) =>
        list(run, 2) &&
        run.length === 2 &&
        int(run[0], 0, 100) &&
        int(run[1], 1, size),
    ) &&
    (!sure.length || total((sure as Span[]).map(([, n]) => n)) === size)
  );
}

function stretches(shifts: Shift[]) {
  const of = new Map<number, Span[]>();
  for (const { parts } of shifts)
    for (const [path, first, last] of parts) {
      const spans = of.get(path);
      if (spans) spans.push([first, last]);
      else of.set(path, [[first, last]]);
    }
  return of;
}

function shifts(v: unknown, head: AnyHead) {
  if (!list(v, maxShifts) || !v.every((one) => shift(one, head))) return false;
  const rows = v as Shift[];
  const of = [...stretches(rows).values()];
  // A moment of a path is in one shift.
  return (
    once(rows.map((one) => one.id)) &&
    total(of.map((spans) => spans.length)) <= maxStretches &&
    of.every((spans) => spans.length <= maxOfPath && apart(spans))
  );
}

/** Stretches of paths there are, inside their first and last moment. */
function shiftsFit(files: Record<number, unknown>, parts: Loaded) {
  const rows = (parts.paths?.[0] ?? []) as PathRow[];
  const ends = new Map(rows.map((row) => [row[0], row]));
  return Object.values(files).every((file) =>
    [...stretches(file as Shift[])].every(([path, spans]) => {
      const end = ends.get(path);
      return !!end && spans.every(([a, b]) => end[5] <= a && b <= end[6]);
    }),
  );
}

const span = (v: Row, head: AnyHead) =>
  int(v.to, 0, moments(head)) && int(v.from, 0, v.to);

const clock = (v: unknown, head: AnyHead) =>
  fields(v, "periods", "stops") &&
  list(v.periods, maxPeriods) &&
  list(v.stops, maxStops) &&
  v.periods.every(
    (one) =>
      fields(one, "from", "to", "left") && span(one, head) && side(one.left),
  ) &&
  v.stops.every(
    (one) =>
      fields(one, "from", "to", "dot", "why", "sure") &&
      span(one, head) &&
      (one.dot === null || int(one.dot, 0, 8)) &&
      oneOf(one.why, [...WHY, null]) &&
      int(one.sure, 0, 100),
  );

function play(v: unknown, head: AnyHead) {
  if (
    !fields(
      v,
      ...["kind", "from", "to", "side"],
      ...["about", "who", "values", "seen"],
    ) ||
    typeof v.kind !== "string" ||
    !Object.hasOwn(PLAYS, v.kind) ||
    !span(v, head) ||
    !side(v.side) ||
    !row(v.who) ||
    !row(v.values) ||
    !int(v.seen, 0, 100)
  )
    return false;
  const names = PLAYS[v.kind as PlayKind];
  return (
    Object.entries(v.who).every(
      ([k, n]) => oneOf(k, names.who) && int(n, 1, maxId),
    ) &&
    Object.entries(v.values).every(
      ([k, n]) =>
        oneOf(k, names.values) &&
        (YES_NO.includes(k) ? int(n, 0, 1) : int(n, -10_000, 10_000)),
    ) &&
    (names.about === null
      ? v.about === null
      : int(v.about, 1, maxId) &&
        Object.hasOwn(v.who, names.about) &&
        v.who[names.about] === v.about)
  );
}

const plays = (v: unknown, head: AnyHead) =>
  list(v, maxPlays) && v.every((one) => play(one, head));

function answer(v: unknown, head: AnyHead) {
  return (
    fields(
      v,
      ...["kind", "at", "path", "shift", "says", "sure", "weak", "facts"],
    ) &&
    oneOf(v.kind, ANSWERS) &&
    int(v.at, 0, moments(head)) &&
    int(v.path, 1, maxId) &&
    (v.shift === null || int(v.shift, 1, maxId)) &&
    (v.says === null || int(v.says, 0, 1)) &&
    int(v.sure, 0, 100) &&
    v.weak === (v.kind === "pass") &&
    row(v.facts) &&
    Object.entries(v.facts).every(
      ([k, n]) => oneOf(k, FACTS) && int(n, -10_000, 10_000),
    )
  );
}

const answers = (v: unknown, head: AnyHead) =>
  list(v, maxAnswers) && v.every((one) => answer(one, head));

/** Shift, period and key of a row, each together once: twice would count double. */
const counted = (v: unknown[], keys: number) =>
  v.every((one) => {
    const [shift, period, key] = one as unknown[];
    return (
      int(shift, -1, maxId) &&
      int(period, 0, maxPeriods) &&
      int(key, 0, keys - 1)
    );
  }) &&
  once(
    v.map((one) => {
      const [shift, period, key] = one as [number, number, number];
      // One number for the three: joining them as text costs far more over a season.
      return ((shift + 1) * (maxPeriods + 1) + period) * maxKeys + key;
    }),
  );

const tally = (v: unknown) =>
  fields(v, "list", "keys", "rows", "bins") &&
  int(v.list, 1, 1_000_000) &&
  list(v.keys, maxKeys) &&
  v.keys.every((key) => text(key, KEY)) &&
  once(v.keys) &&
  list(v.rows, maxRows) &&
  list(v.bins, maxBins) &&
  v.rows.every(
    (one) =>
      list(one, 5) &&
      one.length === 5 &&
      line(one.slice(3), 2, -maxSum, maxSum),
  ) &&
  v.bins.every(
    (one) => list(one, 4) && one.length === 4 && line(one[3], bins, 0, maxSum),
  ) &&
  counted(v.rows, v.keys.length) &&
  counted(v.bins, v.keys.length);

/** Whether nothing in it is of a side that was not told apart. */
export const oneSided = ({ rows, bins }: Tally) =>
  [...rows, ...bins].every(([shift]) => shift >= 0);

/** What may be stored of it. */
export const isStoredTally = (v: unknown): v is Tally =>
  tally(v) && oneSided(v as Tally);

/** As `steps`, and never off the sheet: there is no puck out there. */
function onIce(v: unknown, size: number, feet: number) {
  if (!line(v, size, -maxId, maxId)) return false;
  let at = 0;
  return (v as number[]).every((n) => {
    at += n;
    return at >= 0 && at <= feet * 10;
  });
}

function puckRun(v: unknown, head: AnyHead) {
  if (
    !fields(v, "from", "x", "y", "how", "sure", "speed", "free") ||
    !int(v.from, 0, MINUTE - 1) ||
    !list(v.x, MINUTE - v.from) ||
    !v.x.length
  )
    return false;
  const { how, speed } = v;
  const size = v.x.length;
  return (
    onIce(v.x, size, head.rink.length) &&
    onIce(v.y, size, head.rink.width) &&
    typeof how === "string" &&
    how.length === size &&
    /^[sw]+$/.test(how) &&
    line(v.sure, size, 0, 100) &&
    line(v.free, size, 0, 100) &&
    list(speed, size) &&
    speed.length === size &&
    // A speed is a number of the game: only what is seen has one.
    speed.every((n, i) => n === null || (how[i] === "s" && int(n, 0, 1600)))
  );
}

function puck(v: unknown, head: AnyHead) {
  if (
    !fields(v, "runs", "who", "bends") ||
    !list(v.runs, maxRuns) ||
    !list(v.who, maxWho) ||
    !list(v.bends, maxBends) ||
    !v.runs.every((run) => puckRun(run, head))
  )
    return false;
  const runs = v.runs as PuckMinute["runs"];
  const { length, width } = head.rink;
  return (
    // One puck: a run starts after the one before.
    runs.every((run, i) => {
      const before = runs[i - 1];
      return !before || before.from + before.x.length <= run.from;
    }) &&
    v.who.every(
      (one) =>
        list(one, 4) &&
        one.length === 4 &&
        int(one[1], 0, MINUTE - 1) &&
        int(one[0], 0, one[1]) &&
        int(one[2], 1, maxId) &&
        int(one[3], 20, 100),
    ) &&
    // All stretches together: a reader asks about every moment of each.
    (v.who as number[][]).reduce(
      (sum, [first = 0, last = 0]) => sum + last - first + 1,
      0,
    ) <= maxWho &&
    v.bends.every(
      (one) =>
        list(one, 5) &&
        one.length === 5 &&
        int(one[0], 0, MINUTE - 1) &&
        int(one[1], 0, length * 10) &&
        int(one[2], 0, width * 10) &&
        oneOf(one[3], BENDS) &&
        (one[4] === null || (one[3] === "touch" && int(one[4], 1, maxId))),
    )
  );
}

/** Whoever could have it is a path there is: nobody who was left out. */
function puckFits(files: Record<number, unknown>, parts: Loaded) {
  const rows = (parts.paths?.[0] ?? []) as PathRow[];
  const ids = new Set(rows.map((one) => one[0]));
  return Object.values(files as Record<number, PuckMinute>).every(
    ({ who, bends }) =>
      who.every((one) => ids.has(one[2])) &&
      bends.every((one) => one[4] === null || ids.has(one[4])),
  );
}

const firstBody = (one: Row) =>
  Array.isArray(one.body) ? (one.body[0] as unknown) : undefined;

/** The envelope and the counts. What a version's rows hold is body.ts's. */
function body(v: unknown) {
  if (!fields(v, "v", "rows") || typeof v.v !== "number") return false;
  const good = Object.hasOwn(BODIES, v.v) ? BODIES[v.v] : undefined;
  return (
    !!good &&
    pathsOfMinute(v.rows, firstBody, bodyMoments, maxBodyMoments) &&
    v.rows.every(good)
  );
}

/** A field's runs cover every picture once. */
const shown = (v: unknown, pictures: number, low: number, high: number) =>
  list(v, pictures) &&
  v.every(
    (run) =>
      list(run, 2) &&
      run.length === 2 &&
      int(run[0], 1, pictures) &&
      (int(run[1], low, high) || oneOf(run[1], UNREAD)),
  ) &&
  v.reduce((sum: number, run) => sum + (run as Shown)[0], 0) === pictures;

function change(v: unknown, head: AnyHead) {
  if (
    !fields(
      v,
      ...["side", "from", "to", "after"],
      ...["by", "clock", "ran", "period"],
    ) ||
    !oneOf(v.side, ["home", "guest"]) ||
    !int(v.to, 1, 99) ||
    !int(v.from, 0, v.to - 1) ||
    !int(v.by, 1, moments(head)) ||
    !int(v.after, 0, v.by - 1) ||
    !list(v.clock, 2) ||
    v.clock.length !== 2 ||
    !v.clock.every((left) => left === null || int(left, 0, maxClock)) ||
    !(v.period === null || int(v.period, 1, 5))
  )
    return false;
  const [a, b] = v.clock;
  return v.ran === (a === null || b === null ? null : a !== b);
}

function scoreboard(v: unknown, head: AnyHead) {
  if (
    !fields(
      v,
      ...["v", "why", "at", "clock", "period"],
      ...["home", "guest", "periods", "changes"],
    ) ||
    v.v !== 1 ||
    !oneOf(v.why, [...NO_BOARD, null]) ||
    !list(v.at, maxPictures) ||
    !v.at.every((step, n) => int(step, n ? 1 : 0, moments(head))) ||
    (v.at as number[]).reduce((a, b) => a + b, 0) > moments(head) ||
    !shown(v.clock, v.at.length, 0, maxClock) ||
    !shown(v.period, v.at.length, 0, 5) ||
    !shown(v.home, v.at.length, 0, 99) ||
    !shown(v.guest, v.at.length, 0, 99) ||
    !list(v.periods, maxPeriods) ||
    !v.periods.every(
      (one) =>
        fields(one, "at", "period") &&
        int(one.at, 0, moments(head)) &&
        (one.period === null || int(one.period, 1, 5)),
    ) ||
    !list(v.changes, maxChanges) ||
    !v.changes.every((one) => change(one, head))
  )
    return false;
  const { why, at, periods, changes } = v as Scoreboard;
  return (
    periods.every((one, n) => !n || (periods[n - 1]?.at ?? 0) < one.at) &&
    changes.every((one, n) => !n || (changes[n - 1]?.by ?? 0) <= one.by) &&
    // A film without a readable board says why, and no more.
    (why === null) === at.length > 0 &&
    (why === null || !(periods.length || changes.length))
  );
}

type Part = {
  /** One file a minute, or one for the game. */
  minutes: boolean;
  good: (v: unknown, head: AnyHead) => boolean;
  /** All its files against the other parts, once each has passed by itself. */
  fits?: (files: Record<number, unknown>, parts: Loaded) => boolean;
  /** Only a drawing opens it: nothing that judges, counts or moves is handed it. */
  drawing?: true;
  /** The most bytes of a file, where not the usual. */
  bytes?: { packed: number; unpacked: number };
  /** Parts its make must name. */
  needs?: PartName[];
};
/** A new part is a name above, a line here and a line in form.py. */
export const PARTS: Record<PartName, Part> = {
  places: { minutes: true, good: places },
  movement: { minutes: true, good: movement, fits: movementFits },
  paths: { minutes: false, good: paths },
  body: {
    minutes: true,
    good: body,
    fits: bodyFits,
    drawing: true,
    bytes: { packed: 320 * 1024, unpacked: 1536 * 1024 },
    needs: ["places", "paths"],
  },
  shifts: { minutes: false, good: shifts, fits: shiftsFit },
  clock: { minutes: false, good: clock },
  plays: { minutes: false, good: plays },
  tally: { minutes: false, good: tally },
  puck: { minutes: true, good: puck, fits: puckFits },
  scoreboard: { minutes: false, good: scoreboard },
  answers: {
    minutes: false,
    good: answers,
    needs: ["places", "paths", "shifts", "clock", "puck"],
  },
};

export const isPart = (name: unknown): name is PartName =>
  typeof name === "string" && Object.hasOwn(PARTS, name);
/** The most bytes of one file. */
export const partBytes = (name: PartName) =>
  PARTS[name].bytes ??
  (PARTS[name].minutes
    ? { packed: 128 * 1024, unpacked: 512 * 1024 }
    : { packed: 512 * 1024, unpacked: 2 * 1024 ** 2 });

export function validPart(name: PartName, v: unknown, head: AnyHead): boolean {
  return isPart(name) && PARTS[name].good(v, head);
}

/** Every part by itself, then with the others. Throws. */
export function checkParts(parts: Loaded, head: AnyHead): Loaded {
  for (const [name, files] of Object.entries(parts)) {
    const most = isPart(name) ? head.parts[name]?.files : undefined;
    if (!isPart(name) || !most) throw new Error("Not a part of this record");
    for (const [n, value] of Object.entries(files)) {
      if (!/^\d{1,3}$/.test(n) || Number(n) >= most)
        throw new Error("Not a file of a record");
      if (!validPart(name, value, head)) throw refused();
    }
  }
  for (const [name, files] of Object.entries(parts))
    if (PARTS[name as PartName].fits?.(files, parts) === false)
      throw new Error(`The ${name} do not fit the other parts`);
  return parts;
}

function json(data: BufferSource): unknown {
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data),
    );
  } catch {
    throw refused();
  }
}

/** head.json as it lies: its size first. */
export function readHead(data: ArrayBuffer): Head {
  const v = data.byteLength <= headBytes && json(data);
  if (!validHead(v)) throw refused();
  return v;
}

/** One checked file. */
export async function unpackPart(
  name: PartName,
  data: ArrayBuffer,
  head: AnyHead,
): Promise<unknown> {
  if (!isPart(name)) throw refused();
  const v = await unpackJson(data, partBytes(name));
  if (!validPart(name, v, head)) throw refused();
  return v;
}

/** Unpacking stops at the limit, however much is in it. */
export async function unpackJson(
  data: ArrayBuffer,
  { packed, unpacked }: { packed: number; unpacked: number },
): Promise<unknown> {
  if (data.byteLength < 18 || data.byteLength > packed) throw refused();
  const plain = new Uint8Array(unpacked);
  let size = 0;
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > unpacked) {
        await reader.cancel();
        throw refused();
      }
      plain.set(value, size);
      size += value.length;
    }
  } catch {
    throw refused();
  }
  // Not every runtime says that a file was cut or goes on after its end.
  if (new DataView(data).getUint32(data.byteLength - 4, true) !== size)
    throw refused();
  return json(plain.subarray(0, size));
}

// A film's own replay folder, that of a later reading in it, or the one among a job's clips.
const folder = (prefix: string) => {
  if (
    !/^(replays\/[\w-]{1,128}\/[\w-]{1,128}(\/[0-9a-f]{12})?|clips\/[\w-]{1,128}\/[\w-]{1,128}\/replay)\/$/.test(
      prefix,
    )
  )
    throw new Error("Not a replay's folder");
  return `${prefix}record/`;
};

export const headKey = (prefix: string) => `${folder(prefix)}head.json`;

/** A file's place, from checked words only. `files` is the head's count. */
export function recordKey(
  prefix: string,
  part: PartName,
  make: string,
  n: number,
  files: number,
): string {
  if (
    !isPart(part) ||
    !text(make, MAKE) ||
    !int(files, 1, maxMinutes) ||
    !int(n, 0, (PARTS[part].minutes ? files : 1) - 1)
  )
    throw new Error("Not a file of a record");
  return `${folder(prefix)}${part}-${make}/${n}.gz`;
}

/** Drawings count y from the far boards, the record from the near ones. */
export const drawn = ([x, y]: XY, width: number): XY => [x, width - y];
