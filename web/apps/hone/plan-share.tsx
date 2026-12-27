import { Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Poster, Refusal } from "../../../packages/ui/src";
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

/** The plan with the reader in it: whoever shares their own plan skates it too.
 * A goalie's place is never given to a skater, so it waits for its name. */
export function withSelf(plan: Draft, { state, staff }: Editor): Draft {
  const { participants, setup } = plan;
  const self = state.roster.find((p) => p.id === state.self?.id);
  if (
    staff ||
    !self ||
    participants.includes(self.id) ||
    participants.length >= setup.people ||
    (setup.goalie && !participants.length)
  )
    return plan;
  return { ...plan, participants: [...participants, self.id] };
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
  save: (plan: Draft) => Promise<boolean>;
  onClose: () => void;
}) {
  const { state, staff, busy, send } = editor;
  const body = useRef<HTMLDivElement>(null);
  const [asked, ask] = useState(false);
  const [saved, kept] = useState(false);
  const existing = ownShare(plan, editor);
  // What the others see is no longer what stands here.
  const changed = !!existing && !samePlan(plan, draftOf(existing));
  const current = existing && !changed;
  const shown = current ? plan : withSelf(plan, editor);
  const people = audience(current ? draftOf(existing) : shown, state, staff);
  const missing = current ? undefined : shareMissing(shown, editor);
  const words = missing ? "Who is skating?" : sharedWith(people, !!current);
  // One press saves the plan, then shares it: what is shared is what is saved,
  // so the second waits until the page has the saved plan.
  useEffect(() => {
    if (!saved || dirty || busy) return;
    kept(false);
    void send({ op: "share" });
  }, [saved, dirty, busy, send]);
  async function share() {
    if (missing) {
      ask(true);
      const hooks = [...(body.current?.querySelectorAll("select") ?? [])];
      (
        hooks.find((hook) => !hook.value && !hook.disabled) ?? hooks[0]
      )?.focus();
      return;
    }
    if (dirty || shown !== plan) kept(await save(shown));
    else void send({ op: "share" });
  }
  return (
    <Task
      title={title}
      fact={`${plan.setup.minutes} min`}
      onClose={onClose}
      busy={busy}
      unsaved={false}
      footer={
        <>
          {asked && missing && <Refusal>{missing}</Refusal>}
          {!current && (
            <Button
              variant="primary"
              size="big"
              wide
              disabled={busy || saved || !canSave(plan)}
              onClick={() => void share()}
            >
              {SHARE_PLAN}
            </Button>
          )}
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
      <div className="hone-plan__share" ref={body}>
        <div aria-live="polite">
          <Poster as="h3" lines={posterLines(words)} cap={0.2} />
        </div>
        <PlanNames
          draft={shown}
          editor={editor}
          change={change}
          own={staff ? undefined : state.self?.id}
        />
        <p className="hone-plan__sees">
          <Eye aria-hidden />
          {`${missing ? "Only the people named" : "They"} see the skaters, the drills and the timing${staff ? "" : ", not your training log"}.`}
        </p>
      </div>
    </Task>
  );
}
