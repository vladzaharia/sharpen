// A stance in, a posed skeleton out: where every bone stands and how it is
// turned, in the rink's own space (meters, +Y up). Bones keep their length,
// blades stand on the ice, hands hold the shaft.
import { Matrix4, Quaternion, Vector3 } from "three";
import { JOINTS } from "../assets";
import {
  bladeAlong,
  type Joint,
  lengths as L,
  LEFT,
  newPose,
  sides as referenceSides,
  rest,
  skull,
  trunk,
  UP,
} from "./rig";
import { BLADE_LENGTH, dimensions, P, type Stance } from "./stance";

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ramp = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Settle sub-centimetre noise, preserving lifts by five centimetres.
const bladeContact = (height: number) => 1 - ramp(0.0075, 0.05, height);
const chain = ["spine", "chest", "upperChest"] as const;
const hems = JOINTS.filter((n) => n.startsWith("hem"));
const sticks = ["stick", "stickLower", "stickBlade"] as const;

export function solver(goalie: boolean) {
  const build = dimensions(goalie);
  const pose = newPose();
  const place = (name: Joint) => pose.at[name];
  const way = (name: Joint) => pose.turn[name];
  const joint = (name: Joint) => rest[name];

  // Transient vectors belong to this solver. Each solve starts from zero
  // and reuses only storage, so seeking in either direction is deterministic.
  let used = 0;
  const scratch: Vector3[] = [];
  const vec = (v?: Vector3) => {
    if (used === scratch.length) scratch.push(new Vector3());
    const next = scratch[used++] as Vector3;
    return v ? next.copy(v) : next.set(0, 0, 0);
  };
  const matrix = new Matrix4();
  const basisX = new Vector3(),
    basisY = new Vector3(),
    basisZ = new Vector3();
  /** The turn whose first axis is `x` and whose second is as near `y` as can be. */
  function basis(x: Vector3, y: Vector3, into = new Quaternion()) {
    const a = basisX.copy(x).normalize();
    if (!a.lengthSq()) a.copy(LEFT);
    const b = basisY.copy(y).addScaledVector(a, -y.dot(a));
    if (b.lengthSq() < 1e-8) {
      b.set(Math.abs(a.y) < 0.9 ? 0 : 1, Math.abs(a.y) < 0.9 ? 1 : 0, 0);
      b.addScaledVector(a, -b.dot(a));
    }
    b.normalize();
    const c = basisZ.crossVectors(a, b);
    return into.setFromRotationMatrix(matrix.makeBasis(a, b, c));
  }

  /** The middle joint of a limb: its place when the end is at `to`, bent toward `pole`. */
  function bend(
    from: Vector3,
    to: Vector3,
    pole: Vector3,
    a: number,
    b: number,
  ) {
    const line = vec(to).sub(from);
    if (line.lengthSq() < 1e-10) line.set(0, -1, 0);
    const far = clamp(line.length(), Math.abs(a - b) + 0.02, (a + b) * 0.9985);
    line.normalize();
    const along = (a * a + far * far - b * b) / (2 * far);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    const side = vec(pole).sub(from);
    side.addScaledVector(line, -side.dot(line));
    if (side.lengthSq() < 1e-6)
      side.crossVectors(line, Math.abs(line.y) > 0.9 ? LEFT : UP);
    side.normalize();
    return {
      middle: vec(from).addScaledVector(line, along).addScaledVector(side, out),
      end: vec(from).addScaledVector(line, far),
    };
  }

  // The bind pose's own bases, turned back once.
  const back = (x: Vector3, y: Vector3) => basis(x, y).invert();
  const restTrunk = back(LEFT, trunk.along);
  const restHead = back(skull.ahead, skull.along);
  const sides = referenceSides.map((side) => {
    const { name, handAxis, thumbAxis, skateAxis } = side;
    const [hip, knee, ankle] = ["UpperLeg", "LowerLeg", "Foot"].map((n) =>
      joint((name + n) as Joint),
    ) as [Vector3, Vector3, Vector3];
    const [shoulder, elbow, wrist] = ["UpperArm", "LowerArm", "Hand"].map((n) =>
      joint((name + n) as Joint),
    ) as [Vector3, Vector3, Vector3];
    const legPole = knee.clone().sub(hip).cross(ankle.clone().sub(knee));
    const armPole = elbow.clone().sub(shoulder).cross(wrist.clone().sub(elbow));
    return {
      ...side,
      fingers: [
        [`${name}Fingers1`, `${name}Hand`],
        [`${name}Fingers2`, `${name}Fingers1`],
        [`${name}Thumb`, `${name}Hand`],
      ] as const,
      thigh: back(knee.clone().sub(hip), legPole),
      shank: back(ankle.clone().sub(knee), legPole),
      upper: back(elbow.clone().sub(shoulder), armPole),
      fore: back(wrist.clone().sub(elbow), armPole),
      hand: back(handAxis, thumbAxis),
      foot: back(skateAxis, UP),
      // From the wrist to the middle of the shaft, along the hand and into the palm.
      reach: 0.085,
      deep: 0.012,
      palm: -side.sign,
      clavicle: shoulder.clone().sub(joint(`${name}Shoulder`)),
    };
  });
  const stickAlong = joint("stickBlade")
    .clone()
    .sub(joint("stick"))
    .normalize();
  const restStick = back(stickAlong, bladeAlong);
  const restBlade = back(bladeAlong, stickAlong);
  const lowerPart =
    joint("stickLower").distanceTo(joint("stick")) /
    joint("stickBlade").distanceTo(joint("stick"));
  const hipTurn = new Quaternion(),
    chestTurn = new Quaternion(),
    headTurn = new Quaternion();
  const lifted = new Quaternion(),
    gripTurn = new Quaternion();

  return function solve(stance: Stance) {
    used = 0;
    const p = (n: number) => vec().fromArray(stance.points, 3 * n);
    /** Where something turns to; `seen` for a stance that does not say. */
    const goes = (n: number, seen: Vector3) => {
      const said = vec().fromArray(stance.ways, 3 * n);
      return said.lengthSq() > 0.01 ? said : seen;
    };
    const mid = (a: Vector3, b: Vector3) => vec(a).add(b).multiplyScalar(0.5);

    // 1. Feet first: where each blade stands, and how it leans with the shin.
    const hips = mid(p(P.rHip), p(P.lHip));
    const feet = sides.map((side, i) => {
      const ankle = p(side.points.ankle);
      const knee = p(side.points.knee);
      const on = stance.onIce[i] as number;
      const ahead = vec()
        .set(
          stance.skates[2 * i] as number,
          0,
          stance.skates[2 * i + 1] as number,
        )
        .normalize();
      const shin = vec(knee).sub(ankle).normalize();
      // In the air the toe hangs with the shin; on the ice the steel lies flat.
      const lift = 1 - on;
      const fall = Math.asin(clamp(shin.dot(ahead), -1, 1));
      const measured = clamp(stance.tips[i] as number, -1, 1);
      const tipTrust = stance.known[P.rSkate + i] as number;
      const pitch =
        -clamp(fall - 0.5, -0.5, 0.7) * lift * 0.8 * (1 - tipTrust) +
        measured * tipTrust;
      ahead.y = Math.tan(pitch);
      ahead.normalize();
      // A stiff boot leans as the shin leans to the side.
      const across = vec().crossVectors(UP, ahead).normalize();
      const lean =
        clamp(
          Math.atan2(shin.dot(across), Math.max(0.2, shin.y)),
          -0.75,
          0.75,
        ) * 0.9;
      const up = vec().crossVectors(ahead, across).normalize();
      if (up.y < 0) up.negate();
      up.multiplyScalar(Math.cos(lean))
        .addScaledVector(across, Math.sin(lean))
        .normalize();
      // Rear and front runner contact are 9 and 19 cm from the ankle.
      const stand = L.ankle * up.y + Math.max(0.09 * ahead.y, -0.19 * ahead.y);
      ankle.y = Math.max(stand, stand + (ankle.y - stand) * lift);
      return { ankle, ahead, up };
    }) as [Foot, Foot];
    type Foot = { ankle: Vector3; ahead: Vector3; up: Vector3 };

    // 2. Hips. They come down when a leg would have to stretch.
    const across = p(P.lHip).sub(p(P.rHip)).normalize();
    const reach = (L.thigh + L.shank) * 0.994;
    for (let round = 0; round < 3; round++)
      for (const [i, side] of sides.entries()) {
        const socket = vec(hips).addScaledVector(across, side.sign * L.hip);
        const to = vec((feet[i] as Foot).ankle).sub(socket);
        const over = to.length() - reach;
        if (over > 0) hips.addScaledVector(to.normalize(), over * 0.9);
      }
    const thoraxSeen = mid(p(P.rShoulder), p(P.lShoulder));
    const spineUp = vec(thoraxSeen)
      .sub(mid(p(P.rHip), p(P.lHip)))
      .normalize();
    // The shoulders' joints lie a little under the top of the trunk.
    const wide = p(P.lShoulder).sub(p(P.rShoulder)).normalize();
    basis(across, spineUp, hipTurn).multiply(restTrunk);
    // The upper back follows the neck a little.
    const nape = p(P.neck).sub(thoraxSeen).normalize();
    const chestUp = vec(spineUp)
      .multiplyScalar(0.86)
      .addScaledVector(nape, 0.14)
      .normalize();
    basis(
      wide.addScaledVector(across, 0.15).normalize(),
      chestUp,
      chestTurn,
    ).multiply(restTrunk);
    place("root").set(hips.x, 0, hips.z);
    way("root").identity();
    place("hips").copy(hips);
    way("hips").copy(hipTurn);
    let before: Joint = "hips";
    for (const [i, name] of chain.entries()) {
      way(name).slerpQuaternions(
        hipTurn,
        chestTurn,
        [0.3, 0.68, 1][i] as number,
      );
      place(name)
        .copy(joint(name))
        .sub(joint(before))
        .applyQuaternion(way(before))
        .add(place(before));
      before = name;
    }
    // What the trunk still misses of the film's shoulders is shared along the spine.
    const thorax = vec(trunk.thorax)
      .sub(joint("upperChest"))
      .applyQuaternion(chestTurn)
      .add(place("upperChest"));
    const miss = thoraxSeen
      .addScaledVector(chestUp, 0.02)
      .sub(thorax)
      .clampLength(0, 0.06);
    for (const [i, name] of chain.entries())
      place(name).addScaledVector(miss, [0.25, 0.6, 1][i] as number);
    thorax.add(miss);

    // 3. Head: its lean from the film, its look ahead.
    const headUp = p(P.head)
      .sub(p(P.neck))
      .normalize()
      .addScaledVector(UP, 0.12)
      .normalize();
    const look = vec().fromArray(stance.look);
    basis(
      look.addScaledVector(headUp, -look.dot(headUp) * 0.6),
      headUp,
      headTurn,
    ).multiply(restHead);
    // No neck turns further than this against the chest.
    const angle = chestTurn.angleTo(headTurn);
    if (angle > 1.15) headTurn.slerp(chestTurn, 1 - 1.15 / angle);
    way("neck").slerpQuaternions(chestTurn, headTurn, 0.45);
    way("head").copy(headTurn);
    place("neck")
      .copy(joint("neck"))
      .sub(joint("upperChest"))
      .applyQuaternion(chestTurn)
      .add(place("upperChest"));
    place("head")
      .copy(joint("head"))
      .sub(joint("neck"))
      .applyQuaternion(way("neck"))
      .add(place("neck"));

    // 4. Legs.
    for (const [i, side] of sides.entries()) {
      const { name } = side;
      const foot = feet[i] as Foot;
      const socket = vec(hips).addScaledVector(across, side.sign * L.hip);
      const { middle, end } = bend(
        socket,
        foot.ankle,
        goes(2 + i, p(side.points.knee).sub(socket)).add(socket),
        L.thigh,
        L.shank,
      );
      const [down, on] = [vec(middle).sub(socket), vec(end).sub(middle)];
      const pole = vec(down).cross(on);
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
      vec(side.clavicle)
        .applyQuaternion(chestTurn)
        .add(
          vec(joint(`${side.name}Shoulder`))
            .sub(joint("upperChest"))
            .applyQuaternion(chestTurn)
            .add(place("upperChest")),
        ),
    ) as [Vector3, Vector3];
    const outward = vec(LEFT).applyQuaternion(chestTurn);
    const chestAhead = vec(outward).cross(chestUp).normalize();
    // A trunk in its clothes takes room: what lies in it is brought out, mostly to the front.
    const seat = vec(hips);
    const spine = vec(thorax).sub(seat);
    const outside = (point: Vector3, room: number) => {
      const along = clamp(
        vec(point).sub(seat).dot(spine) / spine.lengthSq(),
        -0.1,
        0.95,
      );
      const from = vec(point).sub(seat).addScaledVector(spine, -along);
      const [f, l] = [
        from.dot(chestAhead) / (0.2 + room),
        from.dot(outward) / (0.25 + room),
      ];
      const inside = 1 - Math.hypot(f, l);
      if (inside <= 0) return vec();
      // Softly at the edge, and not for what is behind the back.
      const deep = ((inside * inside) / (inside + 0.15)) * ramp(-0.8, -0.3, f);
      const [wayF, wayL] = [f + 0.6, l];
      const n = Math.hypot(wayF, wayL) || 1;
      return vec()
        .addScaledVector(chestAhead, (deep * (0.2 + room) * wayF) / n)
        .addScaledVector(outward, (deep * (0.25 + room) * wayL) / n);
    };
    const butt = p(P.butt);
    const heel = p(P.heel);
    const shaft = vec(heel).sub(butt).normalize();
    const has = stance.stick > 0;
    // A goalie holds the paddle with the blocker, even when the blade
    // points left. There is no second, upper grip on the catcher.
    const low = goalie || stance.shoots === "right" ? 0 : 1;
    const holds = [0, 1].map((i) => (has ? (stance.hold[i] as number) : 0)) as [
      number,
      number,
    ];
    const spots = [0.1, 0.45];
    if (has) {
      heel.copy(butt).addScaledVector(shaft, build.shaft);
      // A blade near the ice lies on it.
      const near = stance.authored ? 0 : bladeContact(heel.y - build.blade);
      heel.y = Math.max(build.blade, heel.y + (build.blade - heel.y) * near);
      shaft.copy(heel).sub(butt).normalize();
      butt.copy(heel).addScaledVector(shaft, -build.shaft);
      for (const [i, side] of sides.entries()) {
        const along = p(side.points.wrist).sub(butt).dot(shaft);
        spots[i] =
          i === low ? clamp(along, 0.3, 0.95) : clamp(along, 0.05, 0.2);
      }
      // Both hands stand clear of the body: the shaft moves out, its heel stays.
      for (let round = 0; round < 2; round++)
        for (const [i] of sides.entries()) {
          if ((holds[i] as number) < 0.05) continue;
          const push = outside(
            vec(butt).addScaledVector(shaft, spots[i] as number),
            0.045,
          ).multiplyScalar(holds[i] as number);
          if (push.lengthSq() < 1e-8) continue;
          butt.addScaledVector(
            push,
            build.shaft / (build.shaft - (spots[i] as number)),
          );
          shaft.copy(heel).sub(butt).normalize();
          butt.copy(heel).addScaledVector(shaft, -build.shaft);
        }
      // The top hand never lets go for want of an inch: the butt comes to it.
      const top = 1 - low;
      const from = sockets[top] as Vector3;
      const grip = vec(butt).addScaledVector(shaft, spots[top] as number);
      const over = grip.distanceTo(from) - (L.upperArm + L.forearm) * 1.12;
      if (over > 0) {
        butt.addScaledVector(
          vec(from).sub(grip).normalize(),
          over * ramp(0.2, 0.8, holds[top] as number),
        );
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
        const pole = vec(elbow).normalize().multiplyScalar(0.15).add(socket);
        const straight = bend(socket, wrist, pole, L.upperArm, L.forearm);
        const push = outside(straight.middle, 0.05);
        return push.lengthSq() < 1e-8
          ? straight
          : bend(socket, wrist, pole.add(push), L.upperArm, L.forearm);
      };
      const hold = holds[i] as number;
      const along = vec();
      const thumb = vec();
      const wrist = vec(seen);
      let arm = reachTo(wrist);
      if (hold > 0.01) {
        let spot = spots[i] as number;
        // A hand that cannot reach slides along the shaft to where it can.
        const far = (L.upperArm + L.forearm + side.reach * 0.6) * 0.985;
        const foot = vec(socket).sub(butt).dot(shaft);
        // Softly where the shaft goes out of reach, so that the hand never leaps along it.
        const room = far * far - (socket.distanceToSquared(butt) - foot * foot);
        const wide = Math.sqrt((room + Math.hypot(room, 0.04)) / 2);
        spot = clamp(
          spot,
          Math.max(0.05, foot - wide),
          Math.max(0.05, foot + wide),
        );
        // Reproject after the shaft has been moved clear of the sweater.
        // Retain a measured slide without letting either hand jump along it.
        const trust = stance.known[side.points.wrist] as number;
        const now = vec(seen).sub(butt).dot(shaft);
        const delta = clamp(now - spot, -0.095, 0.095) * trust;
        spot = clamp(
          spot + delta,
          Math.max(0.04, foot - wide),
          Math.max(0.04, foot + wide),
        );
        const grip = vec(butt).addScaledVector(shaft, spot);
        const down = goes(4 + i, shaft);
        for (let round = 0; round < 3; round++) {
          // The hand goes on from the forearm, its thumb where it was led to; then the
          // wrist bends until the thumb lies along the shaft, as far as a wrist does.
          along.copy(grip).sub(arm.middle).normalize();
          thumb.copy(down).addScaledVector(along, -down.dot(along)).normalize();
          const off = thumb.angleTo(shaft);
          const by = Math.min(off, 0.95) * (1 - ramp(1.6, 2.7, off));
          const hinge = vec(thumb).cross(shaft);
          if (hinge.lengthSq() > 1e-8) {
            hinge.normalize();
            along.applyAxisAngle(hinge, by);
            thumb.applyAxisAngle(hinge, by);
          }
          const palm = vec()
            .crossVectors(thumb, along)
            .multiplyScalar(side.palm);
          // Swivel the palm toward the observed wrist around the shaft.
          // Sine, instead of the angle itself, eases to zero when ambiguous.
          const toward = vec(grip).sub(seen);
          toward.addScaledVector(shaft, -toward.dot(shaft));
          const sin =
            vec(along).cross(toward).dot(shaft) /
            Math.max(0.045, toward.length());
          const swivel = sin * 0.48 * trust;
          along.applyAxisAngle(shaft, swivel);
          thumb.applyAxisAngle(shaft, swivel);
          palm.applyAxisAngle(shaft, swivel);
          wrist
            .copy(grip)
            .addScaledVector(along, -side.reach)
            .addScaledVector(palm, -side.deep);
          arm = reachTo(wrist);
        }
        if (hold < 0.99) {
          wrist.lerp(seen, 1 - hold);
          arm = reachTo(wrist);
        }
      }
      const [up, on] = [
        vec(arm.middle).sub(socket),
        vec(arm.end).sub(arm.middle),
      ];
      const hinge = vec(up).cross(on);
      if (hinge.lengthSq() < 1e-6) hinge.copy(wide);
      const base = place(`${name}Shoulder`);
      base
        .copy(joint(`${name}Shoulder`))
        .sub(joint("upperChest"))
        .applyQuaternion(chestTurn)
        .add(place("upperChest"));
      // The shoulder blade goes a little with a lifted or reaching arm.
      lifted.setFromUnitVectors(
        vec(side.clavicle).applyQuaternion(chestTurn).normalize(),
        vec(socket).addScaledVector(up, 0.12).sub(base).normalize(),
      );
      way(`${name}Shoulder`).copy(lifted).multiply(chestTurn);
      place(`${name}UpperArm`).copy(socket);
      place(`${name}LowerArm`).copy(arm.middle);
      place(`${name}Hand`).copy(arm.end);
      basis(up, hinge, way(`${name}UpperArm`)).multiply(side.upper);
      basis(on, hinge, way(`${name}LowerArm`)).multiply(side.fore);
      // A free hand goes straight on from its arm.
      const hand = basis(
        on,
        goes(4 + i, vec(on).cross(outward)),
        way(`${name}Hand`),
      );
      if (hold > 0.01) hand.slerp(basis(along, thumb, gripTurn), hold);
      hand.multiply(side.hand);
    }
    // Fingers stay closed as they were built; a hand that lets go opens a little.
    for (const [i, side] of sides.entries()) {
      for (const [name, parent] of side.fingers) {
        place(name)
          .copy(joint(name))
          .sub(joint(parent))
          .applyQuaternion(way(parent))
          .add(place(parent));
        const open =
          (1 - (holds[i] as number)) * (name.endsWith("Thumb") ? 0 : 0.45);
        const axis = vec(side.thumbAxis)
          .applyQuaternion(way(parent))
          .normalize();
        way(name)
          .setFromAxisAngle(axis, -open * side.palm)
          .multiply(way(parent));
      }
    }
    if (has) {
      const plane = goes(6, p(P.toe).sub(p(P.heel)));
      // On the ice the blade lies level: its lie takes up a few degrees.
      const level = stance.authored ? 0 : bladeContact(heel.y - build.blade);
      basis(shaft, plane, way("stick")).multiply(restStick);
      place("stick").copy(butt);
      place("stickLower")
        .copy(butt)
        .addScaledVector(shaft, build.shaft * lowerPart);
      place("stickBlade").copy(heel);
      way("stickLower").copy(way("stick"));
      const toe = vec(bladeAlong).applyQuaternion(way("stick"));
      const recorded = p(P.toe);
      const rise = (recorded.y - heel.y) / BLADE_LENGTH;
      recorded.sub(p(P.heel)).normalize();
      const trust = stance.known[P.toe] as number;
      const wanted = vec(toe).lerp(recorded, trust).normalize();
      const by = toe.angleTo(wanted);
      if (by > 0.3 && !stance.authored)
        wanted.lerp(toe, 1 - 0.3 / by).normalize();

      // The heel may have settled since fitting. Respect absolute toe height
      // relative to that solved heel. Enforce clearance last, since limiting
      // the blade's twist can otherwise roll the toe back under the ice.
      const clearance = Math.max(0, heel.y - build.blade) / BLADE_LENGTH;
      const evidence = level + (1 - level) * trust;
      const pitch = clamp(
        wanted.y + (rise - wanted.y) * evidence,
        Math.max(-1, -clearance),
        1,
      );
      const along = Math.hypot(wanted.x, wanted.z);
      const flat = Math.sqrt(1 - pitch * pitch);
      if (along > 1e-8) {
        wanted.set((wanted.x * flat) / along, pitch, (wanted.z * flat) / along);
      } else {
        wanted.set(0, pitch, flat);
      }
      basis(wanted, shaft, way("stickBlade")).multiply(restBlade);
    } else {
      for (const name of sticks) {
        place(name).copy(joint(name)).add(place("root"));
        way(name).identity();
      }
    }
    for (const name of hems) {
      place(name)
        .copy(joint(name))
        .sub(joint("spine"))
        .applyQuaternion(way("spine"))
        .add(place("spine"));
      way(name).copy(way("spine"));
    }
    return pose;
  };
}
