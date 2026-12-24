import { lazy, type ReactElement, Suspense } from "react";
import { Block, type BlockProps } from "../../../../packages/ui/src";
import { serverNowMs } from "../../../session-clock";
import { Next } from "../../../shell/next";
import { Pending } from "../../../ui";
import type { RallyJob } from "../jobs";
import { briefLook } from "./brief-look";
import {
  DutyBody,
  dutyLook,
  ReplyBody,
  replyLook,
  WatchBody,
  watchLook,
} from "./chase";
import { Clear } from "./clear";
import { type Look, useDay } from "./context";
import { GoalieBody, goalieLook } from "./goalie";
import {
  AcceptedBody,
  acceptedLook,
  ReadyBody,
  readyLook,
  TroubleBody,
  troubleLook,
  WrapBody,
  wrapLook,
} from "./moments";
import { RollBody, rollLook } from "./roll";
import { OtherGames, othersOf, WeekBody, weekLook } from "./week";
import { apart } from "./words";

/** The plays it draws come with it. */
const BriefBody = lazy(() =>
  import("./brief").then((module) => ({ default: module.BriefBody })),
);

/** Every kind of job and the block that draws it. A kind without one does not compile. */
export function RallyNext({ jobs }: { jobs: RallyJob[] | undefined }) {
  const day = useDay();
  let above: Look["paint"] | undefined;
  /** Two fields of one paint never meet. */
  const block = (
    job: RallyJob,
    look: Look,
    body: ReactElement,
  ): ReactElement<BlockProps> => {
    above = apart(look.paint, above);
    return (
      <Block
        key={job.id}
        id={job.id}
        {...look}
        paint={above}
        // A signal and Hone+ keep their color. Every other head wears the day.
        dress={look.paint === "trouble" || job.kind === "brief" ? "trim" : true}
      >
        {body}
      </Block>
    );
  };
  // A job ends at a time of the server, and the shell reads this phone's clock.
  const ahead = Date.now() - serverNowMs(day.home.serverClock);
  return (
    <Next<RallyJob>
      jobs={jobs?.map((job) =>
        job.until === undefined ? job : { ...job, until: job.until + ahead },
      )}
      rest={<Clear />}
      under={(job) => {
        if (job?.kind !== "week") return null;
        const { coming, played } = othersOf(day.home, job.game.id);
        return (
          coming.length + played.length > 0 && <OtherGames of={job.game.id} />
        );
      }}
      render={{
        goalie: (job, turn) =>
          block(
            job,
            goalieLook(job, day),
            <GoalieBody job={job} turn={turn} />,
          ),
        accepted: (job, turn) =>
          block(
            job,
            acceptedLook(job, day),
            <AcceptedBody job={job} turn={turn} />,
          ),
        trouble: (job, turn) =>
          block(
            job,
            troubleLook(job, day),
            <TroubleBody job={job} turn={turn} />,
          ),
        reply: (job, turn) =>
          block(job, replyLook(job, day), <ReplyBody job={job} turn={turn} />),
        duty: (job, turn) =>
          block(job, dutyLook(job, day), <DutyBody job={job} turn={turn} />),
        watch: (job, turn) =>
          block(job, watchLook(job, day), <WatchBody job={job} turn={turn} />),
        brief: (job, turn) =>
          block(
            job,
            briefLook(job, day),
            <Suspense fallback={<Pending />}>
              <BriefBody job={job} turn={turn} />
            </Suspense>,
          ),
        roll: (job, turn) =>
          block(job, rollLook(job, day), <RollBody job={job} turn={turn} />),
        ready: (job, turn) =>
          block(job, readyLook(job, day), <ReadyBody job={job} turn={turn} />),
        wrap: (job, turn) =>
          block(job, wrapLook(job, day), <WrapBody job={job} turn={turn} />),
        week: (job, turn) =>
          block(job, weekLook(job, day), <WeekBody job={job} turn={turn} />),
      }}
    />
  );
}
