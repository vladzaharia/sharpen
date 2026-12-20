import { Play } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  Metric,
} from "../../../../packages/ui/src";
import type { PracticeLog } from "../../../../src/team/coaching/practice-api";
import {
  groupLabel,
  practiceGroupLabel,
  previewDrill,
} from "../../../../src/training/practice";
import { elapsedSeconds } from "../../../../src/training/timing";
import { plural, stamp } from "../../../team/format";
import { Segmented } from "../../../team/segmented";
import { clock } from "../away/tools";
import { SaveWorkout } from "../health";
import { PlannerStyles, SessionDrills } from "./planner";
import {
  duration,
  type Editor,
  label,
  type OpenDrill,
  type Skate,
} from "./session";

type HistoryProps = { editor: Editor; open: OpenDrill; viewPlan: () => void };

function Entry({
  session,
  archive,
  open,
  editor,
}: {
  session: PracticeLog;
  archive?: number;
  open: OpenDrill;
  editor: Editor;
}) {
  const [expanded, show] = useState(false);
  const [remove, ask] = useState(false);
  const { at, minutes, drills, people, goalie, id } = session;
  const first = drills[0];
  const title =
    first === undefined
      ? null
      : previewDrill(first, { count: people, net: goalie })?.title;
  return (
    <details onToggle={(event) => show(event.currentTarget.open)}>
      <summary>
        <span className="hp-summary">
          <span>
            {stamp(at)}
            <span className="hp-meta">
              {plural(drills.length, "drill")} · {practiceGroupLabel(session)}
            </span>
            {!expanded && title && (
              <span className="hp-first">
                {title}
                {drills.length > 1 && ` + ${drills.length - 1} more`}
              </span>
            )}
          </span>
          <strong>
            {session.started !== undefined
              ? clock(elapsedSeconds(session, at) ?? 0)
              : `${minutes} min`}
          </strong>
        </span>
      </summary>
      {expanded && (
        <>
          <SessionDrills session={session} open={open} />
          <div className="hp-actions">
            {archive === undefined && (
              <SaveWorkout kind="hockey" entry={session} />
            )}
            <Button
              variant="quiet"
              disabled={editor.busy}
              onClick={() => ask(true)}
            >
              Remove from log
            </Button>
          </div>
        </>
      )}
      {remove && (
        <ConfirmDialog
          title="Remove this session from your log?"
          confirm="Remove"
          tone="danger"
          busy={editor.busy}
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            void editor.send(
              archive === undefined
                ? { op: "forget", id }
                : { op: "forget-rally", kind: "ice", revision: archive, id },
            );
          }}
        >
          <p>
            {stamp(at)} · {minutes} min · {plural(drills.length, "drill")}
          </p>
        </ConfirmDialog>
      )}
    </details>
  );
}

export function Log({ editor, open, viewPlan }: HistoryProps) {
  const { log, rallyHistory } = editor.state;
  if (editor.staff) return null;
  if (!log.length && !rallyHistory?.ice?.length)
    return (
      <Empty action={<Button onClick={viewPlan}>View plan</Button>}>
        No sessions logged.
      </Empty>
    );
  return (
    <div className="hp-stack hp-log">
      <PlannerStyles />
      {!!log.length && <Sessions editor={editor} open={open} />}
      {!!rallyHistory?.ice?.length && (
        <>
          <h2>Saved in Rally</h2>
          <div className="hp-history">
            {rallyHistory.ice.map((session) => (
              <Entry
                key={session.id}
                session={session}
                archive={rallyHistory.revision}
                editor={editor}
                open={open}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Sessions({ editor, open }: Pick<HistoryProps, "editor" | "open">) {
  const { log } = editor.state;
  const [filter, select] = useState(0);
  const groups = new Set(log.flatMap((s) => s.counts ?? [s.people]));
  const active = groups.size > 1 && groups.has(filter) ? filter : 0;
  const entries = active
    ? log.filter((s) => (s.counts ?? [s.people]).includes(active))
    : log;
  const minutes = Math.round(
    entries.reduce(
      (sum, s) => sum + (elapsedSeconds(s, s.at) ?? s.minutes * 60),
      0,
    ) / 60,
  );
  const count = entries.reduce((sum, s) => sum + s.drills.length, 0);
  return (
    <>
      {groups.size > 1 && (
        <Segmented label="Group size" hideLabel fill>
          {["All", "Solo", "Pair", "Trio"].map(
            (name, i) =>
              (!i || groups.has(i)) && (
                <Button
                  key={name}
                  aria-pressed={i === active}
                  onClick={() => select(i)}
                >
                  {name}
                </Button>
              ),
          )}
        </Segmented>
      )}
      <div className="hp-totals" aria-live="polite">
        <Metric
          label={entries.length === 1 ? "Session" : "Sessions"}
          value={entries.length}
        />
        <Metric label={count === 1 ? "Drill" : "Drills"} value={count} />
        <Metric label="Minutes" value={minutes} />
      </div>
      <div className="hp-history">
        {entries.map((session) => (
          <Entry
            key={session.id}
            session={session}
            editor={editor}
            open={open}
          />
        ))}
      </div>
    </>
  );
}

export function Shared({
  editor,
  open,
  viewPlan,
  start,
  copy,
  replace,
}: HistoryProps & {
  start: (skate: Skate) => void;
  copy: (id: string) => void;
  replace: boolean;
}) {
  const { state, busy, send } = editor;
  const [selected, ask] = useState<string>();
  if (!state.shared.length)
    return (
      <Empty action={<Button onClick={viewPlan}>View plan</Button>}>
        No shared sessions.
      </Empty>
    );
  return (
    <div className="hp-history hp-shared">
      <PlannerStyles />
      {state.shared.map((session) => {
        const {
          id,
          at,
          owner,
          participants,
          drills,
          people,
          goalie,
          minutes,
          mine,
        } = session;
        const names = participants
          .map((p, index) => label(p) + (goalie && !index ? " (G)" : ""))
          .join(", ");
        const used = duration(drills);
        return (
          <section className="hp-stack" key={id}>
            <div className="hp-summary">
              <div>
                <h2>{mine ? "Shared by you" : `Shared by ${owner}`}</h2>
                <p className="hp-meta">
                  {stamp(at)} · {groupLabel(people, goalie)}
                </p>
              </div>
              <strong>{minutes} min</strong>
            </div>
            <p>{names}</p>
            <p className="hp-meta">
              {used} min of drills · {minutes - used} min for warm-up and resets
            </p>
            <SessionDrills session={session} open={open} />
            <div className="hp-actions">
              <Button
                variant="primary"
                disabled={busy}
                onClick={() =>
                  start({
                    shareId: id,
                    drills,
                    people,
                    goalie,
                    participants: participants.map((p) => p.id),
                  })
                }
              >
                <Play size={16} aria-hidden />{" "}
                {editor.staff ? "Run practice" : "Start session"}
              </Button>
              <Button
                disabled={busy}
                onClick={() => (replace ? ask(id) : copy(id))}
              >
                Copy to plan
              </Button>
              {mine && (
                <Button
                  variant="quiet"
                  disabled={busy}
                  onClick={() => send({ op: "unshare", id })}
                >
                  Stop sharing
                </Button>
              )}
            </div>
            {selected === id && (
              <ConfirmDialog
                title="Replace your plan?"
                confirm="Copy to plan"
                busy={busy}
                onClose={() => ask(undefined)}
                onConfirm={() => {
                  ask(undefined);
                  copy(id);
                }}
              >
                <p>
                  {names} · {minutes} min
                </p>
              </ConfirmDialog>
            )}
          </section>
        );
      })}
    </div>
  );
}
