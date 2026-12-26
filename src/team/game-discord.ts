import {
  DUTY_NAMES,
  LATE_CHOICES,
  lateMinutesWords,
  RUNNING_LATE,
  RUNNING_LATE_GAME_DAY,
  TEST_DM_SENT,
  yesWords,
} from "../copy";
import { dayAndTime, dayLabel } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import { gameRinkPath, rinkGuideFor } from "../core/rink-guides";
import {
  answers,
  name,
  only,
  press,
  refusal,
  row,
  rowsOfFour,
  sentence,
  text,
} from "../discord/parts";
import { refused, says } from "../discord/refusals";
import { calendarView } from "../discord/views/calendar";
import { nextView } from "../discord/views/next";
import { answerTo, four } from "../discord/views/private";
import { escapeMarkdown, webUrl } from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { type EmojiName, textEmoji } from "../emojis";
import { InputError } from "../errors";
import { accountNames } from "../people/facts";
import { changedPicture } from "../pictures/game";
import { orWords } from "../pictures/post";
import { runningLateOpen } from "../player/games";
import type { Message, MessageRows } from "../protocol";
import type { Actor } from "../settings";
import { type Ca, currentCa } from "./alerts";
import { gameAnnouncements } from "./announcements";
import {
  ANSWERS,
  type Answer,
  type Answerer,
  answerAndPlace,
  answerOf,
  answersOpen,
  isLate,
  leavesEarly,
  type Timing,
} from "./availability";
import {
  answerRow,
  type CardGame,
  GAME_SQL,
  gameExtrasRows,
  gameName,
  lineupRowFor,
  people,
  positionsRow,
  rankRoles,
  versus,
} from "./card";
import { cardPostId } from "./card-post";
import { movedUnderThumb, pressedBeforeMove, shownAt } from "./change-notices";
import type { TeamContext, TeamHandler } from "./discord";
import { dmRows, refusalRows } from "./dm";
import {
  answeredForMessage,
  type DmGame,
  dmSubject,
  dutyDmAction,
  dutyMessage,
  lineupChangedMessage,
  movedMessage,
  queueTestDm,
} from "./dm-messages";
import {
  DUTIES,
  type Duty,
  dutiesOf,
  gameDuties,
  cantDoIt as passOnDuty,
} from "./duties";
import { dutyVersion, passDuty } from "./duties-discord";
import { SuspendedError } from "./eligibility";
import { gameEvents } from "./events";
import { gameWho } from "./games";
import { joinUnder } from "./join-discord";
import { gameSync } from "./league/discord";
import {
  clashWith,
  meId,
  myGamesId,
  myGamesReceipt,
  skipGames,
  skipModal,
} from "./my-games";
import { nightMessage } from "./night-dm";
import { askedMessage, cardUrl, isToday, redrawAsked } from "./nudges";
import { withOffer } from "./offer-discord";
import { answerWithOffer, dropOutSpot, type ShownOffer } from "./offer-store";
import { whichAfterIn } from "./players-discord";
import { personOf } from "./positions";
import { gameTicket, postAgain } from "./posts";
import { effectiveRank, isOnTeam } from "./ranks";
import { teamRoom } from "./rink/room";
import { publishedSpot, readRoster, slotKind, slotLine } from "./roster";
import { gameStatsHandler, myGameStatsHandler } from "./stats-discord";
import {
  answered,
  clashView,
  giveUp,
  type Line,
  moreView,
  noteForm,
  redrawn,
  waitlisted,
} from "./ticket/answers";
import {
  captainName,
  captainNames,
  type Knows,
  knowForm,
  lateForm,
  tellCaptains,
} from "./ticket/know";
import { editedUntil } from "./ticket/state";
import { clock, dayClock, dayDate, weekday } from "./ticket/times";
import { gameDay } from "./ticket/week";
import { netsTaken, seatOf, waitingFor, waitlistPlace } from "./waitlist";

type Sql = SqlStorage;
const find = (sql: Sql, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

const TITLES: Record<Answer, [EmojiName, string]> = {
  in: ["answer_in", "You're in"],
  maybe: ["answer_maybe", "You're a maybe"],
  out: ["answer_out", "You're out"],
};
const WHEN = (game: CardGame) =>
  dayAndTime(game.starts_at, Math.floor(Date.now() / 1000), game.time_zone);

const button = (customId: string, label: string) =>
  ({ type: 2, style: 2, label, custom_id: customId }) as const;
const gameButton = (gameId: string, action: string, label: string) =>
  button(`tm:game:${gameId}:${action}`, label);

/** Add game: a Captain or Alternate adds a game for the team; the id carries the team, not a game. */
export const addGameButton = (teamId: string) =>
  gameButton(teamId, "add", "Add game");

/** In, but the published lines have no spot for them. */
function scratched(sql: Sql, gameId: string, personId: string) {
  const roster = readRoster(sql, gameId);
  return (
    roster?.state === "published" &&
    !!roster.publishedSlots?.some(
      (s) => s.personId === personId && slotKind(s.slot) === "scratch",
    )
  );
}

/** In for this game and, within three hours, another: which one do they play? */
function clashFor(game: CardGame, other: CardGame) {
  const of = (kept: CardGame, dropped: CardGame) => ({
    id: `tm:game:${kept.id}:in-other:${dropped.id}`,
    label: `${kept.team_id === dropped.team_id ? versus(kept) : kept.team_name}, ${clock(kept.starts_at, kept.time_zone)}`,
  });
  return clashView(
    weekday(game.starts_at, game.time_zone),
    [of(game, other), of(other, game)] as const,
    `tm:game:${game.id}:out-other:${other.id}`,
    game.team_id !== other.team_id,
  );
}

/** Leaving a spot others wait for, or one in lines that are out, asks first; Keep my spot keeps the answer and the spot. */
function dropConfirm(
  context: TeamContext,
  game: CardGame,
  waiting: readonly string[],
  status: Answer,
  personId: string,
) {
  const { core } = context;
  const sql = core.storage.sql;
  const line = lineOf(sql, game.id, personId);
  const place = line ? `${line.pair ? "Pair" : "Line"} ${line.number}` : "";
  const tonight = isToday(game as never, Date.now() / 1000);
  const say =
    !place && waiting.length
      ? `Give up your spot? ${waiting.length} ${waiting.length === 1 ? "is" : "are"} waiting`
      : `Drop out${place ? ` of ${place}` : ""}${tonight ? " tonight" : place ? "" : " of this game"}?`;
  const id = (action: string, arg = "") =>
    context.dm
      ? `tm:dm:${guildOf(context)}:${context.target.subject}:${action}`
      : `tm:game:${game.id}:${action}${arg}`;
  return privateMessage(
    giveUp(
      say,
      {
        mates: line?.with ?? [],
        beer: dutiesOf(sql, game.id, personId).includes("beer"),
        // A skater's spot on the day of the game is the Captain's to give.
        next:
          tonight && seatOf(sql, personId, game.team_id) === "skater"
            ? undefined
            : waiting[0],
      },
      {
        leave: id(
          status === "maybe" && context.dm ? "drop-maybe" : "drop",
          `:${status}`,
        ),
        stay: id("in"),
      },
    ),
    context.i,
  );
}

/** Who gets the spot of a player who is In and leaves it, by name, in order. */
function waitingBehind(sql: Sql, game: CardGame, personId: string) {
  if (
    answerOf(sql, game.id, personId)?.status !== "in" ||
    waitlistPlace(sql, game.id, personId)
  )
    return [];
  const kind = seatOf(sql, personId, game.team_id);
  const names = people(sql);
  return waitingFor(sql, game.id, { kind }).map(
    (one) => names.get(one.personId)?.name ?? "A player",
  );
}

/** A spot no press gives up unasked: one in lines that are out, or one others wait for. */
export function atStake(sql: Sql, game: CardGame, personId: string) {
  if (dropOutSpot(sql, game.id, personId, "out", false))
    return "lineup" as const;
  if (waitingBehind(sql, game, personId).length) return "waited" as const;
}

/** What "Give up your spot?" asked about last, so that only its own buttons act on it. */
export const spotsKey = (context: TeamContext) => `give-up:${context.actor.id}`;
export type AskedSpots = { token: string; ids: string[]; done?: string };

const listed = new Intl.ListFormat("en-US");
/** "Sat 8:15 PM and Mon 9:30 PM"; with their dates where two would read the same. */
export function nightNames(games: readonly CardGame[]) {
  const short = games.map((game) => dayClock(game.starts_at, game.time_zone));
  return listed.format(
    new Set(short).size === short.length
      ? short
      : games.map(
          (game) =>
            `${dayDate(game.starts_at, game.time_zone)} ${clock(game.starts_at, game.time_zone)}`,
        ),
  );
}

/** One question for every spot a press left alone, naming them; `done` says what did change. */
export function askSpots(
  context: TeamContext,
  personId: string,
  games: readonly CardGame[],
  done?: string,
) {
  const { core } = context;
  const token = crypto.randomUUID().slice(0, 8);
  core.storage.kv.put(spotsKey(context), {
    token,
    ids: games.map((game) => game.id),
  } satisfies AskedSpots);
  const inLines = games.filter(
    (game) => atStake(core.storage.sql, game, personId) === "lineup",
  );
  const waited = games.filter((game) => !inLines.includes(game));
  const to = (action: string) =>
    meId(
      { dm: context.dm, guildId: context.dm ? guildOf(context) : "" },
      token,
      action,
    );
  const asked = only(
    sentence({
      say: "Give up your spot?",
      note: [
        inLines.length && `You're in the lineup for ${nightNames(inLines)}`,
        waited.length && `Others are waiting for ${nightNames(waited)}`,
      ]
        .filter(Boolean)
        .join("\n"),
      buttons: [press("leave", to("give-up")), press("stay", to("keep-spots"))],
    }),
  );
  if (done) asked.components?.unshift(text(done));
  return asked;
}

/** A press on the game's own ticket in the channel, which answers it by itself. */
const onTicket = (context: TeamContext, gameId: string) =>
  !context.dm &&
  context.target.scope !== "me" &&
  !!context.i.message?.id &&
  !((context.i.message.flags ?? 0) & 64) &&
  !!context.core.storage.sql
    .exec(
      "SELECT 1 FROM posts WHERE id = ? AND message_id = ?",
      cardPostId(gameId),
      context.i.message.id,
    )
    .toArray().length;

/** The line or pair a player stands on in the lines that are out. */
export const dutyFact = (duty: Duty) =>
  [
    `duty_${duty}` as EmojiName,
    duty === "beer" ? "Beer is on you" : `${DUTY_NAMES[duty]} duty is yours`,
  ] as const;

export function lineOf(
  sql: Sql,
  gameId: string,
  personId: string,
): Line | undefined {
  const spot = publishedSpot(sql, gameId, personId);
  const kind = spot && slotKind(spot.slot);
  if (!spot || (kind !== "line" && kind !== "pair")) return undefined;
  const names = people(sql);
  const number = slotLine(spot.slot);
  return {
    number,
    pair: kind === "pair",
    with: (readRoster(sql, gameId)?.publishedSlots ?? []).flatMap((one) =>
      one.personId !== personId &&
      slotKind(one.slot) === kind &&
      slotLine(one.slot) === number
        ? [names.get(one.personId)?.name ?? "A player"]
        : [],
    ),
  };
}

/** More, for one player: what the ticket does not say about them, and everything they can still do. */
function moreFor(context: TeamContext, game: CardGame, seat: Standing) {
  const { core } = context;
  const sql = core.storage.sql;
  const mine = answerOf(sql, game.id, seat.personId);
  const place =
    mine?.status === "in" ? waitlistPlace(sql, game.id, seat.personId) : null;
  const held = dutiesOf(sql, game.id, seat.personId);
  const guildId = context.i.guild_id ?? guildOf(context);
  const rank = seat.who.rank(game.team_id);
  // After the puck drop nothing about the answer or a duty is taken: whoever is at the rink can still say so.
  const now = Date.now() / 1000;
  const dropped = now >= game.starts_at;
  const first =
    dropped &&
    now < game.ends_at &&
    captainName(others(core, game, seat.personId));
  const own: MessageRows[number]["components"] = [
    ...(dropped ? [] : held).map((duty) =>
      gameButton(
        game.id,
        `cant-do-it:${duty}.${dutyVersion(sql, game.id, duty)}`,
        held.length > 1
          ? `Can't do ${DUTY_NAMES[duty].toLowerCase()}`
          : "Can't do it",
      ),
    ),
    ...(rank === "captain" || rank === "alternate"
      ? [gameButton(game.id, "manage", "Manage game")]
      : []),
  ];
  // The page of announcements and events is offered when it holds something, or he may write there.
  const extras =
    rank === "captain" ||
    rank === "alternate" ||
    gameAnnouncements(sql, game.team_id, game.id).length > 0 ||
    gameEvents(sql, game.team_id, game.id).length > 0;
  // By the id alone: the room has its own control beside the game, and More keeps to the matter.
  const rest = [
    ...own,
    ...(extras
      ? gameExtrasRows(core, game.id).flatMap((one) => one.components)
      : []),
  ];
  // A ticket with no goalie has no In and Out of its own: whoever has not answered finds them here.
  // In a row of its own: a row of four loses its emoji.
  const rows: MessageRows = first
    ? [
        row([
          press("here", `tm:game:${game.id}:here`, {
            label: `Tell ${first} I'm here`,
          }),
        ]),
      ]
    : mine || dropped
      ? []
      : [
          row([
            press("in", `tm:game:${game.id}:in`),
            press("out", `tm:game:${game.id}:out`),
          ]),
        ];
  for (let at = 0; at < rest.length; at += 4)
    rows.push({ type: 1, components: rest.slice(at, at + 4) });
  return moreView(
    game,
    mine && {
      status: mine.status,
      late: isLate(mine.timing),
      lateMinutes: mine.running_late_minutes,
      leavesEarly: leavesEarly(mine.timing),
      note: mine.note,
      place,
    },
    {
      duties: [
        ...held.map((duty) => dutyFact(duty)),
        ...(mine?.status === "in" && scratched(sql, game.id, seat.personId)
          ? [["roster_full", "Lineup is full"] as const]
          : []),
      ],
      line: lineOf(sql, game.id, seat.personId),
      guide: rinkGuideFor(game.rink)
        ? webUrl(gameRinkPath(game.id), guildId)
        : undefined,
      rows,
      ways: four(context, "next"),
      noted: !dropped,
    },
  );
}

function openMore(context: TeamContext) {
  const game = find(context.core.storage.sql, gameOf(context));
  if (!game) return refuse(says("game_gone", {}));
  const at = onTeam(context, game, Date.now() / 1000);
  return at.error ?? privateMessage(moreFor(context, game, at.seat));
}

const knownKey = (gameId: string, personId: string) =>
  `knows:${gameId}:${personId}`;

/** The Captain and the Alternates to tell, or why the press does nothing. One message a person and game. */
function knowing(
  context: TeamContext,
):
  | { error: object }
  | { game: CardGame; seat: Standing; cas: Ca[]; back: MessageRows } {
  const checked = check(context, gameOf(context), Date.now() / 1000);
  if ("error" in checked) return checked;
  const { game, seat } = checked;
  const { core } = context;
  const cas = currentCa(core, game.team_id).filter(
    (ca) => ca.personId !== seat.personId,
  );
  const back = [
    row([
      press("next", myGamesId({ dm: context.dm, guildId: guildOf(context) })),
    ]),
  ];
  if (!cas.length) return { error: refuse("No Captain to tell yet", back) };
  if (core.storage.kv.get(knownKey(game.id, seat.personId)))
    return {
      error: refuse(`You already told ${captainNames(cas)}`, back),
    };
  return { game, seat, cas, back };
}

const openKnow =
  (kind: Knows): TeamHandler =>
  (context) => {
    const checked = knowing(context);
    return "error" in checked
      ? checked.error
      : knowForm(
          `tm:game:${checked.game.id}:${kind === "goalie" ? "know" : "bring"}-submit`,
          kind,
          checked.cas,
        );
  };

const submitKnow =
  (kind: Knows): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = knowing(context);
        if ("error" in checked) return checked.error;
        const { game, seat, cas, back } = checked;
        const { core, i } = context;
        const sql = core.storage.sql;
        const picked = modalValue(i, "who")?.values?.[0];
        const account = picked ? i.data?.resolved?.users?.[picked] : undefined;
        const who =
          (picked &&
            (accountNames(sql, [picked]).get(picked) ??
              account?.global_name ??
              account?.username)) ||
          modalValue(i, "name")?.value?.trim();
        if (!who)
          throw new InputError("Pick a person or write a name.", "name");
        const from = people(sql).get(seat.personId)?.name ?? "Someone";
        const reach = modalValue(i, "reach")?.value?.trim() ?? "";
        core.storage.kv.put(knownKey(game.id, seat.personId), true);
        tellCaptains(
          core,
          game,
          cas,
          knownKey(game.id, seat.personId),
          `${name(from)} knows a ${kind}, ${name(who)}`,
          reach ? [["phone", name(who), escapeMarkdown(reach)]] : [],
        );
        return privateMessage(
          sentence({
            say: `${captainNames(cas)} ${cas.length === 1 ? "is" : "are"} told about ${name(who)}`,
            buttons: back.flatMap((one) => one.components) as never,
          }),
        );
      },
    );

/** Post it again, for a ticket that was deleted twice. A second press finds it standing and changes nothing. */
function repost(context: TeamContext) {
  const sql = context.core.storage.sql;
  const game = find(sql, gameOf(context));
  if (!game) return refuse(says("game_gone", {}));
  if (!captainSeat(context, game.team_id))
    return refuse(says("not_on", { team: game.team_name }));
  if (Date.now() / 1000 >= editedUntil({ endsAt: game.ends_at }))
    return refuse(says("played", {}), refusalRows(context.dm));
  return runMutation(
    context.core.storage,
    "mutations",
    `tm-int:${context.i.id}`,
    () => {
      postAgain(sql, game.id);
      return {
        type: 7,
        data: only(
          sentence({
            say: `The ticket for ${gameDay(game)} goes up again`,
            buttons: [
              press(
                "calendar",
                myGamesId({ dm: context.dm, guildId: guildOf(context) }),
              ),
            ],
          }),
        ),
      };
    },
  );
}

const refuse = (title: string, rows: MessageRows = dmRows()) =>
  privateReply(title, rows);

/** An In refused for a suspension: the game, that nothing was saved, and how far along it is. */
/** The first game past the ones he sits out, when the schedule holds it. */
function backOn(sql: Sql, error: SuspendedError, game: CardGame) {
  const { of, game: at = 1 } = error.issue;
  if (of == null) return;
  return sql
    .exec<{ starts_at: number; time_zone: string }>(
      "SELECT starts_at, time_zone FROM games WHERE team_id = ? AND kind = 'game' AND status = 'scheduled' AND starts_at > ? ORDER BY starts_at LIMIT 1 OFFSET ?",
      game.team_id,
      game.starts_at,
      of - at,
    )
    .toArray()[0];
}
function suspendedCard(
  error: SuspendedError,
  game: CardGame,
  context: TeamContext,
) {
  const back = backOn(context.core.storage.sql, error, game);
  const until = back
    ? `. You can play again on ${dayLabel(back.starts_at, Date.now() / 1000, back.time_zone)}`
    : "";
  return privateMessage(
    refused(
      `You are suspended for ${gameDay(game)}. Your answer was not saved`,
      [
        row([
          press(
            "calendar",
            myGamesId({ dm: context.dm, guildId: guildOf(context) }),
          ),
        ]),
      ],
      error.issue.of == null
        ? "Until the league decides"
        : `Game ${error.issue.game ?? 1} of ${error.issue.of}${until}`,
    ),
  );
}

export type Standing = { personId: string; who: Answerer };
/** The person behind the account and how they rank on teams; null for someone with no profile. */
export function standing(
  context: TeamContext,
  actor: Actor,
): Standing | undefined {
  const sql = context.core.storage.sql;
  const personId = personOf(sql, actor.id);
  if (!personId) return undefined;
  const roles = rankRoles(context.core);
  const { rank } = gameWho(sql, roles, context.access, actor);
  return {
    personId,
    who: {
      personId,
      rank,
      onTeam: (teamId, id) => isOnTeam(sql, roles, id, teamId),
    },
  };
}

/** The caller's seat when they are a Captain or Alternate of this team. */
export function captainSeat(context: TeamContext, teamId: string) {
  const seat = standing(context, context.actor);
  const rank = seat?.who.rank(teamId);
  return rank === "captain" || rank === "alternate" ? seat : undefined;
}

type Checked =
  { game: CardGame; seat: Standing } | { error: ReturnType<typeof refuse> };
/** A direct message reaches its server only through an id that names it. */
const gameAction = (context: TeamContext, gameId: string, action: string) =>
  context.dm
    ? `tm:dm:${guildOf(context)}:${gameId}:${action}`
    : `tm:game:${gameId}:${action}`;

/** A press on a game that is played offers the answers to the next one, where there is one. */
function played(context: TeamContext, game: CardGame, now: number) {
  const next = context.core.storage.sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id = ? AND games.status = 'scheduled' AND games.archived_at IS NULL AND games.starts_at > ? ORDER BY games.starts_at, games.id LIMIT 1`,
      game.team_id,
      now,
    )
    .toArray()[0];
  if (!next) return refuse(says("played", {}), refusalRows(context.dm));
  // A row of four loses its emoji, and these three are drawn with none.
  const plain = row(
    answers(
      (answer) => gameAction(context, next.id, answer),
      weekday(next.starts_at, next.time_zone),
    ),
  ).components.slice(0, 3);
  return privateMessage(
    refusal({
      say: says("played", { next: dayClock(next.starts_at, next.time_zone) }),
      buttons: plain as never,
    }),
  );
}

/** An answer after the puck dropped: nothing is saved, and whoever is at the rink can still say so. */
function started(context: TeamContext, game: CardGame, personId: string) {
  // Once it is over there is no rink to be at.
  const first =
    Date.now() / 1000 < game.ends_at &&
    captainName(others(context.core, game, personId));
  return privateMessage(
    refused(
      says("started", { time: clock(game.starts_at, game.time_zone) }),
      first
        ? [
            row([
              press("here", gameAction(context, game.id, "here"), {
                label: `Tell ${first} I'm here`,
              }),
            ]),
          ]
        : dmRows(),
      first
        ? `${name(first)} can still add you if you are at the rink`
        : undefined,
    ),
    context.i,
  );
}

/** "I'm here", to the Captain and the Alternates: once a person and game. */
const tellHere: TeamHandler = (context) =>
  runMutation(
    context.core.storage,
    "mutations",
    `tm-int:${context.i.id}`,
    () => {
      const { core } = context;
      const now = Date.now() / 1000;
      const game = find(core.storage.sql, gameOf(context));
      if (!game) return refuse(says("game_gone", {}));
      const at = onTeam(context, game, now);
      if (at.error) return at.error;
      const { personId } = at.seat;
      if (now >= game.ends_at) return started(context, game, personId);
      const cas = others(core, game, personId);
      if (!cas.length) return refuse("No Captain to tell yet");
      const key = `here:${game.id}:${personId}`;
      if (!core.storage.kv.get(key)) {
        core.storage.kv.put(key, true);
        const who = people(core.storage.sql).get(personId)?.name ?? "";
        tellCaptains(core, game, cas, key, `${name(who)} is at the rink`);
      }
      return privateMessage(
        only(
          sentence({
            say: `${captainNames(cas)} ${cas.length === 1 ? "is" : "are"} told`,
            // A direct message has no More view, so it leads to the games.
            buttons: context.dm
              ? [
                  press(
                    "next",
                    myGamesId({ dm: true, guildId: guildOf(context) }),
                  ),
                ]
              : [press("more", `tm:game:${game.id}:more`)],
          }),
        ),
        context.i,
      );
    },
  );

/** Whoever asks still plays for the team. */
export function playingSeat(
  context: TeamContext,
  teamId: string,
  team: string,
):
  | { seat: Standing; error?: undefined }
  | { error: ReturnType<typeof refuse>; seat?: undefined } {
  const seat = standing(context, context.actor);
  if (!seat?.who.rank(teamId)) {
    const join = joinUnder(context, teamId);
    const rows: MessageRows = join.button
      ? [{ type: 1, components: [join.button] }, ...dmRows()]
      : dmRows();
    return { error: privateReply(says("not_on", { team }), rows, join.say) };
  }
  return { seat };
}

/** Whoever asks still plays for the team, and the game is still on. */
function onTeam(context: TeamContext, game: CardGame, now: number) {
  const at = playingSeat(context, game.team_id, game.team_name);
  if (at.error) return { error: at.error };
  const { seat } = at;
  if (game.status === "final" || game.status === "forfeit")
    return { error: played(context, game, now) };
  if (game.status === "cancelled" || game.status === "postponed")
    return {
      error: refuse(
        says("cancelled", {
          day: dayDate(game.starts_at, game.time_zone),
          postponed: game.status === "postponed",
        }),
        [
          row([
            press(
              "next",
              myGamesId({ dm: context.dm, guildId: guildOf(context) }),
            ),
          ]),
        ],
      ),
    };
  return { seat };
}

/** The game and the player, or the card that explains why they cannot answer. */
function check(context: TeamContext, gameId: string, now: number): Checked {
  const sql = context.core.storage.sql;
  const game = find(sql, gameId);
  if (!game) return { error: refuse(says("game_gone", {})) };
  const at = onTeam(context, game, now);
  if (at.error) return { error: at.error };
  const { seat } = at;
  if (!answersOpen({ ...game, archived_at: null }, now))
    return { error: started(context, game, seat.personId) };
  return { game, seat };
}

type Change = {
  status: Answer;
  /** Refused unless the player's current answer is this one (Running Late is for an In player). */
  requires?: Answer;
  /** Refused outside game day (Running Late). */
  gameDay?: boolean;
  late?: boolean;
  early?: boolean;
  lateMinutes?: number | null;
  note?: string;
  /** Another game of the same evening that is answered Out with this press. */
  andOut?: string;
  /** The player already confirmed leaving a published lineup (Drop out?). */
  confirmed?: boolean;
  /** What a ticket says back to this player alone, once the answer is written. */
  told?: (game: CardGame, personId: string) => Message;
};
const guildOf = (context: TeamContext) =>
  context.i.data?.custom_id?.split(":")[2] ?? "";
/** Who set the answer, when it was a Captain or Alternate and not the player. */
function setter(
  context: TeamContext,
  game: CardGame,
  setBy: string,
  personId: string,
): { name: string; rank: "captain" | "alternate" } | undefined {
  if (setBy === personId) return undefined;
  const rank = effectiveRank(
    context.core.storage.sql,
    rankRoles(context.core),
    setBy,
    game.team_id,
  );
  const name = people(context.core.storage.sql).get(setBy)?.name;
  return name && (rank === "captain" || rank === "alternate")
    ? { name, rank }
    : undefined;
}
/** The game a press is about: a DM subject can lead with the kind of DM it came from. */
const gameOf = (context: TeamContext) => dmSubject(context.target.subject).id;

/** How long what was typed with an answer waits for "Give up your spot?". */
const NOTE_HELD = 60 * 60;

/** Keeps what was typed until the player confirms: it is too long and too private for a button's id. */
function holdNote(
  sql: Sql,
  userId: string,
  gameId: string,
  { status, note, late, early }: Change,
  now: number,
) {
  if (note === undefined) return;
  sql.exec(
    "INSERT OR REPLACE INTO pending_notes (user_id, game_id, status, note, late, early, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    userId,
    gameId,
    status,
    note,
    late ? 1 : 0,
    early ? 1 : 0,
    now + NOTE_HELD,
  );
}

/** What was held for this player and game, once; only for the answer it was typed with. */
function takeNote(
  sql: Sql,
  userId: string,
  gameId: string,
  status: Answer,
  now: number,
) {
  const held = sql
    .exec<{
      status: string;
      note: string;
      late: number;
      early: number;
      expires_at: number;
    }>(
      "DELETE FROM pending_notes WHERE user_id = ? AND game_id = ? RETURNING status, note, late, early, expires_at",
      userId,
      gameId,
    )
    .toArray()[0];
  return held && held.status === status && held.expires_at > now
    ? { note: held.note, late: !!held.late, early: !!held.early }
    : undefined;
}

/** Out for the other game of a clash, after the pressed one; words only when it did not simply happen. */
function otherOut(
  context: TeamContext,
  game: CardGame,
  status: Answer,
  personId: string,
  otherId: string,
  now: number,
) {
  const { core } = context;
  const sql = core.storage.sql;
  const other = find(sql, otherId);
  if (!other || answerOf(sql, otherId, personId)?.status === "out") return;
  const word =
    status === "out"
      ? "Out on"
      : waitlistPlace(sql, game.id, personId)
        ? "Waitlisted for"
        : "In on";
  const done = `${word} ${nightNames([game])}`;
  const checked = check(context, otherId, now);
  if ("error" in checked)
    return only(
      sentence({ say: done, note: `${nightNames([other])} was not changed` }),
    );
  if (atStake(sql, other, personId))
    return askSpots(context, personId, [other], done);
  answerWithOffer(core.storage, checked.seat.who, now, {
    gameId: otherId,
    status: "out",
  });
}

/** "Neither" where a spot is at stake: what costs none is saved, the rest is asked in one question. */
function neither(
  context: TeamContext,
  game: CardGame,
  personId: string,
  otherId: string,
  now: number,
) {
  const { core } = context;
  const sql = core.storage.sql;
  const other = find(sql, otherId);
  const both = other ? [game, other] : [game];
  const held = both.filter((one) => atStake(sql, one, personId));
  if (!held.length) return;
  let done: string | undefined;
  for (const one of both.filter((one) => !held.includes(one))) {
    const checked = check(context, one.id, now);
    if ("error" in checked) done = `${nightNames([one])} was not changed`;
    else {
      answerWithOffer(core.storage, checked.seat.who, now, {
        gameId: one.id,
        status: "out",
      });
      done = `Out on ${nightNames([one])}`;
    }
  }
  return askSpots(context, personId, held, done);
}

/** Records the answer and wakes the card; a repeat of the same answer writes nothing. */
function record(context: TeamContext, gameId: string, change: Change) {
  const { core, i } = context;
  const sql = core.storage.sql;
  // A receipt must never replay an old room or a former teammate's name.
  let gameOffer: ShownOffer | null = null;
  const recordOnce = () => {
    const now = Math.floor(Date.now() / 1000);
    const checked = check(context, gameId, now);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    let result: ReturnType<typeof answerWithOffer> | undefined;
    try {
      // The offer is written in this transaction and shown below the answer.
      const { requires, gameDay, confirmed, andOut, told, ...answer } = change;
      if (
        requires &&
        answerOf(sql, game.id, seat.personId)?.status !== requires
      )
        return refuse(
          says("not_in", {}),
          requires === "in" && context.dm
            ? [
                {
                  type: 1,
                  components: [
                    {
                      type: 2,
                      style: 2,
                      label: "In",
                      custom_id: `tm:dm:${guildOf(context)}:${context.target.subject}:in`,
                    },
                  ],
                },
              ]
            : dmRows(),
        );
      if (gameDay && !runningLateOpen(game, now))
        return refuse(RUNNING_LATE_GAME_DAY, dmRows());
      const spot = dropOutSpot(
        sql,
        game.id,
        seat.personId,
        change.status,
        confirmed,
      );
      const waiting =
        change.status === "in" || confirmed
          ? []
          : waitingBehind(sql, game, seat.personId);
      // "Neither" gives up two games: one question names what it would cost.
      if (andOut && change.status === "out") {
        const said = neither(context, game, seat.personId, andOut, now);
        if (said) return privateMessage(said, i);
      }
      if (spot || waiting.length) {
        holdNote(sql, context.actor.id, gameId, change, now);
        return dropConfirm(
          context,
          game,
          waiting,
          change.status,
          seat.personId,
        );
      }
      const held = takeNote(sql, context.actor.id, gameId, change.status, now);
      // The pressed game first: when it is refused, nothing else has changed.
      result = answerWithOffer(core.storage, seat.who, now, {
        gameId,
        ...(confirmed ? held : {}),
        ...answer,
        ...(context.dm ? { source: "dm" as const } : {}),
      });
      if (andOut) {
        const said = otherOut(
          context,
          game,
          change.status,
          seat.personId,
          andOut,
          now,
        );
        if (said) {
          const shown = privateMessage(said, i);
          return {
            ...shown,
            data: withOffer(shown.data, context, result.offer, now),
          };
        }
      }
    } catch (error) {
      if (error instanceof SuspendedError)
        return suspendedCard(error, game, context);
      if (!(error instanceof InputError)) throw error;
      return refuse(error.message);
    }
    // What the change sends goes out wherever it was made; a direct message shows its own reply.
    const reply = change.told?.(game, seat.personId);
    if (onMyGames(context))
      return myGamesReceipt(sql, seat.personId, [game.id]);
    // In a direct message the press edits the same DM in place: its game and controls stay, and it shows the answer.
    if (context.dm) {
      const mine = answerAndPlace(sql, game.id, seat.personId);
      const guildId = guildOf(context);
      const dmGame = find(sql, gameId) as DmGame;
      const kind = dmSubject(context.target.subject).kind;
      const edit = (message: Message) => ({
        type: 7,
        data: withOffer(message, context, result?.offer ?? null, now),
      });
      if (kind === "mv" || kind === "mr")
        return edit(
          movedMessage(
            dmGame as DmGame & { previous_starts_at: number | null },
            guildId,
            kind === "mr",
            mine,
            undefined,
            undefined,
            undefined,
            orWords(() => changedPicture(core, dmGame as never)),
          ),
        );
      if (kind === "lc" && dmGame.lineup_enabled !== 0) {
        const spot = publishedSpot(sql, game.id, seat.personId);
        return edit(
          lineupChangedMessage(
            dmGame,
            guildId,
            cardUrl(core, guildId, game.id),
            spot ?? null,
            isToday(dmGame as never, now),
            lineupRowFor(core, game, spot?.slot),
            mine,
          ),
        );
      }
      if (kind === "af" && mine)
        return edit(
          answeredForMessage(
            dmGame,
            guildId,
            mine.status,
            setter(context, game, mine.set_by, seat.personId),
            undefined,
            mine.place,
          ),
        );
      gameOffer = result?.offer ?? null;
      if (kind === "ga")
        return { askedFor: i.message?.id ?? "", by: seat.personId };
      return {
        gameDayFor: JSON.stringify([guildId, gameId, seat.personId]),
        asked: kind !== "gd" && kind !== "lc",
        plain: !kind,
      };
    }
    // The ticket shows the answer. Only what it cannot say is said beside it, to this player alone.
    const offer = result?.offer ?? null;
    const place =
      change.status === "in"
        ? waitlistPlace(sql, game.id, seat.personId)
        : null;
    const full = place ? netsTaken(sql, game.id, seat.personId) : undefined;
    const nets = full && {
      max: full.max,
      names: full.holders.map((id) =>
        name(people(sql, game.team_id).get(id)?.name ?? "Player"),
      ),
    };
    const clash =
      change.status === "in"
        ? clashWith(sql, seat.personId, game, now, seat.who.rank)
        : undefined;
    const privately = !!((i.message?.flags ?? 0) & 64);
    // The change's own short words stand only where there is nothing else to say or ask.
    if (reply) {
      sql.exec(
        "UPDATE posts SET sent_hash = NULL WHERE id = ?",
        cardPostId(game.id),
      );
      if (!offer && !clash && !place) return privateMessage(reply, i);
    }
    if (!offer && !clash) {
      if (place)
        return privateMessage(
          waitlisted(game, place, `tm:game:${game.id}:out`, nets),
          i,
        );
      if (onTicket(context, game.id)) {
        sql.exec(
          "UPDATE posts SET sent_hash = NULL WHERE id = ?",
          cardPostId(game.id),
        );
        // The first In on a card may be somebody the league knows under a name.
        return {
          ticketFor: game.id,
          asks: change.status === "in" && !privately,
        };
      }
      if (i.type === 5 && privately) return { moreFor: seat.personId };
    }
    const shown = privateMessage(
      clash
        ? clashFor(game, find(sql, clash.id) as CardGame)
        : place
          ? waitlisted(game, place, `tm:game:${game.id}:out`, nets)
          : offer
            ? answered(find(sql, game.id) as CardGame, change.status, place)
            : moreFor(context, find(sql, game.id) as CardGame, seat),
      i,
    );
    return { ...shown, data: withOffer(shown.data, context, offer, now) };
  };
  const receipt = runMutation(
    core.storage,
    "mutations",
    `tm-int:${i.id}`,
    recordOnce,
  );
  if ("myGamesFor" in receipt) return myGamesView(context, receipt);
  if ("askedFor" in receipt) {
    const data =
      context.dm && standing(context, context.actor)?.personId === receipt.by
        ? redrawAsked(
            core,
            context.actor.id ?? "",
            receipt.askedFor ?? "",
            gameId,
            Math.floor(Date.now() / 1000),
          )
        : undefined;
    return data
      ? {
          type: 7,
          data: withOffer(data, context, gameOffer, Date.now() / 1000),
        }
      : refuse("Game unavailable", refusalRows(context.dm));
  }
  if ("ticketFor" in receipt) {
    const game = find(sql, gameId);
    if (game && receipt.asks) {
      // The answer is saved: a question that cannot be drawn leaves the ticket as it is.
      try {
        const question = whichAfterIn(context, game);
        if (question) return privateMessage(question, i);
      } catch (error) {
        console.error("Which one are you? was not asked", error);
      }
    }
    const shown = game && gameTicket(core, game, Date.now() / 1000);
    return shown
      ? { type: 7, data: redrawn(shown, i.message) }
      : refuse(says("game_gone", {}));
  }
  if ("moreFor" in receipt) {
    const game = find(sql, gameId);
    const seat = standing(context, context.actor);
    return game && seat && seat.personId === receipt.moreFor
      ? { type: 7, data: moreFor(context, game, seat) }
      : refuse(says("game_gone", {}));
  }
  if (!("gameDayFor" in receipt)) return receipt;
  const seat = standing(context, context.actor);
  const game = find(sql, gameId) as DmGame | undefined;
  const guildId = guildOf(context);
  const now = Math.floor(Date.now() / 1000);
  if (
    !context.dm ||
    !seat ||
    !game ||
    game.status !== "scheduled" ||
    game.ends_at <= now ||
    !seat.who.rank(game.team_id) ||
    receipt.gameDayFor !== JSON.stringify([guildId, gameId, seat.personId])
  )
    return refuse("Game unavailable", refusalRows(context.dm));
  const room = teamRoom(sql, gameId, now);
  if (!room) return refuse("Game unavailable", refusalRows(context.dm));
  const mine = answerAndPlace(sql, game.id, seat.personId);
  // A reminder from before games were asked about together is drawn as that ask. Whoever is In for its one game keeps
  // that game's ticket, which has the buttons for being late and for dropping out.
  const data =
    (receipt.asked &&
      !(receipt.plain && mine?.status === "in" && !mine.place) &&
      askedMessage(
        core,
        context.actor.id ?? "",
        [{ game_id: gameId, asked: "" }],
        now,
      )) ||
    nightMessage(core, game, seat.personId, { mine, now, room });
  return { type: 7, data: withOffer(data, context, gameOffer, now) };
}

/** A press on an older My Games message: Next takes its place. */
function myGamesView(
  context: TeamContext,
  receipt?: ReturnType<typeof myGamesReceipt>,
) {
  const seat = standing(context, context.actor);
  if (!seat || (receipt && seat.personId !== receipt.myGamesFor))
    return refuse("Profile not found", refusalRows(context.dm));
  const about = context.target.subject.replace(/^mg:/, "");
  return answerTo(
    context,
    about === "-" ? calendarView(context) : nextView(context, { about }),
  );
}
/** A press on a My Games message: the server's `tm:me:<gameId>:<answer>` or a DM's `tm:dm:<guildId>:mg:<gameId>:<answer>`. */
const onMyGames = (context: TeamContext) =>
  context.target.scope === "me" ||
  dmSubject(context.target.subject).kind === "mg";

const answerHandler =
  (status: Answer): TeamHandler =>
  async (context) => {
    const gameId = gameOf(context);
    const { sql } = context.core.storage;
    // Drawn before the game moved: the tap meant another time.
    const late = pressedBeforeMove(sql, gameId, shownAt(context.i.message));
    const stale = late && check(context, gameId, Date.now() / 1000);
    if (!late || !stale || "error" in stale)
      return record(context, gameId, {
        status,
        // A clash button names the other game, which gets Out with the same press.
        ...(context.target.arg ? { andOut: context.target.arg } : {}),
      });
    const to = (action: string) => `tm:game:${late.game.id}:${action}`;
    const private_ = (answered?: Answer) =>
      privateMessage(
        movedUnderThumb(
          sql,
          late.game,
          late.dated,
          answered,
          to,
          context.i.guild_id ?? guildOf(context),
        ),
        context.i,
      );
    // Another date is another question: nothing is counted.
    if (late.dated) return private_();
    const response = await record(context, gameId, { status });
    return answerOf(sql, gameId, stale.seat.personId)?.status === status
      ? private_(status)
      : response;
  };

function openNote(context: TeamContext) {
  const { core, target } = context;
  const checked = check(context, gameOf(context), Date.now() / 1000);
  if ("error" in checked) return checked.error;
  const { game, seat } = checked;
  return noteForm(
    context.dm
      ? `tm:dm:${guildOf(context)}:${target.subject}:note-submit`
      : `tm:game:${game.id}:note-submit`,
    answerOf(core.storage.sql, game.id, seat.personId),
  );
}

function submitNote(context: TeamContext) {
  const { i } = context;
  const chosen = (id: string) => {
    const field = modalValue(i, id);
    return field?.values?.[0] ?? field?.value;
  };
  const status = chosen("answer") as Answer;
  if (!ANSWERS.includes(status))
    throw new InputError("Choose In, Maybe or Out.");
  const timing = chosen("timing") as Timing | undefined;
  return record(context, gameOf(context), {
    status,
    late: isLate(timing ?? "on_time"),
    early: leavesEarly(timing ?? "on_time"),
    note: modalValue(i, "note")?.value ?? "",
  });
}

/** The Captain and the Alternates other than this player. */
const others = (core: TeamContext["core"], game: CardGame, personId: string) =>
  currentCa(core, game.team_id).filter((ca) => ca.personId !== personId);

/** Running late: how late, in a form of one question. Whoever is not in is asked whether they are coming. */
const openLate =
  (submit: "late-submit" | "inlate-submit"): TeamHandler =>
  (context) => {
    const { core, target } = context;
    const checked = check(context, gameOf(context), Date.now() / 1000);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    const mine = answerOf(core.storage.sql, game.id, seat.personId);
    const notIn = submit === "late-submit" && mine?.status !== "in";
    if (notIn && context.dm)
      return refuse(says("not_in", {}), [
        row([press("in", `tm:dm:${guildOf(context)}:${target.subject}:in`)]),
      ]);
    if (!runningLateOpen(game, Math.floor(Date.now() / 1000)))
      return refuse(RUNNING_LATE_GAME_DAY, dmRows());
    if (notIn)
      return refuse(
        `You are not in ${isToday(game as never, Date.now() / 1000) ? "tonight" : "for this game"}, so nobody was told`,
        [
          row([
            press("in", `tm:game:${game.id}:inlate`, { label: "In, and late" }),
            press("out", `tm:game:${game.id}:out`),
          ]),
        ],
      );
    return lateForm(
      context.dm
        ? `tm:dm:${guildOf(context)}:${target.subject}:${submit}`
        : `tm:game:${target.subject}:${submit}`,
      RUNNING_LATE,
      mine && isLate(mine.timing)
        ? { minutes: mine.running_late_minutes }
        : null,
      others(core, game, seat.personId),
    );
  };

/** Late, or on time again: the ticket shows it, the Captain is told and the player gets the way back. */
function arrive(context: TeamContext, minutes: number, requires?: Answer) {
  const { core } = context;
  const stored =
    answerOf(
      core.storage.sql,
      gameOf(context),
      standing(context, context.actor)?.personId ?? "",
    )?.running_late_minutes ?? 0;
  return record(context, gameOf(context), {
    status: "in",
    late: minutes > 0,
    lateMinutes: minutes || null,
    ...(requires && { requires }),
    gameDay: true,
    told: (game, personId) => {
      const cas = others(core, game, personId);
      const who = name(people(core.storage.sql).get(personId)?.name ?? "");
      // The Captain hears of a change, and three times at most about one person and game.
      const key = `late-told:${game.id}:${personId}`;
      const before = core.storage.kv.get<{ times: number; minutes: number }>(
        key,
      );
      let last = before?.minutes;
      // Somebody on the waitlist is not expected, late or not.
      if (
        minutes !== stored &&
        (before?.times ?? 0) < 3 &&
        waitlistPlace(core.storage.sql, game.id, personId) === null
      ) {
        last = minutes;
        core.storage.kv.put(key, {
          times: (before?.times ?? 0) + 1,
          minutes,
        });
        tellCaptains(
          core,
          game,
          cas,
          `late:${game.id}:${personId}`,
          minutes
            ? `${who} is running late, ${lateMinutesWords(minutes).replace(/ late$/, "")}`
            : `${who} is on time after all`,
        );
      }
      const said = minutes
        ? `You are ${lateMinutesWords(minutes)}`
        : "You are on time";
      return only(
        sentence({
          say:
            cas.length && last === minutes
              ? `${said}. ${captainNames(cas)} ${cas.length === 1 ? "is" : "are"} told`
              : said,
          buttons: minutes
            ? [press("ontime", `tm:game:${game.id}:ontime`)]
            : [press("more", `tm:game:${game.id}:more`)],
        }),
      );
    },
  });
}

const submitLate =
  (requires?: Answer): TeamHandler =>
  (context) => {
    const field = modalValue(context.i, "minutes");
    const minutes = Number(field?.value ?? field?.values?.[0]);
    if (minutes !== 0 && !(LATE_CHOICES as readonly number[]).includes(minutes))
      throw new InputError("Choose how late.", "minutes");
    return arrive(context, minutes, requires);
  };

const ids = (context: TeamContext) => ({
  skip: context.dm
    ? `tm:dm:${guildOf(context)}:-:away-submit`
    : "tm:me:-:away-submit",
});
const nowSeconds = () => Math.floor(Date.now() / 1000);
const needProfile = (context: TeamContext) => {
  const seat = standing(context, context.actor);
  return seat ?? undefined;
};

/** Skip Games: the modal of the next 25 games. */
function openSkip(context: TeamContext) {
  const seat = needProfile(context);
  if (!seat) return refuse("Profile not found", refusalRows(context.dm));
  return (
    skipModal(
      context.core.storage.sql,
      seat.who.rank,
      ids(context).skip,
      nowSeconds(),
      seat.personId,
    ) ??
    privateMessage(
      sentence({ say: "No games yet", more: rowsOfFour([positionsRow()]) }),
    )
  );
}

/** Marks the chosen games Out as away answers; the My Games message the modal came from shows the result in place. */
function submitSkip(context: TeamContext) {
  const { core, i } = context;
  const receipt = runMutation(
    core.storage,
    "mutations",
    `tm-int:${i.id}`,
    () => {
      const seat = needProfile(context);
      if (!seat) return refuse("Profile not found", refusalRows(context.dm));
      const now = nowSeconds();
      const selected = modalValue(i, "games")?.values ?? [];
      // A spot is not given up by a list: the others are marked, then one question asks.
      const held = [...new Set(selected.map(String))].flatMap((id) => {
        const game = find(core.storage.sql, id);
        return game && atStake(core.storage.sql, game, seat.personId)
          ? [game]
          : [];
      });
      const free = selected.filter(
        (id) => !held.some((game) => game.id === id),
      );
      let done: ReturnType<typeof skipGames> = { skipped: 0, message: "" };
      try {
        if (free.length || !held.length)
          done = skipGames(core.storage.sql, seat.who, now, free);
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return refuse(error.message, refusalRows(context.dm));
      }
      if (held.length)
        return privateMessage(
          askSpots(
            context,
            seat.personId,
            held,
            [done.skipped && `Out for ${done.skipped}`, done.message]
              .filter(Boolean)
              .join("\n"),
          ),
          i,
        );
      if (!done.skipped)
        return refuse(
          done.message || "Choose the games to skip",
          refusalRows(context.dm),
        );
      return myGamesReceipt(core.storage.sql, seat.personId, selected);
    },
  );
  return "myGamesFor" in receipt ? myGamesView(context, receipt) : receipt;
}

/** Test DM: queues one DM to the person (a second press replaces it); the blocked mark clears only when Discord accepts it. */
function testDm(context: TeamContext) {
  const { core, i, actor } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const sql = core.storage.sql;
    if (!personOf(sql, actor.id))
      return refuse("Profile not found", refusalRows(context.dm));
    const guildId = i.guild_id ?? guildOf(context);
    queueTestDm(core.storage, actor.id, guildId);
    return privateMessage(
      sentence({
        say: TEST_DM_SENT,
        more: rowsOfFour(
          // Outside a direct message the standing rows hold My games already.
          context.dm
            ? [
                {
                  type: 1,
                  components: [
                    {
                      type: 2,
                      style: 2,
                      label: "My games",
                      custom_id: myGamesId({ dm: true, guildId }),
                    },
                  ],
                },
                ...refusalRows(true),
              ]
            : refusalRows(false),
        ),
      }),
    );
  });
}

/** The member's own controls, `tm:me:<subject>:<action>`: My Games and what it offers. */
export const ME_GAME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  games: openSkip,
  "away-submit": submitSkip,
  testdm: testDm,
  in: answerHandler("in"),
  maybe: answerHandler("maybe"),
  out: answerHandler("out"),
};

/** `tm:game:<gameId>:<action>` on the shared card and in its private replies, by action. */
/** Can't do it: `tm:game:<gameId>:cant-do-it:<duty>.<version>`, for the player who holds the duty. */
function cantDoIt(context: TeamContext) {
  const { core, i } = context;
  const sql = core.storage.sql;
  // A redelivered interaction replays its first reply and writes nothing more.
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const now = Math.floor(Date.now() / 1000);
    const checked = check(context, gameOf(context), now);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    const arg = context.target.arg ?? "";
    // The card edits to what became of the duty, so no live button is left; a repeat shows the current state.
    const edit = (title: string, mark?: "denied") => ({
      type: 7,
      data: privateMessage(
        sentence({
          mark,
          say: title,
          note: `${textEmoji("game")} ${gameName(game)} · ${WHEN(game)}`,
          more: rowsOfFour(dmRows()),
        }),
      ).data,
    });
    try {
      passDuty(sql, game.id, seat.personId, arg, now);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return edit(error.message.replace(/\.$/, ""), "denied");
    }
    return edit(
      `${DUTY_NAMES[arg.split(".")[0] as keyof typeof DUTY_NAMES]} duty handed on`,
    );
  });
}

export const GAME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "cant-do-it": cantDoIt,
  in: answerHandler("in"),
  maybe: answerHandler("maybe"),
  out: answerHandler("out"),
  // The buttons of a clash: the answer for this game, and Out for the other one named in the id.
  "in-other": answerHandler("in"),
  "out-other": answerHandler("out"),
  // Drop Out of the Drop out? panel: the answer it was asked for rides in the id.
  drop: (context) =>
    record(context, gameOf(context), {
      status: context.target.arg === "maybe" ? "maybe" : "out",
      confirmed: true,
    }),
  more: openMore,
  know: openKnow("goalie"),
  "know-submit": submitKnow("goalie"),
  bring: openKnow("skater"),
  "bring-submit": submitKnow("skater"),
  late: openLate("late-submit"),
  "late-submit": submitLate("in"),
  inlate: openLate("inlate-submit"),
  "inlate-submit": submitLate(),
  ontime: (context) => arrive(context, 0, "in"),
  here: tellHere,
  note: openNote,
  "note-submit": submitNote,
  sync: gameSync,
  "game-stats": gameStatsHandler,
  "my-stats": myGameStatsHandler,
};

/** Can't do it in the duty handover DM: `tm:dm:<guildId>:du:<gameId>:cant-<duty>`. The DM edits to what became of the duty; a repeat or a late press shows the current state and writes nothing. */
const dutyDm =
  (duty: Duty): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const { core } = context;
        const sql = core.storage.sql;
        const game = find(sql, gameOf(context)) as DmGame | undefined;
        if (!game) return refuse(says("game_gone", {}));
        const guildId = guildOf(context);
        const personId = standing(context, context.actor)?.personId;
        const holder = gameDuties(sql, game.id).find(
          (row) => row.duty === duty,
        )?.personId;
        let outcome = `${DUTY_NAMES[duty]} duty is no longer yours`;
        if (personId && holder === personId)
          try {
            passOnDuty(sql, personId, game.id, duty, nowSeconds());
            outcome = `${DUTY_NAMES[duty]} duty handed on`;
          } catch (error) {
            if (!(error instanceof InputError)) throw error;
            outcome = error.message.replace(/\.$/, "");
          }
        return {
          type: 7,
          data: dutyMessage(game, guildId, duty, outcome),
        };
      },
    );

/** `tm:dm:<guildId>:<gameId>:<action>` in the nudge and game-day DMs; the player answers only for themself. */
export const DM_GAME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  ...Object.fromEntries(
    DUTIES.map((duty) => [dutyDmAction(duty), dutyDm(duty)]),
  ),
  in: answerHandler("in"),
  maybe: answerHandler("maybe"),
  out: answerHandler("out"),
  // The button reads Confirm I’m in, also in an old message and for a Maybe: it records In.
  "still-in": answerHandler("in"),
  "post-again": repost,
  late: openLate("late-submit"),
  "late-submit": submitLate("in"),
  inlate: openLate("inlate-submit"),
  "inlate-submit": submitLate(),
  ontime: (context) => arrive(context, 0, "in"),
  here: tellHere,
  drop: (context) =>
    record(context, gameOf(context), { status: "out", confirmed: true }),
  "drop-maybe": (context) =>
    record(context, gameOf(context), { status: "maybe", confirmed: true }),
  note: openNote,
  "note-submit": submitNote,
  games: openSkip,
  "away-submit": submitSkip,
  testdm: testDm,
};

/** The member's next game on a team and where they stand on it, for `/team`. */
export function nextGame(
  sql: Sql,
  teamId: string,
  actor: Actor,
  manage = false,
) {
  const game = sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id = ? AND games.status IN ('scheduled', 'postponed') AND games.archived_at IS NULL AND games.starts_at > ? ORDER BY games.starts_at, games.id LIMIT 1`,
      teamId,
      Math.floor(Date.now() / 1000),
    )
    .toArray()[0];
  if (!game) return undefined;
  const personId = personOf(sql, actor.id);
  const mine = personId ? answerAndPlace(sql, game.id, personId) : null;
  const [emoji, title] = mine
    ? [
        TITLES[mine.status][0],
        mine.status === "in" ? yesWords(mine.place) : TITLES[mine.status][1],
      ]
    : (["answer_none", "You haven't answered"] as const);
  return {
    game,
    lines: [
      `${textEmoji("game")} Next · ${escapeMarkdown(versus(game))} ${WHEN(game)}`,
      `${textEmoji(emoji)} ${title}`,
    ],
    rows: [
      answerRow(game.id),
      positionsRow(),
      ...(manage
        ? [
            {
              type: 1,
              components: [
                gameButton(game.id, "manage", "Manage game"),
                addGameButton(teamId),
              ],
            },
          ]
        : []),
    ] as MessageRows,
  };
}
