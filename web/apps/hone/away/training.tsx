import { Bookmark, Check, ExternalLink, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Disclosure,
  IconButton,
  Panel,
  Progress,
} from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import {
  equipmentLabel,
  type Routine,
  type SetInfo,
  type StrengthChange,
  safety,
  workload,
} from "../../../../src/training/away/session";
import { plural } from "../../../team/format";
import { stopPlayback } from "../lesson";
import { Heading } from "../practice/drill";
import { Demo } from "./demo";
import { ExerciseList } from "./library";

type Actions = {
  busy: boolean;
  back: () => void;
  change: (move: StrengthChange["move"], key: string) => Promise<boolean>;
  open: (key: string) => void;
};
export function Save({
  x,
  busy,
  change,
  saved,
}: Pick<Actions, "busy" | "change"> & { x: Exercise; saved: boolean }) {
  return (
    <IconButton
      label={saved ? "Unsave exercise" : "Save exercise"}
      variant="quiet"
      aria-pressed={saved}
      disabled={busy}
      onClick={() => void change(saved ? "unsave" : "save", x.id)}
    >
      <Bookmark size={22} fill={saved ? "currentColor" : "none"} aria-hidden />
    </IconButton>
  );
}
function Guide({ x }: { x: Exercise }) {
  return (
    <div className="hp-stack">
      <section className="hp-instructions">
        <div className="hp-line">
          <h2>{x.focus}</h2>
          <span className="hp-meta">{x.level}</span>
        </div>
        <p>{x.why}</p>
        <strong>{x.muscles}</strong>
      </section>
      <section className="hp-instructions">
        <div className="hp-line">
          <h2>Setup</h2>
          <span>{equipmentLabel(x.equipment)}</span>
        </div>
        <p>{x.setup}</p>
        <ol className="hp-steps">
          {x.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </section>
      <section className="hp-instructions">
        <h2>Form check</h2>
        <p>{x.target}</p>
        <p>{x.fix}</p>
        <Disclosure summary="Adjust difficulty">
          <h3>Easier</h3>
          <p>{x.easier}</p>
          <h3>Harder</h3>
          <p>{x.harder}</p>
        </Disclosure>
      </section>
      <a className="ha-guide" href={x.source} target="_blank" rel="noreferrer">
        Exercise guide
        <ExternalLink size={16} aria-hidden />
      </a>
    </div>
  );
}

export function Preview({
  plan,
  active,
  busy,
  open,
  change,
}: Actions & { plan: Routine; active?: SetInfo }) {
  const x = plan.moves.length === 1 ? plan.moves[0] : undefined;
  const begin = (
    <>
      <p className="hp-meta">{safety}</p>
      {active ? (
        <Button variant="primary" onClick={() => open("active")}>
          Resume {active.plan.title}
        </Button>
      ) : (
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            if (await change("start", plan.key)) open("active");
          }}
        >
          {x ? "Start exercise" : "Start workout"}
        </Button>
      )}
    </>
  );
  if (!x)
    return (
      <div className="hp-columns">
        <Panel
          title={`${plan.minutes} min · ${plural(plan.sets.length, "set")}`}
          className="ha-planned"
        >
          <strong>{plan.requirements}</strong>
          {begin}
        </Panel>
        <ExerciseList moves={plan.moves} open={open} />
      </div>
    );
  return (
    <div className="hp-columns">
      <div className="hp-stage">
        <div className="hp-line">
          <strong>{workload(x)}</strong>
          <span>Rest {x.rest}s</span>
        </div>
        <Demo exercise={x} />
        {begin}
      </div>
      <Guide x={x} />
    </div>
  );
}

// The clock only guides recovery. Changing tabs or running out of time
// cannot mark a set complete. Use the last completed exercise's rest.
function Rest({ end }: { end: number }) {
  const [left, set] = useState(() => remaining(end));
  useEffect(() => {
    const tick = () => {
      const seconds = remaining(end);
      set(seconds);
      if (!seconds) window.clearInterval(timer);
    };
    const timer = window.setInterval(tick, 500);
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [end]);
  return (
    <span role="timer">{left > 0 ? `Rest ${left}s` : "Rest complete"}</span>
  );
}

function remaining(end: number) {
  return Math.max(0, Math.ceil((end - Date.now()) / 1000));
}

export function Workout({
  step,
  now,
  receivedAt,
  busy,
  change,
  back,
  done,
  save,
}: Actions & {
  step: SetInfo;
  now: number;
  receivedAt: number;
  done: (completed: boolean) => void;
  save: ReactNode;
}) {
  const [ending, ask] = useState(false);
  const { current, plan, x, index, n, last } = step;
  // Project server time onto the local clock once per response. Leaving
  // the workout and coming back must not restart a completed rest.
  const restEnd =
    receivedAt + ((current.rest ?? 0) - Math.max(0, now - current.at)) * 1000;
  const next = plan.moves[index + 1];
  async function update(move: "set" | "undo" | "stop") {
    stopPlayback();
    if (!(await change(move, plan.key))) return;
    if (move === "stop") done(false);
    else if (move === "set" && last) done(true);
  }
  return (
    <>
      <Heading title={plan.title} back={back} busy={busy}>
        {save}
      </Heading>
      <div className="hp-columns">
        <div className="hp-stack">
          <div className="hp-stage">
            <div className="hp-line">
              <h2 aria-live="polite" aria-atomic="true">
                {plan.minutes ? `${x.title} · ` : ""}Set {n} of {x.sets}
              </h2>
              {current.rest !== undefined ? (
                <Rest key={current.done} end={restEnd} />
              ) : (
                <span>Rest {x.rest}s</span>
              )}
            </div>
            <Progress
              label="Sets completed"
              value={current.done}
              max={plan.sets.length}
            />
            <div className="hp-line">
              <strong>{x.reps}</strong>
              <span>{equipmentLabel(x.equipment)}</span>
            </div>
            <div className="ha-finish">
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void update("set")}
              >
                <Check size={18} aria-hidden />
                {last ? "Finish workout" : "Complete set"}
              </Button>
              <IconButton
                label="Undo set"
                disabled={busy || !current.done}
                onClick={() => void update("undo")}
              >
                <RotateCcw size={18} aria-hidden />
              </IconButton>
            </div>
          </div>
          <Demo key={x.id} exercise={x} />
          <div className="hp-line">
            {next && <span className="hp-meta">Next · {next.title}</span>}
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() => {
                stopPlayback();
                ask(true);
              }}
            >
              End workout
            </Button>
          </div>
        </div>
        <Guide x={x} />
      </div>
      {ending && (
        <ConfirmDialog
          title="End without logging?"
          tone="danger"
          confirm="End workout"
          onClose={() => ask(false)}
          onConfirm={() => void update("stop")}
        >
          <p>
            {plan.title} · {current.done} of {plural(plan.sets.length, "set")}{" "}
            complete
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
