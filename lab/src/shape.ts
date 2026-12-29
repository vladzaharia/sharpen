import type { RatingRow } from "../../src/team/coaching/rating-row";
import type {
  RateKind,
  Reason,
  Verdict,
} from "../../src/team/coaching/rating-types";
import type {
  Handed,
  SavedGame,
  SavedSheet,
} from "../../src/team/coaching/saved-sheet";
import { type Game, PURPOSES, type Purpose, type Side } from "./allowed";

/** A fixed word for the program. Never a detail. */
export class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly status = 409,
  ) {
    super(code);
  }
}

export const KINDS = [
  "film",
  "crops",
  "tracks",
  "labels",
  "prints",
  "export",
] as const;
// "label" is the folder of the label page, on the same Mac but not the films' own.
export const PLACES = ["bucket", "mac", "label"] as const;
// Fixed words, so that no reason can name a person.
export const OPEN_REASONS = [
  "check",
  "label",
  "train",
  "test",
  "scout",
] as const;
// The owner's list is looked at, counted on and taught on (the puck, never a person). Nobody labels it.
export const OPENS_FOR: Record<
  Purpose,
  readonly (typeof OPEN_REASONS)[number][]
> = {
  training: ["check", "label", "train"],
  test: ["check", "label", "test"],
  scouting: ["check", "scout", "test", "train"],
};
export const REMOVE_REASONS = [
  "person_asked",
  "team_asked",
  "rink_asked",
  "wrong_game",
] as const;

export const MAX_BYTES = 16 * 1024 ** 3;

type Fields = Record<string, unknown>;

const bad = () => new Refusal("bad_request", 400);

/** An object with exactly these keys. */
export function fields(value: unknown, keys: readonly string[]): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw bad();
  const found = Object.keys(value);
  if (found.length !== keys.length || !keys.every((key) => found.includes(key)))
    throw bad();
  return value as Fields;
}

export function whole(value: unknown, min: number, max: number): number {
  if (
    !Number.isSafeInteger(value) ||
    Number(value) < min ||
    Number(value) > max
  )
    throw bad();
  return Number(value);
}

export function text(value: unknown, pattern: RegExp): string {
  if (typeof value !== "string" || !pattern.test(value)) throw bad();
  return value;
}

export function oneOf<T extends string>(value: unknown, words: readonly T[]) {
  const word = words.find((known) => known === value);
  if (!word) throw bad();
  return word;
}

export function several(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw bad();
  return value;
}

export const id = (value: unknown) =>
  text(value, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const serverId = (value: unknown) => text(value, /^\d{17,20}$/);
export const hash = (value: unknown) => text(value, /^[0-9a-f]{64}$/);

function real(value: string, moment: string): string {
  const at = new Date(`${moment}Z`);
  if (Number.isNaN(at.valueOf()) || !at.toISOString().startsWith(moment))
    throw bad();
  return value;
}
export function day(value: unknown): string {
  const found = text(value, /^20\d\d-\d\d-\d\d$/);
  return real(found, `${found}T00:00:00`);
}
function time(value: unknown): string {
  const found = text(value, /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/);
  return real(found, found);
}

/** A team is known by its name: its id in the calendar changes every season. */
export function teamKey(name: string): string {
  const key = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  if (!key) throw bad();
  return key;
}
export const teamName = (value: unknown) => {
  const name = text(value, /^[^\p{Cc}]{1,80}$/u);
  teamKey(name);
  return name;
};

function side(value: unknown): Side {
  const found = fields(value, ["id", "name", "division"]);
  return {
    id: whole(found.id, 1, 1e9),
    name: teamName(found.name),
    division: whole(found.division, 1, 1e9),
  };
}

export function game(value: unknown): Game {
  const found = fields(value, [
    "calendar",
    "game",
    "type",
    "sheet",
    "start",
    "end",
    "home",
    "away",
    "purpose",
  ]);
  const start = time(found.start);
  const end = time(found.end);
  const minutes = (Date.parse(`${end}Z`) - Date.parse(`${start}Z`)) / 60_000;
  if (minutes < 30 || minutes > 180) throw bad();
  return {
    calendar: text(found.calendar, /^[a-z0-9-]{1,40}$/),
    game: whole(found.game, 1, 1e9),
    type: text(found.type, /^[a-z0-9]{1,8}$/i),
    sheet: whole(found.sheet, 1, 1e9),
    start,
    end,
    home: side(found.home),
    away: side(found.away),
    purpose: oneOf(found.purpose, PURPOSES),
  };
}

/** A film the app saves by itself: a sheet, and the start the calendar gives it, in seconds. */
export type FilmAt = { sheet: number; start: number };
/** One half hour of it, cut to the kept time. */
export type Piece = {
  /** The half hour's start, in seconds. */
  at: number;
  /** Seconds from the film's kept start. */
  offset: number;
  /** Seconds. */
  length: number;
  bytes: number;
  sha256: string;
};

/**
 * Seconds a piece may miss of its half hour, reach into the next, or be off the piece beside it: a
 * rink's cameras run on their own clock. `OVERRUN` in video/livebarn/planning.py, held equal by a test.
 */
export const GAP = 30;
/** Whether one piece ends where the next begins, with no more than that missing or filmed twice. */
export const joins = (until: number, from: number): boolean =>
  Math.abs(from - until) <= GAP;

/** The calendar's number travels with a film and is no key, so it is not read. */
export function filmAt(value: unknown): FilmAt {
  const given = typeof value === "object" && value ? value : {};
  const { game: _number, ...key } = given as Fields;
  const found = fields(key, ["sheet", "start"]);
  return {
    sheet: whole(found.sheet, 1, 1e9),
    start: whole(found.start, 1, 1e11),
  };
}

export const seconds = (value: unknown) => {
  if (typeof value !== "number" || !(value >= 0 && value <= 14_400))
    throw bad();
  return value;
};

export function piece(value: unknown): Piece {
  const found = fields(value, ["at", "offset", "length", "bytes", "sha256"]);
  return {
    at: whole(found.at, 1, 1e11),
    offset: seconds(found.offset),
    length: seconds(found.length),
    bytes: whole(found.bytes, 1, MAX_BYTES),
    sha256: hash(found.sha256),
  };
}

// The app's own lists, spelled out here so that the app's coaching does not run in this Worker. The types keep them whole.
export const RATE_REASONS: Record<RateKind, readonly Reason[]> = {
  play: ["notMe", "didntHappen", "notUseful"],
  review: ["notMe", "didntHappen", "notUseful"],
  habit: ["wrongTeam", "didntHappen", "notUseful"],
  lineup: ["wrongPosition", "notUseful"],
  step: ["notUseful"],
};
const KINDS_RATED = Object.keys(RATE_REASONS) as RateKind[];
const VERDICTS: readonly Verdict[] = ["up", "down"];
const MAKERS = ["tracking", "rules", "hosted"] as const;
const ROLES = ["skater", "goalie", "staff"] as const;

export function savedGame(value: unknown): SavedGame {
  const found = fields(value, ["start", "home", "away"]);
  return {
    start: text(found.start, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    home: teamName(found.home),
    away: teamName(found.away),
  };
}

function dressed(value: unknown) {
  const { skaters, goalies } = fields(value, ["skaters", "goalies"]);
  // A team's season: any sweater can be on it.
  const numbers = (list: unknown) =>
    several(list, 100).map((number) => whole(number, 0, 99));
  return { skaters: numbers(skaters), goalies: numbers(goalies) };
}
export function savedSheet(value: unknown): SavedSheet {
  const found = fields(value, ["home", "away"]);
  return { home: dressed(found.home), away: dressed(found.away) };
}

export function handedSheet(value: unknown): Handed {
  const { game, sheet } = fields(value, ["game", "sheet"]);
  return { game: whole(game, 0, 499), sheet: savedSheet(sheet) };
}

/** An object with these keys, any of those, and no other. */
function some(
  value: unknown,
  keys: readonly string[],
  may: readonly string[],
): Fields {
  const given = typeof value === "object" && value ? value : {};
  return fields(value, [...keys, ...may.filter((key) => key in given)]);
}

function ratedFilm(value: unknown): NonNullable<RatingRow["film"]> {
  const found = some(
    value,
    ["sheet", "start", "at", "side", "observed"],
    ["number", "known"],
  );
  if (typeof found.observed !== "boolean") throw bad();
  return {
    sheet: whole(found.sheet, 1, 1e9),
    start: whole(found.start, 1, 1e11),
    at: seconds(found.at),
    side: oneOf(found.side, ["us", "them"]),
    observed: found.observed,
    ...("number" in found && { number: whole(found.number, 0, 99) }),
    ...("known" in found && {
      known: oneOf(found.known, ["wrong", "right"] as const),
    }),
  };
}

/** One rating. No field takes words: each is a fixed one, a number, or a short mark without a space. */
export function rating(value: unknown): RatingRow {
  const found = some(
    value,
    ["id", "kind", "verdict", "maker", "made", "month"],
    ["reason", "topic", "step", "drill", "role", "film"],
  );
  const kind = oneOf(found.kind, KINDS_RATED);
  const verdict = oneOf(found.verdict, VERDICTS);
  const film = "film" in found ? ratedFilm(found.film) : undefined;
  // A reason belongs to a thumb down, film to a play, and a role never to a number: the two would point at one person.
  if (
    ("reason" in found && verdict !== "down") ||
    (film && kind !== "play") ||
    (film?.number !== undefined && "role" in found)
  )
    throw bad();
  const slug = /^[a-z0-9-]{1,60}$/;
  return {
    id: id(found.id),
    kind,
    verdict,
    maker: oneOf(found.maker, MAKERS),
    // The versions as the app wrote them down: hashes, model names and the marks of JSON.
    made: text(found.made, /^[A-Za-z0-9_.:,{}[\]"-]{1,2000}$/),
    month: text(found.month, /^20\d\d-(0[1-9]|1[0-2])$/),
    ...("reason" in found && {
      reason: oneOf(found.reason, RATE_REASONS[kind]),
    }),
    ...("topic" in found && {
      topic: text(
        found.topic,
        /^[a-z][A-Za-z0-9]{0,39}$/,
      ) as RatingRow["topic"],
    }),
    ...("step" in found && { step: text(found.step, slug) }),
    ...("drill" in found && { drill: text(found.drill, slug) }),
    ...("role" in found && { role: oneOf(found.role, ROLES) }),
    ...(film && { film }),
  };
}
