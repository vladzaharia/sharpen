import type { Plan, Review } from "./film-types";

type Coaching = Omit<Plan, "strength">;

const support: Coaching = {
  before: "Agree on a call for a short pass with your puck carrier.",
  during:
    "Move out of the defender’s shadow. Show your blade a stick length outside their reach.",
  after:
    "Pause on a teammate’s first touch. Could they see your blade without passing through a stick?",
  drill:
    "Skate through a gate. Show your blade and have a partner lead you with a pass. Cushion the catch and keep skating for two strides.",
  measure: "Keep the puck in reach on 6 of 8 playable passes.",
};

const changes: Coaching = {
  before: "Pick your relief on the bench and agree on a change call.",
  during:
    "Check the bench on a controlled clear. Change one at a time while the puck is deep.",
  after:
    "Replay the end of your longest shift. Find the first safe change and check who covered your lane.",
  drill:
    "Mark a gate away from the bench. Have a partner call puck control and middle cover. Change only when both are confirmed. Otherwise hold the middle.",
  measure: "Take the safe change or hold the middle on 5 of 6 calls.",
};

const breakout: Coaching = {
  before:
    "Agree on a low outlet and a middle option for a rim around the boards.",
  during:
    "Shoulder check before the puck arrives. Open your hips up ice and play the short outlet if the wall is sealed.",
  after:
    "Pause just before you collect a rim. Which passing lane was still open?",
  drill:
    "Read the rim before pickup. Have a partner call the middle open or closed. Pass inside if clear, carry up the open wall or hold if both lanes close.",
  measure: "Choose the open route or hold on 4 of 5 pickups.",
};

const attack: Coaching = {
  before: "Agree who stays high when two teammates go below the circles.",
  during:
    "After a pass low, move into a new shooting lane. Stay above the puck if you’re the last skater back.",
  after:
    "Pause after a low pass. Did your next two strides open a return lane or take you into coverage?",
  drill:
    "Show your blade at the dot for a pass across the slot. With the lane and area behind the net clear, shoot low off the catch.",
  measure:
    "Aim for 6 quick releases in 8 playable feeds. Count low shots on target separately.",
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
  measure: "Set both skates within a second of the catch on 5 of 6 passes.",
};

const recovery: Coaching = {
  before: "Agree on a rebound call with the defender covering the slot.",
  during:
    "Follow the puck off the first save. Turn your head and shoulders to the rebound before pushing across.",
  after:
    "Replay a low shot. Did the puck stay in reach, go wide or come back into the slot?",
  drill:
    "On the goalie’s signal, send one gentle low shot toward the agreed pad. Track the rebound and recover toward it. No second shot. Collect only on the goalie’s call.",
  measure: "Cover or steer wide and recover on 5 of 6 low shots.",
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
      ? `Most shared ice with #${partner.number} (${partner.seconds} s). Show a target while moving.`
      : "Start with puck support. Look for a shift where you gave a teammate an open outlet.",
    support,
  );
}

/** Keep the suggested activity and the spoken coaching prompt together. */
export function filmDrill(plan: Plan) {
  if (plan.drill === support.drill) return 2;
  if (plan.drill === changes.drill) return 38;
  if (plan.drill === breakout.drill) return 1;
  if (plan.drill === attack.drill) return 6;
  if (plan.drill === angle.drill) return 31;
  if (plan.drill === recovery.drill) return 30;
  return 1;
}
