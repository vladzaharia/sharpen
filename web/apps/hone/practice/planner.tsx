import { Play } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import {
  activity,
  drills,
  groupLabel,
} from "../../../../src/training/practice";
import { fitsSession } from "../../../../src/training/summary";
import { DrillStats } from "../lesson";
import { Choices } from "./library";
import {
  audience,
  canSave,
  type Draft,
  draftOf,
  duration,
  type Editor,
  issue,
  label,
  longRoute,
  type PlanActions,
  preview,
  type Skate,
  samePlan,
} from "./session";
import { SessionSetup } from "./setup";

function Sequence({
  actions,
  update,
}: {
  actions: PlanActions;
  update: (next: Draft) => void;
}) {
  const { plan, open, busy, toggle } = actions;
  const { drills: ids, setup } = plan;
  function earlier(index: number) {
    const reordered = ids.slice();
    reordered.splice(
      index - 1,
      2,
      ...ids.slice(index - 1, index + 1).reverse(),
    );
    update({ ...plan, drills: reordered });
  }
  return (
    <RowList label="Session plan" ordered cells={{ action: true, last: true }}>
      {ids.map((i, index) => {
        const x = preview(i, setup);
        const problem = issue(i, setup);
        return (
          <ListRow
            key={i}
            name={x?.title ?? "Drill unavailable"}
            open={
              x ? (
                <button type="button" onClick={() => open({ i, x })} />
              ) : undefined
            }
            meta={
              problem ? (
                <span className="hp-warning">{problem}</span>
              ) : (
                x && (
                  <>
                    {x.minutes} min · {x.gear}
                    <DrillStats i={i} x={x} />
                  </>
                )
              )
            }
            action={
              index > 0 && (
                <Button
                  variant="quiet"
                  disabled={busy}
                  aria-label={`Move earlier · ${x?.title}`}
                  onClick={() => earlier(index)}
                >
                  Earlier
                </Button>
              )
            }
            menu={
              <Button
                variant="quiet"
                disabled={busy}
                aria-label={`Remove from plan · ${x?.title ?? "Unavailable drill"}`}
                onClick={() =>
                  x
                    ? toggle({ i, x })
                    : update({ ...plan, drills: ids.filter((id) => id !== i) })
                }
              >
                Remove
              </Button>
            }
          />
        );
      })}
    </RowList>
  );
}

function Share({
  plan,
  editor,
  dirty,
}: {
  plan: Draft;
  editor: Editor;
  dirty: boolean;
}) {
  const [confirm, ask] = useState<Draft>();
  const { state, staff, busy, send } = editor;
  const recipients = audience(plan, state, staff);
  const existing = state.shared.find(
    (s) => s.mine && samePlan(plan, draftOf(s)),
  );
  if (!state.self || (plan.setup.people === 1 && !staff)) return null;
  if (existing)
    return (
      <Button
        disabled={busy}
        onClick={() => send({ op: "unshare", id: existing.id })}
      >
        Stop sharing
      </Button>
    );
  const enabled = !dirty && canSave(plan) && !!recipients.length;
  const complete = plan.participants.length === plan.setup.people;
  return (
    <>
      {!recipients.length && (
        <p className="hp-meta">
          {!complete
            ? "Name every player to share."
            : !staff
              ? "Include yourself to share."
              : "Choose a teammate to share with."}
        </p>
      )}
      <Button
        disabled={busy || !enabled}
        onClick={() => ask(plan)}
        aria-haspopup="dialog"
      >
        Share session
      </Button>
      {confirm && enabled && samePlan(confirm, plan) && (
        <ConfirmDialog
          title="Share this session?"
          confirm="Share session"
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            void send({ op: "share" });
          }}
        >
          <p>
            {recipients.map(label).join(", ")} will see the players, drills and
            timing. Your training log stays private.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

export function Planner({
  actions,
  editor,
  dirty,
  change,
  save,
  build,
  reset,
  update,
  start,
  library,
  shared,
  log,
}: {
  actions: PlanActions;
  editor: Editor;
  dirty: boolean;
  change: (draft: Draft) => void;
  save: () => void;
  build: () => void;
  reset: () => void;
  update: (draft: Draft) => void;
  start: (skate: Skate) => void;
  library: () => void;
  shared: () => void;
  log: () => void;
}) {
  const { plan, busy } = actions;
  const { state } = editor;
  const { setup, drills: ids, participants } = plan;
  const used = duration(ids);
  const room = setup.minutes - used;
  const valid = canSave(plan);
  const suggestions = [
    ...new Set([...state.priorities, ...state.favorites, ...drills.keys()]),
  ]
    .filter(
      (i) =>
        !ids.includes(i) &&
        fitsSession(i, setup) &&
        (drills[i]?.minutes ?? Infinity) <= room - 4,
    )
    .slice(0, 4)
    .map((i) => ({ i, x: activity(i, setup.people, setup.goalie) }));
  return (
    <div className="hp-columns">
      <div className="hp-stack">
        <SessionSetup
          draft={plan}
          state={state}
          busy={busy}
          dirty={dirty}
          change={change}
          save={save}
          reset={reset}
          build={build}
        />
        <div className="hp-actions">
          <Button variant="quiet" onClick={library}>
            Drill library
          </Button>
          <Button variant="quiet" onClick={shared}>
            Shared practice
          </Button>
          <Button variant="quiet" onClick={log}>
            Training log
          </Button>
        </div>
      </div>
      <div className="hp-stack">
        <section className="hp-stack">
          <div className="hp-line">
            <h2>{ids.length ? `${used} min of drills` : "Session plan"}</h2>
            <span className="hp-meta">
              {groupLabel(setup.people, setup.goalie)}
            </span>
          </div>
          {ids.length ? (
            <>
              <Sequence actions={actions} update={update} />
              <p className={valid ? "hp-meta" : "hp-warning"}>
                {room < 4
                  ? "Leave 4 min for warm-up and resets."
                  : !valid
                    ? "Adjust the setup or remove unmatched drills."
                    : `${room} min for warm-up, water and resets`}
              </p>
              {longRoute(ids, setup) && (
                <p>
                  Skate long routes one at a time. Switch roles after each set.
                </p>
              )}
              <Button
                variant="primary"
                disabled={busy || dirty || !valid}
                onClick={() => start({ ...setup, drills: ids, participants })}
              >
                <Play size={16} aria-hidden />
                Start session
              </Button>
              <Share plan={plan} editor={editor} dirty={dirty} />
            </>
          ) : (
            <Empty>No drills selected.</Empty>
          )}
        </section>
        {suggestions.length > 0 && (
          <section className="hp-rule">
            <h2>Add a drill</h2>
            <Choices
              label="Add a drill"
              choices={suggestions}
              actions={actions}
            />
          </section>
        )}
      </div>
    </div>
  );
}
