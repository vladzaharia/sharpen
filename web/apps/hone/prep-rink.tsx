import type { Metric } from "../../../src/team/coaching/topics";
import { endOf, ways } from "./prep-ways";

/** The habit's own line on a rink of a stamp's size: its sign on every page. */
export function HabitSign({ of }: { of: Metric }) {
  const { d, pass } = ways[of];
  const [x, y] = endOf(d);
  return (
    <svg className="hone-prep__sign" viewBox="0 0 200 85" aria-hidden="true">
      <rect x={1.5} y={1.5} width={197} height={82} rx={27} />
      <path d="M75 2V83M100 2V83M125 2V83" />
      <path className="hone-prep__way" data-pass={pass} d={d} />
      <circle cx={x} cy={y} r={7} />
    </svg>
  );
}
