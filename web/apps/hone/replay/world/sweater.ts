import {
  CanvasTexture,
  ExtrudeGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Shape,
  SRGBColorSpace,
} from "three";

// The sweater itself: its cloth, its edge and what is printed on it. Feet.
const UNIT = 3.4 / 50;
export const HEIGHT = 37 * UNIT;
const DEPTH = 0.5;
const PAD = 0.2;
/** Half the thickness from the centre to either printed face. */
const FACE = DEPTH / 2 + PAD + 0.012;

/** The team colors by number, 1 to 16. */
export const CLOTH = [
  "#7d878c",
  "#ffffff",
  "#17181a",
  "#9ba2ac",
  "#ed3741",
  "#ff851e",
  "#ffe243",
  "#259553",
  "#1db7b0",
  "#276cea",
  "#1f345c",
  "#9b6ad7",
  "#ff8bad",
  "#8d243b",
  "#80d9ff",
  "#d8a335",
  "#b8ed39",
] as const;
const PALE = new Set([1, 3, 6, 12, 14, 15, 16]);
export const inkOn = (color: number) =>
  PALE.has(color) ? "#101820" : "#ffffff";
export const clothOf = (color: number | null) => CLOTH[color ?? 0] ?? CLOTH[0];

// Drawn in the units of the team shirts, y down, and turned over here.
function outline(): Shape {
  const at = (x: number, y: number): [number, number] => [
    x * UNIT,
    (-0.5 - y) * UNIT,
  ];
  const s = new Shape();
  s.moveTo(...at(-6, -19));
  s.quadraticCurveTo(...at(0, -14), ...at(6, -19));
  s.lineTo(...at(16, -15));
  s.quadraticCurveTo(...at(18, -14), ...at(19, -11));
  for (const [x, y] of [
    [25, 5],
    [17, 9],
    [14, 2],
    [15, 18],
    [-15, 18],
    [-14, 2],
    [-17, 9],
    [-25, 5],
    [-19, -11],
  ] as const)
    s.lineTo(...at(x, y));
  s.quadraticCurveTo(...at(-18, -14), ...at(-16, -15));
  s.closePath();
  return s;
}

/** The padded shape, `grow` feet larger all round. */
export function padded(grow = 0): ExtrudeGeometry {
  const g = new ExtrudeGeometry(outline(), {
    depth: DEPTH,
    bevelThickness: PAD + grow,
    bevelSize: 0.1 + grow,
    bevelOffset: -0.06,
    bevelSegments: 3,
    curveSegments: 6,
  });
  g.translate(0, 0, -DEPTH / 2);
  return g;
}

export type Print = {
  color: number | null;
  number: number | null;
  faint: boolean;
  /** An official's stripes. */
  striped: boolean;
  /** No stripes of any kind, so that a hollow one does not read as a shirt. */
  bare?: boolean;
};

const canvas = () =>
  typeof document === "undefined" ? null : document.createElement("canvas");

// One face: the waist stripes and the number. 10 pixels to a unit.
function art(p: Print): HTMLCanvasElement | null {
  const c = canvas();
  if (!c) return null;
  c.width = 260;
  c.height = 270;
  const g = c.getContext("2d");
  if (!g) return null;
  if (p.bare && p.number === null) return null;
  if (p.striped && !p.bare) {
    g.fillStyle = "#101214";
    for (let x = 10; x < 260; x += 56) g.fillRect(x, 0, 28, 270);
    return c;
  }
  const ink = inkOn(p.color ?? 0);
  g.fillStyle = ink;
  if (!p.bare) {
    g.fillRect(0, 214, 260, 16);
    g.globalAlpha = 0.6;
    g.fillRect(0, 238, 260, 10);
  }
  if (p.number === null) return c;
  g.globalAlpha = p.faint ? 0.45 : 1;
  g.translate(130, 110);
  g.scale(0.82, 1);
  g.font = "900 190px Archivo, system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(p.number), 0, 8, 310);
  return c;
}

/** The two printed faces, front and back. Nothing where there is no canvas. */
export function faces(p: Print): { meshes: Mesh[]; dispose(): void } {
  const picture = art(p);
  if (!picture) return { meshes: [], dispose() {} };
  const map = new CanvasTexture(picture);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const geometry = new PlaneGeometry(26 * UNIT, 27 * UNIT);
  const material = new MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
  });
  const meshes = [1, -1].map((side) => {
    const m = new Mesh(geometry, material);
    m.name = "print";
    // The shirt runs from 17.5 units up to 19.5 down; this covers its body.
    m.position.set(0, -4 * UNIT, side * FACE);
    if (side < 0) m.rotation.y = Math.PI;
    m.renderOrder = 3;
    return m;
  });
  return {
    meshes,
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
