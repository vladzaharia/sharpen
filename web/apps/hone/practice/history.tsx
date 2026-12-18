import { Play } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import type {
  PracticeLog,
  SharedSkate,
} from "../../../../src/team/coaching/practice-api";
import { groupLabel, previewDrill } from "../../../../src/training/practice";
import { plural, stamp } from "../../../team/format";
import { type Editor, label, type OpenDrill, type Skate } from "./session";

function Drills({
  session,
  open,
}: {
  session: PracticeLog | SharedSkate;
  open: OpenDrill;
}) {
  return (
    <RowList label="Drills" ordered>
      {session.drills.map((i) => {
        const x = previewDrill(i, {
          count: session.people,
          net: session.goalie,
        });
        return (
          x && (
            <ListRow
              key={i}
              name={x.title}
              meta={`${x.minutes} min · ${x.gear}`}
              open={<button type="button" onClick={() => open({ i, x })} />}
            />
          )
        );
      })}
    </RowList>
  );
}

type HistoryProps = { editor: Editor; open: OpenDrill; viewPlan: () => void };

export function Log({ editor, open, viewPlan }: HistoryProps) {
  const { state, busy, send } = editor;
  const [remove, ask] = useState<PracticeLog>();
  if (!state.log.length)
    return (
      <Empty action={<Button onClick={viewPlan}>View plan</Button>}>
        No sessions logged.
      </Empty>
    );
  return (
    <>
      <div className="hp-history">
        {state.log.map((session) => (
          <details key={session.id}>
            <summary>
              {stamp(session.at)} · {session.minutes} min
              <span className="hp-meta">
                {plural(session.drills.length, "drill")} ·{" "}
                {groupLabel(session.people, session.goalie)}
              </span>
            </summary>
            <Drills session={session} open={open} />
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() => ask(session)}
            >
              Remove from log
            </Button>
          </details>
        ))}
      </div>
      {remove && (
        <ConfirmDialog
          title="Remove this session from your log?"
          confirm="Remove"
          tone="danger"
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            void send({ op: "forget", id: remove.id });
          }}
        >
          <p>
            {stamp(remove.at)} · {plural(remove.drills.length, "drill")}
          </p>
        </ConfirmDialog>
      )}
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
    <div className="hp-history">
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
        return (
          <section className="hp-stack" key={id}>
            <h2>{mine ? "Shared by you" : `Shared by ${owner}`}</h2>
            <p className="hp-meta">
              {stamp(at)} · {minutes} min · {plural(drills.length, "drill")}
            </p>
            <p>{names}</p>
            <Drills session={session} open={open} />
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
                <Play size={16} aria-hidden />
                Start session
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
