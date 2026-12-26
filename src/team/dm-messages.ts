import { Temporal } from "@js-temporal/polyfill";
import {
  CONFIRM_IN,
  counted,
  DUTY_NAMES,
  NO_PUBLISHED_SPOT,
  PHONE_CHANGE_IT,
  PHONE_CLEARED,
  PHONE_CLEARED_LINE,
  PHONE_ENDS_IN,
  PHONE_SAVED,
  PHONE_SAVED_YOURS,
  PHONE_SET_TITLE,
  PHONE_WHO,
  testDmWait,
  yesWords,
} from "../copy";
import { enqueueNotice } from "../core/delivery";
import { gameRinkPath, rinkGuideFor } from "../core/rink-guides";
import {
  type Buttons,
  cut,
  name,
  press,
  rowsOfFour,
  sentence,
  stubs,
  type Thumb,
  ticket,
} from "../discord/parts";
import { escapeMarkdown, keepOrder, webUrl } from "../discord-layout";
import {
  componentEmoji,
  type EmojiName,
  lineEmoji,
  pairEmoji,
  textEmoji,
} from "../emojis";
import { InputError } from "../errors";
import { pictured } from "../pictures/attach";
import { PICTURE_FILE, type PictureSpec } from "../pictures/spec";
import type { Message, MessageRows } from "../protocol";
import { capital, dayAndTime } from "../sharpening/words";
import type { Answer, AnswerRow } from "./availability";
import { type CardGame, gameName, versus } from "./card";
import type { Duty } from "./duties";
import { meId, myGamesId } from "./my-games";
import { phoneChangeRow, phoneClearRow } from "./phone-controls";
import { reminderIds } from "./reminders";
import type { TeamRoom } from "./rink/room";
import { roomEntry } from "./rink/room-controls";
import { type Spot, slotKind, slotLine, slotPosition } from "./roster";
import { movedTo, movedWords, offWords } from "./ticket/changed";
import {
  clock,
  dateClock,
  dayClock,
  sameEvening,
  weekday,
} from "./ticket/times";
import { gameWords, kitFact } from "./ticket/week";

/** A game as the player DMs read it. */
export type DmGame = CardGame & { locker_room: string };

const STATES: Record<Answer, [EmojiName, string]> = {
  in: ["answer_in", "You're in"],
  maybe: ["answer_maybe", "You said Maybe"],
  out: ["answer_out", "You're out"],
};

export const dmId = (guildId: string, subject: string, action: string) =>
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
              label: "Open the game",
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
export type AnsweredLine = {
  game: CardGame;
  status: Answer;
  /** His place on the waitlist, where a yes did not get him a spot. */
  place?: number | null;
};

const gameWhen = (game: CardGame) => {
  const time = dayClock(game.starts_at, game.time_zone);
  if (game.kind === "practice") return `Practice ${time}`;
  return `${time} ${versus({ opponent: name(game.opponent), kind: game.kind })}`;
};

/** Games to answer, all in one message: a stub less with each answer, then the calendar. */
export function toAnswerMessage(
  guildId: string,
  open: readonly ToAnswer[],
  answered: readonly AnsweredLine[],
): Message {
  // One club heads the message; with two, each game's line names its own.
  const games = [...open, ...answered].map(({ game }) => game);
  const one =
    new Set(games.map((game) => game.team_id)).size === 1
      ? games[0]?.team_name
      : undefined;
  const line = (game: CardGame) =>
    one ? gameWhen(game) : `${name(game.team_name)}, ${gameWhen(game)}`;
  const note = answered
    .map(
      ({ game, status, place }) =>
        `${textEmoji(`answer_${status}`)} ${
          status === "in" && place
            ? `${yesWords(place, "")} for`
            : `${capital(status)} on`
        } ${line(game)}`,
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
      say: line(game),
      note: [game.rink && name(game.rink), `${coming} in`]
        .filter(Boolean)
        .join(", "),
      thumb,
      buttons: [press1("in"), press1("maybe"), press1("out")] as const,
    };
  });
  const count = `${items.length} ${items.length === 1 ? "game" : "games"} to answer`;
  const say = items.length
    ? one
      ? `${name(one)}: ${count}`
      : count
    : answered.length
      ? "All answered"
      : "No games to answer";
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

export const remindersButton = (guildId: string): MessageRows[number] => ({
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

/** Next, for the DMs that lead the player to their games. */
const myGamesButton = (guildId: string) =>
  ({
    type: 2,
    style: 2,
    label: "Next",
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
  return sentence({
    say: "Messages from your teams reach you here",
    more: rowsOfFour(
      keepOrder([
        {
          type: 1,
          components: [myGamesButton(guildId)],
        },
        remindersButton(guildId),
      ]),
    ),
  });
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
      return `${icon("roster_spare")}You're ${now}a spare, not on a line yet`;
    case "unplaced":
      return awaiting;
    case "scratch":
      return `${icon("roster_scratch")}You're out of the lineup`;
  }
}

/** Who marked a player's answer: a Captain or Alternate by rank, a manager by the word alone. */
export type AnsweredBy = {
  name: string;
  rank: "captain" | "alternate" | "manager";
};

/** A Captain or Alternate marked the player's answer (design 8.7): who did it and what, then the two other answers. After the player changes it the line says what they are now. A sub (`guest`) gets the request's own Can't while the yes is not theirs. */
export function answeredForMessage(
  game: DmGame,
  guildId: string,
  status: Answer,
  by: AnsweredBy | undefined,
  guest?: { askId: string; noted: number },
  /** Where their yes stands on the waitlist. */
  place?: number | null,
): Message {
  const waits = status === "in" && place ? yesWords(place) : "";
  const day = weekday(game.starts_at, game.time_zone);
  const answers = guest
    ? guest.noted && status !== "out"
      ? [
          press("drop", dmId(guildId, guest.askId, "sub-decline"), {
            label: "Can't",
          }),
        ]
      : []
    : (["in", "maybe", "out"] as const)
        .filter((action) => action !== status)
        .map((action) =>
          press(action, dmId(guildId, withKind("af", game.id), action), {
            label: `${capital(action)} ${day}`,
          }),
        );
  const said = by
    ? `${escapeMarkdown(by.name)} marked you ${status} for`
    : `${waits || STATES[status][1].replace("You", "you")} for`;
  const lead = `${name(cut(game.team_name, 20))}: ${said} ${dayClock(game.starts_at, game.time_zone)}`;
  const versus = game.opponent ? `vs ${name(game.opponent)}` : "";
  const line = [lead, versus].filter(Boolean).join(" ");
  // A first line holds 60 characters: what does not fit stands under it.
  const fits = line.length <= 60;
  const under = [!fits && versus, by && waits].filter(Boolean).join(", ");
  return sentence({
    say: fits ? line : lead,
    ...(under && { note: under }),
    ...(answers.length && { buttons: answers as unknown as Buttons }),
  });
}

/** A spot opened and the player is in: the game, their spot once the lines are out, and the way out. */
export function movedUpMessage(
  game: DmGame,
  guildId: string,
  spot?: Spot,
  room?: TeamRoom,
  face?: PictureSpec,
): Message {
  const [entry] = room ? roomEntry(game, guildId, true) : [];
  // The guide opens where it does on the ticket. A rink without one keeps its room.
  const place = rinkGuideFor(game.rink)
    ? press("guide", webUrl(gameRinkPath(game.id), guildId))
    : entry && "custom_id" in entry
      ? press("guide", String(entry.custom_id), { label: "Rink & room" })
      : undefined;
  const out = press("drop", dmId(guildId, game.id, "out"));
  return ticket({
    face,
    say: `${name(cut(game.team_name, 20))}: a spot opened. You are in ${dayClock(game.starts_at, game.time_zone)}`,
    // Without its picture the message still says which game.
    note: face
      ? undefined
      : `${name(game.team_name)} ${game.opponent ? `vs ${name(game.opponent)}` : versus(game)}`,
    facts: [kitFact(game, !face), spot !== undefined && spotLine(spot)],
    buttons: place ? [out, place] : [out],
  });
}

/** What a duty says to the one who holds it. */
export const DUTY_YOURS = {
  beer: "Beer is on you",
  pucks: "Pucks are on you",
  water: "Water is on you",
  snacks: "Snacks are on you",
  laundry: "Laundry is on you",
  scorekeeper: "You are scorekeeper",
} as const;

/** The duty handover DM: the duty is yours for this game. */
export function dutyMessage(
  game: DmGame,
  guildId: string,
  duty: Duty,
  /** What became of the duty after a press: the DM keeps the game and shows this in place of the offer. */
  outcome?: string,
  face?: PictureSpec,
): Message {
  const team = name(cut(game.team_name, 20));
  const when = dayClock(game.starts_at, game.time_zone);
  if (outcome)
    return sentence({
      say: `${team}: ${outcome}, ${when}`,
      buttons: [
        press("calendar", meId({ dm: true, guildId }, "-", "calendar")),
      ],
    });
  return pictured(
    sentence({
      ...(!face && { mark: `duty_${duty}` as const }),
      say: `${team}: ${DUTY_YOURS[duty].replace(/^./, (c) => c.toLowerCase())} ${when}`,
      buttons: [
        {
          type: 2,
          style: 2,
          label: `Can't do ${DUTY_NAMES[duty].toLowerCase()}`,
          custom_id: dmId(guildId, withKind("du", game.id), dutyDmAction(duty)),
        },
      ],
    }),
    face,
  );
}

/** The action of a duty's Can't do it in the DM: the duty rides in it, as the id has room for no more. */
export function dutyDmAction(duty: Duty) {
  return `cant-${duty}`;
}

/** "Ice Owls: " in front of what happened, where the team is known. */
const owned = (team: string | undefined, words: string) =>
  team
    ? `${name(team)}: ${words}`
    : words.slice(0, 1).toUpperCase() + words.slice(1);

const calendarButton = (guildId: string) =>
  press("calendar", meId({ dm: true, guildId }, "-", "calendar"));

/** The Cancelled DM: what is off, each alone. */
export function cancelledMessage(
  game: DmGame,
  guildId: string,
  face?: PictureSpec,
  next?: CardGame,
  now = Math.floor(Date.now() / 1000),
): Message {
  const said = {
    say: owned(game.team_name, offWords(game, now)),
    buttons: [[calendarButton(guildId)]] as const,
  };
  const after = next && gameWords(next);
  return face
    ? ticket({
        face,
        ...said,
        facts: [after ? ["calendar", "Next game", after] : false],
      })
    : sentence({
        mark: game.status === "postponed" ? undefined : "game_cancelled",
        ...said,
        note: after && `Next game: ${after}`,
      });
}

/** What the Moved DM knows of the player: their answer, and whether a date change still waits for it. */
export type MovedState =
  (Pick<AnswerRow, "status" | "reconfirm"> & { place?: number | null }) | null;

/**
 * The Moved DM. A date change asks again: Confirm I’m in keeps a yes, a Maybe is
 * asked for I’m in or Still maybe, and Out drops them. A change on the same day
 * keeps the answers, so the other two answers are what is left. After an answer
 * the DM shows it and keeps the other choice; it is never turned into another
 * message. A sub answers by the request that brought them (`askId`).
 */
export function movedMessage(
  game: DmGame & { previous_starts_at: number | null },
  guildId: string,
  reask: boolean,
  mine: MovedState = null,
  askId?: string,
  /** Who answered for them, where someone did. */
  notedBy?: string,
  /** Where it was, when it is the rink that changed. */
  rinkWas?: string,
  /** The game with its change across it. */
  face?: PictureSpec,
): Message {
  const kind = reask ? "mr" : "mv";
  const answered = reask && mine !== null && !mine.reconfirm;
  const was = rinkWas ? undefined : game.previous_starts_at;
  const day = weekday(game.starts_at, game.time_zone);
  const button = (
    action: "still-in" | "in" | "maybe" | "out",
    label?: string,
  ) =>
    press(
      action === "still-in" ? "in" : action,
      dmId(guildId, withKind(kind, game.id), action),
      { label, look: "plain" },
    );
  const own = (action: "sub-accept" | "sub-decline", label: string) =>
    press(
      action === "sub-accept" ? "in" : "out",
      dmId(guildId, askId ?? "", action),
      { label, look: "plain" },
    );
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
        ? [button("in", `In ${day}`)]
        : [
            mine?.status === "maybe"
              ? button("in", `In ${day}`)
              : button("maybe", `Maybe ${day}`),
            button("out", `Out ${day}`),
          ];
  const state =
    !answered || !mine ? undefined : stateOf(mine.status, mine.place);
  const before = rinkWas
    ? `It was ${name(rinkWas)}`
    : was
      ? `It was ${movedTo({ ...game, starts_at: was }, game.starts_at)}`
      : undefined;
  const standing =
    notedBy && mine
      ? `${name(notedBy)} marked you ${{ in: "In", maybe: "Maybe", out: "Out" }[mine.status]}${mine.status === "in" && mine.place ? `, ${yesWords(mine.place)}` : ""}. Still in?`
      : state
        ? `${textEmoji(state[0])} ${state[1]}`
        : reask
          ? "In or out?"
          : mine?.status === "out"
            ? "You are out"
            : `You are ${mine?.status === "maybe" ? "maybe" : "in"} until you say otherwise`;
  const said = {
    say: owned(game.team_name, movedWords(game, was, rinkWas)),
    note: [before, standing].filter(Boolean).join(". "),
    buttons: [
      [
        ...choices,
        ...(askId ? [] : [calendarButton(guildId)]),
      ] as unknown as Buttons,
    ] as const,
  };
  return face
    ? ticket({ face, ...said })
    : sentence({ mark: "game_moved", ...said });
}

/** One game of the Games moved DM: the game as it is now, and what the player said. */
export type MovedLine = {
  game: CardGame;
  was: number;
  to: number;
  thumb?: Thumb;
  /** The opponent's letters, where it has no logo. */
  crest?: PictureSpec;
  status?: Answer;
  /** The game went to another date, so it is asked again. */
  dated?: boolean;
};

/** The one DM a person gets when several games they answered move at once. */
export function movedManyMessage(guildId: string, moves: MovedLine[]): Message {
  const teams = new Set(moves.map(({ game }) => game.team_name));
  const team = teams.size === 1 ? moves[0]?.game.team_name : undefined;
  // A message carries one drawn picture, so the letters stand only where a single club has no logo.
  const bare = moves.slice(0, 5).filter((one) => !one.thumb);
  const crest = bare.length === 1 ? bare[0]?.crest : undefined;
  const items = moves.slice(0, 5).map(({ game, was, thumb, status, dated }) => {
    const off = game.status !== "scheduled";
    const day = weekday(game.starts_at, game.time_zone);
    const action = status === "out" ? "in" : "out";
    return {
      say: `${dateClock(game.starts_at, game.time_zone)} ${game.opponent ? `vs ${name(game.opponent)}` : versus(game)}`,
      note: off
        ? game.status === "postponed"
          ? "Postponed"
          : "Cancelled"
        : was === game.starts_at
          ? undefined
          : `Was ${sameEvening(was, game.starts_at, game.time_zone) ? clock(was, game.time_zone) : dateClock(was, game.time_zone)}`,
      thumb:
        thumb ??
        (crest && {
          url: `attachment://${PICTURE_FILE}`,
          description: crest.alt,
        }),
      buttons: off
        ? undefined
        : [
            [
              press(
                action,
                dmId(guildId, withKind(dated ? "mr" : "mv", game.id), action),
                { label: `${capital(action)} ${day}`, look: "plain" },
              ),
            ],
          ],
    };
  });
  const moved = moves.filter(({ game }) => game.status === "scheduled").length;
  const said = stubs({
    say: owned(
      team,
      `${counted(moves.length, "game")} ${moved === moves.length ? "moved" : "changed"}`,
    ),
    note: moves.every(
      (m) => !m.dated && m.status === "in" && m.game.status === "scheduled",
    )
      ? `You are in ${["", "both "][moves.length - 1] ?? `all ${moves.length} `}until you say otherwise`
      : undefined,
    items: items as unknown as Parameters<typeof stubs>[0]["items"],
    buttons: [
      [
        calendarButton(guildId),
        ...(moves.length > items.length
          ? [
              press("next", myGamesId({ dm: true, guildId }), {
                label: "Next",
              }),
            ]
          : []),
      ] as unknown as Buttons,
    ],
  });
  return crest ? { ...said, pictures: [crest] } : said;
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
  return ticket({
    say: `${escapeMarkdown(game.team_name)}: the lines changed for ${today ? `today, ${clock(game.starts_at, game.time_zone)}` : dayClock(game.starts_at, game.time_zone)}`,
    facts: [
      spotLine(spot, true),
      // The row's heading repeats the spot line; keep the partners under it.
      ...(row?.includes("\n") ? [row.slice(row.indexOf("\n") + 1)] : []),
      ...(out ? [`${textEmoji("answer_out")} You're out`] : []),
    ],
    above: rowsOfFour(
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
    ),
  });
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
