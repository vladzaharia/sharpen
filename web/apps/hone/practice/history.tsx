import { Play } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Empty } from "../../../../packages/ui/src";
import { groupLabel } from "../../../../src/training/practice";
import { stamp } from "../../../team/format";
import { PlannerStyles, SessionDrills } from "./planner";
import {
  duration,
  type Editor,
  label,
  type OpenDrill,
  type Skate,
} from "./session";

type HistoryProps = { editor: Editor; open: OpenDrill; viewPlan: () => void };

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
                  {stamp(at, Date.now() / 1000)} · {groupLabel(people, goalie)}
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
