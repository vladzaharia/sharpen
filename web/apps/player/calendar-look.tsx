import { Check, Clock3, Hand, Hourglass, ListOrdered, X } from "lucide-react";
import { FORFEIT_MARK, waitlistLine } from "../../../src/copy";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import { shortRink } from "../../rinks/short";
import type { DayLook, DayState } from "../calendar/model";
import { Cone } from "../calendar/signs";
import { asking, isUnderway, underway } from "../calendar/waits";
import type { PlayerGameRow } from "./api";
import { crestOf } from "./next/parts";
import {
  dayWord,
  isPractice,
  nameOf,
  opponentOf,
  sameDay,
  scoreOf,
  teamPaint,
} from "./next/words";
import { previousTime } from "./shared";

/** Nobody can answer this invitation to sub any more. */
export const inviteOver = (
  guest: NonNullable<PlayerGameRow["guest"]>,
  now: number,
) =>
  guest.state === "closed" ||
  (guest.state === "asked" && now >= guest.closesAt);

/** What the clock does to an open invitation: read again after a turn, end it once closed.
 * Neither while an answer is on its way, nor after `won` accepted it. */
export function passing(
  now: number,
  ask: { askId: string; until: number; closesAt: number },
  { busy, won }: { busy: boolean; won?: string },
) {
  const read = !busy && won !== ask.askId && now >= ask.until;
  return { read, end: read && now >= ask.closesAt };
}

/** How the invitation on screen ended. Another ask for the same game starts afresh. */
export const endedFor = <How,>(
  ended: { askId: string; how: How } | null | undefined,
  askId: string | undefined,
): How | null =>
  ended && (askId === undefined || askId === ended.askId) ? ended.how : null;

/** Six facts, but a duty always shows: who is in makes way for it. */
export function withDuties<Fact>(before: Fact[], duties: Fact[], rest: Fact[]) {
  return [...before, ...duties, ...rest].slice(
    0,
    Math.max(6, duties.length ? before.length + duties.length : 0),
  );
}

export const calledOff = ({ state }: PlayerGameRow) =>
  state === "cancelled" || state === "postponed";

/** Over: the clock has run out, or a result is in. */
export const isOver = (game: PlayerGameRow, now: number) =>
  game.state === "final" || (!calledOff(game) && now >= game.endsAt);

export const isAhead = (game: PlayerGameRow, now: number) =>
  game.state === "scheduled" && game.startsAt > now;

/** Whether the calendar still wants my word on this game. */
export const wantsAnswer = (game: PlayerGameRow, now: number) =>
  isAhead(game, now) &&
  (game.guest
    ? game.guest.state === "asked"
    : !game.mine || game.reconfirm || game.clash);

/** How a game ended, in the one or two words beside its digits. */
export function endedWords(game: PlayerGameRow) {
  const { result } = game;
  if (isPractice(game)) return { text: "Done" };
  const mine = result?.goalsFor;
  const theirs = result?.goalsAgainst;
  const word =
    mine == null || theirs == null
      ? "Final"
      : mine > theirs
        ? "Won"
        : mine < theirs
          ? "Lost"
          : "Tied";
  if (result?.forfeit)
    return { text: word === "Final" ? "Forfeit" : `${word}, ${FORFEIT_MARK}` };
  const score = scoreOf(game);
  return score
    ? { text: word, digits: `${score.home}–${score.away}` }
    : { text: "No score" };
}

function stateOf(game: PlayerGameRow, now: number): DayState[] {
  const said = saidOf(game, now);
  if (calledOff(game) || isOver(game, now) || !isUnderway(game, now))
    return said;
  /* Once it is on, nothing is asked any more. */
  return [
    underway(),
    ...said.filter(({ waits, text }) => !waits && text !== "Can you sub?"),
  ];
}

function saidOf(game: PlayerGameRow, now: number): DayState[] {
  if (isOver(game, now) || calledOff(game)) return [];
  if (game.guest)
    return game.guest.state === "asked"
      ? [{ sign: <Hand aria-hidden />, text: "Can you sub?" }]
      : game.guest.state === "accepted"
        ? [{ sign: <Check aria-hidden />, text: "Subbing" }]
        : [{ sign: <X aria-hidden />, text: "Invite closed" }];
  const again = game.reconfirm
    ? [
        {
          sign: <Clock3 aria-hidden />,
          text: `New time, was ${previousTime(game)}`,
        },
      ]
    : [];
  if (game.waitlist && game.mine?.status !== "out")
    return [
      ...again,
      {
        sign: <ListOrdered aria-hidden />,
        text: waitlistLine(game.waitlist.place),
      },
    ];
  if (again.length) return again;
  const said = game.mine?.status;
  const mine =
    said === "in"
      ? { sign: <Check aria-hidden />, text: "In" }
      : said === "maybe"
        ? { sign: <Hourglass aria-hidden />, text: "Maybe" }
        : said === "out"
          ? { sign: <X aria-hidden />, text: "Out" }
          : asking();
  return [
    mine,
    ...(game.clash
      ? [{ sign: <Clock3 aria-hidden />, text: "Two games" }]
      : []),
  ];
}

/** The line of a game among the days. */
export function gameLook(game: PlayerGameRow, now: number): DayLook {
  const practice = isPractice(game);
  const over = isOver(game, now);
  const ended = over ? endedWords(game) : null;
  const out = game.guest
    ? inviteOver(game.guest, now)
    : game.mine?.status === "out";
  const today = sameDay(game.startsAt, now, game.timeZone);
  // The opened game says its time at poster size, so its head does not.
  const told =
    !over &&
    !calledOff(game) &&
    now < game.startsAt &&
    (!game.guest || game.guest.state === "accepted");
  const rink =
    game.rink ??
    (game.room?.source === "team" && over ? undefined : game.place);
  return {
    name: nameOf(game),
    versus: !practice && !game.guest,
    sign: practice ? <Cone /> : crestOf(game),
    paint: over
      ? ended?.text === "Won"
        ? "snow"
        : "steel"
      : out
        ? "steel"
        : today
          ? "accent"
          : teamPaint(
              practice || game.guest ? game.teamColor : game.opponentColor,
            ),
    off: calledOff(game)
      ? game.state === "postponed"
        ? "Postponed"
        : "Cancelled"
      : undefined,
    states: [
      ...stateOf(game, now),
      ...(over && ended && !ended.digits
        ? [{ sign: <Check aria-hidden />, text: ended.text }]
        : []),
    ],
    score: ended?.digits
      ? { digits: ended.digits, word: ended.text }
      : undefined,
    place: rink ? shortRink(rinkGuideFor(rink), rink) : undefined,
    end: told
      ? game.guest
        ? `vs ${opponentOf(game)}`
        : // A moved game's poster says what it was; its new day stands here.
          game.reconfirm
          ? dayWord(game.startsAt, now, game.timeZone)
          : ""
      : undefined,
    word: practice
      ? "On the ice"
      : game.guest
        ? out
          ? dayWord(game.startsAt, now, game.timeZone)
          : `vs ${opponentOf(game)}`
        : "Puck drop",
  };
}
