import { useId, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Field,
  Segmented,
  Switch,
} from "../../../packages/ui/src";
import { BUILD_PLAN, REBUILD_PLAN } from "../../../src/copy";
import type { IceSetup } from "../../../src/team/coaching/practice-api";
import { fitsSession, summaries } from "../../../src/training/summary";
import { Task } from "../../shell/side";
import { PlanNames } from "./plan-names";
import {
  canBuild,
  type Draft,
  type Editor,
  samePlan,
  validTime,
} from "./practice/session";

export type SetupProps = {
  draft: Draft;
  editor: Editor;
  change: (next: Draft) => void;
  build: () => Promise<boolean>;
};

const PEOPLE = ["Solo", "Pair", "Trio"].map((label, at) => ({
  value: String(at + 1),
  label,
}));
const SKILLS = [
  { value: "all", label: "All skills" },
  { value: "basics", label: "Basics" },
];

const wordOf = (draft: Draft) =>
  draft.drills.length ? REBUILD_PLAN : BUILD_PLAN;

/** Time, people and skills. They are the page's own draft: nothing here is
 * lost when the task closes. */
function SetupForm({
  id,
  draft,
  editor,
  change,
  build,
}: SetupProps & { id: string }) {
  const { busy } = editor;
  const { setup, participants } = draft;
  const { minutes, people, goalie, basics, small } = setup;
  const [asked, ask] = useState<Draft>();
  const possible = canBuild(setup);
  const replace = draft.drills.length > 0;
  const least =
    !replace && !possible && validTime(minutes)
      ? Math.min(
          ...summaries
            .filter((_, i) => fitsSession(i, setup))
            .map((d) => d.minutes),
        ) + 4
      : null;
  const patch = (next: Partial<IceSetup>) =>
    change({
      ...draft,
      setup: { ...setup, ...next },
      participants: participants.slice(0, next.people ?? people),
    });
  return (
    <>
      <form
        id={id}
        className="hone-plan__setup"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !possible) return;
          if (replace) ask(draft);
          else void build();
        }}
      >
        <Field
          label="Minutes"
          error={validTime(minutes) ? null : "Enter 5 to 120 minutes."}
        >
          <input
            type="number"
            required
            min={5}
            max={120}
            step={1}
            inputMode="numeric"
            disabled={busy}
            value={minutes || ""}
            onChange={({ target }) =>
              patch({ minutes: target.valueAsNumber || 0 })
            }
          />
        </Field>
        {least !== null && (
          <div className="hone-plan__none" role="status">
            <b>No drills fit.</b>
            {Number.isFinite(least) && (
              <Button disabled={busy} onClick={() => patch({ minutes: least })}>
                Use {least} min
              </Button>
            )}
          </div>
        )}
        <Segmented
          label="People"
          options={PEOPLE}
          value={String(people)}
          disabled={busy}
          onValueChange={(value) => patch({ people: Number(value) })}
        />
        <PlanNames draft={draft} editor={editor} change={change} />
        <Segmented
          label="Skills"
          options={SKILLS}
          value={basics ? "basics" : "all"}
          disabled={busy}
          onValueChange={(value) => patch({ basics: value === "basics" })}
        />
        <div className="hone-plan__switches">
          <Switch
            label="Goalie included"
            checked={goalie}
            disabled={busy}
            onCheckedChange={(on) =>
              patch({ goalie: on, ...(on && { small: false }) })
            }
          />
          <Switch
            label="Small area"
            checked={!goalie && small}
            disabled={busy || goalie}
            onCheckedChange={(on) => patch({ small: on })}
          />
        </div>
      </form>
      {asked && possible && samePlan(asked, draft) && (
        <ConfirmDialog
          title="Replace the drills in your plan?"
          confirm={REBUILD_PLAN}
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            void build();
          }}
        />
      )}
    </>
  );
}

const Submit = ({
  id,
  draft,
  editor,
  quiet,
}: Pick<SetupProps, "draft" | "editor"> & { id: string; quiet?: boolean }) => (
  <Button
    type="submit"
    form={id}
    size="big"
    wide
    variant={quiet ? undefined : "primary"}
    disabled={editor.busy || !canBuild(draft.setup)}
  >
    {wordOf(draft)}
  </Button>
);

/** Beside the plan, where there is room for it. */
export function SetupSide(props: SetupProps) {
  const id = useId();
  return (
    <>
      <SetupForm id={id} {...props} />
      <Submit id={id} quiet={props.draft.drills.length > 0} {...props} />
    </>
  );
}

export function SetupTask({
  onClose,
  build,
  ...props
}: SetupProps & { onClose: () => void }) {
  const id = useId();
  const { draft, editor } = props;
  return (
    <Task
      title={draft.drills.length ? "Time and people" : BUILD_PLAN}
      onClose={onClose}
      busy={editor.busy}
      unsaved={false}
      footer={<Submit id={id} draft={draft} editor={editor} />}
    >
      <SetupForm
        id={id}
        {...props}
        build={async () => {
          const ok = await build();
          if (ok) onClose();
          return ok;
        }}
      />
    </Task>
  );
}
