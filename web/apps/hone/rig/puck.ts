import {
  CircleGeometry,
  DataTexture,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  RingGeometry,
  Vector2,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { marks } from "./rink-paint";

// Regulation puck in feet, with its origin on the ice.
const radius = 1.5 / 12;
const height = 1 / 12;

/** One normal map for the finely grained faces and the moulded diamond tread. */
function rubber() {
  const side = 128;
  const random = marks();
  const pixels = new Uint8Array(side * side * 8);
  for (let y = 0; y < side * 2; y++) {
    for (let x = 0; x < side; x++) {
      const v = (y + 0.5) / side - 1;
      const u = (x + 0.5) / side;
      const a = Math.sin((u + v) * 12 * Math.PI);
      const b = Math.sin((u - v) * 12 * Math.PI);
      const tread = v > 0.1 && v < 0.9 ? 0.35 : 0;
      const dx = v < 0 ? (random() - 0.5) * 0.19 : tread * (a + b);
      const dy = v < 0 ? (random() - 0.5) * 0.19 : tread * (a - b);
      const k = 127 / Math.hypot(dx, dy, 1);
      pixels.set(
        [128 + k * dx, 128 + k * dy, 128 + k, 255],
        (y * side + x) * 4,
      );
    }
  }
  const texture = new DataTexture(pixels, side, side * 2);
  texture.name = "Moulded tread";
  texture.wrapS = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function disc() {
  // Radius, height and texture coordinate from the lower face to the side.
  // A fine recessed ring and rolled lip catch light on both faces.
  const half: [number, number, number][] = [
    [0.8, 0, 0.01],
    [0.812, 0, 0.02],
    [0.82, 0.012, 0.025],
    [0.835, 0.012, 0.03],
    [0.843, 0, 0.04],
    [0.94, 0, 0.05],
    [0.98, 0.012, 0.06],
    [0.996, 0.04, 0.07],
    [1, 0.08, 0.08],
  ];
  const profile = [
    ...half,
    ...half.toReversed().map(([r, h, v]) => [r, 1 - h, 1 - v] as const),
  ];
  const rim = new LatheGeometry(
    profile.map(([r, h]) => new Vector2(r * radius, h * height)),
    64,
  );
  const uv = rim.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) {
    const v = profile[i % profile.length]?.[2] ?? 0;
    uv.setXY(i, uv.getX(i) * 10, 0.5 + 0.5 * v);
  }
  const face = new CircleGeometry(radius * 0.8, 64);
  const top = face.getAttribute("uv");
  for (let i = 0; i < top.count; i++) top.setY(i, 0.01 + 0.48 * top.getY(i));
  const geometry = mergeGeometries([
    rim,
    face.clone().rotateX(Math.PI / 2),
    face.rotateX(-Math.PI / 2).translate(0, height, 0),
  ]);
  geometry.computeTangents();
  return geometry;
}

function contact() {
  const geometry = new RingGeometry(radius * 0.7, radius * 1.7, 32, 6);
  const positions = geometry.getAttribute("position");
  const colors = [];
  for (let i = 0; i < positions.count; i++) {
    const r = Math.hypot(positions.getX(i), positions.getY(i)) / radius;
    colors.push(1, 1, 1, Math.min(1, Math.max(0, (1.7 - r) / 0.8)) ** 3);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  const material = new MeshBasicMaterial({
    color: 0x081529,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    opacity: 0.65,
    polygonOffset: true,
    polygonOffsetUnits: -2,
  });
  const shade = new Mesh(geometry, material);
  shade.name = "Puck contact";
  shade.rotation.x = -Math.PI / 2;
  shade.position.y = 0.001;
  return shade;
}

/** Use shadow: false for a puck above the ice, or a separate glTF. */
export function makePuck({ shadow = true } = {}) {
  const group = new Group();
  group.name = "Puck";
  const tread = rubber();
  const mesh = new Mesh(
    disc(),
    new MeshStandardMaterial({
      name: "Vulcanized rubber",
      color: 0x101318,
      roughness: 0.79,
      normalMap: tread,
    }),
  );
  mesh.name = "Rubber disc";
  mesh.castShadow = true;
  group.add(mesh);
  const shade = shadow ? contact() : undefined;
  if (shade) group.add(shade);
  return {
    group,
    dispose() {
      group.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      tread.dispose();
      shade?.geometry.dispose();
      shade?.material.dispose();
    },
  };
}
