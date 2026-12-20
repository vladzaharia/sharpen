import { ArrowUpDown, Play } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  ListRow,
  Meter,
  Modal,
  RowList,
  SortableList,
} from "../../../../packages/ui/src";
import type { IcePlan } from "../../../../src/team/coaching/practice-api";
import {
  activity,
  drills,
  groupLabel,
} from "../../../../src/training/practice";
import { fitsSession } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { DrillStats } from "../lesson";
import { DrillPreview } from "../lesson/preview";
import { ToWatch } from "../watch";
import { iceOffer, iceSession } from "../watch-plan";
import { Choices } from "./library";
import styles from "./planner.css?url";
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
  type OpenDrill,
  type PlanActions,
  preview,
  type Skate,
  samePlan,
  validTime,
} from "./session";
import { SessionSetup } from "./setup";

export function PlannerStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-planner" />
  ) : null;
}

export function SessionDrills({
  session,
  open,
  edit,
}: {
  session: Pick<IcePlan, "people" | "goalie" | "drills"> & {
    counts?: number[];
  };
  open: OpenDrill;
  edit?: { plan: Draft; busy: boolean; update: (next: Draft) => void };
}) {
  return (
    <RowList
      className="hp-sequence"
      label={edit ? "Session plan" : "Drills"}
      ordered
      cells={{ lead: true, last: !!edit }}
    >
      {session.drills.map((i, stage) => {
        const people = session.counts?.[stage] ?? session.people;
        const x = preview(i, { people, goalie: session.goalie });
        const problem = edit && issue(i, edit.plan.setup);
        return (
          <ListRow
            key={`${i}-${people}`}
            className={edit && x && !problem ? "hp-rated" : undefined}
            lead={x && !problem && <DrillPreview x={x} className="hp-map" />}
            name={x?.title ?? "Drill unavailable"}
            open={
              x ? (
                <button type="button" onClick={() => open({ i, x })} />
              ) : undefined
            }
            meta={
              x && (
                <>
                  <span className="hp-drill-meta">
                    <strong>{x.minutes} min</strong> ·{" "}
                    {problem ? (
                      <span className="hp-warning">{problem}</span>
                    ) : session.counts ? (
                      `${groupLabel(people, session.goalie)} · ${x.gear}`
                    ) : (
                      x.gear
                    )}
                    {!problem &&
                      x.selectedGoalie &&
                      x.selectedCount > 1 &&
                      !x.roles.length &&
                      " · Goalie only"}
                  </span>
                  {edit && !problem && <DrillStats i={i} x={x} />}
                </>
              )
            }
            menu={
              edit && (
                <Button
                  variant="quiet"
                  disabled={edit.busy}
                  aria-label={`Remove from plan · ${x?.title ?? "Unavailable drill"}`}
                  onClick={() =>
                    edit.update({
                      ...edit.plan,
                      drills: session.drills.filter((id) => id !== i),
                    })
                  }
                >
                  Remove
                </Button>
              )
            }
          />
        );
      })}
    </RowList>
  );
}

function Order({
  plan,
  busy,
  update,
}: {
  plan: Draft;
  busy: boolean;
  update: (next: Draft) => void;
}) {
  const [order, set] = useState<Draft>();
  if (plan.drills.length < 2) return null;
  return (
    <>
      <Button
        variant="quiet"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => set(plan)}
      >
        <ArrowUpDown size={16} aria-hidden /> Reorder
      </Button>
      {order && (
        <ConfirmDialog
          title="Drill order"
          confirm="Apply order"
          busy={busy}
          disabled={samePlan(order, plan)}
          onClose={() => set(undefined)}
          onConfirm={() => {
            set(undefined);
            update(order);
          }}
        >
          <SortableList
            label="Drill order"
            disabled={busy}
            items={order.drills.map((i) => {
              const x = preview(i, order.setup);
              return {
                i,
                id: String(i),
                label: x
                  ? `${x.title} · ${x.minutes} min`
                  : "Drill unavailable",
              };
            })}
            onChange={(items) =>
              set({ ...order, drills: items.map((item) => item.i) })
            }
          />
        </ConfirmDialog>
      )}
    </>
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
  const [confirm, ask] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const { state, staff, busy, send } = editor;
  if (!state.self || (plan.setup.people === 1 && !staff)) return null;
  const recipients = audience(plan, state, staff);
  const existing = state.shared.find(
    (s) => s.mine && samePlan(plan, draftOf(s)),
  );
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
  return (
    <>
      <Button
        disabled={busy || !enabled}
        onClick={() => ask(true)}
        aria-haspopup="dialog"
      >
        Share session
      </Button>
      {!recipients.length && (
        <p className="hp-meta">
          {plan.participants.length !== plan.setup.people
            ? "Name every player to share."
            : !staff
              ? "Include yourself to share."
              : "Choose a teammate to share with."}
        </p>
      )}
      {confirm && enabled && (
        <Modal
          title="Share this session?"
          initialFocus={cancel}
          busy={busy}
          onClose={() => ask(false)}
          footer={
            <>
              <Button ref={cancel} disabled={busy} onClick={() => ask(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  ask(false);
                  void send({ op: "share" });
                }}
              >
                Share session
              </Button>
            </>
          }
        >
          <strong>
            {groupLabel(plan.setup.people, plan.setup.goalie)} ·{" "}
            {plan.setup.minutes} min
          </strong>
          <p>
            {recipients.map(label).join(", ")} will see the players, drills and
            timing.{!staff && " Your training log stays private."}
          </p>
        </Modal>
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
  const fits = [
    ...new Set([...state.priorities, ...state.favorites, ...drills.keys()]),
  ].filter(
    (i) =>
      validTime(setup.minutes) &&
      !ids.includes(i) &&
      fitsSession(i, setup) &&
      (drills[i]?.minutes ?? Infinity) <= room - 4,
  );
  const [all, expand] = useState(false);
  const choices = fits
    .slice(0, all ? fits.length : 4)
    .map((i) => ({ i, x: activity(i, setup.people, setup.goalie) }));
  // Never apply an open action to a replacement plan or a renamed audience.
  const snapshot = JSON.stringify([
    state.revision,
    plan,
    audience(plan, state, editor.staff),
  ]);
  return (
    <div className="hp-columns hp-planner">
      <PlannerStyles />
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
        {!!ids.length && (
          <div className="hp-actions hp-launch">
            <Button
              variant="primary"
              disabled={busy || dirty || !valid}
              onClick={() => start({ ...setup, drills: ids, participants })}
            >
              <Play size={16} aria-hidden />
              {editor.staff ? "Run practice" : "Start session"}
            </Button>
            <Share key={snapshot} plan={plan} editor={editor} dirty={dirty} />
            <ToWatch
              disabled={dirty || !valid}
              create={(self) =>
                iceOffer(
                  iceSession("OnIce session", ids, setup.people, setup.goalie),
                  self,
                )
              }
            />
          </div>
        )}
      </div>
      <div className="hp-stack hp-drill-list">
        {!!ids.length && (
          <section className="hp-stack hp-order">
            <div className="hp-line">
              <h2>Session plan</h2>
              <Order key={snapshot} plan={plan} busy={busy} update={update} />
            </div>
            {validTime(setup.minutes) && (
              <div className="hp-stack hp-time" aria-live="polite">
                <Meter
                  label={plural(ids.length, "drill")}
                  value={used}
                  max={setup.minutes}
                  valueText={`${used} of ${setup.minutes} min`}
                  tone={room < 4 ? "warning" : undefined}
                />
                {room < 4 ? (
                  <div className="hp-line">
                    <span className="hp-warning">
                      Leave 4 min for warm-up and resets.
                    </span>
                    {used + 4 <= 120 && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          change({
                            ...plan,
                            setup: { ...setup, minutes: used + 4 },
                          })
                        }
                      >
                        Use {used + 4} min
                      </Button>
                    )}
                  </div>
                ) : (
                  <span className="hp-meta">
                    {room} min for warm-up, water and resets
                  </span>
                )}
              </div>
            )}
            <SessionDrills
              session={{ ...setup, drills: ids }}
              open={actions.open}
              edit={{ plan, busy, update }}
            />
            {longRoute(ids, setup) && (
              <p className="hp-meta">
                Skate long routes one at a time. Switch roles after each set.
              </p>
            )}
          </section>
        )}
        <section className={ids.length ? "hp-rule" : "hp-stack"}>
          <div className="hp-line">
            {choices.length > 0 && <h2>Add a drill</h2>}
            <Button variant="quiet" onClick={library}>
              Drill library
            </Button>
          </div>
          {choices.length > 0 && (
            <Choices label="Add a drill" choices={choices} actions={actions} />
          )}
          {fits.length > 4 && (
            <Button
              variant="quiet"
              onClick={() => expand(!all)}
              aria-expanded={all}
            >
              {all ? "Show fewer" : `Show all ${fits.length} that fit`}
            </Button>
          )}
        </section>
      </div>
      <div className="hp-actions hp-links">
        <Button variant="quiet" onClick={shared}>
          Shared practice
        </Button>
        {!editor.staff && (
          <Button variant="quiet" onClick={log}>
            Training log
          </Button>
        )}
      </div>
    </div>
  );
}
