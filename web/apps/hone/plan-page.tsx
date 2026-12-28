import {
  History,
  ListChecks,
  Play,
  Plus,
  Route,
  Share2,
  SlidersHorizontal,
  Users,
  Volume2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Climb,
  Poster,
} from "../../../packages/ui/src";
import {
  BUILD_PLAN,
  DRILLS,
  SHARE_PLAN,
  SHARED_PLANS,
  START_SESSION,
  STEPS,
} from "../../../src/copy";
import { activity, drills as known } from "../../../src/training/practice";
import { fitsSession } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { Task, Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { WhyLine } from "./drill-why";
import { Bare } from "./empty/art";
import css from "./library.css?url";
import { PlanBar, useSide } from "./library-side";
import { AddDrill, Cut } from "./library-strip";
import { PlusMark } from "./mark";
import planCss from "./plan.css?url";
import { PlanNoteField, usePlanNote } from "./plan-note";
import { PlanRows } from "./plan-rows";
import { SetupSide, SetupTask } from "./plan-setup";
import { mayShare, ShareTask } from "./plan-share";
import { StepsTask } from "./plan-steps";
import {
  canSave,
  type Draft,
  type DrillChoice,
  duration,
  type Editor,
  issue,
  longRoute,
  type PlanActions,
  planned,
  preview,
  type Skate,
  validTime,
  WARM_UP,
} from "./practice/session";
import { KeptOptions, SOUND_AND_VIBRATION } from "./runner-options";
import { ToWatch } from "./watch";
import { iceOffer, iceSession } from "./watch-plan";

/** Drills that still fit the time: what the team works on first, then what the
 * person saved, then the rest. */
export function fitting(plan: Draft, state: Editor["state"]): DrillChoice[] {
  const { setup, drills: ids } = plan;
  if (!validTime(setup.minutes)) return [];
  const room = setup.minutes - duration(ids) - WARM_UP;
  return [
    ...new Set([...state.priorities, ...state.favorites, ...known.keys()]),
  ]
    .filter(
      (i) =>
        !ids.includes(i) &&
        fitsSession(i, setup) &&
        (known[i]?.minutes ?? Infinity) <= room,
    )
    .map((i) => ({ i, x: activity(i, setup.people, setup.goalie) }));
}

/** The plan: a row for every drill, and the time that is left. */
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
  steps,
}: {
  name: string;
  actions: PlanActions;
  editor: Editor;
  dirty: boolean;
  /** On the page only, until it is saved. */
  change: (draft: Draft) => void;
  /** Saved at once where nothing else is unsaved. */
  update: (draft: Draft) => void;
  /** What stands on the page, or the plan given. */
  save: (plan?: Draft) => Promise<boolean>;
  reset: () => void;
  build: () => Promise<boolean>;
  start: (skate: Skate) => void;
  library: () => void;
  shared: () => void;
  log: () => void;
  back: () => void;
  steps?: boolean;
}) {
  const { plan, busy } = actions;
  const { setup, drills: ids, participants } = plan;
  const { staff } = editor;
  const empty = !ids.length;
  useTop(empty ? "steel" : "accent");
  const wide = useSide();
  const used = planned(ids);
  const timed = validTime(setup.minutes);
  const free = setup.minutes - used;
  const tight = timed && !empty && free < 0;
  const valid = canSave(plan);
  const choices = empty ? [] : fitting(plan, editor.state);
  const note = usePlanNote(editor);
  // A note hangs on the saved plan.
  const noted = editor.state.plan && (!empty || note.note) && (
    <div className="hone-plan__note">
      <PlanNoteField of={note} />
      {note.dirty && (
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => void note.save()}
        >
          Save note
        </Button>
      )}
    </div>
  );
  const [task, open] = useState<"setup" | "share" | "sound" | "steps">();
  const showing = task;
  const ask = (at: NonNullable<typeof task>) => open(at);
  const close = () => open(undefined);
  const setupOf = { draft: plan, editor, change, build };
  const picks = choices.length > 0 && (
    <Picks choices={choices} actions={actions} />
  );
  const links = (
    <>
      <Action sign={<Route />} disabled={busy} onClick={library}>
        {DRILLS}
      </Action>
      {steps && (
        <Action
          sign={<PlusMark label="Hone+" />}
          disabled={busy}
          onClick={() => ask("steps")}
        >
          {STEPS}
        </Action>
      )}
      <Action sign={<Users />} disabled={busy} onClick={shared}>
        {SHARED_PLANS}
      </Action>
      {!staff && (
        <Action sign={<History />} disabled={busy} onClick={log}>
          Training log
        </Action>
      )}
    </>
  );
  const changed = dirty && (
    <>
      <Button
        variant="primary"
        size="big"
        disabled={busy || !valid}
        onClick={() => void save()}
      >
        Save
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
        sign={<ListChecks />}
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
            <Bare of="plan" />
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
                <b>Leave {WARM_UP} min for warm-up and resets</b>
                {used <= 120 && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      change({
                        ...plan,
                        setup: { ...setup, minutes: used },
                      })
                    }
                  >
                    Use {used} min
                  </Button>
                )}
              </div>
            )}
            <div className="hone-plan__rows">
              <p className="hone-plan__warm">
                <i aria-hidden />
                <b>Warm-up and resets</b>
                <em>
                  {WARM_UP} <small>min</small>
                </em>
              </p>
              <PlanRows
                label="Session plan"
                busy={busy}
                items={ids.map((i) => ({
                  id: String(i),
                  i,
                  label: preview(i, setup)?.title ?? "Drill unavailable",
                }))}
                order={(next) =>
                  update({ ...plan, drills: next.map((item) => item.i) })
                }
                remove={({ i }) =>
                  update({ ...plan, drills: ids.filter((id) => id !== i) })
                }
              >
                {({ i }, _, menu) => (
                  <PlannedDrill
                    i={i}
                    plan={plan}
                    actions={actions}
                    menu={menu}
                  />
                )}
              </PlanRows>
              {choices.length > 0 && (
                <button
                  type="button"
                  className="hone-plan__free"
                  data-add
                  aria-label="Add a drill"
                  disabled={busy}
                  onClick={library}
                >
                  <Plus aria-hidden />
                  <b>Add a drill</b>
                  <em>
                    {free} <small>min</small>
                  </em>
                </button>
              )}
            </div>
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
          </>
        )}
        <div className="hone-plan__tools">
          <Actions>
            {!empty && (
              <>
                {!wide && (
                  <Action
                    sign={<SlidersHorizontal />}
                    disabled={busy}
                    onClick={() => ask("setup")}
                  >
                    Time and people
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
                <Action sign={<Volume2 />} onClick={() => ask("sound")}>
                  {SOUND_AND_VIBRATION}
                </Action>
              </>
            )}
            {links}
          </Actions>
        </div>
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
      {((!wide && picks) || noted) && (
        <div className="hone-library__list hone-plan__after">
          {!wide && picks}
          {noted}
        </div>
      )}
      {showing === "setup" && !wide && (
        <SetupTask {...setupOf} onClose={close} />
      )}
      {showing === "share" && (
        <ShareTask
          title={SHARE_PLAN}
          plan={plan}
          editor={editor}
          dirty={dirty}
          change={change}
          save={save}
          onClose={close}
        />
      )}
      {showing === "steps" && <StepsTask actions={actions} onClose={close} />}
      {showing === "sound" && (
        <Task
          title={SOUND_AND_VIBRATION}
          sign={<Volume2 />}
          paint="steel"
          onClose={close}
        >
          <KeptOptions />
        </Task>
      )}
    </article>
  );
}

export function PlannedDrill({
  i,
  plan,
  actions,
  menu,
}: {
  i: number;
  plan: Draft;
  actions: PlanActions;
  menu: ReactNode;
}) {
  const about = useId();
  const x = preview(i, plan.setup);
  const problem = issue(i, plan.setup);
  const goalieOnly =
    x?.selectedGoalie && x.selectedCount > 1 && !x.roles.length;
  const words = (
    <span className="hone-library__name">
      <b>{x?.title ?? "Drill unavailable"}</b>
      <span id={about}>
        {(problem || goalieOnly) && (
          <small data-problem={problem ? true : undefined}>
            {problem || "Goalie only"}
          </small>
        )}
        <WhyLine i={i} />
      </span>
    </span>
  );
  return (
    <div className="hone-plan__row">
      {x ? (
        <button
          type="button"
          className="hone-library__row"
          aria-label={`${x.title}, ${x.minutes} min`}
          aria-describedby={about}
          onClick={() => actions.open({ i, x })}
        >
          <Cut drill={x} />
          {words}
          <em>
            {x.minutes} <small>min</small>
          </em>
        </button>
      ) : (
        <span className="hone-library__row">{words}</span>
      )}
      {menu}
    </div>
  );
}

export function Picks({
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
