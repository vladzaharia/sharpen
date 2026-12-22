import { type RefObject, useState } from "react";
import type { Way } from "./maps/model";
import type { PlanHandle } from "./plan";

/** The turns of a way. Pressing one walks there from where the person stands. */
export function useSteps(
  plan: RefObject<PlanHandle | null>,
  key: string,
  way: Way,
) {
  const last = way.steps.length - 1;
  const [at, setAt] = useState({ key, step: 0 });
  const step = at.key === key ? at.step : 0;
  const tell = (part: number) =>
    setAt({ key, step: Math.min(last, Math.floor(part * last + 0.02)) });
  return {
    list: way.steps,
    step,
    start() {
      plan.current?.near(260);
      plan.current?.walk(1, { from: 0, tell });
    },
    go(next: number) {
      if (!plan.current?.walk(last ? next / last : 1, { tell }))
        setAt({ key, step: next });
    },
  };
}
export function Steps({
  steps: { list, step, go },
  tips,
}: {
  steps: ReturnType<typeof useSteps>;
  tips?: string[];
}) {
  return (
    <ol className="rink-guide__steps">
      {list.map(([title, detail], index) => (
        <li
          key={title}
          data-state={index === step ? "now" : index < step ? "past" : "next"}
        >
          <button
            type="button"
            aria-current={index === step ? "step" : undefined}
            onClick={() => go(index)}
          >
            <b>{title}</b>
            <small>
              {index === list.length - 1
                ? [detail, ...(tips ?? [])].join(" ")
                : detail}
            </small>
          </button>
        </li>
      ))}
    </ol>
  );
}
