import { CalendarClock, TriangleAlert } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Block, Button, Poster } from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import type { Job } from "../../../../src/shell/jobs";
import { Next } from "../../../shell/next";
import { Alert } from "../alert";
import type { OtherSession } from "../jobs";
import { Skate } from "./art";
import { SessionBody, sessionLook } from "./sessions";

/** A page of the bench without a pair on it: what is so, a skate, and what can be done. */
export function Bare({
  lines = [],
  lede,
  skate,
  drawing,
  strip,
  children,
}: {
  lines?: string[];
  lede?: string;
  /** Grey where it is switched off or closed, faint while it loads. */
  skate?: "off" | "ghost";
  /** Stands where the skate does. */
  drawing?: ReactNode;
  /** What must be told, under the words. */
  strip?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grind-bench__bare" data-skate={skate}>
      <div className="grind-bench__say">
        {skate === "ghost" ? (
          <span className="grind-bench__ghost" aria-hidden="true" />
        ) : (
          <Poster as="p" lines={lines} lede={lede} cap={0.17} />
        )}
      </div>
      {strip}
      {drawing ?? <Skate off={!!skate} />}
      {children && <div className="grind-bench__ways">{children}</div>}
    </div>
  );
}

export function Fault({ said, fix }: { said: string; fix?: ReactNode }) {
  return (
    <Alert className="grind-bench__fault">
      <TriangleAlert aria-hidden />
      <strong>{said}</strong>
      {fix}
    </Alert>
  );
}
export const Retry = ({ onClick }: { onClick: () => void }) => (
  <Button onClick={onClick}>Try again</Button>
);

type StateJob =
  | (Job & { kind: "state" })
  | (Job & { kind: "session"; session: OtherSession });

/** The bench when there is no session to stand at, with the sessions it can be opened for. */
export function BenchState({
  name,
  sign = <CalendarClock aria-hidden />,
  paint = "snow",
  sessions = [],
  zone,
  onChoose,
  children,
}: {
  name: string;
  sign?: ReactElement;
  paint?: Paint;
  sessions?: OtherSession[];
  zone?: string;
  onChoose?: (id: string) => void;
  children: ReactNode;
}) {
  const jobs: StateJob[] = [
    { id: "state", kind: "state", place: "bench", rank: 0 },
    ...sessions.map(
      (session, index): StateJob => ({
        id: `session-${session.id}`,
        kind: "session",
        place: "bench",
        rank: index + 1,
        session,
      }),
    ),
  ];
  return (
    <div className="grind-bench">
      <Next
        jobs={jobs}
        render={{
          state: (job) => (
            <Block id={job.id} paint={paint} shut={{ sign, name }} heading="h2">
              {children}
            </Block>
          ),
          session: (job) => (
            <Block
              id={job.id}
              paint="steel"
              heading="h2"
              {...sessionLook(job.session, zone)}
            >
              <SessionBody
                session={job.session}
                zone={zone}
                onChoose={(id) => onChoose?.(id)}
              />
            </Block>
          ),
        }}
      />
    </div>
  );
}
