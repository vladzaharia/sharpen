import {
  BackSide,
  type BufferGeometry,
  CircleGeometry,
  Color,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
} from "three";
import type {
  Kind,
  Side,
  XY,
} from "../../../../../src/team/coaching/record/form";
import { cloth as clothOf, inkOnKit } from "./seen";
import { body, print, SIZE, trimOf } from "./sweater";

// The only place that knows how a player looks. A later form reads `body`,
// `stick` and `facing`; everything that touches a player uses `hull`.
export type Known = "seen" | "worked" | "hollow";
export type PlayerLook = {
  at: XY;
  as: Known;
  /** Degrees from above, 0 toward the right end, turning left. */
  heading: number | null;
  side: Side;
  color: number | null;
  /** The film's true color of this sweater. */
  kit?: string;
  number: number | null;
  kind: Kind;
  chosen: boolean;
  moved: boolean;
  /** The mark left where a moved player was: no number, no ring. */
  ghost?: boolean;
  /** The number was not read surely. */
  faint?: boolean;
  facing?: { deg: number; off: number; as: Known };
  body?: { points: [number, number, number][]; as: Known[] };
  stick?: { points: [number, number, number][]; as: Known[] };
};
export interface PlayerFigure {
  readonly root: Object3D;
  /** The outer shape, never drawn by itself. */
  readonly hull: Mesh;
  set(look: PlayerLook): void;
  /** 0 upright, 1 flat on the ice with the number up. */
  lie(amount: number): void;
  /** Turns toward an eye, in the axes `root` stands in. */
  face(eye: { x: number; y: number; z: number }): void;
  dispose(): void;
}

export const TEAL = "#12e8ca";
const ICE = "#e6f2f7";
const EDGE = "#14191d";
/** How high the middle of the sweater stands, and lies. */
const STANDING = { skater: 2.45, goalie: 3 };
const FLAT = 0.66;
/** The furthest a sweater turns from whoever looks. */
const MOST = (55 * Math.PI) / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
// Past side on, front and back look alike, so it passes through square there
// and never jumps.
const limit = (a: number) => {
  const deg = (Math.abs(a) * 180) / Math.PI;
  const most = deg <= 70 ? 55 : (55 * (90 - deg)) / 20;
  return Math.sign(a) * Math.min(Math.abs(a), (most * Math.PI) / 180);
};
// The sweater in the ice: its cloth alone, fading with the depth.
const MIRRORED = `
uniform vec3 cloth;
varying float vDeep;
void main() {
  gl_FragColor = vec4(cloth, 0.2 * (1.0 - clamp(vDeep / 6.0, 0.0, 1.0)));
  #include <colorspace_fragment>
}`;
const MIRROR = `
varying float vDeep;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDeep = -world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// Soft light that follows the eye, so that white stays white.
const SKIN = `
attribute vec2 zone;
attribute vec3 at;
uniform float grow;
varying vec2 vZone;
varying vec3 vAt;
varying vec3 vNormal;
void main() {
  vZone = zone;
  vAt = at;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * grow, 1.0);
}`;
// Bands on sleeves and hem, the dark neck, an official's stripes, pads.
const CLOTHED = `
uniform vec3 cloth;
uniform vec3 trim;
uniform vec3 neck;
uniform vec3 pad;
uniform float striped;
varying vec2 vZone;
varying vec3 vAt;
varying vec3 vNormal;
void main() {
  vec3 color = cloth;
  float t = vZone.y;
  bool band = vZone.x < 0.5
    ? (t > 1.52 && t < 1.82) || (t > 1.93 && t < 2.02)
    : vZone.x < 1.5 && ((t > 0.66 && t < 0.9) || (t > 1.64 && t < 1.86));
  if (striped > 0.5) {
    if (fract(vAt.y / 0.52 + 0.25) < 0.5) color = trim;
  } else if (vZone.x > 1.5) {
    color = abs(t - 0.55) < 0.12 ? trim : pad;
  } else if (band) color = trim;
  float open = length(vec2(vAt.y / 0.4, vAt.x / 0.3));
  if (vAt.z > 4.36 && open < 1.3) color = open < 1.0 ? neck : trim;
  float lit = max(dot(vNormal, normalize(vec3(-0.35, 0.6, 0.72))), 0.0);
  float face = clamp(vNormal.z, 0.0, 1.0);
  gl_FragColor = vec4(color * (0.42 + 0.2 * face + 0.4 * lit), 1.0);
  #include <colorspace_fragment>
}`;
// The edge: the skin grown a little, seen from behind. Broken when dashed.
const EDGED = `
uniform vec3 color;
uniform float dash;
void main() {
  if (dash > 0.0 && mod(gl_FragCoord.x + gl_FragCoord.y, dash) > dash * 0.62) discard;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;
const SOFT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SHADE = `
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  gl_FragColor = vec4(0.03, 0.07, 0.1, 0.42 * (1.0 - smoothstep(0.25, 1.0, r)));
}`;

export function playerFigure(): PlayerFigure {
  const root = new Group();
  const stand = new Group();
  const ground = new Group();
  root.add(ground, stand);
  let owned: { dispose(): void }[] = [];
  let lying = 0;
  let turn = Math.PI;
  let key = "";
  let wedge: Mesh | null = null;

  const own = <T extends { dispose(): void }>(thing: T) => {
    owned.push(thing);
    return thing;
  };
  const hull = new Mesh(
    body("skater"),
    new MeshBasicMaterial({ visible: false }),
  );
  hull.name = "hull";
  let shape: "skater" | "goalie" = "skater";

  let eye: { x: number; y: number; z: number } | null = null;
  let hollow = false;
  const flip = new Group();
  const mirror = new Group();
  flip.scale.y = -1;
  flip.add(mirror);
  root.add(flip);

  const pose = () => {
    stand.position.y = STANDING[shape] + (FLAT - STANDING[shape]) * lying;
    let yaw = turn;
    let lean = 0;
    if (eye) {
      const [dx, dz] = [eye.x - root.position.x, eye.z - root.position.z];
      const toward = Math.atan2(dx, dz);
      const full = hollow ? 0 : wrap(turn - toward);
      const side = Math.abs(full) <= Math.PI / 2 ? 0 : Math.PI;
      yaw = toward + side + limit(wrap(full - side));
      const above = Math.atan2(eye.y - STANDING[shape], Math.hypot(dx, dz));
      lean = Math.max(0, above - MOST) * (side ? 1 : -1);
    }
    // Lying, everybody turns the same way, so that numbers read upright.
    stand.rotation.set(
      lean + (-Math.PI / 2 - lean) * lying,
      yaw + wrap(-yaw) * lying,
      0,
      "YXZ",
    );
    mirror.position.copy(stand.position);
    mirror.rotation.copy(stand.rotation);
    mirror.scale.copy(stand.scale);
  };

  const clear = () => {
    stand.clear();
    ground.clear();
    mirror.clear();
    for (const thing of owned) thing.dispose();
    owned = [];
    wedge = null;
  };

  const mesh = (
    into: Group,
    geometry: BufferGeometry,
    material: Material,
    name: string,
    order = 0,
  ) => {
    const m = new Mesh(own(geometry), own(material));
    m.name = name;
    m.renderOrder = order;
    into.add(m);
    return m;
  };
  const flat = (color: string, opacity = 1) =>
    new MeshBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
      depthWrite: false,
    });
  const onIce = (
    geometry: BufferGeometry,
    material: Material,
    name: string,
    y: number,
    order: number,
  ) => {
    const m = mesh(ground, geometry, material, name, order);
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    return m;
  };
  const edge = (
    grow: number,
    color: string,
    name: string,
    order: number,
    dash = 0,
  ) =>
    mesh(
      stand,
      body(shape),
      new ShaderMaterial({
        vertexShader: SKIN,
        fragmentShader: EDGED,
        uniforms: {
          grow: { value: grow },
          color: { value: new Color(color) },
          dash: { value: dash },
        },
        side: BackSide,
      }),
      name,
      order,
    );

  function build(look: PlayerLook) {
    clear();
    const goalie = look.kind === "goalie";
    const striped = look.kind === "official";
    const color = striped ? 1 : look.color;
    const kit = striped ? undefined : look.kit;
    const worked = look.as === "worked";
    const tint = (c: string) =>
      worked ? new Color(c).lerp(new Color(ICE), 0.3) : new Color(c);
    const next = goalie ? "goalie" : "skater";
    if (next !== shape) {
      shape = next;
      hull.geometry.dispose();
      hull.geometry = body(shape);
    }
    stand.scale.setScalar(striped ? 0.88 : 1);
    hollow = look.as === "hollow";
    stand.add(hull);

    if (look.as === "hollow") {
      // Depth alone first, so that only the rim of the edge behind it shows.
      mesh(
        stand,
        body(shape),
        new MeshBasicMaterial({ colorWrite: false }),
        "gap",
        1,
      );
      const moved = look.moved;
      edge(0.1, moved ? TEAL : "#5c6a72", "hollow", 2, moved ? 16 : 12);
    } else {
      const shirt = mesh(
        stand,
        body(shape),
        new ShaderMaterial({
          vertexShader: SKIN,
          fragmentShader: CLOTHED,
          uniforms: {
            grow: { value: 0 },
            cloth: { value: tint(kit ?? clothOf(color)) },
            trim: {
              value: tint(
                striped ? "#15181b" : kit ? inkOnKit(kit) : trimOf(color),
              ),
            },
            neck: { value: tint("#0a1116") },
            pad: { value: tint("#f1f4f5") },
            striped: { value: striped ? 1 : 0 },
          },
        }),
        "shirt",
        1,
      );
      const image = new Mesh(
        shirt.geometry,
        own(
          new ShaderMaterial({
            vertexShader: MIRROR,
            fragmentShader: MIRRORED,
            uniforms: {
              cloth: {
                value: tint(striped ? "#8a9096" : (kit ?? clothOf(color))),
              },
            },
            transparent: true,
            depthWrite: false,
          }),
        ),
      );
      image.name = "mirror";
      mirror.add(image);
      if (look.moved) {
        edge(0.13, TEAL, "moved", 0);
        edge(0.18, EDGE, "edge", 0);
      } else edge(0.055, worked ? "#8b959b" : "#3c4a53", "edge", 0);
    }

    if (look.number !== null && !striped && !look.ghost) {
      const number = print({
        color: look.as === "hollow" ? 1 : (color ?? 0),
        kit: look.as === "hollow" ? undefined : kit,
        number: look.number,
        faint: look.faint === true,
      });
      if (number) {
        own(number);
        stand.add(number.mesh);
      }
    }

    if (look.as !== "hollow") {
      const shadow = onIce(
        new PlaneGeometry(2 * SIZE * (goalie ? 2.1 : 1.8), 2 * SIZE * 1.5),
        new ShaderMaterial({
          vertexShader: SOFT,
          fragmentShader: SHADE,
          transparent: true,
          depthWrite: false,
        }),
        "shadow",
        0.02,
        -3,
      );
      shadow.position.x = 0.25;
      shadow.position.z = 0.15;
    }

    if (look.chosen && !look.ghost) {
      onIce(new RingGeometry(1.96, 2.5, 48), flat("#000000"), "ring", 0.05, -2);
      onIce(new RingGeometry(2.1, 2.36, 48), flat(TEAL), "ring", 0.06, -1);
      onIce(new CircleGeometry(1.96, 48), flat(TEAL, 0.16), "ring", 0.04, -2);
    }

    if (look.heading !== null && !goalie && look.as !== "hollow") {
      const tip = new Shape();
      tip.moveTo(2.9, 0);
      tip.lineTo(1.85, 0.62);
      tip.lineTo(1.85, -0.62);
      tip.closePath();
      wedge = onIce(
        new ShapeGeometry(tip),
        flat("#121a1f", worked ? 0.55 : 0.92),
        "wedge",
        0.07,
        -1,
      );
    }
  }

  return {
    root,
    hull,
    set(look) {
      root.position.set(look.at[0], 0, -look.at[1]);
      // Turned the way they face if that was made out, else the way they go;
      // standing still, their back is to the camera's side.
      turn =
        ((look.facing?.deg ?? look.heading ?? 90) * Math.PI) / 180 +
        Math.PI / 2;
      const { as, heading, side, color, kit, number } = look;
      const { kind, chosen, moved, faint } = look;
      const next = JSON.stringify([
        look.ghost,
        as,
        heading === null,
        side,
        color,
        kit,
        number,
        kind,
        chosen,
        moved,
        faint,
      ]);
      if (next !== key) {
        key = next;
        build(look);
      }
      if (wedge) wedge.rotation.z = ((heading ?? 0) * Math.PI) / 180;
      pose();
    },
    lie(amount) {
      lying = amount;
      pose();
    },
    face(from) {
      eye = from;
      pose();
    },
    dispose() {
      clear();
      hull.geometry.dispose();
      (hull.material as Material).dispose();
      stand.remove(hull);
      root.clear();
      root.removeFromParent();
      key = "";
    },
  };
}
