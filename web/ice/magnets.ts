import {
  CanvasTexture,
  CircleGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type PerspectiveCamera,
  type Scene,
  SRGBColorSpace,
  Vector2,
} from "three";
import { sweaterKit } from "../../packages/ui/src/ice";
import { cuts } from "../../packages/ui/src/numerals";
import type { Rink } from "../apps/hone/rig/rink";
import type { Uniform } from "../apps/hone/rig/uniform";

export type Magnet = {
  x: number;
  y: number;
  kit: Uniform;
  selected?: boolean;
  coach?: boolean;
};

// Only a place is known. Give it a solid coach's magnet with no suggested
// stick, heading, hand position or gait. A missing place has no magnet.
function stamp(c: CanvasRenderingContext2D, spot: Magnet) {
  const { body, number, stripe } = sweaterKit(spot.kit);
  const ring = (size: number, color: string) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(128, 128, size, 0, 2 * Math.PI);
    c.fill();
  };
  c.fillStyle = "#0c2033";
  c.fillRect(0, 0, 256, 256);
  ring(123, spot.selected || spot.coach ? "#00dfbf" : "#fcfeff");
  ring(spot.selected ? 108 : 116, body);
  ring(103, stripe);
  ring(97, body);
  const id = spot.kit.number;
  if (spot.kit.official) {
    for (const k of [-1, 0, 1]) {
      c.fillStyle = "#112132";
      c.fillRect(114 + k * 44, 65, 26, 126);
    }
  } else if (id && /^\d{1,3}$/.test(id)) {
    const s = Math.min(0.84, 154 / (id.length * 112 - 22));
    c.save();
    c.translate(128 - ((id.length * 112 - 22) * s) / 2, 128 - 73 * s);
    c.scale(s, s);
    c.fillStyle = number;
    for (const digit of id) {
      c.fill(new Path2D(cuts[Number(digit)]), "evenodd");
      c.translate(112, 0);
    }
    c.restore();
  } else ring(25, number);
}

export function magnets(scene: Scene, rink: Rink) {
  const profile = [
    [0, 0.012],
    [1.1, 0.012],
    [1.22, 0.04],
    [1.27, 0.098],
    [1.27, 0.27],
    [1.24, 0.35],
    [1.19, 0.395],
    [1.13, 0.42],
  ];
  const rim = new LatheGeometry(
    profile.map(([x, y]) => new Vector2(x, y)),
    48,
  );
  const face = new CircleGeometry(1.135, 48);
  const edge = new MeshStandardMaterial({ color: 0x203448, roughness: 0.4 });
  function make() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ink = canvas.getContext("2d") as CanvasRenderingContext2D;
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    const top = new MeshBasicMaterial({ map });
    const group = new Group();
    const disk = new Mesh(face, top);
    disk.rotation.x = -Math.PI / 2;
    disk.position.y = 0.421;
    group.add(new Mesh(rim, edge), disk);
    scene.add(group);
    const data = {
      key: "",
      ink,
      map,
      group,
      dispose() {
        map.dispose();
        top.dispose();
        group.removeFromParent();
      },
    };
    return data;
  }
  const pool: ReturnType<typeof make>[] = [];
  return {
    draw(camera: PerspectiveCamera, spots: Magnet[] = []) {
      const m = camera.matrixWorld.elements;
      const yaw = Math.atan2(-m[2], m[0]);
      for (const [i, spot] of spots.entries()) {
        pool[i] ??= make();
        const item = pool[i];
        const { kit, x, y } = spot;
        const key = [
          kit.number,
          kit.official,
          kit.primary,
          kit.secondary,
          spot.coach,
          spot.selected,
        ].join("/");
        if (item.key !== key) {
          stamp(item.ink, spot);
          item.map.needsUpdate = true;
          item.key = key;
        }
        item.group.rotation.y = yaw;
        item.group.position.set(x - rink.length / 2, 0, rink.width / 2 - y);
      }
      while (pool.length > spots.length) pool.pop()?.dispose();
    },
    dispose() {
      for (const item of pool) item.dispose();
      rim.dispose();
      face.dispose();
      edge.dispose();
    },
  };
}
