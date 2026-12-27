// Joints and bones drawn over a figure, through everything else.
import { CylinderGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, SphereGeometry, Vector3 } from "three";
import type { Figure } from "../../src";
import { marked, newMark } from "../../src/ink";
import type { Theme } from "./theme";

const SIDES = ["right", "left"];
const PAIRS: [string, string][] = [
  ["hips", "spine"], ["spine", "chest"], ["chest", "upperChest"], ["upperChest", "neck"], ["neck", "head"],
  ...SIDES.flatMap((s): [string, string][] => [
    ["hips", `${s}UpperLeg`], [`${s}UpperLeg`, `${s}LowerLeg`], [`${s}LowerLeg`, `${s}Foot`],
    ["upperChest", `${s}Shoulder`], [`${s}Shoulder`, `${s}UpperArm`], [`${s}UpperArm`, `${s}LowerArm`], [`${s}LowerArm`, `${s}Hand`],
  ]),
  ["stick", "stickBlade"],
];
const JOINTS = [...new Set(PAIRS.flat())];

const mark = newMark();

export function skeleton() {
  const group = new Group();
  const over = { depthTest: false, transparent: true, fog: false, toneMapped: false };
  const bones = new InstancedMesh(new CylinderGeometry(0.013, 0.013, 1, 8), new MeshBasicMaterial({ color: "#ffffff", opacity: 0.92, ...over }), PAIRS.length);
  const joints = new InstancedMesh(new SphereGeometry(0.028, 16, 12), new MeshBasicMaterial(over), JOINTS.length);
  for (const [i, one] of [bones, joints].entries()) {
    // In a drawn style the pen goes around them, so that white bones show on white.
    marked(one, { figure: mark, group: 20 + i, front: true, thin: true });
    one.instanceMatrix.setUsage(DynamicDrawUsage);
    one.frustumCulled = false;
    group.add(one);
  }
  bones.renderOrder = 10;
  joints.renderOrder = 11;
  const [matrix, turn, up, long, one] = [new Matrix4(), new Quaternion(), new Vector3(0, 1, 0), new Vector3(), new Vector3(1, 1, 1)];
  return {
    group,
    dress({ accent }: Theme) {
      joints.material.color.set(accent);
    },
    show(figure: Figure) {
      const at = (name: string) => figure.posed.at[name] as Vector3;
      group.position.copy(figure.object.position);
      group.scale.copy(figure.object.scale);
      for (const [i, [a, b]] of PAIRS.entries()) {
        const way = at(b).clone().sub(at(a));
        const far = way.length() || 1e-6;
        turn.setFromUnitVectors(up, way.divideScalar(far));
        bones.setMatrixAt(i, matrix.compose(at(a).clone().add(at(b)).multiplyScalar(0.5), turn, long.set(1, far, 1)));
      }
      for (const [i, name] of JOINTS.entries()) joints.setMatrixAt(i, matrix.compose(at(name), turn.identity(), one));
      bones.instanceMatrix.needsUpdate = joints.instanceMatrix.needsUpdate = true;
    },
  };
}
