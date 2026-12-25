import {
  BackSide,
  type BufferGeometry,
  CircleGeometry,
  Color,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  RingGeometry,
  Shape,
  ShapeGeometry,
} from "three";
import type {
  Kind,
  Side,
  XY,
} from "../../../../../src/team/coaching/record/form";
import { clothOf, faces, HEIGHT, inkOn, padded } from "./sweater";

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
  number: number | null;
  kind: Kind;
  mark: "none" | "chosen" | "moved";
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
  dispose(): void;
}

export const TEAL = "#12e8ca";
const ICE = "#e6f2f7";
const EDGE = "#14191d";
const STANDING = 1 + HEIGHT / 2;
const FLAT = 0.6;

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
    padded(0.03),
    new MeshBasicMaterial({ visible: false }),
  );
  hull.name = "hull";

  const pose = () => {
    stand.position.y = STANDING + (FLAT - STANDING) * lying;
    // Lying, everybody turns the same way, so that numbers read upright.
    const short = Math.atan2(Math.sin(-turn), Math.cos(-turn));
    stand.rotation.set((-Math.PI / 2) * lying, turn + short * lying, 0, "YXZ");
  };

  const clear = () => {
    stand.clear();
    ground.clear();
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
  const edge = (grow: number, color: string, name: string, order: number) =>
    mesh(
      stand,
      padded(grow),
      new MeshBasicMaterial({ color, side: BackSide }),
      name,
      order,
    );

  function build(look: PlayerLook) {
    clear();
    const goalie = look.kind === "goalie";
    const striped = look.kind === "official";
    const other = look.kind === "other" || look.kind === "unknown";
    const color = striped ? 1 : other ? null : look.color;
    const worked = look.as === "worked";
    const tint = (c: string) =>
      worked ? `#${new Color(c).lerp(new Color(ICE), 0.3).getHexString()}` : c;
    stand.scale.set(goalie ? 1.2 : 1, 1, goalie ? 1.2 : 1);
    stand.add(hull);

    if (look.as === "hollow") {
      // Depth alone first, so that only the rim of the edge behind it shows.
      mesh(
        stand,
        padded(),
        new MeshBasicMaterial({ colorWrite: false }),
        "gap",
        1,
      );
      const moved = look.mark === "moved";
      edge(moved ? 0.16 : 0.13, moved ? TEAL : clothOf(color), "hollow", 2);
      // A white team's outline needs its own edge to show on the ice.
      edge(moved ? 0.26 : 0.19, EDGE, "edge", 2);
    } else {
      mesh(
        stand,
        padded(),
        new MeshLambertMaterial({ color: tint(clothOf(color)) }),
        "shirt",
        1,
      );
      if (look.mark === "moved") {
        edge(0.18, TEAL, "moved", 0);
        edge(0.28, EDGE, "edge", 0);
      } else edge(0.07, worked ? "#6d777d" : EDGE, "edge", 0);
      // A collar, open and dark.
      const collar = mesh(
        stand,
        new CircleGeometry(0.36, 20),
        flat(tint(inkOn(color ?? 0) === "#ffffff" ? "#05080c" : "#4a555c")),
        "collar",
      );
      collar.rotation.x = -Math.PI / 2;
      collar.scale.y = 0.62;
      collar.position.y = HEIGHT / 2 - 0.1;
    }

    // Stripes and number; a hollow one keeps only a number that was read.
    if (look.as !== "hollow" || look.number !== null) {
      const print = own(
        faces({
          color: look.as === "hollow" ? 1 : color,
          number: striped ? null : look.number,
          faint: look.faint === true,
          striped,
          bare: look.as === "hollow",
        }),
      );
      if (print.meshes.length) stand.add(...print.meshes);
    }

    if (look.as !== "hollow")
      for (const [r, alpha] of [
        [1.5, 0.07],
        [1.15, 0.09],
        [0.8, 0.11],
      ] as const)
        onIce(
          new CircleGeometry(r, 28),
          flat("#31434f", alpha),
          "shadow",
          0.02,
          -3,
        ).scale.y = 0.6;

    if (look.mark === "chosen") {
      onIce(new RingGeometry(1.72, 2.3, 48), flat("#000000"), "ring", 0.05, -2);
      onIce(new RingGeometry(1.86, 2.16, 48), flat(TEAL), "ring", 0.06, -1);
      onIce(new CircleGeometry(1.72, 48), flat(TEAL, 0.18), "ring", 0.04, -2);
    }

    if (look.heading !== null && !goalie && look.as !== "hollow") {
      const tip = new Shape();
      tip.moveTo(3.3, 0);
      tip.lineTo(2.35, 0.55);
      tip.lineTo(2.35, -0.55);
      tip.closePath();
      wedge = onIce(
        new ShapeGeometry(tip),
        flat("#1b242a", worked ? 0.55 : 0.9),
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
      const { as, heading, side, color, number, kind, mark, faint } = look;
      const next = JSON.stringify([
        as,
        heading === null,
        side,
        color,
        number,
        kind,
        mark,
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
