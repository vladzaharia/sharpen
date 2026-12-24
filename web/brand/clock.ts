import { DECIDED_IN_WORDS, FORFEIT_MARK, OUTCOME_WORDS } from "../../src/copy";
import {
  clock,
  dayLabel,
  gameDateTime,
  gameDay,
} from "../../src/core/game-clock";
import { lateMark, outcomeWord } from "../../src/core/results";
import { zoneLabel } from "../team/format";

export { gameDay };

export const GAME_COUNTDOWN_SECONDS = 3 * 3600;

export type GameState =
  | "scheduled"
  | "started"
  | "ended"
  | "final"
  | "forfeit"
  | "cancelled"
  | "postponed";

/** Deadlines and the caller's current server time are both epoch seconds.
 * Keep the last minute visible until the actual boundary. */
export function deadlineMinutes(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 60));
}

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ");
}

export type GameScore = {
  /** Goals follow the two clubs on screen. */
  left: number | null;
  right: number | null;
  decidedIn?: string | null;
  /** The stored result, W, L, T, OTL or SOL, where there is one. */
  result?: string | null;
  unofficial?: boolean;
};

export type GameTime = {
  startsAt: number | null;
  endsAt?: number | null;
  now: number;
  timeZone: string;
  state?: GameState;
  side?: "home" | "away";
  score?: GameScore | null;
  practice?: boolean;
  showEnd?: boolean;
};

/** A clock can close a game but cannot declare a result. */
export function gameStage({
  state,
  startsAt,
  endsAt,
  now,
  score,
  practice,
}: GameTime): GameState {
  if (state === "cancelled" || state === "postponed" || state === "ended")
    return state;
  if (state === "forfeit" || state === "final")
    return practice ? "ended" : state;
  if (!practice && !state && score?.left != null && score.right != null)
    return "final";
  if (
    endsAt != null &&
    now >= endsAt &&
    (startsAt == null || endsAt > startsAt)
  )
    return "ended";
  if (state === "started" || (startsAt != null && now >= startsAt))
    return "started";
  return "scheduled";
}

/** "Won OT" as it is seen, "Won in overtime" as it is read out. */
function outcome(
  ours: number,
  theirs: number,
  score: GameScore | null | undefined,
  forfeit: boolean,
) {
  const word = outcomeWord(ours, theirs, score?.result);
  if (forfeit) return { seen: `${word}, ${FORFEIT_MARK}`, spoken: null };
  const mark = lateMark(score?.decidedIn);
  return Object.hasOwn(DECIDED_IN_WORDS, mark)
    ? {
        seen: `${word} ${mark}`,
        spoken: `${word} ${DECIDED_IN_WORDS[mark]}`,
      }
    : { seen: word, spoken: null };
}

function stageLabel(
  stage: GameState,
  { startsAt, endsAt, now, timeZone, practice }: GameTime,
) {
  switch (stage) {
    case "cancelled":
      return "Cancelled";
    case "postponed":
      return "Postponed";
    case "forfeit":
      return "Forfeit";
    case "final":
      return "Final";
    case "ended":
      return practice ? "Ended" : "Awaiting result";
    case "started":
      return endsAt == null ? "Started" : "In progress";
    case "scheduled":
      return startsAt == null
        ? "Time to be set"
        : gameDay(startsAt, now, timeZone);
  }
}

/** The date always belongs to the scheduled start, including a game left
 * open after local midnight. Show the end's actual date when that changes. */
export function gameTime(game: GameTime) {
  const { startsAt, endsAt, now, timeZone, side, showEnd } = game;
  const stage = gameStage(game);
  const struck = stage === "postponed" || stage === "cancelled";
  const final = stage === "final" || stage === "forfeit";
  const score =
    final && game.score?.left != null && game.score.right != null
      ? { left: game.score.left, right: game.score.right }
      : null;
  const [ours, theirs] =
    side === "away" ? [score?.right, score?.left] : [score?.left, score?.right];
  const ended =
    ours === undefined || theirs === undefined
      ? null
      : outcome(ours, theirs, game.score, stage === "forfeit");
  const won =
    score &&
    ours !== undefined &&
    theirs !== undefined &&
    outcomeWord(ours, theirs, game.score?.result) === OUTCOME_WORDS.won;
  const label = stageLabel(stage, game);
  const date =
    startsAt == null ? null : gameDateTime(startsAt, timeZone).toPlainDate();
  const zone = date && zoneLabel(timeZone, date.toString());
  const day =
    startsAt == null ? null : dayLabel(startsAt, now, timeZone);
  const dated = day && `${day} · ${zone}`;
  const start = startsAt == null ? null : clock(startsAt, timeZone);
  const time = final ? null : start;
  const minutes =
    stage === "scheduled" && startsAt != null
      ? deadlineMinutes(startsAt, now)
      : 0;
  let top = label;
  let detail: string | null = dated;
  if (final) {
    top = score ? ["Final", day].filter(Boolean).join(" · ") : (day ?? "");
    detail = ended?.seen ?? "No score reported";
  } else if (stage === "scheduled" && date && startsAt != null) {
    top = dated ?? label;
    detail =
      minutes > 0 && minutes <= GAME_COUNTDOWN_SECONDS / 60
        ? `In ${duration(minutes)}`
        : label !== day
          ? label
          : null;
    if (showEnd && endsAt != null && endsAt > startsAt) {
      const endDate = gameDateTime(endsAt, timeZone).toPlainDate();
      const endZone = zoneLabel(timeZone, endDate.toString());
      if (zone === endZone && day) top = day;
      const nextDay = date.equals(endDate)
        ? ""
        : `${dayLabel(endsAt, now, timeZone)} `;
      detail = `Ends ${nextDay}${clock(endsAt, timeZone)} ${endZone}`;
    }
  }
  return {
    stage,
    label,
    top,
    time,
    score,
    won,
    struck,
    detail,
    spoken: ended?.spoken ?? null,
    resultTime: final && start ? `${start} ${zone}` : null,
    unofficial: final && game.score?.unofficial === true,
  };
}
