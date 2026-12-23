import {
  type ExerciseId,
  exerciseIds,
  exercises,
} from "../../training/away/catalog";
import { relatedSkill } from "../../training/skills";
import { validSetup } from "../../training/summary";
import { goalieCounters, teachingSetup } from "./reads";
import type { HighlightKind } from "./replay-highlights";
import type { ReplayPlay } from "./replay-plays";
import { isMetric, type Metric, topics } from "./topics";

type Setup = { i: number; count: number; net: boolean; detail: string };

export type Lesson = {
  cue: string;
  check: string;
  ice: Setup;
  start?: Setup & { cue: string };
  away: number;
  awayFocus: string;
};

// A solo movement prepares for the partner drill. Keep the assigned setup
// separate so the rehearsal cannot stand in for completing the group task.
const rehearsals: Partial<Record<number, { i: number; cue: string }>> = {
  25: {
    i: 19,
    cue: "Check behind you. Vary your backward pushes halfway down the lane. Glide through the far gate.",
  },
  31: {
    i: 41,
    cue: "Look to the other cone. Push across once, stop square and hold for one second.",
  },
  48: {
    i: 28,
    cue: "Move out to the crease edge. Stop square to the cone and hold for one second.",
  },
  59: {
    i: 53,
    cue: "Use two small C-cuts and stop at each depth before backing out.",
  },
  60: {
    i: 40,
    cue: "Set your blade down in front and check it stays ahead of both toes as you move.",
  },
  62: {
    i: 40,
    cue: "Meet the post on your feet. Check the space by the near skate before pushing away.",
  },
  64: {
    i: 54,
    cue: "Use two markers. Stop square at the second marker before looking back toward the first.",
  },
  66: {
    i: 52,
    cue: "Find the marker beside an imaginary screen. Keep both skates on the shot line.",
  },
  65: {
    i: 55,
    cue: "Leave the post for the high marker. Hold your stop before you retreat.",
  },
  67: {
    i: 54,
    cue: "Look to the next marker before you push. Stop facing it on the arc.",
  },
  69: {
    i: 57,
    cue: "Pick a gate before moving your hands. Check that you return to stance after each pass.",
  },
  51: {
    i: 42,
    cue: "From the butterfly, look to one cone. Rise into a short push and stop facing it.",
  },
};

// Keep the check on ice. A movement at home cannot tell us how someone reads a play.
const focus: Partial<Record<ExerciseId, string>> = {
  squat:
    "For a balanced stop, bend at the hips and knees with both heels down.",
  "single-leg-balance":
    "Keep your hips level and your standing knee slightly bent, as on a glide.",
  "side-lunge":
    "Shift into one hip with both feet flat, as you would before a turn.",
  "band-press":
    "Keep your hips facing forward as you reach, like showing a target for a pass.",
  "split-squat":
    "For a steady shooting stance, keep your front heel down as you rise.",
  "skater-bound": exercises.find((x) => x.id === "skater-bound")?.easier,
  "single-leg-hinge":
    "Reach forward with level hips, like gathering a pass. Slide your back toes for balance.",
  "reverse-lunge":
    "Brake with the front leg, then push through that foot to change direction.",
  "shoulder-tap":
    "Keep your hips still as one hand moves, like reaching into a passing lane.",
  "calf-raise":
    "For a short push, rise evenly onto the balls of both feet and lower slowly.",
  "wide-squat": "Keep weight even on both feet as you lower into your stance.",
  "band-abduction":
    "Keep the standing knee slightly bent and your hips level as the other leg moves out.",
  "band-rotation":
    "Return your hands slowly with elbows close, like resetting your gloves.",
  "bridge-march":
    "Keep your hips level as you switch feet, like changing support legs between saves.",
  "bird-dog":
    "Keep your hips level and your gaze down as you reach with the opposite arm and leg.",
  shuffle:
    "Look first, then step. Bring your feet back to stance width before moving again.",
};

function lesson(
  ice: Lesson["ice"],
  cue: string,
  check: string,
): Lesson | undefined {
  // Drill 7 also has skater-only passing setups outside the goalie path.
  const id =
    ice.i === 7 && !ice.net ? "band-press" : relatedSkill(ice.i, ice.net)?.away;
  if (!id) return;
  // The step-and-balance version has no separate link. Open the beginner
  // balance exercise so the demonstration also keeps one foot grounded.
  const away = exerciseIds.indexOf(
    id === "skater-bound" ? "single-leg-balance" : id,
  );
  const awayFocus = focus[id] ?? exercises[away]?.target;
  if (away < 0 || !awayFocus) return;
  const result: Lesson = { cue, check, ice, away, awayFocus };
  const start = rehearsals[ice.i];
  if (start && validSetup(start.i, 1, ice.net))
    result.start = {
      ...start,
      count: 1,
      net: ice.net,
      detail: ice.net ? "1g" : "1s",
    };
  return result;
}

// The paired gap and chip drills rehearse one part of the full play.
// A third skater alone does not change the resolved instructions.
const checks: Record<Metric, string> = {
  postSeal:
    "Keep the short side closed through the low shot, then name the rebound lane.",
  steer:
    "Steer four of five slow passes through the outside gate on each side.",
  goaliePass:
    "Find the open stick on five of six feeds, then reset before the next pass.",
  scout16:
    "Watch the far gate until the puck leaves the passer’s blade. Close the lane from inside.",
  scout17:
    "Take two strides into a new lane and show a low target for the return pass.",
  onTime: "On a delay, curl wide and let the whole puck cross first.",
  offside:
    "On five entries, count how often the whole puck crosses before either skate.",
  touch: "Keep a playable pass in reach for two strides without slowing.",
  returning:
    "Check behind you before the gate. Stop between the attacker and the net.",
  change:
    "Wait for “deep and controlled” and “covered” before leaving the middle.",
  press1:
    "In the second set, carry through the inside gate only when it’s clear.",
  press2:
    "Wall winger, call before pickup and show your blade if open. Retriever, pass low if clear or up the wall if the middle closes. Hold if both lanes close. Count correct choices separately from catches.",
  ownClear: "Look inside before pickup and use the short pass when it’s open.",
  retrieval:
    "Count first passes that reach your partner’s blade when the lane is open.",
  finish: "Shoot low straight from a playable pass. Hold if the lane closes.",
  support: "Call your lane before pickup and show your blade when open.",
  goalieSet:
    "After the pass, face the puck and steady both skates before calling for the shot.",
  hold: "Count reachable slow feeds you cover on the first try. Call “loose” if the puck escapes.",
  reset:
    "On a playable rebound, get set on the new angle before calling “ready” again.",
  scout0:
    "Hold the middle until the pass leaves the blade, then step toward the far gate.",
  scout1: "Stay between the marked lane and the middle as you skate backward.",
  scout2:
    "Start on the pass. Reach the shooting lane by the catch and stop 10 feet short.",
  scout3:
    "Stay outside the crease with your blade in the passing lane at release.",
  scout4: "Show your blade before the pass and take the puck in stride.",
  scout5:
    "On six clear feeds, count how often the whole puck crosses first. In the full play, chip for a wing at speed. Turn back if they’re late.",
  scout6:
    "Sweep the stationary puck wide in one touch from outside the crease.",
  scout7:
    "Call “middle open” or “middle closed” before your partner picks up the puck.",
  scout8: "Check inside before pickup. Pass low only when the middle is clear.",
  scout9:
    "Put the gate in the center’s lane. Wait for the pass before stepping across.",
  scout10:
    "Stop a stride short of the cone. In the full play, let the carrier keep skating or slow down. When they slow, shorten your pushes and stay inside.",
  scout11:
    "At release, stay between the receiver and the net with your blade in the lane.",
  scout12:
    "Finish with your blade flat in the shot lane, at least 10 feet from the receiver.",
  scout13:
    "Without a call, keep the puck. Pass back only if the caller is open.",
  scout14:
    "On “turnover”, get between the route your partner points to and the net.",
  scout15: "Stay inside the marked route and finish balanced in your own lane.",
};

const counterChecks: Partial<Record<Metric, string>> = {
  scout7: "Stop the rim within reach, pass and return around the free post.",
  scout10:
    "Stop when the carrier stops. Count extra drifting steps before each restart.",
  scout11:
    "Name the open player on the far side and stop square to the receiver without drifting past.",
  scout12: "Get square before the high player settles the puck. No shots.",
  scout13:
    "Wait for the open blade and keep the pass clear of the closed lane.",
  scout14: "Stay centered and match the rush through each change of speed.",
  scout16:
    "Call the open side before the puck leaves your stick, then get back on angle.",
  scout17: "Count rebounds that clear the inside lane before a second touch.",
  scout1: "Face each cone at the same depth and hold the stop for one second.",
  scout2:
    "Find the puck around the screen and call its side before the screen clears. No shots.",
  scout3:
    "Keep your pad on the post until the pass leaves, then face the puck at the catch.",
  scout6: "Count low shots you cover or steer away from the middle.",
};

export function topicLesson(
  key: Metric,
  goalieCounter = false,
): Lesson | undefined {
  if (!isMetric(key)) return;
  const ice = teachingSetup(key, goalieCounter);
  if (!ice) return;
  const cue = goalieCounter ? goalieCounters[key]?.action : topics[key].action;
  const check = goalieCounter ? counterChecks[key] : checks[key];
  if (cue && check) return lesson(ice, cue, check);
}

type Study = { i: number; count: number; cue: string; check: string };

// A highlight gives the viewer a place to look. The action belongs to the
// next practice, independent of who was on screen or how the play ended.
const skaterStudies: Record<HighlightKind, Study> = {
  pass: {
    i: 24,
    count: 2,
    cue: "Watch for a lane to pass the puck back.",
    check: "After passing, skate two strides into space and show your blade.",
  },
  goal: {
    i: 6,
    count: 2,
    cue: "Look back from the net for space to receive and shoot.",
    check:
      "Show a target before the pass. Shoot low from the catch only if clear.",
  },
  save: {
    i: 35,
    count: 1,
    cue: "Follow the puck near the crease. Look for a clear path to the corner.",
    check: "From outside the crease, sweep a loose puck wide in one touch.",
  },
  shot: {
    i: 6,
    count: 1,
    cue: "Trace the lane from the puck to a low target inside the posts.",
    check:
      "From a standstill, send a low shot into the far half of an empty net.",
  },
  block: {
    i: 33,
    count: 3,
    cue: "Watch the space between the puck and the net before release.",
    check:
      "On a pass, stop at least 10 feet short with your blade in the lane. No shots.",
  },
  takeaway: {
    i: 32,
    count: 2,
    cue: "Look for a passing lane a stick could reach without a lunge.",
    check: "Wait for the pass, then step toward the gate with your blade flat.",
  },
  deke: {
    i: 11,
    count: 1,
    cue: "Compare the shoulder movement with the puck’s path.",
    check:
      "Shift the puck across before the line and carry it through the gate.",
  },
  rush: {
    i: 27,
    count: 3,
    cue: "Look behind the lead skater for a second passing option.",
    check: "Stay behind both wings as you catch the puck and pass it on.",
  },
  contact: {
    i: 16,
    count: 1,
    cue: "Look for space to slow down or turn away before paths meet.",
    check: "In a clear lane, stop short of the line and hold for two seconds.",
  },
  recovery: {
    i: 1,
    count: 2,
    cue: "Look around the loose puck for pressure and a short passing lane.",
    check: "Check inside before touching the puck. Hold if both routes close.",
  },
};

// A pass away from the crease can illustrate a goalie read. Give direct
// chances priority and keep this extra lesson tied to an indexed play.
export function goalieContext(kind: HighlightKind) {
  return kind === "pass" || kind === "block" || kind === "recovery";
}

const goalieStudies: Partial<Record<HighlightKind, Study>> = {
  pass: {
    i: 64,
    count: 3,
    cue: "Watch the receiving stick and check where a return pass could go.",
    check:
      "On each give-and-go, turn the head before the feet and stop square at both ends of the pass.",
  },
  block: {
    i: 66,
    count: 3,
    cue: "Look for the release beside the player in the shooting lane. Where does the puck reappear?",
    check:
      "Call the puck side as the screen crosses. Keep both feet on the shot line.",
  },
  recovery: {
    i: 69,
    count: 3,
    cue: "Pause before the loose puck is collected. Which passing lanes are open?",
    check:
      "Find the open blade before the puck arrives, pass to it and return square to the crease.",
  },
  goal: {
    i: 31,
    count: 3,
    cue: "Follow the line from the puck to the center of the net.",
    check:
      "After a pass across, set both feet and face the puck before calling “ready”.",
  },
  save: {
    i: 30,
    count: 2,
    cue: "Look for the puck near the crease and open space to either side.",
    check:
      "On one low shot, cover a reachable puck or steer it wide and turn to it.",
  },
  shot: {
    i: 45,
    count: 2,
    cue: "Look at the angle from the puck to the net just before release.",
    check:
      "At each stop, have your partner check that you face the puck. No shots.",
  },
  deke: {
    i: 45,
    count: 2,
    cue: "Follow the puck and compare its path with the shoulders.",
    check:
      "Finish each shuffle with your chest, toes and stick facing the puck.",
  },
  rush: {
    i: 47,
    count: 2,
    cue: "Watch the distance between the puck and the crease as the play moves in.",
    check:
      "Match the approach and stop at the crease edge as your partner stops.",
  },
};

function study({ i, count, cue, check }: Study, net: boolean) {
  if (!validSetup(i, count, net)) return;
  return lesson(
    { i, count, net, detail: `${count}${net ? "g" : "s"}` },
    cue,
    check,
  );
}

export function highlightLesson(
  kind: HighlightKind,
  goalie = false,
): Lesson | undefined {
  const studies = goalie ? goalieStudies : skaterStudies;
  const choice = Object.hasOwn(studies, kind) && studies[kind];
  if (choice) return study(choice, goalie);
}

export function playLesson({
  cue,
  rep,
  drill,
  count,
}: Pick<ReplayPlay, "cue" | "rep" | "drill" | "count">): Lesson | undefined {
  if (
    typeof cue !== "string" ||
    !cue.trim() ||
    typeof rep !== "string" ||
    !rep.trim()
  )
    return;
  return study({ i: drill, count, cue, check: rep }, false);
}
