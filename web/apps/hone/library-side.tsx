import { Play, SlidersHorizontal } from "lucide-react";
import { type CSSProperties, type ReactNode, useContext } from "react";
import { Button } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { LOG, START_SESSION, TRAINING_TITLES } from "../../../src/copy";
import type { PracticeLog } from "../../../src/team/coaching/practice-api";
import { elapsedSeconds } from "../../../src/training/timing";
import { PaneContext } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { plural } from "../../team/format";
import { Ice } from "./lesson/ice";
import { Cut } from "./library-strip";
import { drillsOf } from "./library-words";
import { LogLine, lengthWords } from "./log-frame";
import { PlanRows } from "./plan-rows";
import {
  canSave,
  type Draft,
  type Editor,
  type PlanActions,
  planned,
  type Skate,
  WARM_UP,
} from "./practice/session";

/** Whether the frame has its third pane. */
export const useSide = () => !!useContext(PaneContext)?.pane;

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

/** How much of the ice time is planned: the warm-up, then each drill, as wide as it is
 * long. */
export function PlanBar({ plan }: { plan: Draft }) {
  const free = plan.setup.minutes - planned(plan.drills);
  return (
    <span className="hone-library__bar" aria-hidden>
      {plan.drills.length > 0 && (
        <i data-rest style={{ "--m": WARM_UP } as CSSProperties} />
      )}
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

/** The plan behind its bar at the foot, where no pane stands beside the page. */
export function PlanFoot({
  name,
  plan,
  busy,
  open,
  start,
}: {
  name: string;
  plan: Draft;
  busy: boolean;
  open: () => void;
  /** Left out where the plan cannot be started as it stands. */
  start?: () => void;
}) {
  return (
    <div className="hone-library__planfoot" {...paintProps("accent")}>
      <button type="button" data-open disabled={busy} onClick={open}>
        <span>
          {name}, {planned(plan.drills)} of {plan.setup.minutes} min
        </span>
        <PlanBar plan={plan} />
      </button>
      {start && (
        <button type="button" data-start disabled={busy} onClick={start}>
          <Play aria-hidden /> Start
        </button>
      )}
    </div>
  );
}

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
  const rows = drills.map((drill) => ({
    id: String(drill.i),
    label: drill.x.title,
    drill,
  }));
  /** A drill that can no longer be drawn keeps its place at the end. */
  const ordered = (next: typeof rows) => {
    const ids = next.map(({ drill }) => drill.i);
    change({
      ...plan,
      drills: [...ids, ...plan.drills.filter((i) => !ids.includes(i))],
    });
  };
  return (
    <Touches of="plan" title={name}>
      <div className="hone-library__side">
        <h2>
          {name}{" "}
          <small>
            {planned(plan.drills)} of {setup.minutes} min
          </small>
        </h2>
        <PlanBar plan={plan} />
        {drills.length > 0 && (
          <PlanRows
            label={name}
            items={rows}
            busy={busy}
            order={ordered}
            remove={({ drill }) => toggle(drill)}
          >
            {({ drill }, _, menu) => (
              <div className="hone-library__drl">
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
                {menu}
              </div>
            )}
          </PlanRows>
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
            {START_SESSION}
          </Button>
        )}
        <Button disabled={busy} onClick={viewPlan}>
          <SlidersHorizontal aria-hidden />
          Time and people
        </Button>
        {last.length > 0 && (
          <>
            <div className="hone-library__side-log">
              <h2>{LOG}</h2>
              <Button onClick={log}>All</Button>
            </div>
            <ul className="hone-log__rows">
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

function Last({ session }: { session: PracticeLog }) {
  const { at, people, goalie, minutes } = session;
  const drills = drillsOf(session.drills, { people, goalie });
  return (
    <li>
      <div className="hone-log__row">
        <LogLine
          at={at}
          name={
            drills[0]?.x.title ??
            (session.drills.length
              ? plural(session.drills.length, "drill")
              : TRAINING_TITLES.onice)
          }
          meta={drills.length > 1 && `and ${drills.length - 1} more`}
          length={lengthWords(elapsedSeconds(session, at) ?? minutes * 60)}
        />
      </div>
    </li>
  );
}
