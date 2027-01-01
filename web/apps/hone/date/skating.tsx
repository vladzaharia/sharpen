import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../../packages/ui/src";
import { evenings } from "../../../../src/team/coaching/evening";
import {
  spacingCues,
  spacingLesson,
  spacingReview,
} from "../../../../src/team/coaching/position-review";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import {
  skatingCues,
  skatingReview,
} from "../../../../src/team/coaching/skating-review";
import type { RouteKind } from "../../../../src/team/coaching/study-skating";
import type { Recap } from "../../../../src/team/coaching/view";
import { summaries } from "../../../../src/training/summary";
import { clubZone } from "../club-zone";
import type { HubData, Visit } from "../data";
import {
  type Moment,
  positionMoments,
  SpacingMap,
  teamMoments,
} from "../observations";
import { Row, Rows } from "../one/row";
import { replayClock } from "../replay/clock";
import type { ObservationChoice } from "../review/model";
import { SkateLine, skatingVisit } from "../skating";
import { coachingSetup } from "../training-choice";

export type SkatingPick = { move?: RouteKind } & ObservationChoice;

/** One second of the film worth another look, with what to do about it. */
export type SkatingRead = {
  id: string;
  at: number;
  shift?: number;
  name: string;
  title: string;
  said?: string;
  look?: string;
  next: string;
  map?: ReactNode;
  drill?: { i: number; detail?: string };
  visit: Visit;
  pick: SkatingPick;
};

type Viewer = { data: HubData; staff: boolean };

function placed(
  moment: Moment,
  pick: SkatingPick,
  said: string | undefined,
): SkatingRead {
  const { title, cue } = spacingCues[moment.kind];
  const setup = spacingLesson(moment.kind)?.ice;
  return {
    id: moment.id,
    at: moment.at,
    shift: moment.shift,
    name: title,
    title,
    said,
    next: cue,
    map: moment.route && <SpacingMap route={moment.route} />,
    drill: setup,
    visit: moment.visit,
    pick,
  };
}

/** What the film of one date holds on a player's skating and on where they stood. */
export function playerReads(viewer: Viewer, review: Recap): SkatingRead[] {
  const { staff } = viewer;
  // The reads of a pair's review are the ones of its evening in the archive.
  const session = evenings(viewer.data, clubZone()).session(review.gameId);
  const recap =
    session && review.gameId !== scrimmageKey(session.date)
      ? {
          ...review,
          gameId: scrimmageKey(session.date),
          startsAt: session.startsAt,
        }
      : review;
  const skating = skatingReview(viewer, [recap]);
  const spacing = spacingReview(viewer, [recap]);
  return [
    ...(skating?.patterns.flatMap(({ move, summary, matches }) =>
      matches.map((example) => {
        const { label, title, question, next, drill } = skatingCues[move];
        const { at, shift } = example.route;
        return {
          id: `${move}.${shift}`,
          at,
          shift,
          name: label,
          title,
          // It is written to the skater.
          said: staff ? undefined : summary,
          look: question,
          next,
          map: <SkateLine {...example} />,
          drill: { i: drill, detail: coachingSetup(drill) },
          visit: skatingVisit(example),
          pick: { move },
        };
      }),
    ) ?? []),
    ...positionMoments(spacing).map((m) =>
      placed(m, { spacing: m.id }, m.read),
    ),
  ];
}

export const teamReads = (session: Scrimmage) =>
  teamMoments(session).map((m) => placed(m, { teamNote: m.id }, m.read));

/** The read of an address, or the first. A kind that is open stays on its shift. */
export function readOf(
  reads: SkatingRead[],
  { move, spacing, teamNote }: SkatingPick,
  last?: string,
) {
  const asked = reads.filter(({ pick }) =>
    spacing || teamNote
      ? pick.spacing === spacing && pick.teamNote === teamNote
      : move && pick.move === move,
  );
  const open = asked.length ? asked : reads;
  return open.find((r) => r.id === last) ?? open[0];
}

export function Skating({
  reads,
  read,
  busy,
  choose,
  watch,
  practice,
}: {
  reads: SkatingRead[];
  read: SkatingRead;
  busy: boolean;
  choose: (read: SkatingRead) => void;
  watch: (visit: Visit) => void;
  practice: (drill: number, setup?: string) => void;
}) {
  const { drill } = read;
  const lesson = drill && summaries[drill.i];
  const clock = replayClock(read.at);
  return (
    <section className="hone-date__skating" aria-label="Skating">
      <h2 className="hone-date__h">Skating</h2>
      <div className="hone-date__read" data-map={read.map ? "" : undefined}>
        {read.map}
        <div>
          <h3>{read.title}</h3>
          {read.said && <p>{read.said}</p>}
          {read.look && (
            <p>
              <strong>What to watch</strong>
              {read.look}
            </p>
          )}
          <p>
            <strong>Next shift</strong>
            {read.next}
          </p>
          <div className="hone-date__go">
            <Button
              variant="ink"
              disabled={busy}
              onClick={() => watch(read.visit)}
              aria-label={`Watch ${clock}, ${read.title}`}
            >
              <Play aria-hidden /> Watch {clock}
            </Button>
            {drill && lesson && (
              <Button
                disabled={busy}
                onClick={() => practice(drill.i, drill.detail)}
              >
                {lesson.title}
              </Button>
            )}
          </div>
        </div>
      </div>
      {reads.length > 1 && (
        <Rows label="Skating" plain small>
          {reads.map((one) => (
            <Row
              key={one.id}
              item={`${replayClock(one.at)}, ${one.name}`}
              name={one.name}
              fact={one.shift && `Shift ${one.shift}`}
              end={replayClock(one.at)}
              here={one.id === read.id}
              onOpen={() => choose(one)}
            />
          ))}
        </Rows>
      )}
    </section>
  );
}
