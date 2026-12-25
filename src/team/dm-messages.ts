import { Temporal } from "@js-temporal/polyfill";
import {
  A_MANAGER,
  CONFIRM_IN,
  NO_PUBLISHED_SPOT,
  PHONE_CHANGE_IT,
  PHONE_CLEARED,
  PHONE_CLEARED_LINE,
  PHONE_ENDS_IN,
  PHONE_SAVED,
  PHONE_SAVED_YOURS,
  PHONE_SET_TITLE,
  PHONE_WHO,
  runningLateWords,
  TEST_DM,
  testDmWait,
  yesWords,
} from "../copy";
import { enqueueNotice } from "../core/delivery";
import {
  type Buttons,
  cut,
  name,
  press,
  sentence,
  stubs,
  type Thumb,
} from "../discord/parts";
import {
  escapeMarkdown,
  escapeText,
  keepOrder,
  richMessage,
} from "../discord-layout";
import {
  componentEmoji,
  type EmojiName,
  lineEmoji,
  pairEmoji,
  textEmoji,
} from "../emojis";
import { InputError } from "../errors";
import type { Message, MessageRows } from "../protocol";
import { capital, dayAndTime } from "../sharpening/words";
import type { Answer, AnswerRow } from "./availability";
import { isLate, leavesEarly } from "./availability";
import { type CardGame, calledOffWord, gameName, versus } from "./card";
import type { Duty } from "./duties";
import { dutyWord } from "./duties-discord";
import { meId, myGamesId } from "./my-games";
import { phoneChangeRow, phoneClearRow } from "./phone-controls";
import { gameKitLine } from "./place";
import { reminderIds } from "./reminders";
import type { TeamRoom } from "./rink/room";
import { privatePlaceLine, roomButtons, roomEntry } from "./rink/room-controls";
import { type Spot, slotKind, slotLine, slotPosition } from "./roster";
import { dayClock } from "./ticket/times";

/** A game as the player DMs read it. */
export type DmGame = CardGame & { locker_room: string };

const STATES: Record<Answer, [EmojiName, string]> = {
  in: ["answer_in", "You're in"],
  maybe: ["answer_maybe", "You said Maybe"],
  out: ["answer_out", "You're out"],
};

const GREY = 0x747f8d;
const AMBER = 0xdb8e3c;

const dmId = (guildId: string, subject: string, action: string) =>
  `tm:dm:${guildId}:${subject}:${action}`;
const title = (game: CardGame) => gameName(game);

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
              label: "Game card",
              url,
              emoji: componentEmoji("game"),
            },
          ],
        },
      ]
    : [];

/** The game an offer DM is for (8.7): its name and time above the offer, with the game's card. */
export const offerGameMessage = (
  game: CardGame,
  cardUrl: string | undefined,
): Message =>
  sentence({
    say: title(game),
    note: capital(
      dayAndTime(game.starts_at, Math.floor(Date.now() / 1000), game.time_zone),
    ),
    ...(cardUrl && { buttons: [press("open", cardUrl)] }),
  });

/** Which DM a press came from: a nudge, the game-day DM (`gd:`), the Answered for you DM (`af:`), the Moved DM of a same-day change (`mv:`) or of a date change that asks again (`mr:`), Lineup changed (`lc:`), the duty handover (`du:`); the id of the game follows. */
export const DM_KINDS = [
  "gd",
  "af",
  "mv",
  "mr",
  "mg",
  "lc",
  "du",
  "ga",
] as const;
export const dmSubject = (subject: string) => {
  const [, kind, id] = /^(gd|af|mv|mr|mg|lc|du|ga):(.+)$/.exec(subject) ?? [];
  return {
    kind: kind as (typeof DM_KINDS)[number] | undefined,
    id: id ?? subject,
  };
};
const withKind = (kind: string | undefined, gameId: string) =>
  kind ? `${kind}:${gameId}` : gameId;

/** A game still to be answered: its opponent's mark and how many are in. */
export type ToAnswer = { game: CardGame; thumb?: Thumb; in: number };
export type AnsweredLine = { game: CardGame; status: Answer };

const gameWhen = (game: CardGame) =>
  `${dayClock(game.starts_at, game.time_zone)} vs ${name(game.opponent)}`;

/** Games to answer, all in one message: a stub less with each answer, then the calendar. */
export function toAnswerMessage(
  guildId: string,
  team: string,
  open: readonly ToAnswer[],
  answered: readonly AnsweredLine[],
): Message {
  const note = answered
    .map(
      ({ game, status }) =>
        `${textEmoji(`answer_${status}`)} ${capital(status)} on ${gameWhen(game)}`,
    )
    .join("\n");
  const buttons = [
    press("calendar", meId({ dm: true, guildId }, "-", "calendar")),
    press("reminders", reminderIds(guildId).open),
  ] as const;
  const days = open.map(({ game }) =>
    dayClock(game.starts_at, game.time_zone).split(" ", 1).join(""),
  );
  const items = open.map(({ game, thumb, in: coming }, index) => {
    const weekday = days[index] ?? "";
    // Two games on the same weekday are told apart by their dates.
    const day =
      days.indexOf(weekday) === days.lastIndexOf(weekday)
        ? weekday
        : `${weekday} ${dayNumber(game)}`;
    const press1 = (answer: Answer) =>
      press(answer, dmId(guildId, `ga:${game.id}`, answer), {
        label: `${capital(answer)} ${day}`,
      });
    return {
      say: gameWhen(game),
      note: [game.rink && name(game.rink), `${coming} in`]
        .filter(Boolean)
        .join(", "),
      thumb,
      buttons: [press1("in"), press1("maybe"), press1("out")] as const,
    };
  });
  const say = items.length
    ? `${team}: ${items.length} ${items.length === 1 ? "game" : "games"} to answer`
    : "All answered";
  const [first, ...rest] = items;
  if (!first) return sentence({ say, ...(note && { note }), buttons });
  return stubs({
    say,
    ...(note && { note }),
    items: [first, ...rest] as unknown as [typeof first],
    buttons,
  });
}

const dayNumber = (game: CardGame) =>
  Temporal.Instant.fromEpochMilliseconds(
    game.starts_at * 1000,
  ).toZonedDateTimeISO(game.time_zone).day;

/** In, Maybe, Out and Note in that order; the player's current answer is the primary button. */
export function answerButtons(
  guildId: string,
  gameId: string,
  current: Answer | undefined,
  kind?: "af",
): MessageRows[number] {
  const button = (action: Answer | "note", label: string) =>
    ({
      type: 2,
      style: action === current ? 1 : 2,
      label,
      custom_id: dmId(guildId, withKind(kind, gameId), action),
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

/** My Games, for the DMs that lead the player to their games. */
const myGamesButton = (guildId: string) =>
  ({
    type: 2,
    style: 2,
    label: "My games",
    custom_id: myGamesId({ dm: true, guildId }),
  }) as const;

const TEST_DM_EVERY = 60_000;

const testDmMarker = (userId: string) => `test-dm:${userId}`;

/** Shared by the refusal and the member's own settings. No test requested means no wait. */
export function testDmAvailableAtMs(
  storage: DurableObjectStorage,
  userId: string,
) {
  const last = storage.kv.get<number>(testDmMarker(userId));
  return last === undefined ? 0 : last + TEST_DM_EVERY;
}

/** Queues the Test DM for a person: a second press within a minute is refused, one after replaces the one waiting, and the blocked mark clears only when Discord accepts it. */
export function queueTestDm(
  storage: DurableObjectStorage,
  userId: string,
  guildId: string,
) {
  const next = testDmAvailableAtMs(storage, userId);
  const now = Date.now();
  if (now < next)
    throw new InputError(testDmWait(Math.ceil((next - now) / 1000)));
  storage.kv.put(testDmMarker(userId), now);
  enqueueNotice(storage, {
    id: `test:${userId}`,
    userId,
    ring: "dm.linked",
    startsAt: null,
    module: "team",
    replace: true,
    message: testDmMessage(guildId),
  });
}

/** The answer's emoji and words: a yes that waits for a seat is never "You're in". */
function stateOf(
  status: Answer,
  place: number | null | undefined,
): [EmojiName, string] {
  const [emoji, words] = STATES[status];
  return [emoji, status === "in" ? yesWords(place, words) : words];
}

/** The Test DM (design 8.8): what a player gets after asking whether DMs reach them. */
export function testDmMessage(guildId: string): Message {
  return richMessage(
    TEST_DM,
    ["DMs from your teams reach you here"],
    keepOrder([
      {
        type: 1,
        components: [myGamesButton(guildId)],
      },
      remindersButton(guildId),
    ]),
  );
}

/**
 * The nudge (design 8.7): why it arrived leads, then when and where, then the
 * answer buttons. Also the form a DM answer edits the message into.
 */
export function nudgeMessage(
  game: DmGame,
  guildId: string,
  mine:
    | (Pick<
        AnswerRow,
        "status" | "timing" | "note" | "running_late_minutes"
      > & { place?: number | null })
    | null,
  room?: TeamRoom,
): Message {
  const [emoji, state] = mine
    ? stateOf(mine.status, mine.place)
    : (["answer_none", "You haven't answered"] as const);
  const flags = mine
    ? [
        isLate(mine.timing)
          ? `${textEmoji("answer_late")} ${runningLateWords(mine.running_late_minutes)}`
          : "",
        leavesEarly(mine.timing)
          ? `${textEmoji("answer_early")} Leaves early`
          : "",
        mine.note ? `Note: ${escapeText(mine.note)}` : "",
      ].filter(Boolean)
    : [];
  const lines = [
    `${textEmoji(emoji)} ${state}`,
    ...(flags.length ? [flags.join(" · ")] : []),
    `${textEmoji("game")} Game <t:${game.starts_at}:F> · <t:${game.starts_at}:R>`,
  ];
  const where = privatePlaceLine(game, room);
  if (where) lines.push(where);
  return richMessage(
    title(game),
    lines,
    keepOrder([
      answerButtons(guildId, game.id, mine?.status),
      {
        type: 1,
        components: [
          myGamesButton(guildId),
          ...roomEntry(game, guildId, true),
          ...remindersButton(guildId).components,
        ],
      },
    ]),
  );
}

/** The player's spot in words: "You're on Line 2 · Wing"; `changed` words it as news ("You're now on"). */
export function spotLine(
  spot: Spot | undefined,
  changed = false,
  format: "discord" | "plain" = "discord",
): string {
  const icon = (key: EmojiName) =>
    format === "discord" ? `${textEmoji(key)} ` : "";
  const awaiting = "Your spot is not set yet";
  if (spot === undefined) return awaiting;
  const now = changed ? "now " : "";
  // Only a lineup change establishes that a missing spot was removed.
  // A late In or a move off the waitlist can follow the last publication.
  if (!spot)
    return changed
      ? `${icon("roster_scratch")}You're out of the lineup`
      : NO_PUBLISHED_SPOT;
  const n = slotLine(spot.slot);
  const position = slotPosition(spot.slot);
  switch (slotKind(spot.slot)) {
    case "line":
      if (position === "X")
        return `${icon(lineEmoji(n))}You're ${now}on Line ${n}`;
      // The app writes a spot "Line 1, center"; a message sets its sign between.
      if (format === "plain")
        return `You're ${now}on Line ${n}, ${position === "C" ? "center" : "wing"}`;
      return position === "C"
        ? `${icon(lineEmoji(n))}You're ${now}on Line ${n} · ${icon("pos_c")}Center`
        : `${icon(lineEmoji(n))}You're ${now}on Line ${n} · ${icon("pos_w")}Wing`;
    case "pair":
      if (format === "plain") return `You're ${now}on D pair ${n}, defense`;
      return `${icon(pairEmoji(n))}You're ${now}on D pair ${n} · ${icon("pos_d")}Defense`;
    case "goal":
      return n === 1
        ? `${icon("goalie_start")}You're ${now}the starting goalie`
        : `${icon("pos_g")}You're ${now}the backup goalie`;
    case "spare":
      return `${icon("roster_spare")}You're ${now}a spare`;
    case "unplaced":
      return awaiting;
    case "scratch":
      return `${icon("roster_scratch")}You're out of the lineup`;
  }
}

/** The game-day DM (design 8.7). The lineup line is the player's published spot, or that the lineup is not out yet (`spot` undefined); `mine` shows the answer after a press, with the game, the card link and the buttons kept. */
export function gameDayMessage(
  game: DmGame,
  guildId: string,
  cardUrl: string | undefined,
  mine?: Pick<AnswerRow, "status" | "timing" | "running_late_minutes"> | null,
  spot?: Spot,
  /** Set when the message is an edit: a game that is no longer on this day is not called "today". */
  editedAt?: number,
  room?: TeamRoom,
): Message {
  const day = (at: number) =>
    Temporal.Instant.fromEpochMilliseconds(at * 1000)
      .toZonedDateTimeISO(game.time_zone)
      .toPlainDate()
      .toString();
  const today = editedAt === undefined || day(game.starts_at) === day(editedAt);
  const lines = [
    `${textEmoji("game_day")} ${today ? "Game today" : `Game <t:${game.starts_at}:D>`} <t:${game.starts_at}:t> · <t:${game.starts_at}:R>`,
  ];
  const place = privatePlaceLine(game, room);
  if (place) lines.push(place);
  const detail = gameKitLine(game);
  if (detail) lines.push(detail);
  if (game.lineup_enabled !== 0 && mine?.status !== "out")
    lines.push(spot === undefined ? "Lineup not out yet" : spotLine(spot));
  const late = mine ? isLate(mine.timing) : false;
  if (mine?.status === "out")
    lines.push(`${textEmoji("answer_out")} You're out`);
  else if (late || (mine && leavesEarly(mine.timing)))
    lines.push(
      [
        late
          ? `${textEmoji("answer_late")} ${runningLateWords(mine?.running_late_minutes)}`
          : "",
        mine && leavesEarly(mine.timing)
          ? `${textEmoji("answer_early")} Leaves early`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  const id = (action: string) => dmId(guildId, withKind("gd", game.id), action);
  const row: MessageRows[number] =
    mine?.status === "out"
      ? {
          type: 1,
          components: [{ type: 2, style: 2, label: "In", custom_id: id("in") }],
        }
      : {
          type: 1,
          components: [
            {
              type: 2,
              style: late ? 1 : 2,
              label: "Running late",
              custom_id: id("late"),
            },
            { type: 2, style: 2, label: "Can't make it", custom_id: id("out") },
          ],
        };
  if (editedAt !== undefined && editedAt >= game.starts_at) row.components = [];
  if (room) row.components.push(...roomButtons(game, room, guildId, true));
  return richMessage(
    title(game),
    lines,
    keepOrder([row, ...cardLink(cardUrl), remindersButton(guildId)]),
  );
}

/** Who marked a player's answer: a Captain or Alternate by rank, a manager by the word alone. */
export type AnsweredBy = {
  name: string;
  rank: "captain" | "alternate" | "manager";
};

/** A Captain or Alternate marked the player's answer (design 8.7): who did it and what, then the two other answers. After the player changes it the facts stay and the line says what they are now. A sub (`guest`) gets the request's own Can't while the yes is not theirs. */
export function answeredForMessage(
  game: DmGame,
  guildId: string,
  status: Answer,
  by: AnsweredBy | undefined,
  guest?: { askId: string; noted: number },
  /** Where their yes stands on the waitlist. */
  place?: number | null,
): Message {
  const [emoji, state] = stateOf(status, place);
  const word = { in: "In", maybe: "Maybe", out: "Out" }[status];
  const button = (action: Answer | "note", label: string) =>
    ({
      type: 2,
      style: 2,
      label,
      custom_id: dmId(guildId, withKind("af", game.id), action),
    }) as const;
  const answers = guest
    ? guest.noted && status !== "out"
      ? [
          {
            type: 2 as const,
            style: 2 as const,
            label: "Can't",
            custom_id: dmId(guildId, guest.askId, "sub-decline"),
          },
        ]
      : []
    : [
        ...(["in", "maybe", "out"] as const)
          .filter((action) => action !== status)
          .map((action) =>
            button(action, { in: "In", maybe: "Maybe", out: "Out" }[action]),
          ),
        button("note", "Note"),
      ];
  return richMessage(
    title(game),
    [
      by
        ? `${textEmoji(emoji)} ${escapeMarkdown(by.name)} (${by.rank === "manager" ? A_MANAGER : `${textEmoji(by.rank === "captain" ? "rank_c" : "rank_a")} ${by.rank === "captain" ? "Captain" : "Alternate"}`}) marked you ${word}${status === "in" && place ? ` · ${yesWords(place)}` : ""}`
        : `${textEmoji(emoji)} ${state}`,
      `${textEmoji("game")} Game <t:${game.starts_at}:f>`,
    ],
    keepOrder([
      ...(answers.length ? [{ type: 1 as const, components: answers }] : []),
      {
        type: 1,
        components: [
          myGamesButton(guildId),
          ...remindersButton(guildId).components,
        ],
      },
    ]),
  );
}

/** A spot opened and the player is in: the game, their spot once the lines are out, and the way out. */
export function movedUpMessage(
  game: DmGame,
  guildId: string,
  spot?: Spot,
  room?: TeamRoom,
  thumb?: Thumb,
): Message {
  const [guide] = room ? roomEntry(game, guildId, true) : [];
  const out = press("drop", dmId(guildId, game.id, "out"));
  const kit = [
    game.rink.trim() && name(game.rink.trim()),
    game.jersey === "dark" || game.jersey === "light"
      ? `${game.jersey} jersey`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  return stubs({
    say: `${name(cut(game.team_name, 20))}: a spot opened. You are in ${dayClock(game.starts_at, game.time_zone)}`,
    items: [
      {
        say: `${name(game.team_name)} ${game.opponent ? `vs ${name(game.opponent)}` : versus(game)}`,
        note: [kit, spot !== undefined && spotLine(spot)]
          .filter(Boolean)
          .join("\n"),
        ...(thumb && { thumb }),
      },
    ],
    buttons:
      guide && "custom_id" in guide
        ? [out, press("guide", String(guide.custom_id))]
        : [out],
  });
}

/** The duty handover DM: the duty is yours for this game, with the game and its time. */
export function dutyMessage(
  game: DmGame,
  guildId: string,
  duty: Duty,
  cardUrl: string | undefined,
  /** What became of the duty after a press: the DM keeps the game and shows this in place of the offer. */
  outcome?: string,
): Message {
  return richMessage(
    title(game),
    [
      outcome ??
        `${dutyWord(duty)} duty is yours · <t:${game.starts_at}:F> · <t:${game.starts_at}:R>`,
    ],
    keepOrder([
      {
        type: 1,
        components: [
          ...(outcome
            ? []
            : [
                {
                  type: 2 as const,
                  style: 2 as const,
                  label: "Can't do it",
                  custom_id: dmId(
                    guildId,
                    withKind("du", game.id),
                    dutyDmAction(duty),
                  ),
                },
              ]),
          myGamesButton(guildId),
        ],
      },
      ...cardLink(cardUrl),
    ]),
  );
}

/** The action of a duty's Can't do it in the DM: the duty rides in it, as the id has room for no more. */
export function dutyDmAction(duty: Duty) {
  return `cant-${duty}`;
}

/** The Cancelled DM (design 8.7): what was called off and when it was, with the player's own games. */
export function cancelledMessage(game: DmGame, guildId: string): Message {
  return richMessage(
    title(game),
    [
      `${textEmoji("game_cancelled")} ${calledOffWord(game)} · <t:${game.starts_at}:f>`,
    ],
    keepOrder([{ type: 1, components: [myGamesButton(guildId)] }]),
    [],
    GREY,
  );
}

/** What the Moved DM knows of the player: their answer, and whether a date change still waits for it. */
export type MovedState =
  (Pick<AnswerRow, "status" | "reconfirm"> & { place?: number | null }) | null;

/**
 * The Moved DM (design 8.7). A date change asks again: Confirm I’m in keeps a yes,
 * a Maybe is asked for I’m in or Still maybe, and Out drops them. A change on the same day keeps the answers,
 * so Out and the card are what is left. After an answer the DM shows it and
 * keeps the other choice; it is never turned into another message. A sub answers
 * by the request that brought them (`askId`).
 */
export function movedMessage(
  game: DmGame & { previous_starts_at: number | null },
  guildId: string,
  reask: boolean,
  cardUrl: string | undefined,
  mine: MovedState = null,
  askId?: string,
  /** Who answered for them, where someone did. */
  notedBy?: string,
): Message {
  const kind = reask ? "mr" : "mv";
  const answered = reask && mine !== null && !mine.reconfirm;
  const lines = [`${textEmoji("game_moved")} Moved to <t:${game.starts_at}:F>`];
  if (game.previous_starts_at !== null)
    lines.push(`Was <t:${game.previous_starts_at}:f>`);
  if (answered && mine) {
    const [emoji, state] = stateOf(mine.status, mine.place);
    lines.push(`${textEmoji(emoji)} ${state}`);
  }
  if (notedBy && mine)
    lines.push(
      `${textEmoji(STATES[mine.status][0])} ${escapeMarkdown(notedBy)} marked you ${{ in: "In", maybe: "Maybe", out: "Out" }[mine.status]}${mine.status === "in" && mine.place ? ` · ${yesWords(mine.place)}` : ""}. Still in?`,
    );
  const button = (action: "still-in" | "in" | "maybe" | "out", label: string) =>
    ({
      type: 2,
      style: 2,
      label,
      custom_id: dmId(guildId, withKind(kind, game.id), action),
    }) as const;
  const own = (action: "sub-accept" | "sub-decline", label: string) =>
    ({
      type: 2,
      style: 2,
      label,
      custom_id: dmId(guildId, askId ?? "", action),
    }) as const;
  const choices = askId
    ? [
        ...(reask ? [own("sub-accept", CONFIRM_IN)] : []),
        own("sub-decline", "Can't"),
      ]
    : reask && !answered
      ? [
          ...(mine?.status === "maybe"
            ? [button("in", "I’m in"), button("maybe", "Still maybe")]
            : [button("still-in", CONFIRM_IN)]),
          button("out", "Out"),
        ]
      : mine?.status === "out"
        ? [button("in", "In")]
        : [button("out", "Out")];
  return richMessage(
    title(game),
    lines,
    keepOrder([
      { type: 1, components: choices },
      // The team's own channel is not a sub's to open.
      ...(reask || askId ? [] : cardLink(cardUrl)),
    ]),
    [],
    AMBER,
  );
}

/** One game of the Games moved DM: its name and its old and new start. */
export type MovedLine = { game: CardGame; was: number; to: number };

/** The one DM a person gets when a file upload moves several of the games they answered. */
export function movedManyMessage(guildId: string, moves: MovedLine[]): Message {
  return richMessage(
    `${textEmoji("game_moved")} Games moved`,
    moves.map(
      ({ game, was, to }) =>
        `${textEmoji("game_moved")} ${gameName(game)} moved from <t:${was}:f> to <t:${to}:f>`,
    ),
    keepOrder([{ type: 1, components: [myGamesButton(guildId)] }]),
    [],
    AMBER,
  );
}

/**
 * Lineup changed (design 8.7): an update moved, added or removed the player. It shows the player's spot and their
 * line or pair as it stands (`row`). Today's game shows its time; a later one its date. Can't Make It answers Out
 * from here and the DM stays Lineup changed: it keeps its facts and shows the answer (`mine`).
 */
export function lineupChangedMessage(
  game: DmGame,
  guildId: string,
  cardUrl: string | undefined,
  spot: Spot,
  today: boolean,
  row: string | null = null,
  mine: Pick<AnswerRow, "status"> | null = null,
): Message {
  const out = mine?.status === "out";
  const id = (action: string) => dmId(guildId, withKind("lc", game.id), action);
  return richMessage(
    `${textEmoji("lineup_published")} Lineup changed`,
    [
      gameName(game),
      spotLine(spot, true),
      // The row's heading repeats the spot line; keep the partners under it.
      ...(row?.includes("\n") ? [row.slice(row.indexOf("\n") + 1)] : []),
      today
        ? `${textEmoji("game_day")} Game today <t:${game.starts_at}:t>`
        : `${textEmoji("game")} Game <t:${game.starts_at}:f>`,
      ...(out ? [`${textEmoji("answer_out")} You're out`] : []),
    ],
    keepOrder([
      {
        type: 1,
        components: [
          out
            ? { type: 2, style: 2, label: "In", custom_id: id("in") }
            : {
                type: 2,
                style: 2,
                label: "Can't make it",
                custom_id: id("out"),
              },
          ...cardLink(cardUrl).flatMap((link) => link.components),
        ],
      } as MessageRows[number],
    ]),
  );
}

/** The DM that tells a person someone else saved a number for them: clear it or change it. */
export const phoneSetMessage = (
  guildId: string,
  role: keyof typeof PHONE_SET_TITLE,
  number: string,
  serverName?: string,
  saver?: string,
): Message => {
  const title = saver
    ? PHONE_SAVED_YOURS(escapeMarkdown(saver))
    : PHONE_SET_TITLE[role];
  const digits = number.replace(/\D/g, "").slice(-2);
  return sentence({
    say: serverName ? `${escapeMarkdown(serverName)}: ${title}` : title,
    note: `${PHONE_ENDS_IN(digits)} ${PHONE_WHO}`,
    buttons: [
      [
        ...phoneClearRow(guildId).components,
        ...phoneChangeRow(guildId, PHONE_CHANGE_IT).components,
      ] as unknown as Buttons,
    ],
  });
};

/** What that DM becomes once the number is cleared: the way back is to add one. */
export const phoneClearedMessage = (
  guildId: string,
  serverName?: string | null,
): Message =>
  sentence({
    say: serverName
      ? `${escapeMarkdown(serverName)}: ${PHONE_CLEARED.replace("Your", "your")}`
      : PHONE_CLEARED,
    note: PHONE_CLEARED_LINE,
    buttons: [phoneChangeRow(guildId).components as unknown as Buttons],
  });

/** The answer to a number the person added themself: it can be cleared again. */
export const phoneSavedMessage = (guildId: string): Message =>
  sentence({
    say: PHONE_SAVED,
    note: PHONE_WHO,
    buttons: [phoneClearRow(guildId).components as unknown as Buttons],
  });
