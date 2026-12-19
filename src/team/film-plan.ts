import { comparableFilm, filmFacts } from "./film-facts.ts";
import type { Plan, Review } from "./film-types";

type Coaching = Omit<Plan, "strength">;

const support: Coaching = {
  before: "Agree on a call for a short pass with your puck carrier.",
  during:
    "Move out of the defender’s shadow. Show your blade a stick length outside their reach.",
  after: "Pause as a teammate gets the puck. Is the lane to your blade clear?",
  drill:
    "Skate through a gate. Show your blade and have a partner lead you with a pass. Cushion the catch and keep skating for two strides.",
  measure: "Keep the puck in reach on 6 of 8 playable passes.",
};

const changes: Coaching = {
  before: "Pick your relief on the bench and agree on a change call.",
  during:
    "Check the bench on a controlled clear. Change one at a time while the puck is deep.",
  after:
    "At the end of your longest shift, was the puck deep and was your lane covered?",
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
    "After a low shot, did the puck stay in reach, go wide or come back into the slot?",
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
  const recent = history.filter((r) => comparableFilm(r, latest)).slice(0, 3);
  const { seconds, shifts, longest, offensive, defensive, focus } = latest;
  const facts = filmFacts(latest);
  const plan = (strength: string, coaching: Coaching): Plan => ({
    strength,
    ...coaching,
    ...(focus?.trim() && { before: `${focus.trim()} — ${coaching.before}` }),
  });

  if (latest.role === "goalie") {
    // Goals against never identify what the goalie could see or control.
    return plan(
      `${facts.ice} in net. Use the net view if available to check your first move after release.`,
      goalieFocus === "reset" || goalieFocus === "hold" ? recovery : angle,
    );
  }

  const timed = recent.filter(
    (r) => !r.estimatedEdges && r.shifts >= 2 && r.seconds > 0,
  );
  const typical = (r: Review) => Math.round(r.seconds / r.shifts);
  // Timed scrimmage and practice rotations say nothing about missed changes.
  const game =
    !latest.kind || latest.kind === "game" || latest.kind === "playoff";
  const zones =
    (latest.located === undefined || latest.located >= 50) &&
    defensive !== undefined &&
    offensive !== undefined &&
    Math.abs(defensive - offensive) >= 10;
  if (
    game &&
    !latest.estimatedEdges &&
    shifts >= 2 &&
    seconds > 0 &&
    (typical(latest) > 60 || longest >= 90)
  ) {
    const repeated = timed
      .slice(1)
      .some((r) => typical(r) > 60 || r.longest >= 90);
    if (repeated || !zones)
      return plan(
        `Average shift ${facts.average}, longest ${facts.longest}.${repeated ? " Check your change options across both games." : ""}`,
        changes,
      );
  }

  if (zones) {
    return defensive > offensive
      ? plan(
          `You spent ${defensive}% of your located time in your end. Look for a chance to start the breakout.`,
          breakout,
        )
      : plan(
          `You spent ${offensive}% of your located time in their end. Build a second option after the first pass.`,
          attack,
        );
  }

  const partner = facts.overlaps[0];
  return plan(
    partner
      ? `You shared ${partner.time} with #${partner.number}. Look for a pass you could take in stride.`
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
