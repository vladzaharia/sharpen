import { localSeconds } from "../../../../packages/ui/src/date-values";
import type { BudgetQuote } from "../../../../src/team/coaching/budget";
import type { PracticePerson } from "../../../../src/team/coaching/practice-api";
import type { ScoutGame } from "../../../../src/team/coaching/scout";
import type { Angle, Side } from "../../../../src/team/coaching/topics";
import type {
  Assignment,
  JerseyColors,
  Recording,
  RunRequest,
  ScoutFixture,
  VideoOptions,
} from "../../../../src/team/coaching/video-api";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";

export type Target = { game?: Game; recent?: ScoutGame };
export type Game = VideoOptions["games"][number];
export const gameTitle = (game: Game) =>
  game.opponent.trim() ||
  (game.kind === "scrimmage"
    ? "Scrimmage"
    : game.kind === "practice"
      ? "Practice"
      : "Game");

export type Player = {
  personId: string;
  number: string;
  role: "" | "skater" | "goalie";
};
export type Source = { angle: Angle; file: File; offset: string };
export type Draft = {
  level: RunRequest["level"];
  home: string;
  away: string;
  date: string;
  time: string;
  minutes: string;
  side?: Side;
  colors: JerseyColors;
  kitsConfirmed: boolean;
  players: Player[];
  playersConfirmed: boolean;
  recording?: Recording;
  sources: Source[];
};
export type Edit = (changes: Partial<Draft>) => void;

export class FilmError extends Error {
  constructor(
    readonly code:
      | "fixture"
      | "kit"
      | "player"
      | "source"
      | "duration"
      | "quote",
    message: string,
  ) {
    super(message);
    this.name = "FilmError";
  }
}

export const internal = (game?: Game) =>
  game?.kind === "practice" || game?.kind === "scrimmage";
export function kits(side?: Side, ours?: JerseyColors): JerseyColors {
  // Both saved jerseys belong to us. The opponent's colors are always a separate observation.
  return {
    home: side === "home" && ours ? ours.home : { primary: "", secondary: "" },
    away: side === "away" && ours ? ours.away : { primary: "", secondary: "" },
  };
}
export function initial(
  { game, recent }: Target,
  options: VideoOptions,
): Draft {
  const side = internal(game) ? undefined : game?.side;
  return {
    level: game ? "own" : "medium",
    home: recent?.homeName ?? "",
    away: recent?.awayName ?? "",
    date: "",
    time: "",
    minutes: "",
    side,
    colors: kits(side, options.colors),
    kitsConfirmed: false,
    players: [],
    playersConfirmed: false,
    recording:
      options.livebarn && (recent || !options.upload)
        ? liveBarn({ game, recent })
        : undefined,
    sources: [],
  };
}
export function liveBarn({ game, recent }: Target): Recording {
  return {
    venue: recent?.venue ?? game?.rink ?? "",
    surface: recent?.surface ?? "",
    view: "auto",
  };
}

function scouting(d: Draft): ScoutFixture {
  const home = d.home.trim(),
    away = d.away.trim();
  const startsAt = localSeconds(d.date, d.time, DEFAULT_TIMEZONE);
  if (!home || !away || home.toLowerCase() === away.toLowerCase())
    throw new FilmError("fixture", "Choose two different teams.");
  if (startsAt === null)
    throw new FilmError(
      "fixture",
      "Choose a valid, unambiguous Pacific start time.",
    );
  return { home, away, startsAt, minutes: Number(d.minutes) };
}

export function assignment(
  d: Draft,
  game: Game | undefined,
  roster: PracticePerson[],
): Assignment {
  const skaters = game?.kind === "scrimmage";
  const expectedSide = game && !internal(game) ? d.side : "home";
  if (
    !expectedSide ||
    (game?.side && !internal(game) && game.side !== expectedSide)
  )
    throw new FilmError("kit", "Confirm your team’s side for this game.");
  const numbers = game
    ? d.players.map((p) => {
        if (
          !d.playersConfirmed ||
          !roster.some((r) => r.id === p.personId) ||
          !/^\d{1,2}$/.test(p.number) ||
          !p.role ||
          (skaters && p.role === "goalie")
        )
          throw new FilmError(
            "player",
            "Confirm each player’s number and role.",
          );
        return {
          personId: p.personId,
          number: Number(p.number),
          goalie: p.role === "goalie",
        };
      })
    : [];
  if (
    numbers.length > 50 ||
    new Set(numbers.map((p) => p.number)).size !== numbers.length ||
    new Set(numbers.map((p) => p.personId)).size !== numbers.length
  )
    throw new FilmError("player", "Use each player and number once.");
  if (internal(game)) return { expectedSide, numbers };
  const { home, away } = d.colors;
  if (
    !d.kitsConfirmed ||
    ![home.primary, home.secondary, away.primary, away.secondary].every(
      (color) => /^#[\da-f]{6}$/i.test(color),
    )
  )
    throw new FilmError(
      "kit",
      "Confirm both teams’ jersey colors for this game.",
    );
  if (
    home.primary.toLowerCase() === away.primary.toLowerCase() &&
    home.secondary.toLowerCase() === away.secondary.toLowerCase()
  )
    throw new FilmError("kit", "Use a distinguishing color for each team.");
  return { expectedSide, colors: d.colors, numbers };
}

export function prepare(
  d: Draft,
  { game, recent }: Target,
  roster: PracticePerson[],
  options: VideoOptions,
  now: number,
) {
  if ((d.level === "own") !== !!game)
    throw new FilmError("fixture", "Choose a game.");
  const fixture = game
    ? undefined
    : recent
      ? {
          key: recent.key,
          home: recent.home,
          away: recent.away,
          startsAt: recent.startsAt,
          minutes: recent.minutes,
        }
      : scouting(d);
  const seconds = game
    ? game.endsAt - game.startsAt
    : (fixture?.minutes ?? 0) * 60;
  if (
    !Number.isInteger(seconds) ||
    seconds <= 0 ||
    seconds > 180 * 60 ||
    (fixture && !Number.isInteger(fixture.minutes))
  )
    throw new FilmError("fixture", "Choose a game up to 180 minutes long.");
  const startsAt = game?.startsAt ?? fixture?.startsAt;
  if (
    startsAt === undefined ||
    !Number.isSafeInteger(startsAt) ||
    startsAt + seconds > now ||
    startsAt < now - 180 * 86400
  )
    throw new FilmError(
      "fixture",
      "Choose a completed game from the last 180 days.",
    );
  const recording = d.recording && {
    ...d.recording,
    venue: d.recording.venue.trim(),
    surface: d.recording.surface.trim(),
  };
  if (
    recording &&
    (!options.livebarn || !recording.venue || !recording.surface)
  )
    throw new FilmError("source", "Enter the exact LiveBarn venue and sheet.");
  if (!recording && !d.sources.some((s) => s.angle === "rink"))
    throw new FilmError(
      "source",
      options.livebarn
        ? "Choose LiveBarn or add a rink video."
        : "Add a rink video.",
    );
  if (
    (!options.upload && d.sources.length) ||
    (d.sources.some((s) => s.angle === "goalie") &&
      (!game || game.kind === "scrimmage"))
  )
    throw new FilmError("source", "Choose a rink video for this session.");
  const request: Omit<RunRequest, "id" | "feeds"> = {
    level: d.level,
    ...(game ? { gameId: game.id } : { fixture }),
    recording,
    assignment: assignment(d, game, roster),
  };
  return {
    request,
    seconds,
    blocks: recording
      ? Math.ceil((startsAt + seconds) / 1800) - Math.floor(startsAt / 1800)
      : 0,
  };
}

export type Offer = { title: string; request: RunRequest; quote: BudgetQuote };
export function available({ budget, billed, livebarn, upload }: VideoOptions) {
  return billed && budget.configured && (livebarn || upload);
}

/** This is the only path from a reviewed quote to a chargeable request. */
export function paidRequest(options: VideoOptions, { quote, request }: Offer) {
  const { budget } = options;
  const pool = request.level === "own" ? budget.own : budget.scout;
  if (
    !available(options) ||
    quote.state !== "quoted" ||
    quote.duplicate !== false ||
    quote.teamId !== budget.teamId ||
    quote.month !== budget.month ||
    quote.jobId !== request.id ||
    quote.level !== request.level ||
    !Number.isSafeInteger(quote.totalMicros) ||
    quote.totalMicros < 0 ||
    quote.totalMicros > pool.availableMicros ||
    (request.recording && !options.livebarn) ||
    (request.feeds.length && !options.upload)
  )
    throw new FilmError(
      "quote",
      "The price or availability changed. Check the cost again.",
    );
  return {
    team: budget.teamId,
    action: "run" as const,
    request,
    ceiling: quote.totalMicros,
  };
}
