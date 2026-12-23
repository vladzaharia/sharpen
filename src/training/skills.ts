import type { ExerciseId } from "./away/catalog";
import { goaliePaths } from "./goalie-paths";
import { skaterPaths } from "./skater-paths";
import { summaries } from "./summary";

type Steps = (number | readonly [drill: number, people: number])[];
type Path = {
  id: string;
  title: string;
  cue: string;
  goalie: boolean;
  steps: Steps;
  away: ExerciseId;
};

// A drill can have a different task in its solo form. Pick the setup that
// teaches this skill, independent of any session already in the player's plan.
function skill(
  id: string,
  title: string,
  cue: string,
  steps: Steps,
  away: ExerciseId,
  goalie = false,
): Path {
  return { id, title, cue, steps, away, goalie };
}
export type SkillBuilder = typeof skill;
export const skills = [
  skill(
    "starts",
    "Stops and starts",
    "Finish the stop with weight on both feet. Push into the next stride without standing up.",
    [16, 21, 23],
    "squat",
  ),
  skill(
    "turns",
    "Edges and turns",
    "Look to the next cone before turning your hips. Stay low as you switch edges.",
    [17, 18, 22],
    "single-leg-balance",
  ),
  skill(
    "carry",
    "Puck control",
    "Move the puck beyond your skates. Lift your eyes between touches to find open ice.",
    [8, 9, 10, 11, [3, 2]],
    "side-lunge",
  ),
  skill(
    "passing",
    "Passing and receiving",
    "Show your blade early and soften your hands as the puck arrives. Make the next pass without stopping.",
    [12, 13, 14, 15, [2, 2], 24],
    "band-press",
  ),
  skill(
    "shooting",
    "Finishing",
    "Find the target before the puck arrives. Bring the shot through the same lane as the catch.",
    [6, [6, 2]],
    "split-squat",
  ),
  skill(
    "entries",
    "Entering the zone",
    "Keep a passing lane open and hold the blue line until the puck crosses.",
    [[0, 1], [0, 2], 36, 27],
    "skater-bound",
  ),
  skill(
    "exits",
    "Leaving the zone",
    "Check the middle before the puck arrives. Offer a short pass and turn away from pressure.",
    [[1, 1], [1, 2], [1, 3], [4, 3], 26, 37],
    "single-leg-hinge",
  ),
  skill(
    "gap",
    "Defending the rush",
    "Match the carrier’s speed. Stay inside the puck and turn before the gap closes.",
    [19, 20, 25, 39],
    "reverse-lunge",
  ),
  skill(
    "slot",
    "Protecting the slot",
    "Stay between the puck and the net. Find the next shooter before moving out to challenge.",
    [35, 34, 33, 32],
    "shoulder-tap",
  ),
  skill(
    "change",
    "Recoveries and changes",
    "Return through the middle. Leave the ice only after a teammate has taken your lane.",
    [[5, 2], [5, 3], 38],
    "calf-raise",
  ),
  skill(
    "set",
    "Depth and angle",
    "Find the line from the puck to the middle of the net. Stop on that line before the release.",
    [28, 29, 41, 45, 31],
    "wide-squat",
    true,
  ),
  skill(
    "posts",
    "Post play",
    "Seal the short side until the pass leaves the blade. Lead with your eyes on the push across.",
    [40, [7, 1], 46, [7, 3], 49],
    "band-abduction",
    true,
  ),
  skill(
    "tracking",
    "Tracking through traffic",
    "Find the blade before the release. Look around the screen while keeping your feet under you.",
    [29, 45, 48],
    "bird-dog",
    true,
  ),
  skill(
    "rebound",
    "Covers and rebounds",
    "Follow the puck all the way in. Cover what you can reach and steer the rest away from the slot.",
    [44, 30],
    "band-rotation",
    true,
  ),
  skill(
    "reset",
    "Second chances",
    "Locate the rebound first. Get your feet under you and stop square to the next release.",
    [42, 30, 51],
    "bridge-march",
    true,
  ),
  skill(
    "rush",
    "Breakaways",
    "Hold your depth as the attacker approaches. Match their speed on the retreat.",
    [28, 47],
    "shuffle",
    true,
  ),
  skill(
    "outlet",
    "Playing the puck",
    "Look up before leaving the crease. Call the outlet, move the puck and return to the net.",
    [43, 50],
    "wall-push-up",
    true,
  ),
  ...skaterPaths(skill),
  ...goaliePaths(skill),
];

export type Skill = (typeof skills)[number];
export function stages(path: Skill) {
  return path.steps.map((step) => {
    const i = typeof step === "number" ? step : step[0];
    const count = typeof step === "number" ? (summaries[i]?.min ?? 1) : step[1];
    return {
      i,
      count,
      net: path.goalie,
      detail: count + (path.goalie ? "g" : "s"),
    };
  });
}
export function relatedSkill(i: number, goalie: boolean) {
  return skills.find(
    (path) =>
      path.goalie === goalie && stages(path).some((step) => step.i === i),
  );
}
