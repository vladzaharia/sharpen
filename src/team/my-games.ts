import {
  ContainerBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import { sameDayWords } from "../copy";
import { COMPONENTS_V2, keepOrder, messageRows } from "../discord-layout";
import { componentEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import { type Message, type MessageRows, noMentions } from "../protocol";
import {
  type Answer,
  type Answerer,
  type AnswerRow,
  answer,
  isLate,
  leavesEarly,
} from "./availability";
import { type CardGame, GAME_SQL, gameName, versus } from "./card";
import { refusalRows } from "./dm";
import { spotLine } from "./dm-messages";
import { dmBlocked } from "./profile";
import type { Rank } from "./ranks";
import { reminderLevel } from "./reminders";
import { teamRooms } from "./rink/room";
import { privatePlaceLine, roomEntry } from "./rink/room-controls";
import { publishedSpot } from "./roster";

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

const STATE: Record<Answer, [string, string]> = {
  in: ["answer_in", "In"],
  maybe: ["answer_maybe", "Maybe"],
  out: ["answer_out", "Out"],
};

export type Where = { dm: boolean; guildId: string };
export const meId = (where: Where, subject: string, action: string) =>
  where.dm
    ? `tm:dm:${where.guildId}:${subject === "-" ? "-" : `mg:${subject}`}:${action}`
    : `tm:me:${subject}:${action}`;
export const myGamesId = (where: Where) => meId(where, "-", "my-games");

const button = (customId: string, label: string, style: 1 | 2 = 2) =>
  ({ type: 2, style, label, custom_id: customId }) as const;

/** Whether the player is on a team that is not archived. */
const onATeam = (sql: Sql, rank: (teamId: string) => Rank | null) =>
  sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .some((team) => rank(team.id));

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

/** My Games (design 8.8): the next five games across the player's teams, each with its answer and the controls to change it. Answering edits this message in place. */
export function myGamesMessage(
  sql: Sql,
  personId: string,
  rank: (teamId: string) => Rank | null,
  where: Where,
  now: number,
  saved: ReturnType<typeof myGamesReceipt>["answers"] = [],
): Message {
  const games = upcomingGames(sql, rank, now, MY_GAMES);
  const mine = answersOf(sql, personId, games);
  const rooms = teamRooms(
    sql,
    games.map((game) => game.id),
    now,
  );
  const container = new ContainerBuilder().setAccentColor(0x28a07c);
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      games.length ? "## My games" : "## My games\nNo games yet",
    ),
  );
  for (const game of games) {
    const row = saved.find((r) => r.game_id === game.id) ?? mine.get(game.id);
    const [emoji, word] = row
      ? STATE[row.status]
      : (["answer_none", "No answer yet"] as const);
    const flags = row
      ? [
          isLate(row.timing) ? `${textEmoji("answer_late")} Running late` : "",
          leavesEarly(row.timing)
            ? `${textEmoji("answer_early")} Leaves early`
            : "",
        ].filter(Boolean)
      : [];
    // A player placed in the published lineup sees the spot in place of the answer word.
    const spot =
      row?.status === "out" ? null : publishedSpot(sql, game.id, personId);
    const place = privatePlaceLine(game, rooms.get(game.id));
    const lines = [
      `**${gameName(game)}** · <t:${game.starts_at}:f>`,
      ...(place ? [place] : []),
      [
        spot ? spotLine(spot) : `${textEmoji(emoji as never)} ${word}`,
        ...flags,
      ].join(" · "),
    ];
    // A game already marked Out is not in a clash.
    const clash =
      row?.status === "out"
        ? undefined
        : clashWith(sql, personId, game, now, rank);
    if (clash)
      lines.push(sameDayWords(gameName(clash), `<t:${clash.starts_at}:t>`));
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(lines.join("\n")),
    );
    const buttons: MessageRows = [
      {
        type: 1,
        // The answer is said once, in the row's text; the buttons are the other answers.
        components: [
          ...(["in", "maybe", "out"] as const)
            .filter((status) => row?.status !== status)
            .map((status) =>
              button(meId(where, game.id, status), STATE[status][1]),
            ),
          ...roomEntry(game, where.guildId, where.dm),
        ],
      },
    ];
    for (const rowOut of messageRows(keepOrder(buttons)))
      container.addActionRowComponents(rowOut);
  }
  const tools: MessageRows = [
    {
      type: 1,
      components: [
        ...(games.length
          ? [button(meId(where, "-", "games"), "Skip games")]
          : []),
        button(meId(where, "-", "ranks"), "Positions"),
        button(meId(where, "-", "reminders"), "Reminders"),
        button(meId(where, "-", "sub-prefs"), "Sub requests"),
        ...(onATeam(sql, rank)
          ? [button(meId(where, "-", "duties"), "Duties")]
          : []),
      ],
    },
    ...refusalRows(where.dm),
  ];
  for (const rowOut of messageRows(keepOrder(tools)))
    container.addActionRowComponents(rowOut);
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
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
