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
  const [at, setAt] = useState<{ key: string; step: number }>();
  const step = at?.key === key ? at.step : 0;
  const tell = (part: number) =>
    setAt({ key, step: Math.min(last, Math.floor(part * last + 0.02)) });
  return {
    list: way.steps,
    step,
    /** On a phone the plan keeps the room until someone walks. */
    walking: at?.key === key,
    start() {
      setAt({ key, step: 0 });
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
  steps: { list, step, walking, go },
  tips,
  place,
}: {
  steps: ReturnType<typeof useSteps>;
  tips?: string[];
  /** Where the way ends, in large letters once they are there. */
  place: string;
}) {
  const last = list.length - 1;
  return (
    <ol className="rinks-guide__steps" data-walking={walking || undefined}>
      {list.map(([title, detail], index) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: a way may pass one door twice
          key={`${index} ${title}`}
          data-arrived={
            (walking && step === last && index === last) || undefined
          }
          data-state={index === step ? "now" : index < step ? "past" : "next"}
        >
          <button
            type="button"
            aria-current={index === step ? "step" : undefined}
            onClick={() => go(index)}
          >
            {walking && step === last && index === last ? (
              <b>{place}</b>
            ) : (
              <b>{title}</b>
            )}
            <small>
              {index === last ? [detail, ...(tips ?? [])].join(" ") : detail}
            </small>
          </button>
        </li>
      ))}
    </ol>
  );
}
