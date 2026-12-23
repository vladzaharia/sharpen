import { Check, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Empty, Modal, Panel } from "../../../../packages/ui/src";
import { type Activity, activity } from "../../../../src/training/practice";
import { validSetup } from "../../../../src/training/summary";
import { maxWorkoutSeconds } from "../../../../src/training/timing";
import { PageBack } from "../../../shell/back";
import { plural } from "../../../team/format";
import { scrollerOf } from "../../scroller";
import { Lesson, stopPlayback } from "../lesson";
import { DrillJerseys } from "../lesson/jersey";
import { DrillPreview } from "../lesson/preview";
import { useHonePages } from "../pages";
import { Countdown } from "./countdown";
import { DrillStyles, Heading, Setup, Steps } from "./drill";
import { type Editor, roles, type Skate } from "./session";

function Turns({
  x,
  lineup,
  rotate,
  editor,
}: {
  x: Activity;
  lineup: ReturnType<typeof roles>;
  rotate: () => void;
  editor: Editor;
}) {
  return (
    <section className="hp-turns">
      <div className="hp-line">
        <h2>Roles</h2>
        {lineup.rotate && (
          <Button disabled={editor.busy} onClick={rotate}>
            Switch roles
            <RotateCcw size={16} aria-hidden />
          </Button>
        )}
      </div>
      <div className="hp-assignments" aria-live="polite" aria-atomic="true">
        {lineup.goalie && (
          <div className="hp-line">
            <strong>{lineup.goalie.label}</strong>
            <span>G · Goalie</span>
          </div>
        )}
        {lineup.turns.map(({ name, letter, role }) => (
          <div key={name.index} className="hp-line">
            <strong>{name.label}</strong>
            <span>
              {letter && `${letter} · `}
              {role}
            </span>
          </div>
        ))}
      </div>
      {x.rotation && <p>{x.rotation}</p>}
    </section>
  );
}

export function TimedSkate({
  skate,
  editor,
  back,
  logged,
}: {
  skate: Skate;
  editor: Editor;
  back: () => void;
  logged: () => void;
}) {
  // Measure the skate from the explicit Start action. A drill’s countdown
  // can be repeated, paused or skipped independently of the session.
  const [started] = useState(() => Date.now());
  const [step, setStep] = useState(0);
  const [offset, rotate] = useState(0);
  const [ending, ask] = useState(false);
  const { send, busy, state, staff } = editor;
  const { drills, people, goalie, shareId } = skate;
  const i = drills[step];
  const top = useRef<HTMLDivElement>(null);
  const gone =
    i === undefined ||
    !validSetup(i, people, goalie) ||
    Boolean(shareId && !state.shared.some((s) => s.id === shareId));
  // The session is the person's work on the ice: every way out asks first.
  const protectPlan = useHonePages()?.protectPlan;
  const finished = useRef(false);
  const leaving = useRef<(cancel: boolean) => void>(undefined);
  useEffect(() => {
    if (gone || !protectPlan) return;
    const unblock = protectPlan(() => {
      if (finished.current) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        if (leaving.current) return resolve(true);
        leaving.current = resolve;
        stopPlayback();
        ask(true);
      });
    }, true);
    return () => {
      unblock();
      leaving.current?.(true);
      leaving.current = undefined;
    };
  }, [protectPlan, gone]);
  /** Closes the question, and says whether another page was waiting on it. */
  function answer(cancel: boolean) {
    const waiting = leaving.current;
    leaving.current = undefined;
    ask(false);
    waiting?.(cancel);
    return Boolean(waiting);
  }
  function end() {
    if (answer(false)) return;
    finished.current = true;
    back();
  }

  if (gone || i === undefined) {
    return (
      <Empty
        action={
          <PageBack onBack={back}>
            <Button onClick={back}>Back</Button>
          </PageBack>
        }
      >
        Session unavailable.
      </Empty>
    );
  }
  const x = activity(i, people, goalie);
  // Only personal sessions put the viewer in an unassigned lead role.
  // Resolve that slot before rotation, just like a named participant.
  const slots = [...skate.participants];
  if (!staff && !slots.some(Boolean) && state.self) {
    const lead = goalie && x.pair.show.focus !== "G" && people > 1 ? 1 : 0;
    slots[lead] = state.self.id;
  }
  const lineup = roles(x, slots, state.roster, offset);
  const assigned: Record<string, string | undefined> = {};
  const numberAt = (index: number) =>
    state.self && slots[index] === state.self.id
      ? state.self.number
      : state.roster.find((p) => p.id === slots[index])?.number;
  if (lineup.goalie) assigned.G = numberAt(lineup.goalie.index);
  for (const { letter, name } of lineup.turns)
    if (letter) assigned[letter] = numberAt(name.index);
  const custom = slots.some(Boolean) && !x.parallel;
  const next = drills[step + 1];
  async function log(count: number) {
    const elapsed = Math.floor((Date.now() - started) / 1000);
    stopPlayback();
    if (
      await send({
        op: "complete",
        ...(elapsed > 0 && elapsed <= maxWorkoutSeconds ? { elapsed } : {}),
        drills: drills.slice(0, count),
        people,
        goalie,
      })
    ) {
      finished.current = true;
      // The question, if it is open, stands until the drills are logged.
      answer(true);
      logged();
    }
  }
  function complete() {
    stopPlayback();
    if (step + 1 === drills.length) {
      if (staff) end();
      else void log(step + 1);
    } else {
      scrollerOf(top.current)?.scrollTo(0, 0);
      top.current?.focus({ preventScroll: true });
      rotate(0);
      setStep(step + 1);
    }
  }
  return (
    <div className="hp-drill" ref={top} tabIndex={-1}>
      <DrillStyles />
      <Heading
        title={x.title}
        busy={busy}
        back={() => {
          stopPlayback();
          ask(true);
        }}
      />
      <DrillJerseys.Provider
        value={
          custom
            ? { assigned }
            : { self: staff ? undefined : state.self?.number }
        }
      >
        <div className="hp-drill-grid hp-skate" key={step}>
          <div className="hp-stack">
            <Panel className="hp-clock">
              <Countdown
                label={`Drill ${step + 1} of ${drills.length} · ${x.players}`}
                total={x.minutes * 60}
                paused={ending || busy}
              >
                <DrillPreview x={x} className="hp-route" />
              </Countdown>
              <p className="hp-reminder">{x.fix}</p>
              {(people > 1 || goalie) && (
                <Turns
                  x={x}
                  lineup={lineup}
                  rotate={() => rotate((n) => n + 1)}
                  editor={editor}
                />
              )}
              <Button disabled={busy} onClick={complete}>
                <Check size={18} aria-hidden />
                {staff
                  ? next === undefined
                    ? "End practice"
                    : "Next drill"
                  : "Complete drill"}
              </Button>
              {next !== undefined && validSetup(next, people, goalie) && (
                <p className="hp-meta">
                  Next · {activity(next, people, goalie).title}
                </p>
              )}
            </Panel>
            <Setup i={i} x={x} timed />
          </div>
          <div className="hp-stack">
            <Panel className="hp-teaching">
              <h2 className="sr-only">Demonstration</h2>
              <Lesson pair={x.pair} />
            </Panel>
            <Steps x={x} />
          </div>
        </div>
      </DrillJerseys.Provider>
      {ending && (
        <Modal
          title={staff ? "End practice?" : "End session?"}
          onClose={() => answer(true)}
          busy={busy}
          footer={
            <>
              <Button disabled={busy} onClick={() => answer(true)}>
                Continue
              </Button>
              <Button disabled={busy} variant="danger" onClick={end}>
                {staff ? "End practice" : "Leave without logging"}
              </Button>
              {!staff && step > 0 && (
                <Button
                  disabled={busy}
                  variant="primary"
                  onClick={() => void log(step)}
                >
                  Log completed drills
                </Button>
              )}
            </>
          }
        >
          <p>{plural(step, "completed drill")}</p>
        </Modal>
      )}
    </div>
  );
}
