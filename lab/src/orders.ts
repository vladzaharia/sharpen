import { Temporal } from "@js-temporal/polyfill";
import list from "../leagues.json";
import { instantOf } from "./allowed";
import { PARTS, type Part, type Side } from "./rules";

// What the machine at home is asked to do next. A reading comes first; what else a night holds is added to `nextOrder`.

const minute = 60_000;
/** A reading is begun only with this much of the night left. */
export const READING_NEEDS = 45 * minute;
/** Interrupted this often in one night, a film waits for the next. */
const CUTS = 2;
/** Failed this often with one film program, a film rests until there is another. */
export const TRIES = 3;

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
  /** `offset`: how far into its game the first picture is, in seconds. */
  whole: Given & { offset: number };
  /** `record` alone, without cuts, is a second reading. */
  keep: (Part | "record")[];
  weights?: Partial<Record<Part, Net>>;
};
/** What the film program made, fetched by `GET /made/<name>`. */
export type Made = { name: string; bytes: number; sha256: string };
/** `GET /status` while it works, and at its end. */
export type Progress = {
  state: "running";
  step: string;
  done: number;
  of: number;
  checkpoint?: Made;
};
export type Result =
  { state: "complete"; files: Made[] } | { state: "failed"; error: string };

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
  file: string;
  bytes: number;
  sha256: string;
  piece_offset: number | null;
  /** Of the film program that is online. */
  tries: number;
  /** In this night. */
  cuts: number;
};

export type Idle = "no_film" | "no_time" | "resting";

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
  const [first] = ready.sort(
    (a, b) =>
      teaches(a) - teaches(b) ||
      a.starts_at.localeCompare(b.starts_at) ||
      a.game.localeCompare(b.game),
  );
  if (!first) return "resting";
  return until - now < READING_NEEDS ? "no_time" : first;
}

/** The program is not told who dressed: it must read an exam without knowing the answers. */
export function lessonsOrder(film: Unread): LessonsOrder {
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
    whole: {
      file: 0,
      name: "film",
      bytes: film.bytes,
      sha256: film.sha256,
      offset: film.piece_offset ?? 0,
    },
    keep: [...PARTS],
  };
}
