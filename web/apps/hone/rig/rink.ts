import { Group, Mesh, MeshStandardMaterial } from "three";
import type { Head, XY } from "../../../../src/team/coaching/record/form";
import { boards } from "./rink-boards";
import { goal } from "./rink-goal";
import { sheet } from "./rink-ice";

export type Rink = Pick<Head["rink"], "length" | "width" | "blue" | "goals"> & {
  dots?: XY[];
};

/** The older drawing exports have the goals and blue lines, but no dots. */
export function faceoffs({ length, width, blue, goals, dots }: Rink): XY[] {
  if (dots?.length) return dots;
  const middle = width / 2;
  const at = (x: number, y: number): XY[] => [
    [x, y - 22],
    [x, y + 22],
  ];
  const [[left, ly], [right, ry]] = goals;
  return [
    ...at(left + 20, ly),
    ...at(blue[0] + 5, middle),
    [length / 2, middle],
    ...at(blue[1] - 5, middle),
    ...at(right - 20, ry),
  ];
}

/** The geometry is in feet, centred on the sheet with +Y up and +Z toward the camera. */
export function makeRink(rink: Rink) {
  const group = new Group();
  group.name = "Rink";
  const walls = boards(rink);
  group.add(sheet(rink, faceoffs(rink), walls.edge), walls.group);
  const net = goal();
  for (const [i, [x, y]] of rink.goals.entries()) {
    const frame = i ? net.clone() : net;
    frame.name = i ? "Right goal" : "Left goal";
    frame.position.set(x - rink.length / 2, 0, rink.width / 2 - y);
    frame.rotation.y = i ? Math.PI : 0;
    group.add(frame);
  }
  return {
    group,
    dispose() {
      group.removeFromParent();
      // The two nets share geometry, materials and mesh texture.
      const resources = new Set<{ dispose(): void }>();
      group.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        const material = object.material;
        resources.add(object.geometry);
        resources.add(material);
        if (material.map) resources.add(material.map);
        if (material instanceof MeshStandardMaterial && material.normalMap)
          resources.add(material.normalMap);
      });
      for (const resource of resources) resource.dispose();
    },
  };
}
