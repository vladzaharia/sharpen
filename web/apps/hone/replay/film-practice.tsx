import { Play, Repeat, Route } from "lucide-react";
import { useMemo } from "react";
import { Button } from "../../../../packages/ui/src";
import type { Opportunity } from "../../../../src/team/coaching/learning-types";
import {
  goalieContext,
  highlightLesson,
  playLesson,
} from "../../../../src/team/coaching/lessons";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  highlightId,
  type ReplayHighlight,
} from "../../../../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import type { HoneData } from "../../../../src/team/coaching/view";
import type { Film } from "../../../../src/team/film-types";
import { previewDrill } from "../../../../src/training/practice";
import { fromNet } from "../../../../src/training/scene";
import { catalogEntry, validSetup } from "../../../../src/training/summary";
import type { ReplayReturn } from "../data";
import { validScene } from "../lesson/geometry";

export type ReplayLessons = {
  role: Opportunity["role"];
  cards: Opportunity[];
};

// Pick a training perspective, never a person in the picture. Only Stride's
// own game recap changes the default. An explicitly chosen lesson can
// set a different perspective on its own replay. The archive is skater-only.
export function replayLessons(
  data: HoneData,
  staff: boolean,
  id: string,
  game?: ReplayListing,
  recap?: Film,
  study?: string,
): ReplayLessons {
  const cards = (data.learning?.cards ?? []).filter((c) => {
    if (c.source !== "play" && c.source !== "highlight") return false;
    const sample = c.samples[0];
    return (
      sample?.game === (game?.game ?? id) &&
      sample.jump?.kind === "replay" &&
      sample.jump.id === id
    );
  });
  const selected = cards.find(
    (c) => c.source === "highlight" && c.id === study,
  );
  const role =
    game && game.kind !== "scrimmage"
      ? selected?.role ||
        (!staff && recap?.role) ||
        trainingPosition(data, staff)
      : "skater";
  return { role, cards: cards.filter((c) => c.role === role) };
}

type Target = ReplayPlay | ReplayHighlight;
export type PracticeActions = {
  lessons?: ReplayLessons;
  practice?: (i: number, setup: string) => void;
  learn?: (detail: string) => void;
};

// The study index anchors a teaching play at its middle step. Seeking to
// another frame or switching shifts must never change the linked example.
function matches(c: Opportunity, target: Target, index?: number) {
  const jump = c.samples[0]?.jump;
  if (jump?.kind !== "replay") return false;
  if ("kind" in target)
    return (
      c.source === "highlight" &&
      c.kind === target.kind &&
      jump.highlight === target.kind &&
      jump.play === undefined &&
      jump.at === target.at
    );
  const middle = Math.floor(target.steps.length / 2);
  return (
    c.source === "play" &&
    index !== undefined &&
    jump.play === index &&
    jump.start === target.start &&
    jump.step === middle &&
    jump.at === target.steps[middle]?.seconds &&
    c.title === target.title &&
    c.lesson.cue === target.cue &&
    c.lesson.check === target.rep
  );
}

// A lesson may have been corrected between opening the report and fetching
// its recording. The same clock (or chapter ordinal) alone cannot identify it.
export function currentStudy(
  position: ReplayReturn | undefined,
  lessons: ReplayLessons | undefined,
  plays: ReplayPlay[] | undefined,
  highlights: ReplayHighlight[] | undefined,
) {
  if (!position?.study) return true;
  const cards = lessons?.cards.filter((c) => c.id === position.study);
  const card = cards?.length === 1 ? cards[0] : undefined;
  const jump = card?.samples[0]?.jump;
  if (!card || jump?.kind !== "replay") return false;
  // Once a player navigates within the reel the initial lesson can still
  // select their perspective. Don't pin a new moment to the original clock.
  if (
    position.paused &&
    (position.playIndex !== jump.play ||
      (jump.highlight &&
        position.read !== highlightId({ kind: jump.highlight, at: jump.at })))
  )
    return true;
  const i = position.playIndex;
  if (i !== undefined) {
    const play = plays?.[i];
    return (
      !!play &&
      matches(card, play, i) &&
      position.start === play.start &&
      (position.paused ||
        position.step === Math.floor(play.steps.length / 2)) &&
      (position.step === undefined ||
        position.at === play.steps[position.step]?.seconds) &&
      card.lesson.ice.i === play.drill &&
      card.lesson.ice.count === play.count
    );
  }
  return !!highlights?.some(
    (h) =>
      highlightId(h) === position.read &&
      (position.paused || position.at === h.at) &&
      matches(card, h),
  );
}

/** The play drawn as it should go, for a taught play whose drill has one. The
 * goalie sees it from the net. */
export function taughtScene(
  play: ReplayPlay,
  lessons?: ReplayLessons,
  index?: number,
) {
  const show = filmPractice(play, lessons, index)?.show;
  if (!show || !validScene(show)) return;
  return (show.focus === "G" && fromNet(show)) || show;
}

export function filmPractice(
  target: Target,
  lessons?: ReplayLessons,
  index?: number,
) {
  const play = "steps" in target ? target : undefined;
  const lesson =
    "kind" in target
      ? highlightLesson(target.kind, lessons?.role === "goalie")
      : playLesson(target);
  // Keep the authored on-ice setup available even without a paired lesson.
  const setup =
    lesson?.ice ??
    (play && validSetup(play.drill, play.count, false)
      ? {
          i: play.drill,
          count: play.count,
          net: false,
          detail: `${play.count}s`,
        }
      : undefined);
  if (!setup) return;
  const candidates = lessons?.cards.filter((c) => matches(c, target, index));
  const card = candidates?.length === 1 ? candidates[0] : undefined;
  const ice = card?.lesson.ice;
  const exact =
    ice &&
    ice.i === setup.i &&
    ice.count === setup.count &&
    ice.net === setup.net &&
    ice.detail === setup.detail
      ? card
      : undefined;
  if (!exact && setup.net && "kind" in target && goalieContext(target.kind))
    return;
  const chosen = exact?.lesson.ice ?? setup;
  const drill = previewDrill(chosen.i, chosen);
  if (!drill) return;
  return {
    title: drill.title,
    show: drill.pair.show,
    ice: chosen,
    focus: exact?.id,
    cue: play ? undefined : (exact?.lesson ?? lesson)?.cue,
    rep: play?.rep,
  };
}

/** The drill for what the film shows, where somebody can open one. */
export function usePractice(
  target: Target,
  { lessons, practice, learn }: PracticeActions,
  index?: number,
) {
  const activity = useMemo(
    () => filmPractice(target, lessons, index),
    [target, lessons, index],
  );
  return practice || (learn && activity?.focus) ? activity : undefined;
}
type Activity = ReturnType<typeof usePractice>;

/** The drill first, and the film once more beside it. */
export function Drill({
  activity,
  practice,
  watch,
  label,
}: Pick<PracticeActions, "practice"> & {
  activity: Activity;
  watch: () => void;
  label: string;
}) {
  if (!practice || !activity)
    return (
      <Button variant="primary" onClick={watch}>
        <Play aria-hidden />
        {label}
      </Button>
    );
  const { ice, title } = activity;
  return (
    <div className="hone-question__duo">
      <Button variant="primary" onClick={() => practice(ice.i, ice.detail)}>
        <Route aria-hidden />
        <span>{title}</span>
        <em>{catalogEntry(ice.i).summary.minutes} min</em>
      </Button>
      <Button aria-label={label} title={label} onClick={watch}>
        <Repeat aria-hidden />
      </Button>
    </div>
  );
}

export function Learn({
  activity,
  learn,
}: Pick<PracticeActions, "learn"> & { activity: Activity }) {
  const focus = activity?.focus;
  if (!focus || !learn) return null;
  return <Button onClick={() => learn(focus)}>Practice from film</Button>;
}
