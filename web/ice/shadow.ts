import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  type Scene,
  Vector3,
} from "three";
import type { Player } from "../apps/hone/rig/player";

// One draw for the soft contact footprints of every runner and pair of legs.
// The fade on a lifted foot follows the actual blade, in feet.
export function shadows(scene: Scene) {
  const steps = 24;
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  for (const [i, rad] of [0, 0.23, 0.52, 0.74, 1].entries()) {
    for (let k = 0; k <= steps; k++) {
      const t = (k * Math.PI * 2) / steps;
      vertices.push(rad * Math.cos(t), 0, rad * Math.sin(t));
      colors.push(1, 1, 1, (1 - rad * rad) ** 3);
      if (i && k) {
        const n = i * (steps + 1) + k,
          p = n - steps - 1;
        indices.push(p - 1, n, n - 1, p - 1, p, n);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  const material = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    color: 0x17283b,
    opacity: 0.27,
    polygonOffset: true,
    polygonOffsetUnits: -1,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <color_vertex>",
      `
      #include <color_vertex>
      vColor.rgb=vec3(1.);
      vColor.a/=instanceColor.x;
    `,
    );
  };
  const body = new InstancedMesh(geometry, material, 128);
  body.name = "Contact shadows";
  body.frustumCulled = false;
  body.renderOrder = -1;
  scene.add(body);
  const place = new Object3D(),
    dir = new Vector3(),
    at = new Vector3(),
    rot = new Quaternion();
  const grey = new Color();
  function ellipse(
    x: number,
    z: number,
    w: number,
    h: number,
    angle = 0,
    shade = 1,
  ) {
    if (body.count >= body.instanceMatrix.count) return;
    place.position.set(x, 0.004, z);
    place.rotation.y = angle;
    place.scale.set(w, 1, h);
    place.updateMatrix();
    body.setMatrixAt(body.count, place.matrix);
    body.setColorAt(body.count++, grey.setScalar(shade));
  }
  function runner(foot: Object3D) {
    foot.getWorldPosition(at);
    foot.getWorldQuaternion(rot);
    dir.set(0, 0, 1).applyQuaternion(rot);
    const lift = Math.max(0, at.y - 0.395);
    if (lift > 0.72) return;
    at.addScaledVector(dir, 0.16);
    ellipse(
      at.x,
      at.z,
      0.235 + lift,
      0.91 + 0.22 * lift,
      Math.atan2(dir.x, dir.z),
      1 + lift * 8,
    );
  }
  return {
    start() {
      body.count = 0;
    },
    mark(player: Player, wide: boolean) {
      player.hip.getWorldPosition(at);
      ellipse(
        at.x,
        at.z,
        wide ? 2.7 : 2.08,
        wide ? 2.4 : 1.87,
        0,
        wide ? 2 : 3,
      );
      if (!wide) {
        runner(player.left);
        runner(player.right);
      }
    },
    end() {
      body.visible = body.count > 0;
      body.instanceMatrix.needsUpdate = true;
      if (body.instanceColor) body.instanceColor.needsUpdate = true;
    },
    dispose() {
      body.removeFromParent();
      body.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
