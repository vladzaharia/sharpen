// A stance in, a posed skeleton out: where every bone stands and how it is
// turned, in the rink's own space (meters, +Y up). Bones keep their length,
// blades stand on the ice, hands hold the shaft.
import { Matrix4, Quaternion, Vector3 } from "three";
import { P, type Stance } from "./track";

export type Rig = {
  lengths: Record<string, number>;
  bones: { name: string; parent: string | null; head: number[]; tail: number[] }[];
  joints: Record<string, number[]>;
  frames: Record<string, Record<string, number[]>>;
};

export type Posed = {
  /** By bone. Where the bone's joint is. */
  at: Record<string, Vector3>;
  /** By bone. Its turn from the bind pose. */
  turn: Record<string, Quaternion>;
};

/** What the kind of player changes. */
export type Build = {
  /** Butt to heel. */
  shaft: number;
  /** Heel of the stick above its lowest edge, on the ice. */
  blade: number;
};
export const SKATER: Build = { shaft: 1.442, blade: 0.035 };
export const GOALIE: Build = { shaft: 1.3, blade: 0.045 };

const UP = new Vector3(0, 1, 0);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ramp = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** From the rig's own axes (z up, facing -y) to glTF's. */
const flat = (v: number[]) =>
  new Vector3(v[0] as number, v[2] as number, -(v[1] as number));

/** The turn whose first axis is `x` and whose second is as near `y` as can be. */
function basis(x: Vector3, y: Vector3, into = new Quaternion()) {
  const a = x.clone().normalize();
  const b = y.clone().addScaledVector(a, -y.dot(a));
  if (b.lengthSq() < 1e-8) {
    b.set(Math.abs(a.y) < 0.9 ? 0 : 1, Math.abs(a.y) < 0.9 ? 1 : 0, 0);
    b.addScaledVector(a, -b.dot(a));
  }
  b.normalize();
  const c = new Vector3().crossVectors(a, b);
  return into.setFromRotationMatrix(new Matrix4().makeBasis(a, b, c));
}

/** The middle joint of a limb: its place when the end is at `to`, bent toward `pole`. */
function bend(from: Vector3, to: Vector3, pole: Vector3, a: number, b: number) {
  const line = to.clone().sub(from);
  const far = clamp(line.length(), Math.abs(a - b) + 0.02, (a + b) * 0.9985);
  line.normalize();
  const along = (a * a + far * far - b * b) / (2 * far);
  const out = Math.sqrt(Math.max(0, a * a - along * along));
  const side = pole.clone().sub(from);
  side.addScaledVector(line, -side.dot(line));
  if (side.lengthSq() < 1e-6) side.set(line.z, 0, -line.x);
  side.normalize();
  return {
    middle: from.clone().addScaledVector(line, along).addScaledVector(side, out),
    end: from.clone().addScaledVector(line, far),
  };
}

export function solver(rig: Rig, build: Build = SKATER) {
  const L = rig.lengths as Record<
    "thigh" | "shank" | "upperArm" | "forearm" | "shoulder" | "hip" | "ankle" | "crown",
    number
  >;
  const rest = Object.fromEntries(
    rig.bones.map((bone) => [bone.name, flat(bone.head)]),
  ) as Record<string, Vector3>;
  const joint = (name: string) => rest[name] as Vector3;
  const frame = (name: string) =>
    Object.fromEntries(
      Object.entries(rig.frames[name] as Record<string, number[]>).map(([k, v]) => [k, flat(v)]),
    ) as Record<string, Vector3>;
  const trunk = frame("trunk") as Record<"along" | "ahead" | "thorax", Vector3>;
  const skull = frame("head") as Record<"along" | "ahead", Vector3>;
  const left = new Vector3(1, 0, 0);

  // The bind pose's own bases, turned back once.
  const back = (x: Vector3, y: Vector3) => basis(x, y).invert();
  const restTrunk = back(left, trunk.along);
  const restHead = back(skull.ahead, skull.along);
  const sides = (["right", "left"] as const).map((name, i) => {
    const hand = frame(`${name}Hand`) as Record<"at" | "along" | "thumb" | "palm" | "grip", Vector3>;
    const foot = frame(`${name}Foot`) as Record<"at" | "along" | "up", Vector3>;
    const [hip, knee, ankle] = ["UpperLeg", "LowerLeg", "Foot"].map((n) => joint(name + n)) as [Vector3, Vector3, Vector3];
    const [shoulder, elbow, wrist] = ["UpperArm", "LowerArm", "Hand"].map((n) => joint(name + n)) as [Vector3, Vector3, Vector3];
    const legPole = knee.clone().sub(hip).cross(ankle.clone().sub(knee));
    const armPole = elbow.clone().sub(shoulder).cross(wrist.clone().sub(elbow));
    const fingers = new Vector3().crossVectors(hand.thumb, hand.along);
    return {
      name,
      sign: i === 0 ? -1 : 1,
      points: i === 0
        ? { hip: P.rHip, knee: P.rKnee, ankle: P.rAnkle, shoulder: P.rShoulder, elbow: P.rElbow, wrist: P.rWrist }
        : { hip: P.lHip, knee: P.lKnee, ankle: P.lAnkle, shoulder: P.lShoulder, elbow: P.lElbow, wrist: P.lWrist },
      thigh: back(knee.clone().sub(hip), legPole),
      shank: back(ankle.clone().sub(knee), legPole),
      upper: back(elbow.clone().sub(shoulder), armPole),
      fore: back(wrist.clone().sub(elbow), armPole),
      hand: back(hand.along, hand.thumb),
      foot: back(foot.along, foot.up),
      // From the wrist to the middle of the shaft, along the hand and into the palm.
      reach: hand.grip.clone().sub(hand.at).dot(hand.along),
      deep: hand.grip.clone().sub(hand.at).dot(hand.palm),
      // +1 when thumb x along points out of the palm.
      palm: Math.sign(fingers.dot(hand.palm)) || 1,
      clavicle: shoulder.clone().sub(joint(`${name}Shoulder`)),
    };
  }) as [Side, Side];
  type Side = {
    name: "right" | "left"; sign: number;
    points: Record<"hip" | "knee" | "ankle" | "shoulder" | "elbow" | "wrist", number>;
    thigh: Quaternion; shank: Quaternion; upper: Quaternion; fore: Quaternion; hand: Quaternion; foot: Quaternion;
    reach: number; deep: number; palm: number; clavicle: Vector3;
  };
  const stickAlong = joint("stickBlade").clone().sub(joint("stick")).normalize();
  const bladeAlong = flat((rig.bones.find((b) => b.name === "stickBlade") as Rig["bones"][number]).tail)
    .sub(joint("stickBlade"))
    .normalize();
  const restStick = back(stickAlong, bladeAlong);
  const restBlade = back(bladeAlong, stickAlong);
  const lowerPart = joint("stickLower").distanceTo(joint("stick")) / joint("stickBlade").distanceTo(joint("stick"));
  const chain = ["spine", "chest", "upperChest"] as const;
  const hems = rig.bones.filter((b) => b.name.startsWith("hem")).map((b) => b.name);
  const small = rig.bones.filter((b) => /Fingers|Thumb/.test(b.name));

  const newPose = (): Posed => ({
    at: Object.fromEntries(rig.bones.map((b) => [b.name, new Vector3()])),
    turn: Object.fromEntries(rig.bones.map((b) => [b.name, new Quaternion()])),
  });

  function solve(stance: Stance, into: Posed = newPose()): Posed {
    const { at, turn } = into as {
      at: Record<string, Vector3>;
      turn: Record<string, Quaternion>;
    };
    const p = (n: number) => new Vector3().fromArray(stance.points, 3 * n);
    const place = (name: string) => at[name] as Vector3;
    const way = (name: string) => turn[name] as Quaternion;
    /** Where something turns to; `seen` for a stance that does not say. */
    const goes = (n: number, seen: Vector3) => {
      const said = new Vector3().fromArray(stance.ways, 3 * n);
      return said.lengthSq() > 0.01 ? said : seen;
    };
    const mid = (a: Vector3, b: Vector3) => a.clone().add(b).multiplyScalar(0.5);

    // 1. Feet first: where each blade stands, and how it leans with the shin.
    const hips = mid(p(P.rHip), p(P.lHip));
    const feet = sides.map((side, i) => {
      const ankle = p(side.points.ankle);
      const knee = p(side.points.knee);
      const on = stance.onIce[i] as number;
      const ahead = new Vector3(stance.skates[2 * i], 0, stance.skates[2 * i + 1]).normalize();
      const shin = knee.clone().sub(ankle).normalize();
      // In the air the toe hangs with the shin; on the ice the steel lies flat.
      const lift = 1 - on;
      const fall = Math.asin(clamp(shin.dot(ahead), -1, 1));
      ahead.y = -Math.sin(clamp(fall - 0.5, -0.5, 0.7)) * lift * 0.8;
      ahead.normalize();
      // A stiff boot leans as the shin leans to the side.
      const across = new Vector3().crossVectors(UP, ahead).normalize();
      const lean = clamp(Math.atan2(shin.dot(across), Math.max(0.2, shin.y)), -0.75, 0.75) * 0.9;
      const up = new Vector3().crossVectors(ahead, across).normalize();
      if (up.y < 0) up.negate();
      up.applyAxisAngle(ahead, 0).multiplyScalar(Math.cos(lean)).addScaledVector(across, Math.sin(lean)).normalize();
      const stand = L.ankle * up.y;
      ankle.y = Math.max(stand, stand + (ankle.y - 0.13) * lift);
      return { ankle, ahead, up };
    }) as [Foot, Foot];
    type Foot = { ankle: Vector3; ahead: Vector3; up: Vector3 };

    // 2. Hips. They come down when a leg would have to stretch.
    const across = p(P.lHip).sub(p(P.rHip)).normalize();
    const reach = (L.thigh + L.shank) * 0.994;
    for (let round = 0; round < 3; round++)
      for (const [i, side] of sides.entries()) {
        const socket = hips.clone().addScaledVector(across, side.sign * L.hip);
        const to = (feet[i] as Foot).ankle.clone().sub(socket);
        const over = to.length() - reach;
        if (over > 0) hips.addScaledVector(to.normalize(), over * 0.9);
      }
    const thoraxSeen = mid(p(P.rShoulder), p(P.lShoulder));
    const spineUp = thoraxSeen.clone().sub(mid(p(P.rHip), p(P.lHip))).normalize();
    // The shoulders' joints lie a little under the top of the trunk.
    const wide = p(P.lShoulder).sub(p(P.rShoulder)).normalize();
    const hipTurn = basis(across, spineUp).multiply(restTrunk);
    // The upper back follows the neck a little.
    const nape = p(P.neck).sub(thoraxSeen).normalize();
    const chestUp = spineUp.clone().multiplyScalar(0.86).addScaledVector(nape, 0.14).normalize();
    const chestTurn = basis(wide.addScaledVector(across, 0.15).normalize(), chestUp).multiply(restTrunk);
    place("root").set(hips.x, 0, hips.z);
    way("root").identity();
    place("hips").copy(hips);
    way("hips").copy(hipTurn);
    let before = "hips";
    for (const [i, name] of chain.entries()) {
      way(name).slerpQuaternions(hipTurn, chestTurn, [0.3, 0.68, 1][i] as number);
      place(name)
        .copy(joint(name))
        .sub(joint(before))
        .applyQuaternion(way(before))
        .add(place(before));
      before = name;
    }
    // What the trunk still misses of the film's shoulders is shared along the spine.
    const thorax = trunk.thorax.clone().sub(joint("upperChest")).applyQuaternion(chestTurn).add(place("upperChest"));
    const miss = thoraxSeen.addScaledVector(chestUp, 0.02).sub(thorax).clampLength(0, 0.06);
    for (const [i, name] of chain.entries()) place(name).addScaledVector(miss, [0.25, 0.6, 1][i] as number);
    thorax.add(miss);

    // 3. Head: its lean from the film, its look ahead.
    const headUp = p(P.head).sub(p(P.neck)).normalize().addScaledVector(UP, 0.12).normalize();
    const look = new Vector3().fromArray(stance.look);
    const headTurn = basis(look.clone().addScaledVector(headUp, -look.dot(headUp) * 0.6), headUp).multiply(restHead);
    // No neck turns further than this against the chest.
    const angle = chestTurn.angleTo(headTurn);
    if (angle > 1.15) headTurn.slerpQuaternions(chestTurn, headTurn.clone(), 1.15 / angle);
    way("neck").slerpQuaternions(chestTurn, headTurn, 0.45);
    way("head").copy(headTurn);
    place("neck").copy(joint("neck")).sub(joint("upperChest")).applyQuaternion(chestTurn).add(place("upperChest"));
    place("head").copy(joint("head")).sub(joint("neck")).applyQuaternion(way("neck")).add(place("neck"));

    // 4. Legs.
    for (const [i, side] of sides.entries()) {
      const { name } = side;
      const foot = feet[i] as Foot;
      const socket = hips.clone().addScaledVector(across, side.sign * L.hip);
      const { middle, end } = bend(socket, foot.ankle, goes(2 + i, p(side.points.knee).sub(socket)).add(socket), L.thigh, L.shank);
      const [down, on] = [middle.clone().sub(socket), end.clone().sub(middle)];
      const pole = down.clone().cross(on);
      if (pole.lengthSq() < 1e-6) pole.copy(across);
      place(`${name}UpperLeg`).copy(socket);
      place(`${name}LowerLeg`).copy(middle);
      place(`${name}Foot`).copy(end);
      basis(down, pole, way(`${name}UpperLeg`)).multiply(side.thigh);
      basis(on, pole, way(`${name}LowerLeg`)).multiply(side.shank);
      basis(foot.ahead, foot.up, way(`${name}Foot`)).multiply(side.foot);
    }

    // 5. The stick, then the hands on it.
    const sockets = sides.map((side) =>
      side.clavicle
        .clone()
        .applyQuaternion(chestTurn)
        .add(joint(`${side.name}Shoulder`).clone().sub(joint("upperChest")).applyQuaternion(chestTurn).add(place("upperChest"))),
    ) as [Vector3, Vector3];
    const outward = left.clone().applyQuaternion(chestTurn);
    const chestAhead = outward.clone().cross(chestUp).normalize();
    // A trunk in its clothes takes room: what lies in it is brought out, mostly to the front.
    const seat = hips.clone();
    const spine = thorax.clone().sub(seat);
    const outside = (point: Vector3, room: number) => {
      const along = clamp(point.clone().sub(seat).dot(spine) / spine.lengthSq(), -0.1, 0.95);
      const from = point.clone().sub(seat).addScaledVector(spine, -along);
      const [f, l] = [from.dot(chestAhead) / (0.2 + room), from.dot(outward) / (0.25 + room)];
      const inside = 1.12 - Math.hypot(f, l);
      if (inside <= 0) return new Vector3();
      // Softly at the edge, and not for what is behind the back.
      const deep = (inside * inside) / (inside + 0.15) * ramp(-0.8, -0.3, f);
      const [wayF, wayL] = [f + 0.6, l];
      const n = Math.hypot(wayF, wayL) || 1;
      return new Vector3().addScaledVector(chestAhead, (deep * (0.2 + room) * wayF) / n).addScaledVector(outward, (deep * (0.25 + room) * wayL) / n);
    };
    const butt = p(P.butt);
    const heel = p(P.heel);
    const shaft = heel.clone().sub(butt).normalize();
    const has = stance.stick > 0;
    const low = stance.shoots === "right" ? 0 : 1;
    const holds = [0, 1].map((i) => (has ? (stance.hold[i] as number) : 0)) as [number, number];
    const spots = [0.1, 0.45];
    if (has) {
      heel.copy(butt).addScaledVector(shaft, build.shaft);
      // A blade near the ice lies on it.
      const near = 1 - ramp(0.05, 0.22, heel.y - build.blade);
      heel.y = Math.max(build.blade, heel.y + (build.blade - heel.y) * near);
      shaft.copy(heel).sub(butt).normalize();
      butt.copy(heel).addScaledVector(shaft, -build.shaft);
      for (const [i, side] of sides.entries()) {
        const along = p(side.points.wrist).sub(butt).dot(shaft);
        spots[i] = i === low ? clamp(along, 0.3, 0.95) : clamp(along, 0.05, 0.2);
      }
      // Both hands stand clear of the body: the shaft moves out, its heel stays.
      for (let round = 0; round < 2; round++)
        for (const [i] of sides.entries()) {
          if ((holds[i] as number) < 0.05) continue;
          const push = outside(butt.clone().addScaledVector(shaft, spots[i] as number), 0.07).multiplyScalar(holds[i] as number);
          if (push.lengthSq() < 1e-8) continue;
          butt.addScaledVector(push, build.shaft / (build.shaft - (spots[i] as number)));
          shaft.copy(heel).sub(butt).normalize();
          butt.copy(heel).addScaledVector(shaft, -build.shaft);
        }
      // The top hand never lets go for want of an inch: the butt comes to it.
      const top = 1 - low;
      const from = sockets[top] as Vector3;
      const grip = butt.clone().addScaledVector(shaft, spots[top] as number);
      const over = grip.distanceTo(from) - (L.upperArm + L.forearm) * 1.12;
      if (over > 0 && (holds[top] as number) > 0.5) {
        butt.addScaledVector(from.clone().sub(grip).normalize(), over);
        shaft.copy(heel).sub(butt).normalize();
        butt.copy(heel).addScaledVector(shaft, -build.shaft);
      }
    }
    for (const [i, side] of sides.entries()) {
      const { name } = side;
      const socket = sockets[i] as Vector3;
      const seen = p(side.points.wrist);
      seen.add(outside(seen, 0.05));
      const elbow = goes(i, p(side.points.elbow).sub(socket));
      // An elbow in the clothes of the trunk comes out of them.
      const reachTo = (wrist: Vector3) => {
        const pole = elbow.clone().normalize().multiplyScalar(0.15).add(socket);
        const straight = bend(socket, wrist, pole, L.upperArm, L.forearm);
        const push = outside(straight.middle, 0.05);
        return push.lengthSq() < 1e-8 ? straight : bend(socket, wrist, pole.add(push), L.upperArm, L.forearm);
      };
      const hold = holds[i] as number;
      const along = new Vector3();
      const thumb = new Vector3();
      const wrist = seen.clone();
      let arm = reachTo(wrist);
      if (hold > 0.01) {
        let spot = spots[i] as number;
        // A hand that cannot reach slides along the shaft to where it can.
        const far = (L.upperArm + L.forearm + side.reach * 0.6) * 0.985;
        const foot = socket.clone().sub(butt).dot(shaft);
        // Softly where the shaft goes out of reach, so that the hand never leaps along it.
        const room = far * far - (socket.distanceToSquared(butt) - foot * foot);
        const wide = Math.sqrt((room + Math.hypot(room, 0.04)) / 2);
        spot = clamp(spot, Math.max(0.05, foot - wide), Math.max(0.05, foot + wide));
        const grip = butt.clone().addScaledVector(shaft, spot);
        const down = goes(4 + i, shaft);
        for (let round = 0; round < 3; round++) {
          // The hand goes on from the forearm, its thumb where it was led to; then the
          // wrist bends until the thumb lies along the shaft, as far as a wrist does.
          along.copy(grip).sub(arm.middle).normalize();
          thumb.copy(down).addScaledVector(along, -down.dot(along)).normalize();
          const off = thumb.angleTo(shaft);
          const by = Math.min(off, 0.95) * (1 - ramp(1.6, 2.7, off));
          const hinge = thumb.clone().cross(shaft);
          if (hinge.lengthSq() > 1e-8) {
            hinge.normalize();
            along.applyAxisAngle(hinge, by);
            thumb.applyAxisAngle(hinge, by);
          }
          const palm = new Vector3().crossVectors(thumb, along).multiplyScalar(side.palm);
          wrist.copy(grip).addScaledVector(along, -side.reach).addScaledVector(palm, -side.deep);
          arm = reachTo(wrist);
        }
        if (hold < 0.99) {
          wrist.lerp(seen, 1 - hold);
          arm = reachTo(wrist);
        }
      }
      const [up, on] = [arm.middle.clone().sub(socket), arm.end.clone().sub(arm.middle)];
      const hinge = up.clone().cross(on);
      if (hinge.lengthSq() < 1e-6) hinge.copy(wide);
      const base = place(`${name}Shoulder`);
      base.copy(joint(`${name}Shoulder`)).sub(joint("upperChest")).applyQuaternion(chestTurn).add(place("upperChest"));
      // The shoulder blade goes a little with a lifted or reaching arm.
      const lifted = new Quaternion().setFromUnitVectors(
        side.clavicle.clone().applyQuaternion(chestTurn).normalize(),
        socket.clone().addScaledVector(up, 0.12).sub(base).normalize(),
      );
      way(`${name}Shoulder`).copy(lifted).multiply(chestTurn);
      place(`${name}UpperArm`).copy(socket);
      place(`${name}LowerArm`).copy(arm.middle);
      place(`${name}Hand`).copy(arm.end);
      basis(up, hinge, way(`${name}UpperArm`)).multiply(side.upper);
      basis(on, hinge, way(`${name}LowerArm`)).multiply(side.fore);
      // A free hand goes straight on from its arm.
      const hand = basis(on, goes(4 + i, on.clone().cross(outward)), way(`${name}Hand`));
      if (hold > 0.01) hand.slerp(basis(along, thumb), hold);
      hand.multiply(side.hand);
    }
    // Fingers stay closed as they were built; a hand that lets go opens a little.
    for (const bone of small) {
      const parent = bone.parent as string;
      const i = bone.name.startsWith("right") ? 0 : 1;
      const side = sides[i] as Side;
      place(bone.name).copy(joint(bone.name)).sub(joint(parent)).applyQuaternion(way(parent)).add(place(parent));
      const open = (1 - (has ? (holds[i] as number) : 0)) * (bone.name.endsWith("Thumb") ? 0 : 0.45);
      const axis = rest[`${side.name}Hand`] && (frame(`${side.name}Hand`).thumb as Vector3).clone().applyQuaternion(way(parent));
      way(bone.name)
        .setFromAxisAngle((axis as Vector3).normalize(), open * side.palm * -1)
        .multiply(way(parent));
    }
    if (has) {
      const plane = goes(6, p(P.toe).sub(p(P.heel)));
      // On the ice the blade lies level: its lie takes up a few degrees.
      const level = 1 - ramp(0.03, 0.2, heel.y - build.blade);
      basis(shaft, plane, way("stick")).multiply(restStick);
      place("stick").copy(butt);
      place("stickLower").copy(butt).addScaledVector(shaft, build.shaft * lowerPart);
      place("stickBlade").copy(heel);
      way("stickLower").copy(way("stick"));
      const toe = bladeAlong.clone().applyQuaternion(way("stick"));
      const wanted = toe.clone().setY(toe.y * (1 - level)).normalize();
      const by = toe.angleTo(wanted);
      if (by > 0.3) wanted.lerp(toe, 1 - 0.3 / by).normalize();
      basis(wanted, shaft, way("stickBlade")).multiply(restBlade);
    } else {
      for (const name of ["stick", "stickLower", "stickBlade"]) {
        place(name).copy(joint(name)).add(place("root"));
        way(name).identity();
      }
    }
    for (const name of hems) {
      place(name).copy(joint(name)).sub(joint("spine")).applyQuaternion(way("spine")).add(place("spine"));
      way(name).copy(way("spine"));
    }
    return into;
  }
  return { solve, newPose, rest };
}
export type Solver = ReturnType<typeof solver>;
