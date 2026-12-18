import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Empty, Modal, Panel } from "../../../../packages/ui/src";
import { type Activity, activity } from "../../../../src/training/practice";
import { cueTime } from "../../../../src/training/resources";
import { validSetup } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { Lesson, stopPlayback } from "../lesson";
import { Heading, Setup, Steps } from "./drill";
import { type Editor, roles, type Skate } from "./session";

function Countdown({ minutes, paused }: { minutes: number; paused: boolean }) {
  const length = minutes * 60_000;
  const [left, setLeft] = useState(length);
  const [end, setEnd] = useState<number>();
  const running = end !== undefined;
  useEffect(() => {
    if (end === undefined) return;
    const refresh = () => {
      const remaining = Math.max(0, end - Date.now());
      setLeft(remaining);
      if (!remaining || paused) setEnd(undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 250);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [end, paused]);

  function toggle() {
    if (end !== undefined) {
      setLeft(Math.max(0, end - Date.now()));
      setEnd(undefined);
    } else {
      setLeft(left || length);
      setEnd(Date.now() + (left || length));
    }
  }
  return (
    <>
      <div className="hp-countdown" role="timer" aria-label="Time left">
        {cueTime(Math.ceil(left / 1000))}
      </div>
      <Button variant="primary" disabled={paused} onClick={toggle}>
        {running ? (
          <Pause size={18} aria-hidden />
        ) : (
          <Play size={18} aria-hidden />
        )}
        {running ? "Pause timer" : left ? "Start timer" : "Repeat timer"}
      </Button>
    </>
  );
}

function Turns({
  x,
  skate,
  editor,
}: {
  x: Activity;
  skate: Skate;
  editor: Editor;
}) {
  const [offset, rotate] = useState(0);
  const lineup = roles(x, skate.participants, editor.state.roster, offset);
  return (
    <section className="hp-rule">
      <div className="hp-line">
        <h2>Roles</h2>
        {lineup.rotate && (
          <Button variant="quiet" onClick={() => rotate((value) => value + 1)}>
            Switch roles
            <RotateCcw size={16} aria-hidden />
          </Button>
        )}
      </div>
      <div aria-live="polite" aria-atomic="true">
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
  const [step, setStep] = useState(0);
  const [ending, ask] = useState(false);
  const { send, busy, state } = editor;
  const { drills, people, goalie, shareId } = skate;
  const i = drills[step];
  const top = useRef<HTMLDivElement>(null);

  if (
    i === undefined ||
    !validSetup(i, people, goalie) ||
    (shareId && !state.shared.some((s) => s.id === shareId))
  ) {
    return (
      <Empty action={<Button onClick={back}>Back</Button>}>
        Session unavailable.
      </Empty>
    );
  }
  const x = activity(i, people, goalie);
  async function log(count: number) {
    stopPlayback();
    if (
      await send({
        op: "complete",
        drills: drills.slice(0, count),
        people,
        goalie,
      })
    )
      logged();
  }
  function complete() {
    stopPlayback();
    if (step + 1 === drills.length) void log(step + 1);
    else {
      top.current?.closest(".app-page")?.scrollTo(0, 0);
      setStep(step + 1);
    }
  }
  return (
    <div className="hp-stack" ref={top}>
      <Heading
        title={x.title}
        busy={busy}
        back={() => {
          stopPlayback();
          ask(true);
        }}
      />
      <div className="hp-columns">
        <div className="hp-stack">
          <Panel>
            <p>
              Drill {step + 1} of {drills.length} · {x.players}
            </p>
            <Countdown key={i} minutes={x.minutes} paused={ending || busy} />
            {(people > 1 || goalie) && (
              <Turns key={x.idKey} x={x} skate={skate} editor={editor} />
            )}
            <Button disabled={busy} onClick={complete}>
              Complete drill
            </Button>
          </Panel>
          <Setup i={i} x={x} />
        </div>
        <div className="hp-stack">
          <Panel>
            <Lesson pair={x.pair} />
          </Panel>
          <Steps x={x} />
        </div>
      </div>
      {ending && (
        <Modal
          title="End session?"
          onClose={() => ask(false)}
          busy={busy}
          footer={
            <>
              <Button disabled={busy} onClick={() => ask(false)}>
                Continue
              </Button>
              <Button disabled={busy} variant="danger" onClick={back}>
                Leave without logging
              </Button>
              {step > 0 && (
                <Button
                  disabled={busy}
                  variant="primary"
                  onClick={() => log(step)}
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
