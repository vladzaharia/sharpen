import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import {
  DUTY_NAMES,
  GOALIE_WAITLIST,
  LATE_CHOICES,
  lateMinutesWords,
  ON_TIME,
  ordinal,
  RUNNING_LATE,
  RUNNING_LATE_GAME_DAY,
  sameDayWords,
  TEST_DM_SENT,
  WAITLIST,
} from "../copy";
import { runMutation } from "../core/ledger";
import { only, press, row, sentence } from "../discord/parts";
import { refused, says } from "../discord/refusals";
import { escapeMarkdown, playerGameLink, richMessage } from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { type EmojiName, textEmoji } from "../emojis";
import { InputError } from "../errors";
import { runningLateOpen } from "../player/games";
import type { Message, MessageRows } from "../protocol";
import type { Actor } from "../settings";
import {
  ANSWERS,
  type Answer,
  type Answerer,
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
import type { TeamContext, TeamHandler } from "./discord";
import { dmRows, refusalRows } from "./dm";
import {
  answeredForMessage,
  type DmGame,
  dmSubject,
  dutyDmAction,
  dutyMessage,
  gameDayMessage,
  lineupChangedMessage,
  movedMessage,
  nudgeMessage,
  queueTestDm,
  spotLine,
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
import { gameWho } from "./games";
import { gameSync } from "./league/discord";
import {
  clashWith,
  myGamesId,
  myGamesMessage,
  myGamesReceipt,
  outOtherLabel,
  skipGames,
  skipModal,
} from "./my-games";
import { cardUrl, isToday } from "./nudges";
import { withOffer } from "./offer-discord";
import { answerWithOffer, dropOutSpot, type ShownOffer } from "./offer-store";
import { personOf, playerKind, skaterPositions } from "./positions";
import { gameTicket, postAgain } from "./posts";
import { effectiveRank, isOnTeam, type Rank } from "./ranks";
import { teamRoom } from "./rink/room";
import { roomEntry } from "./rink/room-controls";
import { publishedSpot, readRoster, slotKind } from "./roster";
import { usesPositions } from "./smartmatch/method";
import { gameStatsHandler } from "./stats-discord";
import {
  giveUp,
  moreView,
  noteForm,
  redrawn,
  waitlisted,
} from "./ticket/answers";
import { editedUntil } from "./ticket/state";
import { clock, dayDate } from "./ticket/times";
import { gameDay } from "./ticket/week";
import { seatOf, waitingFor, waitlistPlace } from "./waitlist";

type Sql = SqlStorage;
const find = (sql: Sql, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

const TITLES: Record<Answer, [EmojiName, string]> = {
  in: ["answer_in", "You're in"],
  maybe: ["answer_maybe", "You're a maybe"],
  out: ["answer_out", "You're out"],
};
const WHEN = (game: CardGame) =>
  `<t:${game.starts_at}:f> · <t:${game.starts_at}:R>`;

const button = (customId: string, label: string) =>
  ({ type: 2, style: 2, label, custom_id: customId }) as const;
const gameButton = (gameId: string, action: string, label: string) =>
  button(`tm:game:${gameId}:${action}`, label);

/** Add game: a Captain or Alternate adds a game for the team; the id carries the team, not a game. */
export const addGameButton = (teamId: string) =>
  gameButton(teamId, "add", "Add game");

/** The private reply after an answer (design 8.6): what was recorded, and the controls that follow from it. */
export function confirmation(
  sql: Sql,
  game: CardGame,
  personId: string,
  status: Answer,
  now: number,
  rank: (teamId: string) => Rank | null,
  manage: boolean,
  guildId?: string,
) {
  const place = status === "in" ? waitlistPlace(sql, game.id, personId) : null;
  const [emoji, answer] = TITLES[status];
  const title = place
    ? `${seatOf(sql, personId, game.team_id) === "goalie" ? GOALIE_WAITLIST : WAITLIST} · ${ordinal(place)}`
    : `${textEmoji(emoji)} ${answer}`;
  const lines = [`${gameName(game)} · ${WHEN(game)}`];
  const mine = answerOf(sql, game.id, personId);
  const recorded = [
    mine && isLate(mine.timing)
      ? `${textEmoji("answer_late")} Running late`
      : "",
    mine && leavesEarly(mine.timing)
      ? `${textEmoji("answer_early")} Leaves early`
      : "",
  ].filter(Boolean);
  if (mine?.note) recorded.push(`Note: ${escapeMarkdown(mine.note)}`);
  if (recorded.length) lines.push(recorded.join(" · "));
  const roster = status === "in" ? readRoster(sql, game.id) : null;
  if (
    roster?.state === "published" &&
    roster.slots.some(
      (s) => s.personId === personId && slotKind(s.slot) === "scratch",
    )
  )
    lines.push(`${textEmoji("roster_full")} Lineup is full`);
  const matching = usesPositions(sql, game.team_id);
  const unranked =
    matching &&
    status !== "out" &&
    playerKind(sql, personId, game.team_id) !== "goalie" &&
    !skaterPositions(sql, personId, game.team_id).length;
  if (unranked) lines.push("No positions set");
  const clash =
    status === "in" ? clashWith(sql, personId, game, now, rank) : undefined;
  if (clash)
    lines.push(sameDayWords(gameName(clash), `<t:${clash.starts_at}:t>`));
  const note = gameButton(game.id, "note", "Note");
  const out = gameButton(game.id, "out", "Out");
  const again = gameButton(game.id, "in", "In");
  const [positions] = positionsRow().components;
  // The player's positions follow In and lead when none are saved. Seam: T38c adds the sharpening offer container after an In.
  const controls: MessageRows[number]["components"] = {
    in: !matching
      ? [note, out]
      : unranked
        ? [positions, note, out]
        : [note, out, positions],
    maybe: unranked ? [positions, again, out, note] : [again, out, note],
    out: [again, note],
  }[status] as MessageRows[number]["components"];
  if (clash)
    controls.push(
      gameButton(clash.id, "out-other", outOtherLabel(clash, game)),
    );
  // The player who holds a duty for this game can hand it on; the version they were shown rides in the id.
  const held = status === "in" ? dutiesOf(sql, game.id, personId) : [];
  const hand: MessageRows[number]["components"] = [];
  for (const duty of held)
    hand.push(
      gameButton(
        game.id,
        `cant-do-it:${duty}.${dutyVersion(sql, game.id, duty)}`,
        held.length > 1
          ? `Can't do ${DUTY_NAMES[duty].toLowerCase()}`
          : "Can't do it",
      ),
    );
  if (manage) hand.push(gameButton(game.id, "manage", "Manage game"));
  // Discord allows five buttons to a row: the answer controls stay together, then duties and Manage.
  const rows: MessageRows = [{ type: 1, components: controls }];
  for (let at = 0; at < hand.length; at += 5)
    rows.push({ type: 1, components: hand.slice(at, at + 5) });
  const open = playerGameLink(game.id, guildId);
  // Green is for what was done for the team; leaving is neutral.
  return privateMessage(
    richMessage(
      title,
      lines,
      [
        ...rows,
        ...(open ? [{ type: 1, components: [open] }] : []),
      ] as MessageRows,
      [],
      status === "out" ? 0x747f8d : undefined,
    ),
  );
}

/** Leaving a spot others wait for, or one in lines that are out, asks first; Keep my spot keeps the answer and the spot. */
function dropConfirm(
  context: TeamContext,
  game: CardGame,
  waiting: readonly string[],
  spot: ReturnType<typeof publishedSpot>,
  status: Answer,
) {
  const id = (action: string, arg = "") =>
    context.dm
      ? `tm:dm:${guildOf(context)}:${context.target.subject}:${action}`
      : `tm:game:${game.id}:${action}${arg}`;
  return privateMessage(
    giveUp(waiting, spot ? spotLine(spot) : undefined, {
      leave: id(
        status === "maybe" && context.dm ? "drop-maybe" : "drop",
        `:${status}`,
      ),
      stay: id("in"),
    }),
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

/** More, for one player: what the ticket does not say about them, and everything they can still do. */
function moreFor(context: TeamContext, game: CardGame, seat: Standing) {
  const { core } = context;
  const sql = core.storage.sql;
  const mine = answerOf(sql, game.id, seat.personId);
  const place =
    mine?.status === "in" ? waitlistPlace(sql, game.id, seat.personId) : null;
  const held = dutiesOf(sql, game.id, seat.personId);
  const [guide] = roomEntry(game, context.i.guild_id ?? "", false);
  const rank = seat.who.rank(game.team_id);
  const own: MessageRows[number]["components"] = [
    ...held.map((duty) =>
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
  const rows: MessageRows = usesPositions(sql, game.team_id)
    ? [positionsRow()]
    : [];
  for (let at = 0; at < own.length; at += 5)
    rows.push({ type: 1, components: own.slice(at, at + 5) });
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
      duties: held.map((duty) => [
        `duty_${duty}` as EmojiName,
        duty === "beer"
          ? "Beer is on you"
          : `${DUTY_NAMES[duty]} duty is yours`,
      ]),
      guide:
        guide && "custom_id" in guide ? String(guide.custom_id) : undefined,
      rows: [...rows, ...gameExtrasRows(core, game)],
      next: "tm:me:-:my-games",
    },
  );
}

function openMore(context: TeamContext) {
  const checked = check(context, gameOf(context), Date.now() / 1000);
  return "error" in checked
    ? checked.error
    : privateMessage(moreFor(context, checked.game, checked.seat));
}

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
const suspendedCard = (
  error: SuspendedError,
  game: CardGame,
  dm: boolean,
  guildId: string,
) =>
  privateMessage(
    refused(
      `You are suspended for ${gameDay(game)}. Your answer was not saved`,
      [row([press("calendar", myGamesId({ dm, guildId }))])],
      error.issue.of == null
        ? "Until the league rules"
        : `Game ${error.issue.game ?? 1} of ${error.issue.of}`,
    ),
  );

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
/** The game and the player, or the card that explains why they cannot answer. */
function check(context: TeamContext, gameId: string, now: number): Checked {
  const sql = context.core.storage.sql;
  const game = find(sql, gameId);
  if (!game) return { error: refuse(says("game_gone", {})) };
  const seat = standing(context, context.actor);
  if (!seat?.who.rank(game.team_id))
    return { error: refuse(says("not_on", { team: game.team_name })) };
  if (game.status === "final" || game.status === "forfeit")
    return { error: refuse(says("played", {}), refusalRows(context.dm)) };
  if (game.status === "cancelled" || game.status === "postponed")
    return {
      error: refuse(
        says("cancelled", {
          day: dayDate(game.starts_at, game.time_zone),
          postponed: game.status === "postponed",
        }),
        [
          ...(seat.who.rank(game.team_id) === "captain" ||
          seat.who.rank(game.team_id) === "alternate"
            ? [
                {
                  type: 1 as const,
                  components: [
                    {
                      type: 2 as const,
                      style: 2 as const,
                      label: "Manage game",
                      custom_id: `tm:game:${game.id}:manage`,
                    },
                  ],
                },
              ]
            : []),
          ...refusalRows(context.dm),
        ],
      ),
    };
  if (!answersOpen({ ...game, archived_at: null }, now))
    return {
      error: refuse(
        says("started", { time: clock(game.starts_at, game.time_zone) }),
      ),
    };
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
  /** The player already confirmed leaving a published lineup (Drop out?). */
  confirmed?: boolean;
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
      const { requires, gameDay, confirmed, ...answer } = change;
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
      if (spot || waiting.length) {
        holdNote(sql, context.actor.id, gameId, change, now);
        return dropConfirm(context, game, waiting, spot ?? null, change.status);
      }
      const held = takeNote(sql, context.actor.id, gameId, change.status, now);
      result = answerWithOffer(core.storage, seat.who, now, {
        gameId,
        ...(confirmed ? held : {}),
        ...answer,
        ...(context.dm ? { source: "dm" as const } : {}),
      });
    } catch (error) {
      if (error instanceof SuspendedError)
        return suspendedCard(error, game, context.dm, guildOf(context));
      if (!(error instanceof InputError)) throw error;
      return refuse(error.message);
    }
    if (onMyGames(context))
      return myGamesReceipt(sql, seat.personId, [game.id]);
    // In a direct message the press edits the same DM in place: its game and controls stay, and it shows the answer.
    if (context.dm) {
      const mine = answerOf(sql, game.id, seat.personId);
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
            cardUrl(core, guildId, game.id),
            mine,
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
          ),
        );
      gameOffer = result?.offer ?? null;
      return {
        gameDayFor: JSON.stringify([guildId, gameId, seat.personId]),
        nudge: kind !== "gd" && kind !== "lc",
      };
    }
    // The ticket shows the answer. Only what it cannot say is said beside it, to this player alone.
    const offer = result?.offer ?? null;
    const place =
      change.status === "in"
        ? waitlistPlace(sql, game.id, seat.personId)
        : null;
    const clash =
      change.status === "in" &&
      clashWith(sql, seat.personId, game, now, seat.who.rank);
    const privately = !!((i.message?.flags ?? 0) & 64);
    if (!offer && !clash) {
      if (place)
        return privateMessage(
          waitlisted(game, place, `tm:game:${game.id}:out`),
          i,
        );
      if (onTicket(context, game.id)) {
        sql.exec(
          "UPDATE posts SET sent_hash = NULL WHERE id = ?",
          cardPostId(game.id),
        );
        return { ticketFor: game.id };
      }
      if (i.type === 5 && privately) return { moreFor: seat.personId };
    }
    const rank = seat.who.rank(game.team_id);
    const shown = confirmation(
      sql,
      game,
      seat.personId,
      change.status,
      now,
      seat.who.rank,
      rank === "captain" || rank === "alternate",
      context.i.guild_id,
    );
    return {
      ...shown,
      ...(change.confirmed && privately ? { type: 7 } : {}),
      data: withOffer(shown.data, context, offer, now),
    };
  };
  const receipt = runMutation(
    core.storage,
    "mutations",
    `tm-int:${i.id}`,
    recordOnce,
  );
  if ("myGamesFor" in receipt) return myGamesView(context, receipt);
  if ("ticketFor" in receipt) {
    const game = find(sql, gameId);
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
  const mine = answerOf(sql, game.id, seat.personId);
  const data = receipt.nudge
    ? nudgeMessage(game, guildId, mine, room)
    : gameDayMessage(
        game,
        guildId,
        cardUrl(core, guildId, game.id),
        mine,
        publishedSpot(sql, game.id, seat.personId),
        now,
        room,
      );
  return { type: 7, data: withOffer(data, context, gameOffer, now) };
}

/** Always rebuild private room lines for the teams the presser can still see. */
function myGamesView(
  context: TeamContext,
  receipt?: ReturnType<typeof myGamesReceipt>,
) {
  const seat = standing(context, context.actor);
  if (!seat || (receipt && seat.personId !== receipt.myGamesFor))
    return refuse("Profile not found", refusalRows(context.dm));
  const view = myGamesMessage(
    context.core.storage.sql,
    seat.personId,
    seat.who.rank,
    { dm: context.dm, guildId: context.i.guild_id ?? guildOf(context) },
    nowSeconds(),
    receipt?.answers,
  );
  return receipt && (context.dm || (context.i.message?.flags ?? 0) & 64)
    ? { type: 7, data: view }
    : privateMessage(view);
}
/** A press on a My Games message: the server's `tm:me:<gameId>:<answer>` or a DM's `tm:dm:<guildId>:mg:<gameId>:<answer>`. */
const onMyGames = (context: TeamContext) =>
  context.target.scope === "me" ||
  dmSubject(context.target.subject).kind === "mg";

const answerHandler =
  (status: Answer): TeamHandler =>
  (context) =>
    record(context, gameOf(context), { status });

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

/** Running late: a native select of how late, with On time to take it back. */
function openLate(context: TeamContext) {
  const { core, target } = context;
  const checked = check(context, gameOf(context), Date.now() / 1000);
  if ("error" in checked) return checked.error;
  const { game, seat } = checked;
  const mine = answerOf(core.storage.sql, game.id, seat.personId);
  if (mine?.status !== "in")
    return refuse(
      says("not_in", {}),
      context.dm
        ? [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 2,
                  label: "In",
                  custom_id: `tm:dm:${guildOf(context)}:${target.subject}:in`,
                },
              ],
            },
          ]
        : dmRows(),
    );
  if (!runningLateOpen(game, Math.floor(Date.now() / 1000)))
    return refuse(RUNNING_LATE_GAME_DAY, dmRows());
  const current = isLate(mine.timing)
    ? String(mine.running_late_minutes ?? "")
    : "0";
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`tm:dm:${guildOf(context)}:${target.subject}:late-submit`)
      .setTitle(`${RUNNING_LATE} ${versus(game)}`.slice(0, 45))
      .addLabelComponents(
        new LabelBuilder().setLabel("How late").setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId("minutes")
            .setRequired(true)
            .addOptions(
              [...LATE_CHOICES, 0].map((minutes) => ({
                label: minutes === 0 ? ON_TIME : lateMinutesWords(minutes),
                value: String(minutes),
                default: String(minutes) === current,
              })),
            ),
        ),
      )
      .toJSON(),
  };
}

function submitLate(context: TeamContext) {
  const minutes = Number(modalValue(context.i, "minutes")?.values?.[0]);
  if (minutes === 0)
    return record(context, gameOf(context), {
      status: "in",
      late: false,
      lateMinutes: null,
      requires: "in",
      gameDay: true,
    });
  if (!(LATE_CHOICES as readonly number[]).includes(minutes))
    throw new InputError("Choose how late.", "minutes");
  return record(context, gameOf(context), {
    status: "in",
    late: true,
    lateMinutes: minutes,
    requires: "in",
    gameDay: true,
  });
}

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

/** My Games, from a button in a server or in a DM: a new private message, never an edit of the one pressed. */
function openMyGames(context: TeamContext) {
  return myGamesView(context);
}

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
    ) ?? privateMessage(richMessage("No games yet", [], [positionsRow()]))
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
      let done: ReturnType<typeof skipGames>;
      try {
        done = skipGames(core.storage.sql, seat.who, now, selected);
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return refuse(error.message, refusalRows(context.dm));
      }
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
      richMessage(
        TEST_DM_SENT,
        [],
        [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "My games",
                custom_id: myGamesId({ dm: context.dm, guildId }),
              },
            ],
          },
          ...refusalRows(context.dm),
        ],
      ),
    );
  });
}

/** The member's own controls, `tm:me:<subject>:<action>`: My Games and what it offers. */
export const ME_GAME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "my-games": openMyGames,
  next: openMyGames,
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
    const edit = (title: string) => ({
      type: 7,
      data: privateMessage(
        richMessage(title, [`${gameName(game)} · ${WHEN(game)}`], dmRows()),
      ).data,
    });
    try {
      passDuty(sql, game.id, seat.personId, arg, now);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return edit(error.message.replace(/\.$/, ""));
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
  // The Out vs another game button of a clash: the same answer for that game.
  "out-other": answerHandler("out"),
  // Drop Out of the Drop out? panel: the answer it was asked for rides in the id.
  drop: (context) =>
    record(context, gameOf(context), {
      status: context.target.arg === "maybe" ? "maybe" : "out",
      confirmed: true,
    }),
  more: openMore,
  note: openNote,
  "note-submit": submitNote,
  sync: gameSync,
  "game-stats": gameStatsHandler,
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
          data: dutyMessage(game, guildId, duty, undefined, outcome),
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
  // Keeps the answer the player already gave (Maybe stays Maybe) and clears the re-ask.
  "still-in": (context) =>
    record(context, gameOf(context), {
      status:
        answerOf(
          context.core.storage.sql,
          gameOf(context),
          standing(context, context.actor)?.personId ?? "",
        )?.status === "maybe"
          ? "maybe"
          : "in",
    }),
  "post-again": repost,
  late: openLate,
  "late-submit": submitLate,
  drop: (context) =>
    record(context, gameOf(context), { status: "out", confirmed: true }),
  "drop-maybe": (context) =>
    record(context, gameOf(context), { status: "maybe", confirmed: true }),
  note: openNote,
  "note-submit": submitNote,
  "my-games": openMyGames,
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
  const mine = personId ? answerOf(sql, game.id, personId) : null;
  const [emoji, title] = mine
    ? TITLES[mine.status]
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
