import { Quaternion, Vector3 } from "three";
import { JOINTS } from "../assets";
import { dimensions, newStance, P } from "./stance";

export type Joint = (typeof JOINTS)[number];
export type Pose = {
  at: Record<Joint, Vector3>;
  turn: Record<Joint, Quaternion>;
};
export function newPose(): Pose {
  return {
    at: Object.fromEntries(JOINTS.map((n) => [n, new Vector3()])) as Pose["at"],
    turn: Object.fromEntries(
      JOINTS.map((n) => [n, new Quaternion()]),
    ) as Pose["turn"],
  };
}

export const UP = new Vector3(0, 1, 0);
export const LEFT = new Vector3(1, 0, 0);
export const lengths = {
  thigh: 0.45,
  shank: 0.44,
  upperArm: 0.3,
  forearm: 0.27,
  hip: 0.11,
  ankle: 0.12,
};
export const trunk = {
  along: new Vector3(0, 0.76604, 0.64279),
  thorax: new Vector3(0, 1.17422, 0.20898),
};
export const skull = {
  along: new Vector3(0, 0.97815, 0.20791),
  ahead: new Vector3(0, -0.20791, 0.97815),
};
export const bladeAlong = new Vector3(1, 0, 1).normalize();

// These are the pivots of the bent reference skeleton used when binding
// the assets, in metres (+Y up, +Z forward). The meshes' own rest frames
// differ. The packed inverse binds perform that conversion exactly once.
export const rest = newPose().at;
rest.hips.set(0, 0.81418, -0.09313);
rest.spine.set(0, 0.89078, -0.02885);
rest.chest.set(0, 0.99037, 0.05471);
rest.upperChest.set(0, 1.08996, 0.13827);
rest.neck.set(0, 1.1972, 0.22826);
rest.head.set(0, 1.32419, 0.27685);
rest.stick.set(0.75, 0.02, -0.6);
rest.stickLower.set(0.75, 0.02, 0.25);
rest.stickBlade.set(0.75, 0.02, 0.842);
rest.hemFront.set(0, 0.81735, 0.10534);
rest.hemBack.set(0, 1.01018, -0.12447);

export const sides = (["right", "left"] as const).map((name, i) => {
  const sign = i === 0 ? -1 : 1;
  const suffix = i === 0 ? "Right" : "Left";
  rest[`${name}Shoulder`].set(sign * 0.035, 1.15124, 0.1897);
  rest[`${name}UpperArm`].set(sign * 0.2, 1.1589, 0.19613);
  rest[`${name}LowerArm`].set(sign * 0.35003, 0.90085, 0.22613);
  rest[`${name}Hand`].set(sign * 0.25577, 0.79312, 0.45506);
  rest[`${name}Fingers1`].set(sign * 0.2302, 0.75122, 0.54866);
  rest[`${name}Fingers2`].set(sign * 0.19073, 0.74205, 0.55521);
  rest[`${name}Thumb`].set(sign * 0.22364, 0.80726, 0.50156);
  rest[`${name}UpperLeg`].set(sign * 0.11, 0.81418, -0.09313);
  rest[`${name}LowerLeg`].set(sign * 0.19, 0.50105, 0.22);
  rest[`${name}Foot`].set(sign * 0.19, 0.12, 0);
  rest[`hem${suffix}`].set(sign * 0.2, 0.91377, -0.00957);
  rest[`hemFront${suffix}`].set(sign * 0.14142, 0.84559, 0.07168);
  rest[`hemBack${suffix}`].set(sign * 0.14142, 0.98194, -0.09082);
  return {
    name,
    sign,
    points:
      i === 0
        ? {
            hip: P.rHip,
            knee: P.rKnee,
            ankle: P.rAnkle,
            shoulder: P.rShoulder,
            elbow: P.rElbow,
            wrist: P.rWrist,
          }
        : {
            hip: P.lHip,
            knee: P.lKnee,
            ankle: P.lAnkle,
            shoulder: P.lShoulder,
            elbow: P.lElbow,
            wrist: P.lWrist,
          },
    thumbAxis: new Vector3(-sign * 0.15192, 0.91695, 0.36895),
    handAxis: new Vector3(-sign * 0.34913, -0.399, 0.84788),
    skateAxis: new Vector3(sign * 0.13917, 0, 0.99027),
  };
});

// A static, balanced hockey stance. No clock, cadence or presumed direction
// of motion. It is cached once per model, then rotated as a whole.
export function ready(goalie: boolean) {
  const s = newStance();
  for (const [side, { name, points, sign }] of sides.entries()) {
    rest[`${name}Foot`].toArray(s.points, points.ankle * 3);
    rest[`${name}LowerLeg`].toArray(s.points, points.knee * 3);
    rest[`${name}UpperLeg`].toArray(s.points, points.hip * 3);
    rest[`${name}UpperArm`].toArray(s.points, points.shoulder * 3);
    rest[`${name}LowerArm`].toArray(s.points, points.elbow * 3);
    rest[`${name}Hand`].toArray(s.points, points.wrist * 3);
    s.skates.set([sign * 0.13917, 0.99027], side * 2);
    if (goalie) {
      s.points.set([sign * 0.38, 0.12, -0.08], points.ankle * 3);
      s.points.set([sign * 0.27, 0.46, 0.18], points.knee * 3);
      s.points.set([sign * 0.11, 0.76, -0.1], points.hip * 3);
    }
  }
  s.points.set([0, 1.25083, 0.27326], P.neck * 3);
  s.points.set([0, 1.53449, 0.33355], P.head * 3);
  s.look.set([0, -0.15, 0.989]);
  s.onIce.fill(1);
  s.stick = 1;
  s.hold.set(goalie ? [1, 0] : [1, 1]);
  const { shaft, blade } = dimensions(goalie);
  const butt = goalie
    ? new Vector3(-0.46, 1.22, 0.38)
    : new Vector3(0.19, 1.05, 0.49);
  const heel = new Vector3(goalie ? -0.14 : -0.7, blade, 0);
  heel.z =
    butt.z +
    Math.sqrt(shaft ** 2 - (heel.x - butt.x) ** 2 - (heel.y - butt.y) ** 2);
  butt.toArray(s.points, P.butt * 3);
  heel.toArray(s.points, P.heel * 3);
  heel
    .clone()
    .add(new Vector3(goalie ? 0.28 : -0.18, 0, goalie ? 0.06 : 0.23))
    .toArray(s.points, P.toe * 3);
  if (goalie) {
    s.points.set([-0.32, 0.73, 0.47], P.rWrist * 3);
    s.points.set([0.43, 1.04, 0.53], P.lWrist * 3);
  } else {
    butt
      .clone()
      .lerp(heel, 0.48 / shaft)
      .toArray(s.points, P.rWrist * 3);
    butt
      .clone()
      .lerp(heel, 0.09 / shaft)
      .toArray(s.points, P.lWrist * 3);
  }
  return s;
}
