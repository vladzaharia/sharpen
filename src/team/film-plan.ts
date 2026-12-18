import type { Plan, Review } from "./film-types";

type Coaching = Omit<Plan, "strength">;

const support: Coaching = {
  before: "Agree on a call for a short pass with your puck carrier.",
  during:
    "Move out of the defender’s shadow. Show your blade a stick length outside their reach.",
  after:
    "Pause on a teammate’s first touch. Could they see your blade without passing through a stick?",
  drill:
    "Set a cone between you and a partner. Skate across the cone, call for the pass, then catch and return it in stride. Switch sides after five.",
  measure: "Count clean catches in motion out of ten.",
};

const changes: Coaching = {
  before: "Pick your relief on the bench and agree on a change call.",
  during:
    "Check the bench on a controlled clear. Change one at a time while the puck is deep.",
  after:
    "Replay the end of your longest shift. Find the first safe change and check who covered your lane.",
  drill:
    "Mark a gate away from the bench. Have a partner call puck control and middle cover. Change only when both are confirmed. Otherwise hold the middle.",
  measure: "For five shifts, count how often you took the first safe change.",
};

const breakout: Coaching = {
  before:
    "Agree on a low outlet and a middle option for a rim around the boards.",
  during:
    "Shoulder check before the puck arrives. Open your hips up ice and play the short outlet if the wall is sealed.",
  after:
    "Pause just before you collect a rim. Which passing lane was still open?",
  drill:
    "Have a partner rim five pucks each way. Check over your shoulder, collect off the wall and pass through a two-stick gate toward the middle.",
  measure: "Count exits through the gate in two touches or fewer out of ten.",
};

const attack: Coaching = {
  before: "Agree who stays high when two teammates go below the circles.",
  during:
    "After a pass low, move into a new shooting lane. Stay above the puck if you’re the last skater back.",
  after:
    "Pause after a low pass. Did your next two strides open a return lane or take you into coverage?",
  drill:
    "Pass to a partner in the corner, curl around the dot and present your blade for a quick return shot. Take five reps from each side.",
  measure: "Count shots on target without stopping the return pass out of ten.",
};

const angle: Coaching = {
  before:
    "Mark the centre of the crease and check your angle from each faceoff dot.",
  during:
    "Lead with your eyes on a lateral pass. Push across, square to the puck and set your edges before release.",
  after:
    "Freeze at release on a cross-slot pass. Check the puck, your chest and the middle of the net for alignment.",
  drill:
    "Start without shots. Track a pass between the dots and stop square to the new angle. The receiver waits for a fresh ready call before shooting.",
  measure: "Count releases where both skates were set out of ten.",
};

const recovery: Coaching = {
  before: "Agree on a rebound call with the defender covering the slot.",
  during:
    "Follow the puck off the first save. Turn your head and shoulders to the rebound before pushing across.",
  after:
    "Replay a low shot. Did the puck stay in reach, go wide or come back into the slot?",
  drill:
    "On the goalie’s signal, send one gentle low shot toward the agreed pad. Track the rebound and recover toward it. No second shot. Collect only on the goalie’s call.",
  measure: "Count first shots covered or steered outside the dots out of ten.",
};

/** Newest first. On-ice goals describe the unit, never individual saves or mistakes. */
export function filmPlan(
  history: Review[],
  goalieFocus?: "reset" | "hold" | "goalieSet",
): Plan {
  const latest = history[0];
  if (!latest) return { strength: "No shifts to review yet", ...support };
  const recent = history
    .filter((r) => r.role === latest.role && r.personId === latest.personId)
    .slice(0, 3);
  const { seconds, shifts, longest, offensive, defensive, partners, focus } =
    latest;
  const plan = (strength: string, coaching: Coaching): Plan => ({
    strength,
    ...coaching,
    ...(focus?.trim() && { before: `${focus.trim()} — ${coaching.before}` }),
  });

  if (latest.role === "goalie") {
    // Goals against never identify what the goalie could see or control.
    return plan(
      `${Number((seconds / 60).toFixed(1))} min in net. Use the net view if available to check your first move after release.`,
      goalieFocus === "reset" || goalieFocus === "hold" ? recovery : angle,
    );
  }

  const timed = recent.filter((r) => r.shifts >= 2 && r.seconds > 0);
  const typical = (r: Review) => Math.round(r.seconds / r.shifts);
  // A single long scrimmage rotation may be intentional. Prefer zone work
  // unless the footage shows a recurring opportunity to shorten shifts.
  const zones =
    defensive !== undefined &&
    offensive !== undefined &&
    Math.abs(defensive - offensive) >= 10;
  if (shifts >= 2 && seconds > 0 && (typical(latest) > 60 || longest >= 90)) {
    const repeated = timed
      .slice(1)
      .some((r) => typical(r) > 60 || r.longest >= 90);
    if (repeated || !zones)
      return plan(
        `Average shift ${typical(latest)} s, longest ${longest} s.${repeated ? " Long shifts also show up in earlier footage." : ""}`,
        changes,
      );
  }

  if (zones) {
    return defensive > offensive
      ? plan(
          `${defensive}% in your end and ${offensive}% in theirs. Look for a chance to start the breakout.`,
          breakout,
        )
      : plan(
          `${offensive}% in their end and ${defensive}% in yours. Build a second option after the first pass.`,
          attack,
        );
  }

  const partner = partners
    .filter((p) => p.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds)[0];
  return plan(
    partner
      ? `Most shared ice with #${partner.number} (${partner.seconds} s). Work on a give-and-go together.`
      : "Start with puck support. Look for a shift where you gave a teammate an open outlet.",
    support,
  );
}

/** Keep the suggested activity and the spoken coaching prompt together. */
export function filmDrill(plan: Plan) {
  if (plan.drill === changes.drill) return 38;
  if (plan.drill === breakout.drill) return 1;
  if (plan.drill === attack.drill) return 6;
  if (plan.drill === angle.drill) return 31;
  if (plan.drill === recovery.drill) return 30;
  return 1;
}
