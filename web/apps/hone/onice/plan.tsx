import {
  History,
  Play,
  Plus,
  Share2,
  SlidersHorizontal,
  Users,
  Volume2,
} from "lucide-react";
import { useState } from "react";
import { Action, Actions, Button } from "../../../../packages/ui/src";
import {
  BUILD_PLAN,
  SHARE_PLAN,
  SHARED_PLANS,
  START_SESSION,
  STEPS,
} from "../../../../src/copy";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import css from "../library.css?url";
import { PlanBar } from "../library-side";
import { PlusMark } from "../mark";
import planCss from "../plan.css?url";
import { PlanNoteField, usePlanNote } from "../plan-note";
import { fitting, Picks, PlannedDrill } from "../plan-page";
import { PlanRows } from "../plan-rows";
import { SetupTask } from "../plan-setup";
import { mayShare, ShareTask } from "../plan-share";
import { StepsTask } from "../plan-steps";
import {
  canSave,
  type Draft,
  type Editor,
  longRoute,
  type PlanActions,
  planned,
  preview,
  type Skate,
  validTime,
  WARM_UP,
} from "../practice/session";
import { KeptOptions, SOUND_AND_VIBRATION } from "../runner-options";
import { ToWatch } from "../watch";
import { iceOffer, iceSession } from "../watch-plan";

/** The plan: beside the tabs on a wide window, the sheet behind the bar at the
 * foot on a phone. */
export function PlanPanel({
  name,
  titled,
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
  steps,
}: {
  name: string;
  /** Says its own name, where no sheet does. */
  titled?: boolean;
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
  /** Left out on the log itself. */
  log?: () => void;
  steps?: boolean;
}) {
  const { plan, busy } = actions;
  const { setup, drills: ids, participants } = plan;
  const { staff } = editor;
  const empty = !ids.length;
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
  const ask = (at: NonNullable<typeof task>) => open(at);
  const close = () => open(undefined);
  const setupOf = { draft: plan, editor, change, build };
  const picks = choices.length > 0 && (
    <Picks choices={choices} actions={actions} />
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
    <article className="hone-library hone-plan" data-plan="">
      <Styles href={css} />
      <Styles href={planCss} />
      <div className="hone-plan__head">
        {titled && <h2>{name}</h2>}
        <span className="hone-plan__used">
          {empty
            ? "No drills yet"
            : timed
              ? `${used} of ${setup.minutes} min`
              : `${used} min`}
        </span>
      </div>
      {timed && <PlanBar plan={plan} />}
      {timed && !empty && free !== 0 && (
        <b className="hone-plan__spare">
          {Math.abs(free)} min {free < 0 ? "over" : "free"}
        </b>
      )}
      {tight && (
        <div className="hone-plan__tight" role="status">
          <b>Leave {WARM_UP} min for warm-up and resets</b>
          {used <= 120 && (
            <Button
              disabled={busy}
              onClick={() =>
                change({ ...plan, setup: { ...setup, minutes: used } })
              }
            >
              Use {used} min
            </Button>
          )}
        </div>
      )}
      {(changed || !empty) && (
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
      )}
      {empty ? (
        <Button
          variant={dirty ? undefined : "primary"}
          size="big"
          disabled={busy}
          onClick={() => ask("setup")}
        >
          {BUILD_PLAN}
        </Button>
      ) : (
        <>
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
                <PlannedDrill i={i} plan={plan} actions={actions} menu={menu} />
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
        </>
      )}
      <div className="hone-plan__tools">
        <Actions>
          {!empty && (
            <>
              <Action
                sign={<SlidersHorizontal />}
                disabled={busy}
                onClick={() => ask("setup")}
              >
                Time and people
              </Action>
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
          {!staff && log && (
            <Action sign={<History />} disabled={busy} onClick={log}>
              Training log
            </Action>
          )}
        </Actions>
      </div>
      {noted}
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
      {picks}
      {task === "setup" && <SetupTask {...setupOf} onClose={close} />}
      {task === "share" && (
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
      {task === "steps" && <StepsTask actions={actions} onClose={close} />}
      {task === "sound" && (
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
