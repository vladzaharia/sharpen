import {
  Bookmark,
  ChevronLeft,
  ClipboardList,
  Clock3,
  ListMinus,
  ListPlus,
  Play,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import {
  Button,
  Disclosure,
  IconButton,
  Panel,
  Switch,
} from "../../../../packages/ui/src";
import {
  type Activity,
  activity,
  effortLabels,
  levels,
  ratingFor,
} from "../../../../src/training/practice";
import { goaliePace, validSetup } from "../../../../src/training/summary";
import { PageBack } from "../../../shell/back";
import {
  Lesson,
  References,
  stopPlayback,
  ToggleGroup,
  VideoShortcut,
} from "../lesson";
import { ToWatch } from "../watch";
import { iceOffer, iceSession } from "../watch-plan";
import styles from "./drill.css?url";
import type { DrillChoice, Editor, PlanActions, Skate } from "./session";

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

function TeachingRink({ i, x }: DrillChoice) {
  const [compare, setCompare] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = compare
    ? activity(i, x.selectedCount, x.selectedGoalie, true)
    : x;
  return (
    <Panel className="hp-teaching">
      <h2 ref={heading} className={compare ? undefined : "sr-only"}>
        {compare ? `Full play · ${shown.title}` : "Demonstration"}
      </h2>
      <Lesson pair={shown.pair} />
      {x.idKey !== `d${i}` && (
        <Button
          variant="quiet"
          onClick={() => {
            stopPlayback();
            setCompare(!compare);
            heading.current?.parentElement?.scrollIntoView({
              block: "nearest",
            });
          }}
        >
          {compare ? "Back to drill" : "Compare the full play"}
        </Button>
      )}
      {compare && (
        <>
          <strong>
            {shown.players} · {shown.skill}
          </strong>
          <p>{shown.fix}</p>
          <p>{shown.why}</p>
          {shown.progression && <p>{shown.progression}</p>}
        </>
      )}
    </Panel>
  );
}

const sizeName = (n: number) => (n === 1 ? "Solo" : n === 2 ? "Pair" : "Trio");

export function Detail({
  choice,
  select,
  actions,
  editor,
  back,
  viewPlan,
  start,
}: {
  choice: DrillChoice;
  select: (choice: DrillChoice) => void;
  actions: PlanActions;
  editor: Editor;
  back: () => void;
  viewPlan: () => void;
  start: (skate: Skate) => void;
}) {
  const { i, x } = choice;
  const { selectedCount: people, selectedGoalie: goalie } = x;
  const { busy, plan } = actions;
  const inPlan = plan.drills.includes(i);
  const saved = editor.state.favorites.includes(i);
  const planLabel = inPlan ? "Remove from plan" : "Add to plan";
  const PlanIcon = inPlan ? ListMinus : ListPlus;
  const { difficulty, intensity } = ratingFor(x);
  const available = [1, 2, 3].filter((n) => validSetup(i, n, goalie));
  const alternate = [1, 2, 3].filter((n) => validSetup(i, n, !goalie));
  function choose(n: number, net: boolean) {
    stopPlayback();
    select({ i, x: activity(i, n, net) });
  }
  return (
    <div className="hp-drill">
      <DrillStyles />
      <Heading title={x.title} back={back} busy={busy}>
        <IconButton
          variant="quiet"
          label={saved ? "Unsave drill" : "Save drill"}
          disabled={busy}
          aria-pressed={saved}
          onClick={() =>
            editor.send({ op: "favorite", drill: i, save: !saved })
          }
        >
          <Bookmark
            size={22}
            fill={saved ? "currentColor" : "none"}
            aria-hidden
          />
        </IconButton>
      </Heading>
      <div className="hp-drill-grid">
        <div className="hp-stage">
          <div className="hp-group">
            <div className="hp-people">
              {available.length > 1 ? (
                <ToggleGroup
                  label="People"
                  labels={available.map(sizeName)}
                  active={available.indexOf(people)}
                  set={(index) => choose(available[index] ?? people, goalie)}
                />
              ) : (
                <strong>{x.players}</strong>
              )}
              {alternate.length > 0 && (
                <Switch
                  label="Goalie included"
                  checked={goalie}
                  onCheckedChange={(net) =>
                    choose(
                      alternate.includes(people)
                        ? people
                        : (alternate[0] ?? people),
                      net,
                    )
                  }
                />
              )}
              <span className="hp-duration">
                <Clock3 size={16} aria-hidden />
                {x.minutes} min
              </span>
            </div>
            <Button
              className="hp-go"
              variant="primary"
              disabled={busy}
              onClick={() =>
                start({ people, goalie, drills: [i], participants: [] })
              }
            >
              <Play size={18} aria-hidden />
              {editor.staff ? "Time drill" : "Start drill"}
            </Button>
            <Button
              className="hp-add"
              aria-label={planLabel}
              title={planLabel}
              aria-pressed={inPlan}
              disabled={busy}
              onClick={() => actions.toggle(choice)}
            >
              <PlanIcon size={20} aria-hidden />
              <span>{planLabel}</span>
            </Button>
          </div>
          <ToWatch
            create={(self) =>
              iceOffer(iceSession(x.title, [i], people, goalie), self)
            }
          />
          <TeachingRink key={`${x.idKey}-${people}`} {...choice} />
        </div>
        <div className="hp-stack" key={x.idKey}>
          <Panel
            title={x.skill}
            className="hp-key"
            actions={
              <Button variant="quiet" disabled={busy} onClick={viewPlan}>
                <ClipboardList size={17} aria-hidden />
                View plan
              </Button>
            }
          >
            <p>{x.fix}</p>
            <div className="hp-line hp-meta">
              {available.length > 1 && <span>{x.players}</span>}
              <span>{levels[difficulty]}</span>
              <span>{effortLabels[intensity]} intensity</span>
            </div>
          </Panel>
          <Setup {...choice} />
          <Steps x={x} />
          <Disclosure summary="Videos and guides">
            <References {...choice} />
          </Disclosure>
        </div>
      </div>
    </div>
  );
}
