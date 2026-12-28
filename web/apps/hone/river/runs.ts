import { type RefObject, useLayoutEffect, useRef } from "react";
import { celly } from "../../../../packages/ui/src";
import { move, unseen } from "../../../../packages/ui/src/motion";
import type { Stream } from "../../../../src/team/coaching/rivers";

/** How long a line runs from one step to the next, and how long after one step
 * the next one is done where several are marked at once. */
const RUN = 460;
const BEAT = 240;

const POP = [{ scale: 1.5, offset: 0.4 }, { scale: 1 }];

type Point = { x: number; y: number };
type Seen = {
  done: ReadonlySet<string>;
  open: ReadonlySet<string>;
  focus?: string;
  at?: Point;
};

/** Shows what a change did: the line runs on from the step that is done, what
 * it opened lights up, and the sweater skates along to where the player is
 * now. On arrival the line runs once down to where they are. */
export function useRuns(
  ref: RefObject<HTMLElement | null>,
  { steps }: Stream,
  done: ReadonlySet<string>,
  at?: Point,
) {
  const seen = useRef<Seen>(undefined);
  // On every render: only what differs from the last one moves.
  useLayoutEffect(() => {
    const root = ref.current;
    const before = seen.current;
    const focus = at && steps.find((row) => row.focus)?.step.id;
    const open = new Set(
      steps.flatMap((row) => (row.state === "open" ? [row.step.id] : [])),
    );
    seen.current = { done, open, focus, at };
    if (!root || unseen()) return;
    const fresh = (id: string) => done.has(id) && !before?.done.has(id);
    const own = steps.filter((row) => fresh(row.step.id));
    const start = Math.min(...own.map((row) => row.depth));
    const turn = new Map(
      own.map((row) => [row.step.id, (row.depth - start) * BEAT]),
    );
    const when = (id: string) => turn.get(id) ?? 0;
    if (!before || own.length)
      for (const way of root.querySelectorAll<SVGElement>("[data-way]")) {
        const { after, way: key = "" } = way.dataset;
        if (!fresh(after || key.slice(1))) continue;
        move(
          way,
          { strokeDashoffset: "0" },
          {
            from: { strokeDashoffset: "1" },
            ms: RUN,
            delay: after ? when(after) + BEAT / 2 : 0,
          },
        );
      }
    if (!before) return;
    for (const mark of root.querySelectorAll<SVGElement>("[data-mark]")) {
      const { mark: id = "" } = mark.dataset;
      const lit = open.has(id) && !before.open.has(id);
      // Taken back, it only stands as it did.
      if (!fresh(id) && !(lit && own.length)) continue;
      const after = steps.find((row) => row.step.id === id)?.step.after ?? [];
      move(mark, POP, {
        from: { scale: lit ? 0 : 0.4 },
        ms: 320,
        delay: lit ? Math.max(0, ...after.map(when)) + RUN : when(id),
      });
    }
    if (!focus || focus === before.focus || !at) return;
    const was = before.at;
    const me = root.querySelector(".hone-river__me");
    const slab = root.querySelector(".hone-river__slab");
    if (!was) {
      if (me) move(me, { scale: 1 }, { from: { scale: 0 }, spring: "settle" });
      return;
    }
    const line = root.querySelector<SVGPathElement>(
      `[data-way="${CSS.escape(`${before.focus}>${focus}`)}"]`,
    );
    const pace = { ms: RUN + 120, delay: own.length ? BEAT / 2 : 0 };
    if (me)
      move(me, line ? along(line, at) : { translate: "0px" }, {
        from: { translate: `${was.x - at.x}px ${was.y - at.y}px` },
        ...pace,
      });
    if (slab)
      move(
        slab,
        { translate: "0px" },
        { from: { translate: `0px ${was.y - at.y}px` }, ...pace },
      );
  });
}

/** Along the line itself, bends and all. */
function along(line: SVGPathElement, to: Point) {
  const all = line.getTotalLength();
  return Array.from({ length: 12 }, (_, i) => {
    const { x, y } = line.getPointAtLength((all * (i + 1)) / 12);
    return {
      translate: i === 11 ? "0px" : `${x - to.x}px ${y - to.y}px`,
    };
  });
}

/** A whole stream done. */
export function useWhole(
  ref: RefObject<HTMLElement | null>,
  { done, steps }: Stream,
) {
  const last = useRef(done);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = done;
    const head = ref.current;
    if (!head || done < steps.length || done <= before) return;
    const wait = setTimeout(() => celly(head, { kind: "target" }), RUN);
    return () => clearTimeout(wait);
  }, [ref, done, steps.length]);
}
