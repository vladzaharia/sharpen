import { type Position, positionName } from "../platform.ts";
import { type Exercise, type ExerciseId, exercises } from "./catalog.ts";

// Each exercise has one saved ID and dose. A second hockey application
// lets it appear in both libraries without duplicating a log or a favorite.
const shared: Partial<Record<ExerciseId, [focus: string, why: string]>> = {
  squat: [
    "Stance",
    "Start each descent with your weight even, as you would when getting set for a shot.",
  ],
  "split-squat": [
    "Recovery",
    "Use the front foot to bring your hips back over your base after a low save.",
  ],
  "reverse-lunge": [
    "Recovery",
    "Return the moving foot under your hip before you push in a new direction.",
  ],
  "step-up": [
    "Recovery",
    "Rising on the planted leg rehearses finding balance as you get back to your skates.",
  ],
  "side-lunge": [
    "Lateral push",
    "Shift back from the bent leg as you would push across the crease.",
  ],
  "hip-hinge": [
    "Stance",
    "Hinge at the hips to keep your hands forward in stance.",
  ],
  "single-leg-hinge": [
    "Recovery",
    "Steady your hips over the planted leg before bringing the other foot through.",
  ],
  bridge: [
    "Recovery",
    "Finish the hip extension evenly before you bring your feet under you.",
  ],
  "calf-raise": [
    "Lateral push",
    "Press through the whole forefoot for a short push.",
  ],
  "single-leg-balance": [
    "Recovery",
    "Control the supporting leg before moving the other skate to a new angle.",
  ],
  "push-up": [
    "Glove and blocker",
    "Keep your shoulders level as both arms return to the ready position.",
  ],
  "dead-bug": [
    "Tracking",
    "Keep your trunk steady while the arms and legs move independently.",
  ],
  "shoulder-tap": [
    "Glove and blocker",
    "Move one hand while keeping the opposite shoulder level.",
  ],
  "skater-bound": [
    "Lateral push",
    "Hold the landing before reversing direction as you would on a puck sent back across.",
  ],
  "goblet-squat": [
    "Stance",
    "Keep your hands forward and heels down as you lower into stance.",
  ],
  "band-walk": [
    "Crease footwork",
    "Keep your knees over the toes as the trailing foot follows your first step.",
  ],
  "band-press": [
    "Puck handling",
    "Extend your hands toward the pass without losing your base.",
  ],
  "band-row": [
    "Glove and blocker",
    "Draw the elbows back with relaxed shoulders as you gather the puck.",
  ],
  "fast-feet": [
    "Crease footwork",
    "Reset both feet between bursts to rehearse small corrections.",
  ],
  "chair-rise": [
    "Stance",
    "Set your feet before lowering and keep your weight even.",
  ],
  "wrist-curl": [
    "Puck handling",
    "Control the wrist through a short movement as you change the stick angle.",
  ],
  "toe-raise": [
    "Recovery",
    "Lift the toes to clear the floor before replacing your foot.",
  ],
  "wall-sit": [
    "Stride",
    "Practise keeping the same knee bend through several strides.",
  ],
  "wide-squat": [
    "Edges",
    "Share weight evenly before shifting it from one skate to the other.",
  ],
  "lateral-step-up": [
    "Edges",
    "Stay balanced over the outside leg as you change direction.",
  ],
  "heel-tap": [
    "Edges",
    "Practise bending one knee under control as you settle onto an edge.",
  ],
  shuffle: [
    "Quick starts",
    "Set your feet quickly before the first push toward a loose puck.",
  ],
  "inner-leg-lift": [
    "Stride",
    "Bring the recovering leg back under you between pushes.",
  ],
  "outer-leg-lift": [
    "Edges",
    "Keep your hips steady through a glide on one skate.",
  ],
  clamshell: ["Stride", "Hold the knee in line during the outward push."],
  "bridge-march": ["Stride", "Keep the pelvis steady as support changes feet."],
  "single-leg-bridge": [
    "Stride",
    "Finish a push through one leg with both hips level.",
  ],
  "bird-dog": [
    "Passing",
    "Keep your trunk steady as you reach to receive a pass.",
  ],
  "side-plank": [
    "Puck protection",
    "Control your upper body as you shield the puck to one side.",
  ],
  "front-plank": [
    "Puck protection",
    "Hold your trunk firm as your arms reach for the puck.",
  ],
  "bent-knee-raise": [
    "Quick starts",
    "Push through the forefoot with your knees bent on the first steps.",
  ],
  "band-abduction": [
    "Edges",
    "Keep the standing hip over the planted foot on a long glide.",
  ],
  "band-rotation": [
    "Passing",
    "Keep your shoulders down while your stick changes angle.",
  ],
  "band-pull": [
    "Shooting",
    "Draw the shoulder blades together as you load the stick.",
  ],
  "lateral-hop": [
    "Edges",
    "Settle over the landing leg before changing direction.",
  ],
  "staggered-hinge": [
    "Stride",
    "Load the lead hip without standing up at the start of a stride.",
  ],
  "band-squat": [
    "Stride",
    "Keep the knees following your toes as you push out.",
  ],
  "patience-shift": [
    "Puck protection",
    "Transfer weight from one side to the other while keeping the puck within reach.",
  ],
  "return-track": [
    "Passing",
    "Practise following a return pass without turning your feet away from the play.",
  ],
};

export function exerciseLabel(x: Exercise) {
  return shared[x.id] ? "Skaters and goalies" : positionName(x.role);
}

export function forPosition(
  x: Exercise,
  role?: Position,
): Exercise | undefined {
  if (!role || role === x.role) return x;
  const other = shared[x.id];
  if (!other) return;
  const original = exercises.find((move) => move.id === x.id);
  if (original?.role === role) return original;
  return { ...x, role, focus: other[0], why: other[1] };
}

export function otherPosition(x: Exercise) {
  return forPosition(x, x.role === "skater" ? "goalie" : "skater");
}

export function movementsFor(role?: Position) {
  return exercises.flatMap((x) => forPosition(x, role) ?? []);
}
