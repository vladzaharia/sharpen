import { localSeconds } from "../../../../packages/ui/src/date-values";
import { jerseyColors } from "../../../../src/core/jerseys";
import { gameRecording } from "../../../../src/team/coaching/ice-rinks";
import type { PracticePerson } from "../../../../src/team/coaching/practice-api";
import {
  printKey,
  validColor,
} from "../../../../src/team/coaching/replay-print";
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

export type Target = {
  game?: Game;
  recent?: ScoutGame;
  depth?: "medium" | "deep";
};
export type Game = VideoOptions["games"][number];
/** Only an unscoped visit may default to the latest game. Resolve the ID
 * against the destination's current options on every refresh. */
export function selectedGame(games: Game[], id?: string) {
  if (id === undefined) return games[0];
  const matches = games.filter((g) => g.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

// A goalie camera has a narrower fixture window than team film. Player
// eligibility still comes from the separate authorized camera read.
export function cameraGame({ kind, startsAt, endsAt }: Game) {
  const seconds = endsAt - startsAt;
  return (
    ["game", "playoff", "practice"].includes(kind) &&
    seconds >= 1 &&
    seconds <= 10800
  );
}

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
  color?: number;
  role: "" | "skater" | "goalie";
};
export type Source = {
  panorama?: boolean;
  angle: Angle;
  file: File;
  offset: string;
};
export type Draft = {
  level: RunRequest["level"];
  skills?: boolean;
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
  /** A person switched LiveBarn, or typed its venue or sheet. */
  recordingChosen?: boolean;
  sources: Source[];
};
export type Edit = (changes: Partial<Draft>) => void;

export class FilmError extends Error {
  /** Its message is a sentence for a person. */
  readonly written = true;
  constructor(
    readonly code:
      | "fixture"
      | "kit"
      | "player"
      | "source"
      | "duration"
      | "review",
    message: string,
  ) {
    super(message);
    this.name = "FilmError";
  }
}

export const internal = (game?: Game) =>
  game?.kind === "practice" ||
  game?.kind === "scrimmage" ||
  game?.kind === "stick-puck" ||
  game?.kind === "drop-in";
export function kits(side?: Side, ours?: JerseyColors): JerseyColors {
  // Both saved jerseys belong to us. The opponent's colors are always a separate observation.
  return {
    home: side === "home" && ours ? ours.home : { primary: "", secondary: "" },
    away: side === "away" && ours ? ours.away : { primary: "", secondary: "" },
  };
}

function proposedPlayers(
  game: Game,
  options: VideoOptions,
  roster: PracticePerson[],
): Player[] {
  // Never seed from another date, a saved target or the general roster.
  if (!["game", "playoff", "scrimmage"].includes(game.kind)) return [];
  const current = options.games.find(
    (g) =>
      g.id === game.id &&
      g.kind === game.kind &&
      g.startsAt === game.startsAt &&
      g.endsAt === game.endsAt &&
      g.opponent === game.opponent &&
      g.rink === game.rink &&
      g.side === game.side,
  );
  const players = current?.players;
  if (!Array.isArray(players) || players.length > 50) return [];
  const allowed = new Set(roster.map((r) => r.id));
  return players.flatMap((p, i) => {
    if (
      !p?.personId ||
      !allowed.has(p.personId) ||
      typeof p.number !== "string" ||
      !/^\d{1,2}$/.test(p.number) ||
      (p.role !== "skater" && p.role !== "goalie") ||
      (game.kind === "scrimmage" && p.role === "goalie") ||
      players.some(
        (other, j) =>
          j !== i &&
          (other?.personId === p.personId ||
            (!internal(game) && Number(other?.number) === Number(p.number))),
      )
    )
      return [];
    // Only these three fields are proposals. A sweater needs a fresh choice.
    return [
      { personId: p.personId, number: String(Number(p.number)), role: p.role },
    ];
  });
}

export function teamDraft(game: Game | undefined, ours?: JerseyColors): Draft {
  const side = internal(game) ? undefined : game?.side;
  return {
    level: game ? "own" : "medium",
    home: "",
    away: "",
    date: "",
    time: "",
    minutes: "",
    side,
    colors: kits(side, ours),
    kitsConfirmed: false,
    players: [],
    playersConfirmed: false,
    sources: [],
  };
}

export function initial(
  { game, recent, depth }: Target,
  options: VideoOptions,
  roster: PracticePerson[] = [],
): Draft {
  return {
    ...teamDraft(game, options.colors),
    level: game ? "own" : (depth ?? "medium"),
    home: recent?.homeName ?? "",
    away: recent?.awayName ?? "",
    players:
      game && !recent && available(options)
        ? proposedPlayers(game, options, roster)
        : [],
    playersConfirmed: false,
    recording:
      options.livebarn &&
      (recent || !options.upload || (game && game.kind !== "practice"))
        ? liveBarn({ game, recent })
        : undefined,
  };
}
export function liveBarn({ game, recent }: Target): Recording {
  const sheet = game && gameRecording(game.rink);
  return {
    venue: recent?.venue ?? sheet?.venue ?? game?.rink ?? "",
    surface: recent?.surface ?? sheet?.surface ?? "",
    view: "pano",
  };
}

/** A new rink file replaces a LiveBarn choice nobody touched, so an upload doesn't order the recording too. */
export function withSources(d: Draft, sources: Source[]): Partial<Draft> {
  const added = sources.some(
    (s) => s.angle === "rink" && !d.sources.some((o) => o.file === s.file),
  );
  return {
    sources,
    ...(added && !d.recordingChosen && { recording: undefined }),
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
  const session = internal(game);
  const expectedSide = game && !session ? d.side : "home";
  if (!expectedSide || (game?.side && !session && game.side !== expectedSide))
    throw new FilmError("kit", "Confirm your team’s side for this game.");
  const numbers = game
    ? d.players.map((p) => {
        if (session && !validColor(p.color))
          throw new FilmError("player", "Choose a sweater color.");
        if (
          !d.playersConfirmed ||
          (!session && p.color !== undefined) ||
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
          ...(session && { color: p.color }),
        };
      })
    : [];
  if (
    numbers.length > 50 ||
    new Set(numbers.map((n) => printKey(n.number, n.color))).size !==
      numbers.length ||
    new Set(numbers.map((p) => p.personId)).size !== numbers.length
  )
    throw new FilmError(
      "player",
      session
        ? "Use each number once per sweater color."
        : "Use each player and number once.",
    );
  if (session) return { expectedSide, numbers };
  const colors = jerseyColors(d.colors);
  if (!d.kitsConfirmed || !colors)
    throw new FilmError(
      "kit",
      "Confirm both teams’ jersey colors for this game.",
    );
  const { home, away } = colors;
  if (Object.values(home).sort().join() === Object.values(away).sort().join())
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
    ...(game?.kind === "practice" && d.skills && { skills: true as const }),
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

export function available({ enabled, livebarn, upload }: VideoOptions) {
  return enabled && (livebarn || upload);
}
