// The picture of a scheduled game, read from the database.
import {
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../core/module";
import type { Message } from "../protocol";
import type { CardGame } from "../team/card";
import { clubLetters, teamClub } from "./club";
import { PICTURE_FILE, type PictureClub, type PictureSpec } from "./spec";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const KINDS: Record<string, string> = {
  practice: "practice",
  scrimmage: "scrimmage",
};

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

const clockOf = (game: CardGame) => {
  const at = Temporal.Instant.fromEpochMilliseconds(
    game.starts_at * 1000,
  ).toZonedDateTimeISO(game.time_zone);
  return `${at.hour % 12 || 12}:${String(at.minute).padStart(2, "0")} ${at.hour < 12 ? "AM" : "PM"}`;
};

/** Two games on one night, each as the club you would play for. */
export function clashPicture(
  core: Core,
  first: CardGame,
  second: CardGame,
): PictureSpec | undefined {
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

/** The same game, its new time across the face. */
export function movedPicture(
  core: Core,
  game: CardGame,
): PictureSpec | undefined {
  const spec = gamePicture(core, game);
  return (
    spec && {
      ...spec,
      face: "moved",
      alt: `Moved to ${spec.data.time}, ${spec.alt}`,
    }
  );
}

export function gamePicture(
  core: Core,
  game: CardGame,
): PictureSpec | undefined {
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
    alt: [day, `${month} ${at.day}`, time, teams, game.rink]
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
      rink: game.rink,
    },
  };
}

/** His own ticket: the game as `gamePicture` has it, with his name, number and place. */
export function yoursPicture(
  core: Core,
  game: CardGame,
  his: { who: string; number?: string; word: string; room?: string },
): PictureSpec | undefined {
  const spec = gamePicture(core, game);
  return (
    spec && {
      face: "yours",
      alt: `${his.word}, ${spec.alt}`,
      data: {
        ...spec.data,
        rink: (his.room || spec.data.rink.split(", ").at(-1)) ?? "",
        who: his.who,
        ...(his.number && { number: his.number }),
        word: his.word,
        kit: game.jersey === "light" ? "light" : "dark",
      },
    }
  );
}

/** The drawing stands above the card's container. */
export function withPicture(
  message: Message,
  spec: PictureSpec | undefined,
): Message {
  if (!spec) return message;
  const gallery = new MediaGalleryBuilder()
    .addItems(
      new MediaGalleryItemBuilder()
        .setURL(`attachment://${PICTURE_FILE}`)
        .setDescription(spec.alt.slice(0, 1024)),
    )
    .toJSON();
  const components = [...(message.components ?? [])];
  const at = components.findIndex((part) => part.type === 17);
  components.splice(Math.max(at, 0), 0, gallery);
  return {
    ...message,
    components: components as NonNullable<Message["components"]>,
    pictures: [spec],
  };
}
