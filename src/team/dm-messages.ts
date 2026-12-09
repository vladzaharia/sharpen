import { escapeMarkdown, richMessage } from "../discord-layout";
import { componentEmoji, type EmojiName, textEmoji } from "../emojis";
import type { Message, MessageRows } from "../protocol";
import type { Answer, AnswerRow } from "./availability";
import { isLate, leavesEarly } from "./availability";
import { type CardGame, gameName, teamLogo } from "./card";
import { reminderIds } from "./reminders";

/** A game as the player DMs read it. */
export type DmGame = CardGame & { locker_room: string };

const STATES: Record<Answer, [EmojiName, string]> = {
  in: ["answer_in", "You're in"],
  maybe: ["answer_maybe", "You said Maybe"],
  out: ["answer_out", "You're out"],
};

const dmId = (guildId: string, subject: string, action: string) =>
  `tm:dm:${guildId}:${subject}:${action}`;
const title = (game: CardGame) => `${teamLogo(game)} ${gameName(game)}`;

/** The game's Who's in card in the channel, when it has been posted. */
const cardLink = (url: string | undefined): MessageRows =>
  url
    ? [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: "Game Card",
              url,
              emoji: componentEmoji("game"),
            },
          ],
        },
      ]
    : [];

/** In, Maybe, Out and Note; the player's current answer is the primary button. */
function answerButtons(
  guildId: string,
  gameId: string,
  current: Answer | undefined,
): MessageRows[number] {
  const button = (action: Answer | "note", label: string) =>
    ({
      type: 2,
      style: action === current ? 1 : 2,
      label,
      custom_id: dmId(guildId, gameId, action),
    }) as const;
  return {
    type: 1,
    components: [
      button("in", "In"),
      button("maybe", "Maybe"),
      button("out", "Out"),
      button("note", "Note"),
    ],
  };
}

const remindersButton = (guildId: string): MessageRows[number] => ({
  type: 1,
  components: [
    {
      type: 2,
      style: 2,
      label: "Reminders",
      custom_id: reminderIds(guildId).open,
    },
  ],
});

/** Where and in what: only what is set. */
function details(game: DmGame): string | null {
  const parts = [
    game.rink ? `${textEmoji("rink")} ${escapeMarkdown(game.rink)}` : "",
    game.home === 1
      ? `${textEmoji("game_home")} Home`
      : game.home === 0
        ? `${textEmoji("game_away")} Away`
        : "",
    game.jersey === "dark"
      ? `${textEmoji("jersey_dark")} Dark jerseys`
      : game.jersey === "light"
        ? `${textEmoji("jersey_light")} Light jerseys`
        : "",
    game.locker_room
      ? `${textEmoji("locker")} ${escapeMarkdown(game.locker_room)}`
      : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * The nudge (design 8.7): why it arrived leads, then when and where, then the
 * answer buttons. Also the form a DM answer edits the message into.
 */
export function nudgeMessage(
  game: DmGame,
  guildId: string,
  mine: Pick<AnswerRow, "status" | "timing" | "note"> | null,
): Message {
  const [emoji, state] = mine
    ? STATES[mine.status]
    : (["answer_none", "You haven't answered"] as const);
  const flags = mine
    ? [
        isLate(mine.timing) ? `${textEmoji("answer_late")} Running late` : "",
        leavesEarly(mine.timing)
          ? `${textEmoji("answer_early")} Leaves early`
          : "",
        mine.note ? `Note: ${escapeMarkdown(mine.note)}` : "",
      ].filter(Boolean)
    : [];
  const lines = [
    `${textEmoji(emoji)} ${state}`,
    ...(flags.length ? [flags.join(" · ")] : []),
    `${textEmoji("game")} <t:${game.starts_at}:F> · <t:${game.starts_at}:R>`,
  ];
  const where = game.rink
    ? `${textEmoji("rink")} ${escapeMarkdown(game.rink)}`
    : null;
  if (where) lines.push(where);
  return richMessage(title(game), lines, [
    answerButtons(guildId, game.id, mine?.status),
    remindersButton(guildId),
  ]);
}

/** The game-day DM (design 8.7). The lineup line is the draft state until lineups exist. */
export function gameDayMessage(
  game: DmGame,
  guildId: string,
  cardUrl: string | undefined,
): Message {
  const lines = [
    `${textEmoji("game_day")} Today <t:${game.starts_at}:t> · <t:${game.starts_at}:R>`,
  ];
  const detail = details(game);
  if (detail) lines.push(detail);
  lines.push(`${textEmoji("lineup_draft")} Lineup not out yet`);
  const row: MessageRows[number] = {
    type: 1,
    components: [
      {
        type: 2,
        style: 2,
        label: "Running Late",
        custom_id: dmId(guildId, game.id, "late"),
      },
      {
        type: 2,
        style: 2,
        label: "Can't Make It",
        custom_id: dmId(guildId, game.id, "out"),
      },
    ],
  };
  return richMessage(title(game), lines, [row, ...cardLink(cardUrl)]);
}

/** A Captain or Alternate marked the player's answer (design 8.7): who did it and what, then the two other answers. */
export function answeredForMessage(
  game: DmGame,
  guildId: string,
  status: Answer,
  by: { name: string; rank: "captain" | "alternate" },
): Message {
  const [emoji] = STATES[status];
  const word = { in: "In", maybe: "Maybe", out: "Out" }[status];
  const button = (action: Answer | "note", label: string) =>
    ({
      type: 2,
      style: 2,
      label,
      custom_id: dmId(guildId, game.id, action),
    }) as const;
  return richMessage(
    title(game),
    [
      `${textEmoji(emoji)} ${escapeMarkdown(by.name)} ${textEmoji(by.rank === "captain" ? "rank_c" : "rank_a")} marked you ${word}`,
      `${textEmoji("game")} <t:${game.starts_at}:f>`,
    ],
    [
      {
        type: 1,
        components: [
          ...(["in", "maybe", "out"] as const)
            .filter((action) => action !== status)
            .map((action) =>
              button(action, { in: "In", maybe: "Maybe", out: "Out" }[action]),
            ),
          button("note", "Note"),
        ],
      },
    ],
  );
}
