import { Matrix4, Quaternion, Vector3 } from "three";
import { JOINTS } from "../assets";
import { type Joint, type Pose, ready, UP } from "./rig";
import { solver } from "./solve";
import { P, type Stance } from "./stance";

function observations(name: Joint) {
  const left = name.startsWith("left");
  const ankle = left ? P.lAnkle : P.rAnkle;
  const knee = left ? P.lKnee : P.rKnee;
  const hip = left ? P.lHip : P.rHip;
  const wrist = left ? P.lWrist : P.rWrist;
  const elbow = left ? P.lElbow : P.rElbow;
  const shoulder = left ? P.lShoulder : P.rShoulder;
  if (/Foot|ToeCap/.test(name)) return [ankle, left ? P.lSkate : P.rSkate];
  if (/Pad|LowerLeg/.test(name)) return [knee, ankle];
  if (name.endsWith("UpperLeg")) return [hip, knee];
  if (/Hand|Thumb|Fingers/.test(name)) return [wrist];
  if (name.endsWith("LowerArm")) return [elbow, wrist];
  if (name.endsWith("UpperArm")) return [shoulder, elbow];
  if (name.endsWith("Shoulder")) return [shoulder];
  if (name === "neck") return [P.neck];
  if (name === "head") return [P.head, P.gaze];
  if (name === "stickBlade") return [P.heel, P.toe];
  if (name.startsWith("stick")) return [P.butt, P.heel];
  if (name === "chest" || name === "upperChest")
    return [P.lShoulder, P.rShoulder];
  return [P.lHip, P.rHip];
}

const sources = JOINTS.map(observations);

// The rail and toe cap follow different parts of the leg when standing.
// On a butterfly drop the rail rolls toward level, the inner edge seals to
// the ice, and the cap turns with the rail. Never assume a shot direction.
function pads() {
  const face = new Vector3(),
    across = new Vector3(),
    rail = new Vector3();
  const level = new Vector3(),
    forward = new Vector3(),
    side = new Vector3();
  const inside = new Vector3(),
    rotation = new Quaternion(),
    basis = new Matrix4();
  return ({ at, turn }: Pose, skin: Pose["turn"]) => {
    face.set(0, 0, 1).applyQuaternion(skin.upperChest).setY(0);
    if (face.lengthSq() < 1e-8) face.set(0, 0, 1);
    face.normalize();
    across.crossVectors(UP, face);
    for (const name of ["left", "right"] as const) {
      const sign = name === "left" ? 1 : -1;
      const ankle = at[`${name}Foot`],
        knee = at[`${name}LowerLeg`];
      const pad = at[`${name}Pad`],
        cap = at[`${name}ToeCap`];
      const tilt = turn[`${name}Pad`],
        toe = turn[`${name}ToeCap`];
      const fraction = Math.max(0, Math.min(1, (knee.y - 0.12) / 0.32));
      const down = 1 - fraction * fraction * (3 - 2 * fraction);
      rail.subVectors(knee, ankle).normalize();
      level.copy(rail).setY(0).normalize();
      rail
        .lerp(UP, 0.13 * (1 - down))
        .normalize()
        .lerp(level, down)
        .normalize();
      forward.copy(face).addScaledVector(rail, -rail.dot(face)).normalize();
      if (!forward.lengthSq() || !rail.lengthSq()) {
        rail.copy(across).multiplyScalar(-sign);
        forward.copy(face);
      }
      side.crossVectors(rail, forward).normalize();
      rotation.setFromRotationMatrix(basis.makeBasis(side, rail, forward));
      tilt.copy(skin[`${name}LowerLeg`]).slerp(rotation, 0.14 + 0.86 * down);
      const distance = inside.subVectors(knee, at.hips).dot(across) * sign;
      pad
        .copy(knee)
        .addScaledVector(across, sign * down * (0.183 - distance))
        .addScaledVector(face, 0.042 * down);
      pad.y += (0.143 - pad.y) * down;
      toe.copy(skin[`${name}Foot`]).slerp(tilt, down);
      cap
        .copy(UP)
        .applyQuaternion(tilt)
        .multiplyScalar(-0.44)
        .add(pad)
        .lerp(ankle, 1 - down)
        .addScaledVector(forward, 0.005 * down);
    }
  };
}

/** One writer can serve all actors of a role. offset is in floats. */
export function createMotion(inverseBinds: Float32Array, goalie: boolean) {
  const count = goalie ? JOINTS.length : JOINTS.length - 4;
  if (inverseBinds.length !== count * 16)
    throw new Error("Wrong skeleton size");
  const solve = solver(goalie);
  const fitPads = goalie ? pads() : null;
  const skin = {} as Pose["turn"];
  const bind = JOINTS.slice(0, count).map((name, index) => {
    const matrix = new Matrix4().fromArray(inverseBinds, 16 * index);
    skin[name] = new Quaternion();
    return {
      name,
      from: new Vector3().setFromMatrixPosition(matrix),
      turn: new Quaternion().setFromRotationMatrix(matrix).normalize(),
      points: sources[index] as number[],
    };
  });
  const pos = new Vector3();
  const render = (out: Float32Array, offset: number, stance: Stance) => {
    const pose = solve(stance);
    for (let i = 0; i < bind.length; i++) {
      const bone = bind[i] as (typeof bind)[number];
      const { name, points } = bone;
      // Pad frames need the lower leg and chest skin rotations above.
      if (name === "leftPad") fitPads?.(pose, skin);
      const q = pose.turn[name];
      skin[name]
        .multiplyQuaternions(q, bone.turn)
        .normalize()
        .toArray(out, offset);
      pos
        .copy(bone.from)
        .applyQuaternion(q)
        .add(pose.at[name])
        .toArray(out, offset + 4);
      let known = 0;
      for (const p of points) known += stance.known[p] as number;
      out[offset + 7] = 1 - known / points.length;
      offset += 8;
    }
  };
  const neutral = new Float32Array(count * 8);
  render(neutral, 0, ready(goalie));
  const yaw = new Quaternion(),
    turn = new Quaternion();
  return {
    write(
      out: Float32Array,
      offset: number,
      stance: Stance | null,
      heading = 0,
    ) {
      if (stance) return render(out, offset, stance);
      // The model faces +Z and headings on the rink run from +x to +y.
      yaw.setFromAxisAngle(UP, Math.PI / 2 + heading);
      for (let n = 0; n < neutral.length; n += 8) {
        turn
          .fromArray(neutral, n)
          .premultiply(yaw)
          .toArray(out, offset + n);
        pos
          .fromArray(neutral, n + 4)
          .applyQuaternion(yaw)
          .toArray(out, offset + n + 4);
        out[offset + n + 7] = 1;
      }
    },
  };
}
