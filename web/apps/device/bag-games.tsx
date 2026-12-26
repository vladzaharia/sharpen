import type { Plan } from "../../../src/mobile/model";
import { clock } from "./timeline";
import { dayOf, PlanSign, planName } from "./trip-list";

/** The games and practices to pack for, each a slat of the boards. */
export const Games = ({
  games,
  now,
  chosen,
  choose,
}: {
  games: Plan[];
  now: number;
  /** The one that the page is for. */
  chosen?: string;
  choose: (id: string) => void;
}) => (
  <ul className="device-games" aria-label="Game or practice">
    {games.map((plan) => (
      <li key={plan.id}>
        <button
          type="button"
          aria-pressed={chosen === undefined ? undefined : plan.id === chosen}
          onClick={() => choose(plan.id)}
        >
          <PlanSign plan={plan} />
          <span>
            <b>{plan.kind === "practice" ? plan.title : planName(plan)}</b>
            <small>
              {dayOf(plan, now)}
              {plan.leave !== undefined && `, leave ${clock(plan, plan.leave)}`}
            </small>
          </span>
          <em>{clock(plan, plan.start)}</em>
        </button>
      </li>
    ))}
  </ul>
);
