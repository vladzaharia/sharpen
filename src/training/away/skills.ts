import type { Position } from "../platform.ts";
import { movementsFor } from "./positions.ts";
import { exerciseRating } from "./session.ts";

function skill(
  id: string,
  role: Position,
  title: string,
  cue: string,
  workout: string,
  onIce: string,
) {
  const moves = movementsFor(role)
    .filter((x) => x.focus === title)
    .sort(
      (a, b) =>
        exerciseRating(a).difficulty - exerciseRating(b).difficulty ||
        a.intensity - b.intensity,
    );
  return { id, role, title, cue, workout, onIce, moves };
}

export const awaySkills = [
  skill(
    "stride",
    "skater",
    "Stride",
    "Bend at the hips and knees. Finish the push through one foot without rocking your shoulders.",
    "steady-start",
    "starts",
  ),
  skill(
    "edges",
    "skater",
    "Edges",
    "Keep the knee over the middle toes and the hips level as weight moves to one foot.",
    "steady-edges",
    "turns",
  ),
  skill(
    "starts",
    "skater",
    "Quick starts",
    "Start with short, quiet steps. Keep your first push low and drive the opposite arm forward.",
    "forecheck-feet",
    "starts",
  ),
  skill(
    "passing",
    "skater",
    "Passing",
    "Turn your ribs toward the target while your feet stay balanced. Keep the shoulders relaxed.",
    "catch-strength",
    "passing",
  ),
  skill(
    "shooting",
    "skater",
    "Shooting",
    "Transfer weight through your feet as you turn. Keep your wrists lined up with your forearms.",
    "wrist-release",
    "shooting",
  ),
  skill(
    "protection",
    "skater",
    "Puck protection",
    "Keep a wide base as you reach. Brace through your middle without leaning on the other player.",
    "protect-and-pass",
    "carry",
  ),
  skill(
    "stance",
    "goalie",
    "Stance",
    "Settle over both feet with soft knees. Keep your chest up and your hands in front.",
    "set-position",
    "set",
  ),
  skill(
    "push",
    "goalie",
    "Lateral push",
    "Load the pushing leg. Stop over the receiving foot before changing direction.",
    "hip-control",
    "posts",
  ),
  skill(
    "recovery",
    "goalie",
    "Recovery",
    "Bring the foot back under your hip and find your balance before the next push.",
    "recover-to-stance",
    "reset",
  ),
  skill(
    "tracking",
    "goalie",
    "Tracking",
    "Keep your eyes level as your arms and legs move. Follow the target without tipping your shoulders.",
    "tracking-reset",
    "tracking",
  ),
  skill(
    "hands",
    "goalie",
    "Glove and blocker",
    "Keep both hands in view and your shoulders down. Return to the same ready position after each reach.",
    "glove-height",
    "rebound",
  ),
  skill(
    "crease",
    "goalie",
    "Crease footwork",
    "Lead toward the target. Stop on two feet without narrowing your stance.",
    "crease-basics",
    "g-triangle",
  ),
  skill(
    "puck",
    "goalie",
    "Puck handling",
    "Find the passing lane before turning your hands. Return to the middle after the pass.",
    "puck-options",
    "g-backhand",
  ),
];
export type AwaySkill = (typeof awaySkills)[number];
export function awaySkill(id: string) {
  return awaySkills.find((s) => s.id === id);
}
