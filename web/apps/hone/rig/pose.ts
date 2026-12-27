// The drawing boundary. Stances use the replay reader's point order, in rink
// feet. The glTF uses metres, Y up, +Z forward and +X to the player's left.
import { MathUtils, Matrix4, type Object3D, Quaternion, Vector3 } from "three";

export type Stance = {
  /** Right leg up, left leg down, neck, crown, right arm up, left arm down,
   * both skate heel/toe pairs, stick butt/heel/toe. */
  points: Float32Array;
  /** Seen, worked out, filled in, absent. */
  as: Uint8Array;
  sure: Uint8Array;
  /** Drawing hint only, for overlapping wrist marks during interpolation. */
  topHand?: "L" | "R";
  /** Fitted endpoints for a changing lower grip, or the last grip on the
   * hidden side of a dropout. A hidden stick always stays hidden. */
  release?: { edge: Stance; other?: Stance; weight: number; lower?: "R" | "L" };
  /** Degrees on the rink. */
  head: { turn: number; tip: number; as: number; sure: number };
};

const absent = 3;
const foot = 0.3048;
const up = new Vector3(0, 1, 0);
const left = new Vector3(1, 0, 0);
const forward = new Vector3(0, 0, 1);
const freeHand = new Quaternion().setFromAxisAngle(left, Math.PI / 2);

function read(v: Vector3, stance: Stance, i: number) {
  v.fromArray(stance.points, 3 * i);
  return v.set(v.x, v.z, -v.y).multiplyScalar(foot);
}

// Scratch space for one synchronous solve. No previous frame or clock is used.
const basis = new Matrix4();
const x = new Vector3();
const y = new Vector3();
const z = new Vector3();
const inverse = new Quaternion();

function unit(v: Vector3, fallback: Vector3) {
  return v.lengthSq() > 1e-10 ? v.normalize() : v.copy(fallback);
}

/** Keep Y exact and twist about it to face as close to Z as possible. */
function facing(q: Quaternion, vertical: Vector3, ahead: Vector3) {
  x.crossVectors(vertical, ahead);
  if (x.lengthSq() < 1e-10) {
    x.crossVectors(vertical, Math.abs(vertical.z) < 0.9 ? forward : up);
  }
  x.normalize();
  z.crossVectors(x, vertical);
  q.setFromRotationMatrix(basis.makeBasis(x, vertical, z));
  return z;
}

/** A heading with pitch, no guessed lean onto a skate edge. */
function heading(q: Quaternion, ahead: Vector3) {
  unit(x.crossVectors(up, ahead), left);
  y.crossVectors(ahead, x);
  q.setFromRotationMatrix(basis.makeBasis(x, y, ahead));
  return y;
}

function joint(root: Object3D, name: string) {
  const node = root.getObjectByName(name);
  if (!node) throw new Error(`Missing hockey joint: ${name}`);
  return node;
}

class Joint {
  readonly node: Object3D;
  readonly at = new Vector3();
  readonly rotation = new Quaternion();

  constructor(root: Object3D, name: string) {
    this.node = joint(root, name);
  }

  // Only the two roots move. Children keep their bind offsets.
  placeRoot() {
    this.node.position.copy(this.at);
    this.node.quaternion.copy(this.rotation);
  }

  locate(parent: Joint) {
    this.at
      .copy(this.node.position)
      .applyQuaternion(parent.rotation)
      .add(parent.at);
  }

  turn(parent: Joint) {
    this.node.quaternion.multiplyQuaternions(
      inverse.copy(parent.rotation).invert(),
      this.rotation,
    );
  }
}

const along = new Vector3();
const pole = new Vector3();
const before = new Vector3();
const after = new Vector3();

/** Local -Y runs down each limb. Carry its twist through the bend. */
function swing(parent: Joint, joint: Joint, toward: Vector3) {
  before.copy(up).applyQuaternion(parent.rotation);
  unit(after.subVectors(joint.at, toward), before);
  joint.rotation.setFromUnitVectors(before, after).multiply(parent.rotation);
  joint.turn(parent);
}

class Limb {
  readonly base: Joint;
  readonly bend: Joint;
  readonly end: Joint;
  readonly marker = new Vector3();
  readonly side: number;
  readonly gripOffset: number;
  readonly goal = new Vector3();
  readonly first: number;
  readonly second: number;
  lower = false;
  hold = 0;
  grip = 0;

  constructor(root: Object3D, side: "R" | "L", arm: boolean) {
    this.base = new Joint(root, (arm ? "upper" : "thigh") + side);
    this.bend = new Joint(root, (arm ? "fore" : "shin") + side);
    this.end = new Joint(root, (arm ? "wrist" : "foot") + side);
    this.side = side === "L" ? 1 : -1;
    this.gripOffset = arm ? joint(root, `hand${side}`).position.z : 0;
    this.first = this.bend.node.position.length();
    this.second = this.end.node.position.length();
  }

  target(parent: Joint, stance: Stance, middle: number, end: number) {
    this.base.locate(parent);
    read(this.marker, stance, middle);
    read(this.goal, stance, end);
    this.hold = 0;
    this.lower = false;
  }

  // Two-link inverse kinematics. The measured knee or elbow picks a point
  // on the circle of possible bends. Keep the pole stable near extension.
  solve(parent: Joint, fallback: Vector3) {
    const { first: a, second: b, base, bend, end } = this;
    along.subVectors(this.goal, base.at);
    const reach = MathUtils.clamp(
      along.length(),
      Math.abs(a - b) + 0.01,
      a + b - 0.0001,
    );
    if (along.lengthSq() < 1e-10) along.set(0, -1, 0);
    along.normalize();
    const run = (a * a + reach * reach - b * b) / (2 * reach);
    const rise = Math.sqrt(Math.max(0, a * a - run * run));
    pole.subVectors(this.marker, base.at).projectOnPlane(along);
    pole
      .addScaledVector(fallback, Math.max(0, 0.03 - pole.length()))
      .projectOnPlane(along);
    if (pole.lengthSq() < 1e-10)
      pole.crossVectors(along, Math.abs(along.y) < 0.9 ? up : left);
    bend.at
      .copy(base.at)
      .addScaledVector(along, run)
      .addScaledVector(pole.normalize(), rise);
    end.at.copy(base.at).addScaledVector(along, reach);
    swing(parent, base, bend.at);
    swing(base, bend, end.at);
  }
}

// A fitted wrist is behind the centre of the glove. Carry only the small
// corrections from the grip, so the arm follows the moving elbow and wrist.
// Express glove rotation in forearm space so a body turn cannot change which
// way the glove unwinds during the release.
class Grip {
  readonly elbow = new Vector3();
  readonly wrist = new Vector3();
  readonly rotation = new Quaternion();

  capture(arm: Limb, edge: Stance) {
    this.elbow.subVectors(
      arm.bend.at,
      read(before, edge, arm.side < 0 ? 9 : 12),
    );
    this.wrist.subVectors(
      arm.end.at,
      read(before, edge, arm.side < 0 ? 8 : 13),
    );
    this.rotation.copy(arm.end.node.quaternion);
  }

  mix(other: Grip, t: number) {
    this.elbow.lerp(other.elbow, t);
    this.wrist.lerp(other.wrist, t);
    this.rotation.slerp(other.rotation, t);
  }
}

// Reach corrections belong to the grip that caused them. Blending only
// the correction keeps the recorded shaft path and turn underneath it.
class Reach {
  readonly right = new Grip();
  readonly left = new Grip();
  readonly heel = new Vector3();
  readonly axis = new Vector3();

  capture(edge: Stance, stick: Joint, right: Limb, left: Limb) {
    this.right.capture(right, edge);
    this.left.capture(left, edge);
    const base = read(before, edge, 19);
    const line = read(after, edge, 18).sub(base).normalize();
    // Ice contact is resolved independently at each frame. Only carry
    // the horizontal movement caused by the reaching arm.
    this.heel.subVectors(stick.at, base).setY(0);
    this.axis.copy(up).applyQuaternion(stick.rotation).sub(line);
  }

  mix(other: Reach, t: number) {
    this.right.mix(other.right, t);
    this.left.mix(other.left, t);
    this.heel.lerp(other.heel, t);
    this.axis.lerp(other.axis, t);
  }
}

function influence(arm: Limb, release: Stance["release"]) {
  if (!release) return 0;
  if (
    release.lower &&
    (!arm.lower || release.lower !== (arm.side < 0 ? "R" : "L"))
  )
    return 0;
  return release.other ? 1 : release.weight;
}

const toe = new Vector3();
const heel = new Vector3();

function skate(leg: Limb, stance: Stance, mark: number, facing: Vector3) {
  read(toe, stance, mark + 1).sub(read(heel, stance, mark));
  if (stance.as[mark] === absent || stance.as[mark + 1] === absent)
    toe.copy(facing);
  const normal = heading(leg.end.rotation, unit(toe, facing));
  // Lowest point of the runner, whose heel and toe project from the ankle.
  const height = 0.12 * normal.y + Math.max(0.105 * toe.y, -0.213 * toe.y);
  leg.goal.y = Math.max(height, leg.goal.y);
  return leg.goal.y - height;
}

// In the butterfly the inner rail of the pad lands on the ice. Rotate
// around the shin, leaving the ankle and skate in place. The roll limit
// (radians) follows the bottom corners of the pad as it tips from vertical.
function goaliePad(leg: Limb) {
  const { base, bend } = leg;
  const q = bend.rotation;
  const slope = Math.max(0.16, y.copy(up).applyQuaternion(q).y);
  const limit =
    0.122 -
    0.66 * (slope - 0.16) -
    2.4 * Math.max(0, slope - 0.4) ** 2 -
    0.7 * MathUtils.smoothstep(slope, 0.64, 0.82);
  const roll = Math.atan2(
    z.copy(forward).applyQuaternion(q).y,
    Math.abs(x.copy(left).applyQuaternion(q).y),
  );
  if (roll < limit) {
    q.multiply(inverse.setFromAxisAngle(up, leg.side * (limit - roll)));
    bend.turn(base);
  }
}

function excess(leg: Limb) {
  const {
    base: { at },
    goal,
  } = leg;
  const flat = (at.x - goal.x) ** 2 + (at.z - goal.z) ** 2;
  const span = leg.first + leg.second - 0.0001;
  return at.y - goal.y - Math.sqrt(Math.max(0, span * span - flat));
}

const hips = new Vector3();
const shoulders = new Vector3();
const hipLeft = new Vector3();
const shoulderLeft = new Vector3();
const trunk = new Vector3();
const front = new Vector3();
const across = new Vector3();
const vertical = new Vector3();
const ahead = new Vector3();
const crown = new Vector3();

const shaft = new Vector3();
const blade = new Vector3();
const aim = new Vector3();
const radial = new Vector3();
const tangent = new Vector3();
const held = new Quaternion();
const inward = new Vector3();

// The centre of a clenched glove is ahead of the wrist. The shaft
// sets its up axis, the elbow sets the roll. Bias the roll away from the
// body when the forearm points almost directly along the stick.
function wrist(arm: Limb, origin: Vector3, goalie: boolean) {
  radial.copy(origin).addScaledVector(shaft, arm.grip);
  if (goalie) {
    // The blocker is set obliquely across the back of the glove.
    aim
      .crossVectors(shaft, front)
      .applyAxisAngle(shaft, -MathUtils.degToRad(65));
  } else {
    aim
      .subVectors(radial, arm.marker)
      .addScaledVector(shoulderLeft, -arm.side * 0.1);
    // Transport the inward palm direction with the shaft. A small inward
    // component keeps the wrist from spinning around a nearly collinear pole.
    inward
      .crossVectors(up, front)
      .multiplyScalar(-arm.side)
      .addScaledVector(front, 0.3)
      .normalize()
      .applyQuaternion(inverse.setFromUnitVectors(up, shaft));
    aim.addScaledVector(inward, Math.max(0, 0.065 - aim.dot(inward)));
  }
  const palm = facing(held, shaft, aim);
  return radial.addScaledVector(palm, -arm.gripOffset);
}

// If the lower glove cannot reach the line, slide towards the butt before
// displacing the blade. Find the first point inside the shoulder reach sphere.
function slide(arm: Limb, origin: Vector3, limit: number, goalie: boolean) {
  if (!arm.hold) return;
  const delta = wrist(arm, origin, goalie).sub(arm.base.at);
  const along = -delta.dot(shaft);
  const radius = arm.first + arm.second - (goalie ? 0.04 : 0.02);
  const outside = delta.lengthSq() - radius * radius;
  if (along > 0 && outside > 0) {
    const offset = along - Math.sqrt(Math.max(0, along * along - outside));
    arm.grip += Math.min(limit - arm.grip, offset) * arm.hold;
  }
}

// Project an unreachable grip onto the shoulder's reach sphere. A correction
// perpendicular to the shaft turns it about the heel. Allow some translation
// too, while keeping the blade at the height in the drawing.
function fitGrip(arm: Limb, origin: Vector3, goalie: boolean) {
  if (!arm.hold) return;
  const delta = wrist(arm, origin, goalie).sub(arm.base.at);
  const extra =
    delta.length() -
    (arm.first + arm.second - (goalie ? 0.04 : arm.lower ? 0.02 : 0.01));
  if (extra <= 0) return;
  delta.normalize();
  tangent.copy(delta).projectOnPlane(shaft);
  delta.y = 0;
  const turn = (goalie ? 1.2 : 2.5) * arm.grip;
  const share =
    (extra * arm.hold) /
    Math.max(0.1, delta.lengthSq() + turn * arm.grip * tangent.lengthSq());
  origin.addScaledVector(delta, -share);
  shaft.addScaledVector(tangent, -share * turn).normalize();
}

function skaterGrip(arm: Limb, target: Vector3) {
  // Carry the original bend to the new grip as a guide. When the arm is
  // nearly straight, flare the lower elbow away from the upper glove.
  const marker = arm.marker.sub(arm.base.at);
  along.subVectors(arm.goal, arm.base.at).normalize();
  const guide = aim.copy(marker).projectOnPlane(along);
  if (arm.lower) guide.addScaledVector(shaft, -0.1 * arm.hold);
  arm.goal.lerp(target, arm.hold);
  along.subVectors(arm.goal, arm.base.at).normalize();
  guide.projectOnPlane(along);

  // A fixed shoulder and wrist leave a circle of possible elbows. The
  // projected mark gives its nearest point. Ease toward it only when both
  // bends extend well to the same side of the axis, avoiding a pole flip.
  const radius = guide.length();
  const bend = radius ? Math.min(radius, guide.dot(marker) / radius) : 0;
  const depth = arm.gripOffset;
  const weight = MathUtils.smoothstep(bend, depth / 2, 2 * depth);
  marker.lerp(guide, 1 - weight).add(arm.base.at);
}

function handle(
  arm: Limb,
  chest: Joint,
  stick: Joint,
  goalie: boolean,
  grip: Grip,
  release?: Stance["release"],
) {
  const { side } = arm;
  const ease = influence(arm, release);
  if (ease) {
    arm.marker.addScaledVector(grip.elbow, ease);
    arm.goal.addScaledVector(grip.wrist, ease);
  } else if (arm.hold) {
    const target = wrist(arm, stick.at, goalie);
    if (goalie) {
      // Make room for the butt of the paddle beside the blocker.
      arm.marker.addScaledVector(z, -0.14).addScaledVector(shaft, -0.12);
      arm.goal.lerp(target, arm.hold);
    } else skaterGrip(arm, target);
  }
  arm.solve(chest, across.copy(shoulderLeft).multiplyScalar(side).sub(front));
  const { end, bend } = arm;
  if (goalie && side > 0) {
    heading(end.rotation, front);
  } else if (ease) {
    end.rotation
      .copy(bend.rotation)
      .multiply(held.copy(freeHand).slerp(grip.rotation, ease));
  } else {
    end.rotation.copy(bend.rotation).multiply(freeHand);
    if (arm.hold) end.rotation.slerp(held, arm.hold);
  }
  end.turn(bend);
}

/** Apply an already-interpolated stance to one clone of the skater or goalie.
 * A missing stick is hidden by the renderer. Nothing is written to the stance. */
export class Pose {
  private readonly pelvis: Joint;
  private readonly spine: Joint;
  private readonly chest: Joint;
  private readonly neck: Joint;
  private readonly head: Joint;
  private readonly stick: Joint;
  private readonly blade: Joint;
  private readonly legs: readonly Limb[];
  private readonly rightLeg: Limb;
  private readonly leftLeg: Limb;
  private readonly rightArm: Limb;
  private readonly leftArm: Limb;
  private readonly reach = new Reach();
  private readonly other = new Reach();

  constructor(root: Object3D) {
    this.pelvis = new Joint(root, "pelvis");
    this.spine = new Joint(root, "spine");
    this.chest = new Joint(root, "chest");
    this.neck = new Joint(root, "neck");
    this.head = new Joint(root, "head");
    this.stick = new Joint(root, "stick");
    this.blade = new Joint(root, "blade");
    this.rightLeg = new Limb(root, "R", false);
    this.leftLeg = new Limb(root, "L", false);
    this.legs = [this.rightLeg, this.leftLeg];
    this.rightArm = new Limb(root, "R", true);
    this.leftArm = new Limb(root, "L", true);
  }

  apply(stance: Stance, goalie = false): void {
    const { release } = stance;
    if (release) {
      // Solve the same boundary from either seek direction. The half-frame
      // boundary can itself be partway through a lower-hand release.
      this.apply(release.edge, goalie);
      this.reach.capture(release.edge, this.stick, this.rightArm, this.leftArm);
      if (release.other) {
        this.apply(release.other, goalie);
        this.other.capture(
          release.other,
          this.stick,
          this.rightArm,
          this.leftArm,
        );
        this.reach.mix(this.other, 1 - release.weight);
      }
    }
    const { pelvis, spine, chest, neck, head, rightLeg, leftLeg } = this;
    read(hipLeft, stance, 3).sub(read(hips, stance, 2));
    pelvis.at.copy(hips).addScaledVector(hipLeft, 0.5);
    read(shoulderLeft, stance, 11).sub(read(shoulders, stance, 10));
    shoulders.addScaledVector(shoulderLeft, 0.5);
    unit(hipLeft, left);
    unit(shoulderLeft, hipLeft);
    unit(read(trunk, stance, 6).sub(pelvis.at), up);
    unit(ahead.crossVectors(hipLeft, trunk), forward);
    unit(vertical.crossVectors(ahead, hipLeft), up);
    facing(pelvis.rotation, vertical, ahead);
    unit(front.crossVectors(hipLeft, up), forward);
    rightLeg.target(pelvis, stance, 1, 0);
    leftLeg.target(pelvis, stance, 4, 5);
    // The fit and storage round grounded ankles up by a few millimetres.
    // Anchor the lower runner without flattening the recovery stride.
    const gap = Math.min(
      skate(rightLeg, stance, 14, front),
      skate(leftLeg, stance, 16, front),
    );
    const lower = gap * (1 - MathUtils.smoothstep(gap, 0.015, 0.04));
    rightLeg.goal.y -= lower;
    leftLeg.goal.y -= lower;
    const drop = Math.min(0.06, Math.max(0, excess(rightLeg), excess(leftLeg)));
    pelvis.at.y -= drop;
    pelvis.placeRoot();
    for (const leg of this.legs) {
      leg.base.at.y -= drop;
      leg.solve(pelvis, front);
      if (goalie) goaliePad(leg);
      leg.end.turn(leg.bend);
    }

    // Twist from the hip line to the shoulder line. Take up side lean through
    // the spine so a banked turn doesn't lift either hip away from its mark.
    spine.locate(pelvis);
    vertical
      .subVectors(shoulders, spine.at)
      .addScaledVector(trunk, -this.leftArm.base.node.position.y);
    unit(vertical, trunk);
    across.addVectors(hipLeft, shoulderLeft);
    facing(spine.rotation, vertical, ahead.crossVectors(across, vertical));
    spine.turn(pelvis);
    chest.locate(spine);
    facing(chest.rotation, trunk, ahead.crossVectors(shoulderLeft, trunk));
    chest.turn(spine);
    unit(front.crossVectors(shoulderLeft, up), forward);
    neck.locate(chest);
    unit(read(crown, stance, 7).sub(read(vertical, stance, 6)), up);
    facing(neck.rotation, crown, front);
    neck.turn(chest);
    head.locate(neck);
    const { turn, tip, as } = stance.head;
    if (as !== absent && Number.isFinite(turn) && Number.isFinite(tip)) {
      const yaw = MathUtils.degToRad(turn);
      const pitch = MathUtils.degToRad(tip);
      ahead.set(
        Math.cos(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.sin(yaw) * Math.cos(pitch),
      );
      heading(head.rotation, ahead);
    } else heading(head.rotation, front);
    head.turn(neck);

    this.rightArm.target(chest, stance, 9, 8);
    this.leftArm.target(chest, stance, 12, 13);
    this.placeStick(stance, goalie);
    handle(this.rightArm, chest, this.stick, goalie, this.reach.right, release);
    handle(this.leftArm, chest, this.stick, goalie, this.reach.left, release);
  }

  private placeStick(stance: Stance, goalie: boolean) {
    const { stick, blade: bladeBone, leftArm, rightArm } = this;
    const origin = read(stick.at, stance, 19);
    read(shaft, stance, 18).sub(origin);
    read(blade, stance, 20).sub(origin);
    if (
      stance.as[18] === absent ||
      stance.as[19] === absent ||
      stance.as[20] === absent ||
      !(shaft.lengthSq() > 0 && blade.lengthSq() > 0)
    ) {
      stick.node.position.setScalar(0);
      stick.node.quaternion.identity();
      bladeBone.node.quaternion.identity();
      return;
    }
    shaft.normalize();
    blade.normalize();
    origin.y = Math.max(origin.y, 0, -0.29 * blade.y);
    const length = (goalie ? 1298 : 1442) / 1000;
    // The goalie holds the top of the paddle. On the skater the top wrist
    // mark is 4 cm below the butt, just above the centre of the glove.
    aim.copy(origin).addScaledVector(shaft, length - (goalie ? 0.595 : 0.04));
    const right =
      goalie ||
      (stance.topHand
        ? stance.topHand === "R"
        : rightArm.goal.distanceToSquared(aim) <=
          leftArm.goal.distanceToSquared(aim));
    const high = right ? rightArm : leftArm;
    const low = right ? leftArm : rightArm;
    high.grip = length - (goalie ? 0.595 : 0.068);
    high.hold = 1;
    if (!goalie) {
      radial.subVectors(low.goal, origin);
      const reach = MathUtils.clamp(radial.dot(shaft), 0, length);
      const miss = radial.addScaledVector(shaft, -reach).length();
      // Slide along the shaft, keep the gloves apart, ease off for a free arm.
      low.lower = true;
      low.hold = 1 - MathUtils.smoothstep(miss, 0.04, 0.13);
      low.grip = Math.min(reach, high.grip - 0.17);
    }
    const ease = influence(low, stance.release);
    if (ease) {
      // Re-solving the lower grip at every subframe can yank the butt
      // across the body as the free glove passes close to the shaft.
      origin.addScaledVector(this.reach.heel, ease);
      shaft.addScaledVector(this.reach.axis, ease).normalize();
    } else if (goalie) slide(high, origin, 0.791, true);
    else slide(low, origin, high.grip - 0.17, false);
    for (let i = 0; i < 4; i++) {
      if (!ease) fitGrip(low, origin, goalie);
      fitGrip(high, origin, goalie);
    }
    const normal = vertical.copy(shaft).projectOnPlane(blade);
    const alignment = Math.abs(shaft.dot(blade));
    if (alignment > 0.92) {
      // A nearly straight shaft and blade determine no reliable roll.
      // Keep both directions exact, favouring an upright blade near the
      // singularity so a tiny movement cannot roll the stick half a turn.
      const guide = aim
        .copy(Math.abs(blade.y) > 0.95 ? front : up)
        .projectOnPlane(blade);
      normal.lerp(guide, MathUtils.smoothstep(alignment, 0.92, 0.998));
      ahead.crossVectors(normal, blade).cross(shaft);
      facing(stick.rotation, shaft, ahead);
    } else facing(stick.rotation, shaft, blade);
    stick.placeRoot();
    facing(bladeBone.rotation, unit(normal, up), blade);
    bladeBone.turn(stick);
  }
}
