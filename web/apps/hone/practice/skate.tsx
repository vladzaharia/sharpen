import { Check, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { Button, Empty, Modal, Panel } from "../../../../packages/ui/src";
import { type Activity, activity } from "../../../../src/training/practice";
import { validSetup } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { Lesson, stopPlayback } from "../lesson";
import { DrillPreview } from "../lesson/preview";
import { Countdown } from "./countdown";
import { DrillStyles, Heading, Setup, Steps } from "./drill";
import { type Editor, roles, type Skate } from "./session";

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
    <section className="hp-turns">
      <div className="hp-line">
        <h2>Roles</h2>
        {lineup.rotate && (
          <Button
            disabled={editor.busy}
            onClick={() => rotate((value) => value + 1)}
          >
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
  const next = drills[step + 1];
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
      top.current?.focus({ preventScroll: true });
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
              <Turns x={x} skate={skate} editor={editor} />
            )}
            <Button disabled={busy} onClick={complete}>
              <Check size={18} aria-hidden />
              Complete drill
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
