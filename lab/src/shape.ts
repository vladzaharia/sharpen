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
// Film for scouting is looked at. Nothing is taught, tested or labelled with it.
export const OPENS_FOR: Record<
  Purpose,
  readonly (typeof OPEN_REASONS)[number][]
> = {
  training: ["check", "label", "train"],
  test: ["check", "label", "test"],
  scouting: ["check", "scout"],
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
