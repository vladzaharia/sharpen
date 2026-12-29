import { Temporal } from "@js-temporal/polyfill";
import list from "../leagues.json";
import { instantOf } from "./allowed";
import { PARTS, type Part, type Side } from "./rules";

// What a machine of our own is asked to do next. A reading comes first (`nextOrder`), then teaching (rounds.ts).

const minute = 60_000;
/** A reading is begun only with this much of the night left. */
export const READING_NEEDS = 45 * minute;
/** Interrupted this often in one night, a film waits for the next. */
export const CUTS = 2;
/** Failed this often with one film program, a film rests until there is another. */
export const TRIES = 3;
/**
 * Kent Valley and Everett's main arena: no map of them came of their films so far (video/vision/rinks). Without one a
 * reading fails at its very end, so their films rest until the release that brings the map takes the sheet from here.
 * Any other sheet is tried.
 */
export const UNMAPPED = [6, 9];
/** Not to be read in so many nights in a row, a head counts as missing. */
export const HEAD_NIGHTS = 5;

/** A whole file handed to the film program by `PUT /give/<file>`. */
export type Given = {
  file: number;
  name: string;
  bytes: number;
  sha256: string;
};
export type Net = {
  sha256: string;
  bytes: number;
  chip?: { sha256: string; bytes: number };
};
/** `POST /run`: the order of a record alone, for a film in one file. */
export type LessonsOrder = {
  level: "own";
  kind: "game";
  startsAt: number;
  endsAt: number;
  footageMinutes: number;
  downloads: 0;
  upgrade: false;
  numbers: [];
  expectedSide: "home";
  maxClips: 0;
  openaiMicros: 0;
  feeds: [];
  recording: { venue: string; surface: string; view: "pano" };
  recordOnly: true;
  saved: [];
  /** The film's pieces in order. `offset`: how far into its game a piece's first picture is, in seconds. */
  whole: (Given & { offset: number; seconds: number; nominal?: true })[];
  /** `record` alone, without cuts, is a second reading. */
  keep: (Part | "record")[];
  weights?: Partial<Record<Part, Net>>;
};
/** What the film program made, fetched by `GET /made/<name>`. */
export type Made = { name: string; bytes: number; sha256: string };
export type Told = { step: string; done: number; of: number };
/** `GET /status` while it works, and at its end. */
export type Progress = Told & {
  state: "running";
  checkpoint?: Made;
  /** Teaching: the lessons that are finished, so that an end before its time loses none. */
  files?: Made[];
};
export type Result =
  | { state: "complete"; files: Made[]; said?: Said }
  | { state: "failed"; error: string };

/** Where a file lies: in the bucket of the networks (`net`), or in that of the films. */
export type Spot = { net?: true; key: string };
export type Place = Spot & { stored: boolean };
export type Gift = Spot & { given: Given };

/** Who made a reading of a trial: the network that is live, the new one, or the floor. */
export type Role = "old" | "new" | "floor";
/** The readings of one game side by side, and the counts of those before it (`compare.py`). */
export type Beside = {
  stage: "trial" | "watch";
  /** Whether the trial said yes before its last game. In a watch alone. */
  early?: boolean;
  /** `onnx`: the network itself, which the puck's comparison opens. */
  readings: Partial<
    Record<
      Role,
      { net: string; onnx?: Given; made: string; minutes: number | null }
    >
  >;
  earlier: Partial<Record<Role, object>>[];
};
/** `POST /run` of the teaching program: one turn of a round. It names no team and nobody. */
export type TeachOrder = {
  v: 1;
  round: string;
  part: Part;
  do: "round" | "form" | "compare";
  night: string;
  until: string;
  chip: true;
  base: { net: Given; onnx: Given; taught: string[] };
  games: Game[];
  exam?: { candidate: string; games: Game[] };
  history: History[];
  stock: { game: string; played: string }[];
  lessons: Given[];
  open?: Given;
  state?: Given;
  beside?: Beside;
};
export type Game = {
  game: string;
  played: string;
  side: Side;
  from: "league";
  answers: "own";
  files: Given[];
  /** The second reading, and the network it was made with. */
  again?: Given[];
  again_with?: string;
  /** The reading by the floor, in a trial. */
  floor?: Given[];
  dressed?: { home: number[]; away: number[] };
};
/** A round as the next ones see it. */
export type History = {
  round: string;
  part: Part;
  night: string;
  /** What it was taught on. */
  games: string[];
  base: string;
  exam?: string[];
  candidate?: string;
  passed?: boolean;
};
const SAID = [
  "nothing",
  "goes on",
  "wants reading",
  "wants exam",
  "waits",
  "passed",
  "failed",
  "refused",
  "broken",
  "counted",
  "unfit",
] as const;
const VERDICTS = ["on", "passed", "failed", "held", "back"] as const;
/** What the teaching program says at the end of a turn. */
export type Said = {
  state: (typeof SAID)[number];
  wants?: { games: string[]; candidate: string };
  before?: object;
  after?: object;
  /** Whether each was met. A form's are its measures. */
  bars?: Record<string, boolean | number>;
  taught_on?: string[];
  /** Of a comparison: the counts of each reading, and whether the trial or watch goes on. */
  counts?: Record<string, unknown>;
  verdict?: (typeof VERDICTS)[number];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const gamesOf = (value: unknown): string[] | null =>
  Array.isArray(value) &&
  value.length <= 1000 &&
  value.every((one) => typeof one === "string" && /^\d{1,12}$/.test(one)) &&
  new Set(value).size === value.length
    ? value
    : null;
/** Numbers alone, under names that are no game's number. Everything else is left behind. */
function countsOf(value: unknown, depth = 0): Record<string, unknown> {
  if (!isObject(value) || depth > 3) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([name]) => /^[a-z][a-zA-Z_ ]{0,39}$/.test(name))
      .slice(0, 100)
      .flatMap(([name, one]): [string, unknown][] =>
        Number.isFinite(one) || typeof one === "boolean"
          ? [[name, one]]
          : isObject(one)
            ? [[name, countsOf(one, depth + 1)]]
            : [],
      ),
  );
}
/** The program's answer in its own shape, or null. Its line in words is not kept. */
export function saidOf(value: unknown): Said | null {
  if (!isObject(value)) return null;
  const state = SAID.find((one) => one === value.state);
  const { wants, bars, taught_on } = value;
  const games = isObject(wants) && gamesOf(wants.games);
  const candidate = isObject(wants) && wants.candidate;
  const taught = gamesOf(taught_on);
  const verdict = VERDICTS.find((one) => one === value.verdict);
  if (
    !state ||
    (isGiven(wants) &&
      !(games && typeof candidate === "string" && SHA.test(candidate))) ||
    (isGiven(bars) &&
      !(
        isObject(bars) &&
        Object.entries(bars).every(
          ([bar, met]) =>
            bar.length <= 60 &&
            (typeof met === "boolean" || Number.isFinite(met)),
        )
      )) ||
    (isGiven(value.verdict) && !verdict) ||
    (isGiven(taught_on) && !taught)
  )
    return null;
  return {
    state,
    ...(games && { wants: { games, candidate: candidate as string } }),
    before: countsOf(value.before),
    after: countsOf(value.after),
    ...(isObject(bars) && { bars: bars as Said["bars"] }),
    ...(taught && { taught_on: taught }),
    ...(isObject(value.counts) && { counts: countsOf(value.counts) }),
    ...(verdict && { verdict }),
  };
}
const SHA = /^[0-9a-f]{64}$/;
const isGiven = (value: unknown) => value !== undefined && value !== null;
/** How far it says it is, or nothing. */
export function toldOf(value: Record<string, unknown>): Told | undefined {
  const { step, done, of } = value;
  const isCount = (one: unknown) =>
    Number.isSafeInteger(one) && Number(one) >= 0;
  return typeof step === "string" && isCount(done) && isCount(of)
    ? {
        step: /^[A-Za-z][A-Za-z0-9 ,.]{0,59}$/.test(step) ? step : "unknown",
        done: Number(done),
        of: Number(of),
      }
    : undefined;
}

export type Night = { day: string; from: number; until: number };
/** The night that is now, 1 to 7 AM where the machine stands, or null by day. */
export function nightOf(now: number): Night | null {
  const day = Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO("America/Los_Angeles")
    .toPlainDate()
    .toString();
  const from = instantOf(`${day}T01:00:00`);
  const until = instantOf(`${day}T07:00:00`);
  return now >= from && now < until ? { day, from, until } : null;
}

/** A saved league film no reading of which is kept. */
export type Unread = {
  film: string;
  game: string;
  sheet: number;
  starts_at: string;
  ends_at: string;
  numbers: Side;
  puck: Side;
  pieces: {
    file: string;
    bytes: number;
    sha256: string;
    offset: number;
    seconds: number;
    nominal?: true;
  }[];
  /** Of the film program that is online. */
  tries: number;
  /** In this night. */
  cuts: number;
};

/** `no_map`: the films left are all of rinks without a map, so nothing failed. `behind`: the machine asked with
 * another film program. */
export type Idle = "no_film" | "no_time" | "resting" | "no_map" | "behind";

/** The film to read now, or why there is none. */
export function nextOrder(
  films: Unread[],
  now: number,
  { until }: Night,
): Unread | Idle {
  if (!films.length) return "no_film";
  const ready = films.filter(({ tries, cuts }) => tries < TRIES && cuts < CUTS);
  const teaches = (film: Unread) =>
    PARTS.some((part) => film[part] === "teach") ? 0 : 1;
  // What failed once comes after what was never tried, so one bad film holds up no night.
  const [first] = ready.sort(
    (a, b) =>
      a.tries - b.tries ||
      teaches(a) - teaches(b) ||
      a.starts_at.localeCompare(b.starts_at) ||
      a.game.localeCompare(b.game),
  );
  if (!first)
    return films.every(({ sheet }) => UNMAPPED.includes(sheet))
      ? "no_map"
      : "resting";
  return until - now < READING_NEEDS ? "no_time" : first;
}

const asNet = ({ form, ...net }: Parameters<typeof lessonsOrder>[1][Part]) => ({
  ...net,
  ...(form && { chip: form }),
});

/**
 * The program is not told who dressed: it must read an exam without knowing the answers. `keep`: a second reading
 * is for one thing alone.
 */
export function lessonsOrder(
  film: Unread,
  nets: Record<Part, { sha256: string; bytes: number; form?: Net["chip"] }>,
  keep: LessonsOrder["keep"],
): LessonsOrder {
  const sheet = list.sheets.find(({ id }) => id === film.sheet);
  if (!sheet) throw new Error("No such sheet");
  const seconds = (instantOf(film.ends_at) - instantOf(film.starts_at)) / 1000;
  return {
    level: "own",
    kind: "game",
    startsAt: 0,
    endsAt: seconds,
    footageMinutes: Math.ceil(seconds / 60),
    downloads: 0,
    upgrade: false,
    numbers: [],
    expectedSide: "home",
    maxClips: 0,
    openaiMicros: 0,
    feeds: [],
    recording: {
      venue: String(sheet.venue),
      surface: String(sheet.surface),
      view: "pano",
    },
    recordOnly: true,
    saved: [],
    whole: film.pieces.map(({ file: _, ...piece }, file) => ({
      file,
      name: "film",
      ...piece,
    })),
    keep,
    weights: { numbers: asNet(nets.numbers), puck: asNet(nets.puck) },
  };
}
