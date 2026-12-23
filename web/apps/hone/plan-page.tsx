import {
  ArrowUpDown,
  History,
  Play,
  Plus,
  Route,
  Share2,
  SlidersHorizontal,
  TrafficCone,
  Users,
  X,
} from "lucide-react";
import { type CSSProperties, useState } from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Climb,
  IconButton,
  Poster,
} from "../../../packages/ui/src";
import {
  BUILD_PLAN,
  SHARE_PLAN,
  SHARED_PLANS,
  START_SESSION,
} from "../../../src/copy";
import { activity, drills as known } from "../../../src/training/practice";
import { fitsSession } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { DrillStill } from "./film";
import css from "./library.css?url";
import { DimRink, PlanBar, useSide } from "./library-side";
import { AddDrill, Cut } from "./library-strip";
import planCss from "./plan.css?url";
import { OrderTask } from "./plan-order";
import { SetupSide, SetupTask } from "./plan-setup";
import { mayShare, ownShare, ShareTask } from "./plan-share";
import {
  canSave,
  type Draft,
  type DrillChoice,
  duration,
  type Editor,
  issue,
  longRoute,
  type PlanActions,
  preview,
  type Skate,
  validTime,
} from "./practice/session";
import { ToWatch } from "./watch";
import { iceOffer, iceSession } from "./watch-plan";

/** Drills that still fit the time: what the team works on first, then what the
 * person saved, then the rest. */
export function fitting(plan: Draft, state: Editor["state"]): DrillChoice[] {
  const { setup, drills: ids } = plan;
  if (!validTime(setup.minutes)) return [];
  const room = setup.minutes - duration(ids);
  return [
    ...new Set([...state.priorities, ...state.favorites, ...known.keys()]),
  ]
    .filter(
      (i) =>
        !ids.includes(i) &&
        fitsSession(i, setup) &&
        (known[i]?.minutes ?? Infinity) <= room - 4,
    )
    .map((i) => ({ i, x: activity(i, setup.people, setup.goalie) }));
}

/** The plan: every drill as deep as it is long, and the time that is left. */
export function PlanPage({
  name,
  actions,
  editor,
  dirty,
  change,
  update,
  save,
  reset,
  build,
  start,
  library,
  shared,
  log,
  back,
}: {
  name: string;
  actions: PlanActions;
  editor: Editor;
  dirty: boolean;
  /** On the page only, until it is saved. */
  change: (draft: Draft) => void;
  /** Saved at once where nothing else is unsaved. */
  update: (draft: Draft) => void;
  save: () => void;
  reset: () => void;
  build: () => Promise<boolean>;
  start: (skate: Skate) => void;
  library: () => void;
  shared: () => void;
  log: () => void;
  back: () => void;
}) {
  const { plan, busy } = actions;
  const { setup, drills: ids, participants } = plan;
  const { staff } = editor;
  const empty = !ids.length;
  useTop(empty ? "steel" : "accent");
  const wide = useSide();
  const used = duration(ids);
  const timed = validTime(setup.minutes);
  // What is left once warm-up and resets have their four minutes.
  const free = setup.minutes - used - 4;
  const tight = timed && !empty && free < 0;
  const valid = canSave(plan);
  const choices = empty ? [] : fitting(plan, editor.state);
  // Never put an order on a plan that has changed under it.
  const snapshot = JSON.stringify([editor.state.revision, plan]);
  const [task, open] = useState<{
    at: "setup" | "order" | "share";
    of: string;
  }>();
  const showing =
    task?.at === "order" && task.of !== snapshot ? undefined : task?.at;
  const ask = (at: "setup" | "order" | "share") => open({ at, of: snapshot });
  const close = () => open(undefined);
  // Its share is remembered, so that a change of name does not lose it.
  const [known, know] = useState<string>();
  const own = ownShare(plan, editor, known)?.id;
  if (own && own !== known) know(own);
  const setupOf = { draft: plan, editor, change, build };
  const picks = choices.length > 0 && (
    <Picks choices={choices} actions={actions} />
  );
  const links = (
    <Actions>
      <Action sign={<Route />} disabled={busy} onClick={library}>
        Drill library
      </Action>
      <Action sign={<Users />} disabled={busy} onClick={shared}>
        {SHARED_PLANS}
      </Action>
      {!staff && (
        <Action sign={<History />} disabled={busy} onClick={log}>
          Training log
        </Action>
      )}
    </Actions>
  );
  const changed = dirty && (
    <>
      <Button
        variant="primary"
        size="big"
        disabled={busy || !valid}
        onClick={save}
      >
        Save changes
      </Button>
      <Button size="big" disabled={busy} onClick={reset}>
        Discard changes
      </Button>
    </>
  );
  return (
    <article className="hone-library hone-plan">
      <Styles href={css} />
      <Styles href={planCss} />
      <PageBack onBack={back} disabled={busy} />
      {wide && (
        <Touches of="setup" title="Time and people">
          <div className="hone-library__side hone-plan__side">
            <h2>Time and people</h2>
            <SetupSide {...setupOf} />
            {picks}
          </div>
        </Touches>
      )}
      <Band
        paint={empty ? "steel" : "accent"}
        className="hone-library__top"
        sign={<TrafficCone />}
        name={name}
        action={
          timed && !empty && free ? (
            <Climb as="span">
              <b className="hone-library__min">
                {Math.abs(free)} min {free < 0 ? "over" : "free"}
              </b>
            </Climb>
          ) : undefined
        }
      >
        {empty ? (
          <>
            <DimRink />
            <Poster as="h1" lines={["No drills yet"]} cap={0.24} />
            {(!wide || dirty) && (
              <div className="hone-plan__begin">
                {!wide && (
                  <Button
                    variant={dirty ? undefined : "primary"}
                    size="big"
                    disabled={busy}
                    onClick={() => ask("setup")}
                  >
                    {BUILD_PLAN}
                  </Button>
                )}
                {changed}
              </div>
            )}
          </>
        ) : (
          <>
            <Poster
              as="h1"
              lines={[
                timed ? `${used} of ${setup.minutes} min` : `${used} min`,
              ]}
              cap={0.2}
            />
            {timed && <PlanBar plan={plan} />}
            {tight && (
              <div className="hone-plan__tight" role="status">
                <b>Leave 4 min for warm-up and resets.</b>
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
            )}
            <ol
              className="hone-library__down hone-plan__down"
              aria-label="Session plan"
            >
              {ids.map((i, at) => (
                <Slice
                  key={i}
                  i={i}
                  at={at}
                  plan={plan}
                  actions={actions}
                  update={update}
                />
              ))}
              {choices.length > 0 && (
                <li
                  className="hone-library__deep hone-plan__free"
                  style={{ "--m": free, "--at": ids.length } as CSSProperties}
                >
                  <button
                    type="button"
                    aria-label="Add a drill"
                    disabled={busy}
                    onClick={library}
                  />
                  <span className="hone-plan__foot" aria-hidden>
                    <Plus />
                    <b>Add a drill</b>
                    <em>
                      {free} <small>min</small>
                    </em>
                  </span>
                </li>
              )}
            </ol>
            {timed && !tight && (
              <p className="hone-library__rest">
                Keep 4 min for warm-up, water and resets
              </p>
            )}
            {longRoute(ids, setup) && (
              <p className="hone-library__rest">
                Skate long routes one at a time. Switch roles after each set.
              </p>
            )}
            <div className="hone-library__foot" data-two={dirty || undefined}>
              {changed || (
                <Button
                  variant="primary"
                  size="big"
                  disabled={busy || !valid}
                  onClick={() => start({ ...setup, drills: ids, participants })}
                >
                  <Play aria-hidden />
                  {START_SESSION}
                </Button>
              )}
            </div>
            <Actions>
              {!wide && (
                <Action
                  sign={<SlidersHorizontal />}
                  disabled={busy}
                  onClick={() => ask("setup")}
                >
                  Time and people
                </Action>
              )}
              {ids.length > 1 && (
                <Action
                  sign={<ArrowUpDown />}
                  disabled={busy}
                  onClick={() => ask("order")}
                >
                  Reorder
                </Action>
              )}
              {mayShare(plan, editor) && (
                <Action
                  sign={<Share2 />}
                  disabled={busy}
                  onClick={() => ask("share")}
                >
                  {SHARE_PLAN}
                </Action>
              )}
            </Actions>
          </>
        )}
        {links}
        {!empty && (
          <ToWatch
            disabled={dirty || !valid}
            create={(self) =>
              iceOffer(
                iceSession("OnIce session", ids, setup.people, setup.goalie),
                self,
              )
            }
          />
        )}
      </Band>
      {!wide && picks && <div className="hone-library__list">{picks}</div>}
      {showing === "setup" && !wide && (
        <SetupTask {...setupOf} onClose={close} />
      )}
      {showing === "order" && (
        <OrderTask plan={plan} busy={busy} update={update} onClose={close} />
      )}
      {showing === "share" && (
        <ShareTask
          title={SHARE_PLAN}
          plan={plan}
          editor={editor}
          known={known}
          dirty={dirty}
          change={change}
          save={save}
          onClose={close}
        />
      )}
    </article>
  );
}

function Slice({
  i,
  at,
  plan,
  actions,
  update,
}: {
  i: number;
  at: number;
  plan: Draft;
  actions: PlanActions;
  update: (draft: Draft) => void;
}) {
  const x = preview(i, plan.setup);
  const problem = issue(i, plan.setup);
  const goalieOnly =
    x?.selectedGoalie && x.selectedCount > 1 && !x.roles.length;
  return (
    <li
      className="hone-library__deep"
      style={{ "--m": x?.minutes ?? 4, "--at": at } as CSSProperties}
    >
      {x && <DrillStill drill={x} />}
      {x && (
        <button
          type="button"
          aria-label={`${x.title}, ${x.minutes} min`}
          onClick={() => actions.open({ i, x })}
        />
      )}
      <span
        className="hone-plan__foot"
        data-problem={problem ? true : undefined}
      >
        <b aria-hidden={x ? true : undefined}>
          {x?.title ?? "Drill unavailable"}
        </b>
        {(problem || goalieOnly) && <small>{problem || "Goalie only"}</small>}
        {x && (
          <em aria-hidden>
            {x.minutes} <small>min</small>
          </em>
        )}
        <IconButton
          label={`Remove from plan · ${x?.title ?? "Unavailable drill"}`}
          variant="quiet"
          disabled={actions.busy}
          onClick={() =>
            update({ ...plan, drills: plan.drills.filter((id) => id !== i) })
          }
        >
          <X aria-hidden />
        </IconButton>
      </span>
    </li>
  );
}

function Picks({
  choices,
  actions,
}: {
  choices: DrillChoice[];
  actions: PlanActions;
}) {
  const [all, expand] = useState(false);
  const { open, toggle, busy } = actions;
  return (
    <section className="hone-plan__picks">
      <h2>Fits the time left</h2>
      <ul>
        {choices.slice(0, all ? choices.length : 4).map((choice) => (
          <li key={choice.i}>
            <button
              type="button"
              className="hone-plan__pick"
              onClick={() => open(choice)}
            >
              <Cut drill={choice.x} />
              <span className="hone-library__name">
                <b>{choice.x.title}</b>
                <small>{choice.x.minutes} min</small>
              </span>
            </button>
            <AddDrill
              name={choice.x.title}
              on={false}
              going={false}
              disabled={busy}
              press={() => toggle(choice)}
            />
          </li>
        ))}
      </ul>
      {choices.length > 4 && (
        <Button aria-expanded={all} onClick={() => expand(!all)}>
          {all ? "Show fewer" : `Show all ${choices.length} that fit`}
        </Button>
      )}
    </section>
  );
}
