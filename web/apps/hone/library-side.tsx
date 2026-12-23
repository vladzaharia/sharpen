import {
  ArrowDown,
  ArrowUp,
  Play,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useContext } from "react";
import { Button, IconButton } from "../../../packages/ui/src";
import type { PracticeLog } from "../../../src/team/coaching/practice-api";
import { elapsedSeconds } from "../../../src/training/timing";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { FrameContext } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { plural } from "../../team/format";
import { Ice } from "./lesson/ice";
import { Cut } from "./library-strip";
import { drillsOf } from "./library-words";
import {
  canSave,
  type Draft,
  duration,
  type Editor,
  type PlanActions,
  type Skate,
} from "./practice/session";

/** Whether the frame has its third pane. */
export const useSide = () => !!useContext(FrameContext)?.pane;

/** Only where the frame has that pane: below it the page itself leads there. */
export const Beside = ({ children }: { children: ReactNode }) =>
  useSide() ? children : null;

/** An empty sheet, where there is nothing to draw on it. */
export function DimRink() {
  return (
    <span className="hone-library__dim" aria-hidden>
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: hidden from readers, it holds nothing. */}
      <svg viewBox="-3 -3 206 91">
        <Ice width={360} />
      </svg>
    </span>
  );
}

/** How much of the ice time is planned: each piece as wide as its drill is long. */
export function PlanBar({ plan }: { plan: Draft }) {
  const free = plan.setup.minutes - duration(plan.drills);
  return (
    <span className="hone-library__bar" aria-hidden>
      {drillsOf(plan.drills, plan.setup).map(({ i, x }) => (
        <i key={i} style={{ "--m": x.minutes } as CSSProperties} />
      ))}
      {free > 0 && <i data-free style={{ "--m": free } as CSSProperties} />}
    </span>
  );
}

export type SideProps = {
  name: string;
  actions: PlanActions;
  editor: Editor;
  dirty: boolean;
  change: (next: Draft) => void;
  viewPlan: () => void;
  start: (skate: Skate) => void;
  /** Leads to the whole log. Without it the log is the page itself. */
  log?: () => void;
};

/** The plan and the last sessions, beside every page of the library. */
export function PlanSide({
  name,
  actions,
  editor,
  dirty,
  change,
  viewPlan,
  start,
  log,
}: SideProps) {
  const { plan, busy, open, toggle } = actions;
  const { setup, participants } = plan;
  const drills = drillsOf(plan.drills, setup);
  const last = editor.staff || !log ? [] : editor.state.log.slice(0, 3);
  function swap(at: number, to: number) {
    const next = [...plan.drills];
    const [drill] = next.splice(at, 1);
    if (drill !== undefined) next.splice(to, 0, drill);
    change({ ...plan, drills: next });
  }
  return (
    <Touches of="plan" title={name}>
      <div className="hone-library__side">
        <h2>
          {name}{" "}
          <small>
            {duration(plan.drills)} of {setup.minutes} min
          </small>
        </h2>
        <PlanBar plan={plan} />
        {drills.length > 0 && (
          <ul className="hone-library__rows">
            {drills.map((drill, at) => (
              <li key={drill.i} className="hone-library__drl">
                <button
                  type="button"
                  className="hone-library__row"
                  onClick={() => open(drill)}
                >
                  <Cut drill={drill.x} />
                  <span className="hone-library__name">
                    <b>{drill.x.title}</b>
                    <small>{drill.x.minutes} min</small>
                  </span>
                </button>
                {drills.length > 1 && (
                  <IconButton
                    label={
                      at
                        ? `Move ${drill.x.title} up`
                        : `Move ${drill.x.title} down`
                    }
                    variant="quiet"
                    disabled={busy}
                    onClick={() => swap(at, at ? at - 1 : 1)}
                  >
                    {at ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
                  </IconButton>
                )}
                <IconButton
                  label={`Remove ${drill.x.title}`}
                  variant="quiet"
                  disabled={busy}
                  onClick={() => toggle(drill)}
                >
                  <Trash2 aria-hidden />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        {drills.length > 0 && (
          <Button
            variant="primary"
            disabled={busy || dirty || !canSave(plan)}
            onClick={() =>
              start({
                people: setup.people,
                goalie: setup.goalie,
                drills: plan.drills,
                participants,
              })
            }
          >
            <Play aria-hidden />
            Start {name.toLowerCase()}
          </Button>
        )}
        <Button disabled={busy} onClick={viewPlan}>
          <SlidersHorizontal aria-hidden />
          Time and people
        </Button>
        {last.length > 0 && (
          <>
            <div className="hone-library__side-log">
              <h2>Log</h2>
              <Button onClick={log}>All</Button>
            </div>
            <ul className="hone-library__rows">
              {last.map((session) => (
                <Last key={session.id} session={session} />
              ))}
            </ul>
          </>
        )}
      </div>
    </Touches>
  );
}

const part = (at: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: DEFAULT_TIMEZONE,
  }).format(new Date(at * 1000));

function Last({ session }: { session: PracticeLog }) {
  const { at, people, goalie, minutes } = session;
  const drills = drillsOf(session.drills, { people, goalie });
  const spent = elapsedSeconds(session, at);
  return (
    <li className="hone-library__last">
      <span className="hone-library__day">
        {part(at, { day: "numeric" })}
        <small>{part(at, { weekday: "short" })}</small>
      </span>
      <span className="hone-library__name">
        <b>{drills[0]?.x.title ?? plural(session.drills.length, "drill")}</b>
        {drills.length > 1 && <small>and {drills.length - 1} more</small>}
      </span>
      <em>{spent === undefined ? minutes : Math.round(spent / 60)} min</em>
    </li>
  );
}
