import { useState } from "react";
import { toast } from "../../../../packages/ui/src";
import { STEP_DONE, stepsDone } from "../../../../src/copy";
import {
  before,
  namedStep,
  rivers,
  suggested,
} from "../../../../src/team/coaching/rivers";
import { stepCard, stepPlace } from "../../../../src/team/coaching/step-card";
import type { Position } from "../../../../src/training/platform";
import type { HomeProps } from "../hub";

type Props = Pick<HomeProps, "data" | "send">;

/** The player's streams, the step they are on, and what they can do with one.
 * They are on the step they picked, else on the one that comes next. */
export function stepsOf({ data, send }: Props, role: Position) {
  const place = stepPlace(data, role);
  const at = place ?? "forward";
  const done = data.practice.steps ?? {};
  const focus = namedStep(data.practice.goals?.[role], role === "goalie");
  const current = (focus ?? suggested(at, done))?.id;
  const streams = rivers(at, done, current);
  const own = {
    position: role,
    ...(at !== "goalie" && { place: at }),
  };
  const pick = (skill: string) => send({ op: "goal", skill, ...own });
  return {
    current,
    streams,
    total: streams.reduce((sum, stream) => sum + stream.done, 0),
    /** A step with its stream and its state. */
    find: (id: string | undefined) => {
      for (const stream of streams)
        for (const row of stream.steps)
          if (row.step.id === id) return { stream, row };
      return;
    },
    /** The step as it opens, whichever the player is on. */
    card: (id: string | undefined) => {
      const as = (goals: object) =>
        stepCard({ ...data, practice: { ...data.practice, goals } }, role);
      const card = as(id ? { [role]: id } : {});
      // Only the step the player chose is their pick.
      return card && id !== focus?.id
        ? { ...card, line: as({})?.line ?? "" }
        : card;
    },
    /** The steps that would be marked with this one. */
    before: (id: string) => before(id, at, done),
    pick,
    /** A step picked before there were streams may still be ahead. Then what
     * comes before it is marked first. */
    async finish(id: string) {
      const past = before(id, at, done).length;
      if (past && !(await send({ op: "start", skill: id, ...own })))
        return false;
      const sent = await send({ op: "step", skill: id, done: true, ...own });
      if (sent)
        toast(STEP_DONE, "success", {
          scope: "hone.step",
          ...(!past && {
            undo: () =>
              void send({ op: "step", skill: id, done: false, ...own }).then(
                (back) => back && focus?.id === id && pick(id),
              ),
          }),
        });
      return sent;
    },
    reopen: (id: string) =>
      send({ op: "step", skill: id, done: false, ...own }),
    async start(id: string) {
      const count = before(id, at, done).length;
      const sent = await send({ op: "start", skill: id, ...own });
      if (sent) toast(stepsDone(count), "success", { scope: "hone.step" });
      return sent;
    },
  };
}
export type Steps = ReturnType<typeof stepsOf>;

/** Up to three steps to go on with: first the ones this step has opened, then
 * where the other streams stand. */
export function nextUp({ streams, current }: Steps, after: string) {
  const all = streams.flatMap((stream) =>
    stream.steps
      .filter((row) => row.state === "open")
      .map((row) => ({ stream, step: row.step })),
  );
  const rank = ({ stream, step }: (typeof all)[number]) =>
    step.id === current
      ? 0
      : step.after?.includes(after)
        ? 1
        : stream.next !== step
          ? 4
          : stream.done
            ? 2
            : 3;
  return all.sort((a, b) => rank(a) - rank(b)).slice(0, 3);
}

/** The step that was just done stays where it is until the next one is chosen,
 * or until it is taken back. */
export function useKept({ find, finish }: Steps) {
  const [id, keep] = useState<string>();
  return {
    kept: find(id)?.row.state === "done" ? id : undefined,
    async finish(step: string) {
      // Kept before the answer, so that nothing else comes up in between.
      keep(step);
      if (!(await finish(step))) keep(undefined);
    },
    leave: () => keep(undefined),
  };
}
