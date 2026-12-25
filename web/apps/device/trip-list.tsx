import { CalendarDays, Goal, IceSkate, TrafficCone } from "lucide-react";
import { ListRow } from "../../../packages/ui/src";
import { dayLabel } from "../../../src/core/game-clock";
import type { Plan } from "../../../src/mobile/model";
import { dayWord } from "../player/next/words";
import { clock } from "./timeline";

const SIGN = {
  game: Goal,
  practice: TrafficCone,
  ice: IceSkate,
} as Partial<Record<Plan["kind"], typeof Goal>>;
export function PlanSign({ plan }: { plan: Plan }) {
  const Sign = SIGN[plan.kind] ?? CalendarDays;
  return <Sign aria-hidden />;
}
export const planName = (plan: Pick<Plan, "kind" | "title" | "opponent">) =>
  plan.kind === "practice"
    ? "Practice"
    : plan.kind === "game" && plan.opponent
      ? `vs ${plan.opponent}`
      : plan.title;

/** "Tonight", or "Sat Dec 12": the day a trip is on. */
export function dayOf({ start, zone }: Plan, now: number) {
  const word = dayWord(start / 1000, now / 1000, zone);
  return /^To/.test(word) ? word : dayLabel(start / 1000, now / 1000, zone);
}

export function TripRow({
  plan,
  now,
  choose,
  disabled,
}: {
  plan: Plan;
  now: number;
  choose: (id: string) => void;
  disabled?: boolean;
}) {
  const day = dayOf(plan, now);
  const ways = [
    plan.leave !== undefined && `leave ${clock(plan, plan.leave)}`,
    plan.back !== undefined && `home ${clock(plan, plan.back)}`,
  ].filter(Boolean);
  return (
    <ListRow
      lead={<PlanSign plan={plan} />}
      // A row says which team's practice it is; the poster does not need to.
      name={plan.kind === "practice" ? plan.title : planName(plan)}
      meta={[`${day} ${clock(plan, plan.start)}`, ...ways].join(", ")}
      open={
        <button
          type="button"
          disabled={disabled}
          onClick={() => choose(plan.id)}
        />
      }
    />
  );
}
