import { CircleAlert, Eye, Lock } from "lucide-react";
import { Button, Poster } from "../../../packages/ui/src";
import { SHARE_PLAN } from "../../../src/copy";
import type { PracticePerson } from "../../../src/team/coaching/practice-api";
import { Task } from "../../shell/side";
import { posterLines } from "./library-words";
import { PlanNames } from "./plan-names";
import {
  audience,
  canSave,
  type Draft,
  draftOf,
  type Editor,
  samePlan,
} from "./practice/session";

export const mayShare = (plan: Draft, { state, staff }: Editor) =>
  !!state.self && (plan.setup.people > 1 || staff);

/** First names where they tell the people apart. */
export function sharedWith(people: PracticePerson[], shared: boolean) {
  const first = people.map(({ name }) => name.split(" ")[0] ?? name);
  const names =
    new Set(first).size === first.length ? first : people.map((p) => p.name);
  const list = new Intl.ListFormat("en-US").format(names);
  return `${list} ${shared ? (names.length > 1 ? "see" : "sees") : "will see"} it`;
}

/** The person's own share of this plan: the one the saved plan was shared as,
 * or the one that matches what is on the page or saved. */
export function ownShare(plan: Draft, { state, staff }: Editor) {
  const mine = state.shared.filter((s) => s.mine);
  const saved = state.plan && draftOf(state.plan, staff);
  return (
    mine.find((s) => s.id === state.plan?.shareId) ??
    mine.find((s) => samePlan(plan, draftOf(s))) ??
    mine.find((s) => saved && samePlan(saved, draftOf(s)))
  );
}

/** Why the plan cannot be shared yet. */
export function shareMissing(plan: Draft, { state, staff }: Editor) {
  if (audience(plan, state, staff).length) return undefined;
  if (plan.participants.length !== plan.setup.people)
    return "Name every player to share.";
  return staff
    ? "Choose a teammate to share with."
    : "Include yourself to share.";
}

export function ShareTask({
  title,
  plan,
  editor,
  dirty,
  change,
  save,
  onClose,
}: {
  title: string;
  plan: Draft;
  editor: Editor;
  dirty: boolean;
  change: (next: Draft) => void;
  save: () => void;
  onClose: () => void;
}) {
  const { state, staff, busy, send } = editor;
  const existing = ownShare(plan, editor);
  // What the others see is no longer what stands here.
  const changed = !!existing && !samePlan(plan, draftOf(existing));
  const current = existing && !changed;
  const people = audience(current ? draftOf(existing) : plan, state, staff);
  const missing = current ? undefined : shareMissing(plan, editor);
  const words = missing ? "Who is skating?" : sharedWith(people, !!current);
  return (
    <Task
      title={title}
      fact={`${plan.setup.minutes} min`}
      onClose={onClose}
      busy={busy}
      unsaved={false}
      footer={
        <>
          {!current &&
            (dirty ? (
              <Button
                variant="primary"
                size="big"
                wide
                disabled={busy || !canSave(plan)}
                onClick={save}
              >
                Save changes
              </Button>
            ) : (
              <Button
                variant="primary"
                size="big"
                wide
                disabled={busy || !!missing || !canSave(plan)}
                onClick={() => void send({ op: "share" })}
              >
                {SHARE_PLAN}
              </Button>
            ))}
          {existing && (
            <Button
              size="big"
              wide
              disabled={busy}
              onClick={() => send({ op: "unshare", id: existing.id })}
            >
              Stop sharing
            </Button>
          )}
        </>
      }
    >
      <div className="hone-plan__share">
        <div aria-live="polite">
          <Poster as="h3" lines={posterLines(words)} cap={0.2} />
        </div>
        <PlanNames draft={plan} editor={editor} change={change} />
        {missing && (
          <p className="hone-plan__missing">
            <CircleAlert aria-hidden />
            {missing}
          </p>
        )}
        <ul className="hone-plan__sees">
          <li>
            <Eye aria-hidden />
            Only the people named see the skaters, the drills and the timing.
          </li>
          {!staff && (
            <li>
              <Lock aria-hidden />
              Your training log stays private.
            </li>
          )}
        </ul>
      </div>
    </Task>
  );
}
