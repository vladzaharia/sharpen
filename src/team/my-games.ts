import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import { COMPONENTS_V2 } from "../discord-layout";
import { componentEmoji } from "../emojis";
import { InputError } from "../errors";
import { type Message, noMentions } from "../protocol";
import { type Answerer, type AnswerRow, answer } from "./availability";
import { type CardGame, GAME_SQL, versus } from "./card";
import { dmBlocked } from "./profile";
import type { Rank } from "./ranks";
import { reminderLevel } from "./reminders";

/** Two games this close are a clash (design 8.6). */
export const CLASH = 3 * 60 * 60;
/** My Games lists this many games; the Skip Games select offers five times as many. */
export const MY_GAMES = 5;
export const SKIP_GAMES = 25;

type Sql = SqlStorage;

/** The games the player is In for that have not started, on the teams they still hold a rank on when `rank` is given. */
function gamesIn(
  sql: Sql,
  personId: string,
  now: number,
  rank?: (teamId: string) => Rank | null,
) {
  const mine = sql
    .exec<CardGame>(
      `${GAME_SQL} JOIN availability ON availability.game_id = games.id
       WHERE availability.person_id = ? AND availability.status = 'in'
         AND games.status = 'scheduled' AND games.archived_at IS NULL AND teams.archived_at IS NULL
         AND games.starts_at > ?`,
      personId,
      now,
    )
    .toArray();
  return rank ? mine.filter((other) => rank(other.team_id)) : mine;
}

/** The nearest in time, then the lowest id: the one game a clash names, on every surface. */
const nearestClash = (
  mine: readonly CardGame[],
  game: Pick<CardGame, "id" | "starts_at">,
) =>
  mine
    .filter(
      (other) =>
        other.id !== game.id &&
        Math.abs(other.starts_at - game.starts_at) < CLASH,
    )
    .sort(
      (a, b) =>
        Math.abs(a.starts_at - game.starts_at) -
          Math.abs(b.starts_at - game.starts_at) || (a.id < b.id ? -1 : 1),
    )[0];

/** The other game the player is In for within three hours of this one, on a team they are still on. */
export function clashWith(
  sql: Sql,
  personId: string,
  game: Pick<CardGame, "id" | "starts_at">,
  now: number,
  rank?: (teamId: string) => Rank | null,
) {
  return nearestClash(gamesIn(sql, personId, now, rank), game);
}

/** The label of the button that answers Out for the other game of a clash, as Discord words it. */
export const outOtherLabel = (
  clash: Pick<CardGame, "opponent" | "kind">,
  game: Pick<CardGame, "opponent" | "kind">,
) =>
  (versus(clash) === versus(game)
    ? "Out of other game"
    : `Out ${versus(clash)}`
  ).slice(0, 80);

/** Which of these games clash with another game the player is In for, and with which: the same derivation as `clashWith`, from one read. */
export function clashingGames(
  sql: Sql,
  personId: string,
  games: readonly Pick<CardGame, "id" | "starts_at">[],
  now: number,
  rank: (teamId: string) => Rank | null,
): Map<string, CardGame> {
  const mine = gamesIn(sql, personId, now, rank);
  const found = new Map<string, CardGame>();
  for (const game of games) {
    const near = nearestClash(mine, game);
    if (near) found.set(game.id, near);
  }
  return found;
}

/** The player's next games that can still be answered, across the teams they are on, soonest first. */
export function upcomingGames(
  sql: Sql,
  rank: (teamId: string) => Rank | null,
  now: number,
  limit: number,
): CardGame[] {
  const found: CardGame[] = [];
  const cursor = sql.exec<CardGame>(
    `${GAME_SQL} WHERE games.status = 'scheduled' AND games.archived_at IS NULL AND teams.archived_at IS NULL AND games.starts_at > ? ORDER BY games.starts_at, games.id`,
    now,
  );
  for (const game of cursor) {
    if (!rank(game.team_id)) continue;
    found.push(game);
    if (found.length >= limit) break;
  }
  return found;
}

/** The player's own answers to these games. */
export function answersOf(
  sql: Sql,
  personId: string,
  games: readonly { id: string }[],
): Map<string, AnswerRow> {
  const own = new Map<string, AnswerRow>();
  if (games.length === 0) return own;
  for (const row of sql
    .exec<AnswerRow>(
      `SELECT * FROM availability WHERE person_id = ? AND game_id IN (${games.map(() => "?").join(",")})`,
      personId,
      ...games.map((game) => game.id),
    )
    .toArray())
    own.set(row.game_id, row);
  return own;
}

export type Where = { dm: boolean; guildId: string };
export const meId = (where: Where, subject: string, action: string) =>
  where.dm
    ? `tm:dm:${where.guildId}:${subject === "-" ? "-" : `mg:${subject}`}:${action}`
    : `tm:me:${subject}:${action}`;
export const myGamesId = (where: Where) => meId(where, "-", "my-games");

/** A duplicate press acknowledges the answers it saved. Re-read the games,
 * membership and rooms each time so the receipt contains no room reports. */
export function myGamesReceipt(sql: Sql, personId: string, ids: string[]) {
  const saved = answersOf(
    sql,
    personId,
    ids.map((id) => ({ id })),
  );
  return {
    myGamesFor: personId,
    answers: [...saved.values()].map(({ game_id, status, timing }) => ({
      game_id,
      status,
      timing,
    })),
  };
}

/** The card's answer handlers redraw through this; the router puts Next in its place. */
export const TO_NEXT: never[] = [];
export function myGamesMessage(..._seen: unknown[]): Message {
  return {
    flags: COMPONENTS_V2,
    components: TO_NEXT,
    allowed_mentions: noMentions,
  };
}

const when = (game: CardGame) =>
  Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
    .toZonedDateTimeISO(
      (game as { time_zone?: string }).time_zone ?? "America/Los_Angeles",
    )
    .toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

/** The Skip Games modal: the next 25 games, each with its team's logo; none when there is nothing to skip. */
export function skipModal(
  sql: Sql,
  rank: (teamId: string) => Rank | null,
  submitId: string,
  now: number,
  personId?: string,
) {
  const games = upcomingGames(sql, rank, now, SKIP_GAMES);
  if (!games.length) return undefined;
  // A game already skipped stays chosen, so the modal shows what is skipped.
  const skipped = new Set(
    personId
      ? [...answersOf(sql, personId, games)]
          .filter(([, row]) => row.status === "out" && row.source === "away")
          .map(([id]) => id)
      : [],
  );
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(submitId)
      .setTitle("Skip games")
      .addLabelComponents(
        new LabelBuilder().setLabel("Games").setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId("games")
            .setRequired(true)
            .setMinValues(1)
            .setMaxValues(games.length)
            .addOptions(
              games.map((game) => ({
                label:
                  `${game.team_name} ${versus(game)} · ${when(game)}`.slice(
                    0,
                    100,
                  ),
                value: game.id,
                default: skipped.has(game.id),
                emoji: game.logo_emoji_id
                  ? {
                      id: game.logo_emoji_id,
                      name: game.logo_emoji_name ?? "team",
                    }
                  : componentEmoji("team"),
              })),
            ),
        ),
      )
      .toJSON(),
  };
}

export type Skipped = { skipped: number; message: string };
/** Marks each chosen game Out as the player's own away answer. A game the player cannot answer is refused with its reason when none could be marked. */
export function skipGames(
  sql: Sql,
  who: Answerer,
  now: number,
  gameIds: readonly unknown[],
  mode: "discord" | "selection" = "discord",
): Skipped {
  const ids = [...new Set(gameIds)].filter(
    (id): id is string => typeof id === "string",
  );
  if (!ids.length || (mode === "discord" && ids.length > SKIP_GAMES))
    throw new InputError("Choose the games to skip");
  let skipped = 0;
  let message = "";
  for (const gameId of ids) {
    try {
      answer(sql, who, now, {
        gameId,
        status: "out",
        source: "away",
      });
      skipped++;
    } catch (error) {
      if (mode === "selection" || !(error instanceof InputError)) throw error;
      message = error.message;
    }
  }
  return { skipped, message };
}

/** `/api/team/me`: the caller's own teams, upcoming games with their answers and clashes, and whether DMs reach them. Nothing here names another player. */
export function meView(
  sql: Sql,
  personId: string | undefined,
  rank: (teamId: string) => Rank | null,
  now: number,
) {
  if (!personId)
    return { teams: [], games: [], dmBlocked: false, reminders: "all" };
  const teams = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .flatMap((team) => {
      const mine = rank(team.id);
      return mine ? [{ id: team.id, name: team.name, rank: mine }] : [];
    });
  const games = upcomingGames(sql, rank, now, SKIP_GAMES);
  const own = answersOf(sql, personId, games);
  return {
    teams,
    games: games.map((game) => {
      const row = own.get(game.id);
      return {
        id: game.id,
        teamId: game.team_id,
        teamName: game.team_name,
        opponent: game.opponent,
        kind: game.kind,
        rink: game.rink,
        startsAt: game.starts_at,
        answer: row
          ? {
              status: row.status,
              timing: row.timing,
              note: row.note,
              away: row.source === "away",
            }
          : null,
        clashWith:
          row?.status === "out"
            ? null
            : (clashWith(sql, personId, game, now, rank)?.id ?? null),
      };
    }),
    dmBlocked: dmBlocked(sql, personId),
    reminders: reminderLevel(sql, personId),
  };
}
