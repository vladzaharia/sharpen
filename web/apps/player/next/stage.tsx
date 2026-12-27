import { type ReactElement, useEffect, useState } from "react";
import { Block, type BlockProps } from "../../../../packages/ui/src";
import { Next, type Turn } from "../../../shell/next";
import { useGameTour } from "../game-tour";
import type { OfferJob, StrideJob } from "../jobs";
import { Clear } from "./clear";
import { type JobOf, type Look, useHome } from "./context";
import { useJobs } from "./data";
import { EventBody, eventLook } from "./event";
import { GameBody, gameLook } from "./game";
import {
  ClashBody,
  clashLook,
  FinalBody,
  finalLook,
  LiveBody,
  liveLook,
} from "./moments";
import { OfferBody, offerLook } from "./offer";
import { readRinkDoor } from "./parts";
import { SubBody, subLook } from "./sub";
import { apart } from "./words";

/** What waits last differs with and without Hone+: `next-plus.tsx` and `next-basic.tsx` say it. */
export type LastOf = {
  job: JobOf<"film" | "drill">;
  draw(job: LastOf["job"], turn: Turn): ReactElement<BlockProps>;
};

/** Every kind of job and the block that draws it. A kind without one does not compile. */
export function StrideNext({ last }: { last?: LastOf }) {
  const home = useHome();
  const [held, setHeld] = useState<OfferJob>();
  const jobs = useJobs(last?.job, held);
  const door = jobs.some((job) => job.kind === "sub" && job.ask.game.rink);
  useEffect(() => {
    if (door) readRinkDoor();
  }, [door]);
  // The jobs lie on one another in this order, so each takes a paint that the one above has not.
  let above: Look["paint"] | undefined;
  const block = (
    job: StrideJob,
    look: Look,
    body: ReactElement,
    pinned?: boolean,
  ) => {
    // Who asks for a sub keeps the paint, whatever lies above it then.
    above = job.kind === "sub" ? look.paint : apart(look.paint, above);
    return (
      <Block key={job.id} id={job.id} pinned={pinned} {...look} paint={above}>
        {body}
      </Block>
    );
  };
  const game = (job: JobOf<"game" | "moved" | "waitlist">, turn: Turn) =>
    block(
      job,
      gameLook(job, home),
      <GameBody job={job} turn={turn} />,
      job.pinned,
    );
  const drawn = (job: LastOf["job"], turn: Turn) => {
    if (last?.job.id !== job.id) throw new Error("Nothing waits last");
    return last.draw(job, turn);
  };
  return (
    <div className="stride-next">
      <Next
        jobs={jobs}
        beside={(job) => (
          <>
            <OpenTour job={job} />
            <HoldOffer job={job} hold={setHeld} />
          </>
        )}
        rest={<Clear />}
        render={{
          game,
          moved: game,
          waitlist: game,
          live: (job) =>
            block(job, liveLook(job, home), <LiveBody job={job} />, job.pinned),
          final: (job) =>
            block(job, finalLook(job, home), <FinalBody job={job} />),
          clash: (job, turn) =>
            block(
              job,
              clashLook(job, home),
              <ClashBody job={job} turn={turn} />,
            ),
          sub: (job, turn) =>
            block(job, subLook(job, home), <SubBody job={job} turn={turn} />),
          offer: (job, turn) =>
            block(
              job,
              offerLook(job, home),
              <OfferBody job={job} turn={turn} />,
            ),
          event: (job, turn) =>
            block(
              job,
              eventLook(job, home),
              <EventBody job={job} turn={turn} />,
            ),
          film: drawn,
          drill: drawn,
        }}
      />
    </div>
  );
}

/** Holds the offer that stands open, until the person leaves it. */
function HoldOffer({
  job,
  hold,
}: {
  job?: StrideJob;
  hold: (next: (before?: OfferJob) => OfferJob | undefined) => void;
}) {
  useEffect(() => {
    const open = job?.kind === "offer" && !job.ended ? job : undefined;
    // The same offer read again is no change: a new one would draw the page without end.
    hold((before) =>
      before?.id === open?.id &&
      before?.offer.expiresAt === open?.offer.expiresAt
        ? before
        : open,
    );
  }, [job, hold]);
  return null;
}

/** The tour that answers a game is offered for the job that stands open, never for one that
 * lies shut under it: its steps point into the open body. */
function OpenTour({ job }: { job?: StrideJob }) {
  const { me, now } = useHome();
  const sub = job?.kind === "sub" && !job.ended ? job.ask : undefined;
  const night =
    job?.kind === "game" || job?.kind === "moved" || job?.kind === "waitlist"
      ? job
      : undefined;
  useGameTour({
    row: sub?.game ?? night?.game,
    hero: night?.hero,
    me,
    now,
    ask: sub,
    roster: !!night?.hero,
    late: night?.hero?.stage === "day",
    home: true,
  });
  return null;
}
