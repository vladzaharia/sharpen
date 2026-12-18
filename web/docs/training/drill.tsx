import { ChevronLeft, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  CopyButton,
  SelectField,
  Timer,
} from "../../../packages/ui/src";
import { publicUrl } from "../../../src/hosts";
import { type Activity, activity } from "../../../src/training/practice";
import {
  DrillStats,
  Lesson,
  References,
  stopPlayback,
  VideoShortcut,
} from "../../apps/hone/lesson";
import { bookmark, type DrillChoice, setupCode, setups } from "./library";

function DrillClock({ minutes }: { minutes: number }) {
  const duration = minutes * 60_000;
  const [remaining, setRemaining] = useState(duration);
  const [end, setEnd] = useState<number>();
  useEffect(() => {
    if (end === undefined) return;
    function finish() {
      if (end !== undefined && Date.now() >= end) {
        setRemaining(0);
        setEnd(undefined);
      }
    }
    const timeout = window.setTimeout(finish, Math.max(0, end - Date.now()));
    document.addEventListener("visibilitychange", finish);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", finish);
    };
  }, [end]);
  const toggle = () => {
    const now = Date.now();
    if (end !== undefined) {
      setRemaining(Math.max(0, end - now));
      setEnd(undefined);
    } else {
      stopPlayback();
      setEnd(now + (remaining || duration));
    }
  };
  return (
    <div className="training-clock">
      <Timer
        label="Time left"
        until={end === undefined ? remaining / 1000 : Math.floor(end / 1000)}
        now={end === undefined ? 0 : undefined}
      />
      <Button variant="primary" onClick={toggle}>
        {end !== undefined
          ? "Pause timer"
          : remaining === duration
            ? "Start drill"
            : remaining
              ? "Resume timer"
              : "Repeat drill"}
      </Button>
    </div>
  );
}

function Compare({ i, x }: DrillChoice) {
  const [open, show] = useState(false);
  const full = activity(i, x.selectedCount, x.selectedGoalie, true);
  return (
    <details
      onToggle={(event) => {
        stopPlayback();
        show(event.currentTarget.open);
      }}
    >
      <summary>Compare the full play</summary>
      {open && (
        <div className="training-stack">
          <h3>{full.title}</h3>
          <p>
            {full.players} · {full.skill}
          </p>
          <Lesson pair={full.pair} />
          <p>{full.why}</p>
          <p>{full.fix}</p>
        </div>
      )}
    </details>
  );
}

export function Drill({
  choice,
  choose,
  origin,
}: {
  choice: DrillChoice;
  choose: (x: Activity) => void;
  origin: string;
}) {
  const { i, x } = choice;
  const available = setups(i);
  const url = new URL(
    publicUrl(`/docs/training${bookmark(x)}`, origin),
    origin,
  );
  return (
    <div className="training-stack training-detail">
      <div className="training-bar training-nav">
        <a href="#drills" className="button button--quiet">
          <ChevronLeft size={18} aria-hidden />
          Drills
        </a>
        <CopyButton variant="quiet" text={url.href}>
          Copy link
        </CopyButton>
        <Button
          variant="quiet"
          onClick={() => {
            stopPlayback();
            window.print();
          }}
        >
          <Printer size={18} aria-hidden /> Print
        </Button>
      </div>
      <h2 id="drill-title" tabIndex={-1}>
        {x.title}
      </h2>
      <div className="training-columns">
        <div className="training-stack">
          {available.length > 1 ? (
            <SelectField
              label="On the ice"
              value={setupCode(x)}
              options={available.map((setup) => ({
                value: setupCode(setup),
                label: setup.players,
              }))}
              onValueChange={(value) => {
                const next = available.find(
                  (setup) => setupCode(setup) === value,
                );
                if (next && value !== setupCode(x)) choose(next);
              }}
            />
          ) : (
            <strong>{x.players}</strong>
          )}
          <DrillStats i={i} x={x} detail />
          <DrillClock key={bookmark(x)} minutes={x.minutes} />
          <Lesson pair={x.pair} />
        </div>
        <div className="training-stack">
          <section>
            <div className="training-bar">
              <h3>Setup</h3>
              <VideoShortcut i={i} x={x} />
            </div>
            <p>
              {x.minutes} min · {x.gear}
            </p>
            <p>{x.setup}</p>
            <p>
              <strong>{x.space[0]}</strong> · {x.space[1]}
            </p>
            {x.rotation && <p>{x.rotation}</p>}
          </section>
          <section>
            <h3>{x.skill}</h3>
            <ol>
              {x.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p>{x.why}</p>
            <p>{x.fix}</p>
          </section>
          <section>
            <h3>Target</h3>
            <p>{x.target}</p>
            {x.progression && <p>{x.progression}</p>}
          </section>
          {x.idKey !== `d${i}` && <Compare key={x.idKey} {...choice} />}
          <section>
            <h3>Videos and guides</h3>
            <References i={i} x={x} />
          </section>
        </div>
      </div>
    </div>
  );
}
