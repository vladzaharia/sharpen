import { ChevronLeft, Play } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, IconButton, Panel, Switch } from "../../../../packages/ui/src";
import { type Activity, activity } from "../../../../src/training/practice";
import { validSetup } from "../../../../src/training/summary";
import {
  DrillStats,
  Lesson,
  References,
  stopPlayback,
  ToggleGroup,
  VideoShortcut,
} from "../lesson";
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
      <IconButton label="Back" variant="quiet" disabled={busy} onClick={back}>
        <ChevronLeft size={22} aria-hidden />
      </IconButton>
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function Setup({ i, x }: DrillChoice) {
  return (
    <section className="hp-stack">
      <div className="hp-line">
        <h2>Setup</h2>
        <VideoShortcut i={i} x={x} />
      </div>
      <Panel>
        <div className="hp-line">
          <strong>{x.minutes} min</strong>
          <strong>{x.players}</strong>
        </div>
        <p className="hp-meta">{x.gear}</p>
        <p>{x.setup}</p>
        <div className="hp-rule">
          <h3>{x.space[0]}</h3>
          <p>{x.space[1]}</p>
          {x.rotation && <p className="hp-meta">{x.rotation}</p>}
        </div>
      </Panel>
    </section>
  );
}

export function Steps({ x }: { x: Activity }) {
  return (
    <>
      <Panel title="On the ice">
        <ol className="hp-steps">
          {x.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Panel>
      <Panel title="Target">
        <p>{x.target}</p>
        {x.progression && <p className="hp-meta">{x.progression}</p>}
      </Panel>
    </>
  );
}

function FullPlay({ i, x }: DrillChoice) {
  const [open, show] = useState(false);
  const full = activity(i, x.selectedCount, x.selectedGoalie, true);
  return (
    <details
      className="hp-compare"
      onToggle={(event) => {
        stopPlayback();
        show(event.currentTarget.open);
      }}
    >
      <summary>Compare the full play</summary>
      {open && (
        <div className="hp-stack">
          <h3>{full.title}</h3>
          <p className="hp-meta">
            {full.players} · {full.skill}
          </p>
          <DrillStats i={i} x={full} detail />
          <Lesson pair={full.pair} />
          <p>{full.why}</p>
          <p>{full.fix}</p>
          {full.progression && <p className="hp-meta">{full.progression}</p>}
        </div>
      )}
    </details>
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
  const variant = x.idKey !== `d${i}`;
  const available = [1, 2, 3].filter((n) => validSetup(i, n, goalie));
  const alternate = [1, 2, 3].filter((n) => validSetup(i, n, !goalie));
  function choose(n: number, net: boolean) {
    stopPlayback();
    select({ i, x: activity(i, n, net) });
  }
  return (
    <>
      <Heading title={x.title} back={back} busy={busy}>
        <Button
          variant="quiet"
          disabled={busy}
          aria-pressed={saved}
          onClick={() =>
            editor.send({ op: "favorite", drill: i, save: !saved })
          }
        >
          {saved ? "Unsave drill" : "Save drill"}
        </Button>
      </Heading>
      <div className="hp-columns">
        <div className="hp-stack">
          {available.length > 1 && (
            <ToggleGroup
              label="People"
              labels={available.map(sizeName)}
              active={available.indexOf(people)}
              set={(index) => choose(available[index] ?? people, goalie)}
            />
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
          <DrillStats i={i} x={x} detail />
          <Panel>
            <Lesson pair={x.pair} />
          </Panel>
          <div className="hp-actions">
            <Button
              variant={inPlan ? "secondary" : "primary"}
              disabled={busy}
              onClick={() => actions.toggle({ i, x })}
            >
              {inPlan ? "Remove from plan" : "Add to plan"}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                start({ people, goalie, drills: [i], participants: [] })
              }
            >
              <Play size={16} aria-hidden />
              Start drill
            </Button>
            <Button variant="quiet" onClick={viewPlan}>
              View plan
            </Button>
          </div>
          <Setup i={i} x={x} />
        </div>
        <div className="hp-stack">
          <Panel title={x.skill}>
            <p>{x.why}</p>
            <p>{x.fix}</p>
          </Panel>
          <Steps x={x} />
          {variant && <FullPlay key={x.idKey} i={i} x={x} />}
          <Panel title="Videos and guides">
            <References i={i} x={x} />
          </Panel>
        </div>
      </div>
    </>
  );
}
