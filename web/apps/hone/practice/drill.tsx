import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Disclosure, IconButton } from "../../../../packages/ui/src";
import type { Activity } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { PageBack } from "../../../shell/back";
import { VideoShortcut } from "../lesson";
import styles from "./drill.css?url";
import type { DrillChoice } from "./session";

export function Heading({
  title,
  back,
  busy,
  children,
}: {
  title: string;
  back: () => void;
  busy: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="hp-heading">
      <PageBack onBack={back} disabled={busy}>
        <IconButton label="Back" variant="quiet" disabled={busy} onClick={back}>
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
      </PageBack>
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function DrillStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-drill" />
  ) : null;
}

export function Setup({ i, x, timed }: DrillChoice & { timed?: boolean }) {
  return (
    <section className="hp-instructions">
      <div className="hp-line">
        <h2>Setup</h2>
        <VideoShortcut i={i} x={x} />
      </div>
      <strong>
        {x.gear}
        {x.selectedGoalie && ` · ${goaliePace(i)}`}
      </strong>
      <p>{x.setup}</p>
      <h3>{x.space[0]}</h3>
      <p>{x.space[1]}</p>
      {!timed && x.rotation && <strong>{x.rotation}</strong>}
    </section>
  );
}

export function Steps({ x }: { x: Activity }) {
  return (
    <section className="hp-instructions">
      <h2>Steps</h2>
      <ol className="hp-steps">
        {x.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <h3>Target</h3>
      <p>{x.target}</p>
      <Disclosure summary="Coaching notes">
        <p>{x.why}</p>
        {x.progression && (
          <>
            <h3>Next challenge</h3>
            <p>{x.progression}</p>
          </>
        )}
      </Disclosure>
    </section>
  );
}
