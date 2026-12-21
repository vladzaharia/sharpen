import type { Position } from "../../training/platform";
import { skills, stages } from "../../training/skills";
import type { PracticeState } from "./practice-api";

// Each starting skill has a solo first step. These are questions a player
// can check on the ice or in a future recording, never a rating or finding.
const questions = {
  skater: {
    starts: "Can you push again straight out of the stop without standing up?",
    turns:
      "Where are you looking when you reach the tightest part of each turn?",
    carry: "How many touches can you make while keeping the next cone in view?",
    passing: "Does the first touch leave the puck in reach for your next pass?",
    shooting: "Can you see the target before the puck reaches your blade?",
    entries:
      "When the puck crosses the line, are you onside with a passing lane?",
    exits: "Which route is open before the puck reaches you on the wall?",
    gap: "Can you stay between the carrier and the middle as they change speed?",
  },
  goalie: {
    "g-compass":
      "At release, are the puck, your chest and the middle of the net in line?",
    "g-depth":
      "As the puck comes closer, do you have room to retreat and stop?",
    "g-short-side":
      "As the puck reaches the goal line, is there a gap between your pad and the post?",
    "g-sightline":
      "Can you see the release beside the screen with your feet on the shot line?",
    "g-patience": "On a fake, do your feet move before the puck changes lanes?",
    "g-recover-both":
      "After a save, which way does your head turn before you push?",
    "g-give":
      "When the return pass arrives, have your feet stopped on the new angle?",
    "g-backhand":
      "Which blade is open before you pass, and how soon are you back in the crease?",
  },
} as const;

export function startingSkills(role: Position) {
  const list: Record<string, string> = questions[role];
  return Object.entries(list).flatMap(([id, watch]) => {
    const skill = skills.find(
      (s) => s.id === id && s.goalie === (role === "goalie"),
    );
    return skill ? [{ skill, watch }] : [];
  });
}

export function development(
  practice: Pick<PracticeState, "log" | "goals">,
  role: Position,
) {
  const options = startingSkills(role);
  const index = Math.max(
    0,
    options.findIndex((o) => o.skill.id === practice.goals?.[role]),
  );
  const current = options[index];
  const next = options[(index + 1) % options.length];
  if (!current || !next) return;
  const steps = stages(current.skill).map((s) => ({
    ...s,
    done: practice.log.some(
      (entry) =>
        entry.people === s.count &&
        entry.goalie === s.net &&
        entry.drills.includes(s.i),
    ),
  }));
  const step = steps.find((s) => !s.done) ?? steps.at(-1);
  if (!step) return;
  const count = steps.filter((s) => s.done).length;
  return { ...current, step, steps, count, options, next: next.skill };
}
