// The picture of a scheduled game, read from the database.
import { Temporal } from "@js-temporal/polyfill";
import { clock } from "../core/game-clock";
import type { Core } from "../core/module";
import type { CardGame } from "../team/card";
import { clubLetters, teamClub } from "./club";
import type { GameSpec, PictureClub, PictureSpec } from "./spec";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const KINDS: Record<string, string> = {
  practice: "practice",
  scrimmage: "scrimmage",
};

/** "Iceplex 2" and "Iceplex, Rink 2" are Rink 2 of the Iceplex; a rink with no number is only its name. */
export function rinkOf(rink: string): { rink: string; arena?: string } {
  const parts = rink.split(", ");
  const last = parts.at(-1) ?? "";
  if (parts.length > 1) return { rink: last, arena: parts[0] };
  const [, arena, number] = /^(.*\S)\s+(\d{1,2})$/.exec(last) ?? [];
  return arena && !/^(rink|sheet|pad|ice)$/i.test(arena)
    ? { rink: `Rink ${number}`, arena }
    : { rink: last };
}

/** The other club: a team of this server, else what the league source knows. */
function opponent(core: Core, game: CardGame): PictureClub | undefined {
  if (!game.opponent || game.kind === "practice") return;
  const local = core.storage.sql
    .exec<{ id: string | null }>(
      "SELECT opponent_team_id AS id FROM games WHERE id = ?",
      game.id,
    )
    .toArray()[0]?.id;
  const team = local ? teamClub(core, local) : undefined;
  if (team) return team;
  const provider = game.provider;
  const hash = provider
    ? core.storage.sql
        .exec<{ logo_hash: string | null }>(
          "SELECT logo_hash FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
          provider,
          game.league_ref ?? "",
          game.season_ref ?? "",
          game.opponent_ref ?? "",
        )
        .toArray()[0]?.logo_hash
    : undefined;
  return {
    name: game.opponent,
    short: clubLetters(game.opponent),
    ...(provider && hash
      ? { logo: { hash, from: "league" as const, provider } }
      : {}),
  };
}

/** The opponent's letters on its colour, for a club without a logo. */
export function crestPicture(
  core: Core,
  game: CardGame,
): PictureSpec | undefined {
  const them = opponent(core, game);
  if (them && !them.logo)
    return { face: "crest", alt: them.name, data: { them } };
}

const clockOf = (game: CardGame) =>
  clock(game.starts_at, game.time_zone, "context");

/** Two games on one night, each as the club you would play for. */
export function clashPicture(
  core: Core,
  first: CardGame,
  second: CardGame,
): GameSpec | undefined {
  const spec = gamePicture(core, first);
  const them = teamClub(core, second.team_id);
  if (!spec || !them) return;
  const other = clockOf(second);
  return {
    face: "clash",
    alt: `Two games at once: ${spec.data.us.name} at ${spec.data.time} and ${them.name} at ${other}`,
    data: { ...spec.data, them, other },
  };
}

/** The same game, what changed across the face: its new time, or the rink given here. */
export function movedPicture(
  core: Core,
  game: CardGame,
  rink?: string,
): GameSpec | undefined {
  const spec = gamePicture(core, game);
  return (
    spec && {
      ...spec,
      face: "moved",
      alt: `Moved to ${rink ?? spec.data.time}, ${spec.alt}`,
      data: rink ? { ...spec.data, big: rink } : spec.data,
    }
  );
}

/** A game that is off: cancelled, or postponed with no new day yet. */
export function offPicture(core: Core, game: CardGame): GameSpec | undefined {
  const spec = gamePicture(core, game);
  if (!spec) return;
  const off = game.status === "postponed";
  return {
    ...spec,
    face: off ? "postponed" : "cancelled",
    alt: off
      ? `Postponed, no new day yet, ${spec.data.us.name}${spec.data.them ? ` vs ${spec.data.them.name}` : ""}`
      : `Cancelled, ${spec.alt}`,
  };
}

/** What became of a game, for the message of one person: off, at its new time, or at its new rink. */
export const changedPicture = (core: Core, game: CardGame, rinkWas?: string) =>
  game.status !== "scheduled"
    ? offPicture(core, game)
    : movedPicture(
        core,
        game,
        rinkWas && game.rink.trim() ? game.rink.trim() : undefined,
      );

export function gamePicture(core: Core, game: CardGame): GameSpec | undefined {
  const us = teamClub(core, game.team_id);
  if (!us) return;
  const at = Temporal.Instant.fromEpochMilliseconds(
    game.starts_at * 1000,
  ).toZonedDateTimeISO(game.time_zone);
  const day = DAYS[at.dayOfWeek - 1] as string;
  const month = MONTHS[at.month - 1] as string;
  const time = clockOf(game);
  const them = opponent(core, game);
  const what = KINDS[game.kind] ?? "game";
  const teams = game.opponent
    ? `${us.name} vs ${game.opponent}`
    : `${us.name} ${what}`;
  return {
    face: "announced",
    alt: [`${day} ${month} ${at.day}`, time, teams, game.rink]
      .filter(Boolean)
      .join(", "),
    data: {
      us,
      ...(them
        ? { them }
        : { what: what.charAt(0).toUpperCase() + what.slice(1) }),
      day,
      date: String(at.day),
      month,
      time,
      ...rinkOf(game.rink),
    },
  };
}

/** His own ticket: the game as `gamePicture` has it, with his name, number and place. */
export function yoursPicture(
  core: Core,
  game: CardGame,
  his: {
    who: string;
    number?: string;
    word: string;
    room?: string;
    /** The sweater he said he wears, where it may not be the game's. */
    kit?: "dark" | "light";
  },
): GameSpec | undefined {
  const spec = gamePicture(core, game);
  return (
    spec && {
      face: "yours",
      alt: `${his.word}, ${spec.alt}`,
      data: {
        ...spec.data,
        ...(his.room && { room: his.room }),
        who: his.who,
        ...(his.number && { number: his.number }),
        word: his.word,
        kit: his.kit ?? (game.jersey === "light" ? "light" : "dark"),
      },
    }
  );
}
