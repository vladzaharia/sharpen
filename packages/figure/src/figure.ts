// The figure itself: loads the models once, then makes any number of players of
// them, each with its own kit, number, name and stance.
import {
  Bone,
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  Group,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  Skeleton,
  SkinnedMesh,
  SRGBColorSpace,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { type Kit, linear, paint, palette, type Worn, ZONES } from "./kit";
import layout from "./sweater-uv.json";
import { GOALIE, type Posed, type Rig, SKATER, solver } from "./solve";
import { drawnMaterial } from "./drawing";
import { inkOf, marked, newMark } from "./ink";
import { STYLES, shaded, type Style, type StyleName } from "./styles";
import { swinger } from "./swing";
import { newStance, P, type Stance } from "./track";

export type Kind = "skater" | "goalie";
export type Look = Worn & {
  /** "playbook" when not told. */
  style?: StyleName;
  kind?: "skater" | "goalie";
  /** What is in front of the face. */
  face?: "cage" | "visor";
  /** A goalie's catching hand. */
  catches?: "left" | "right";
};

export type Figure = {
  object: Object3D;
  kind: "skater" | "goalie";
  /** Stands as told. dt: seconds since the last time, 0 after a jump. */
  pose(stance: Stance, dt: number): void;
  wear(look: Look): void;
  /** 0 the nearest, 2 the farthest. */
  detail(level: number): void;
  /** Drawn as a clear shape one can see through, in this color; null: as usual. */
  ghost(color: string | null, strength?: number): void;
  /** Whether what was not seen is drawn paler. */
  honest: boolean;
  /** Where every joint is now, in the figure's space. */
  posed: Posed;
  /** What a click hits. */
  parts: SkinnedMesh[];
  dispose(): void;
};

type Model = {
  rig: Rig;
  parts: { name: string; level: number; geometry: BufferGeometry; material: Material }[];
  bones: string[];
  inverses: Matrix4[];
  /** Where a number goes on this sweater. */
  layout: typeof layout;
};

export type Figures = {
  /** Fetches a style once. Players of it can be made from then on. */
  load(style: StyleName, kinds?: Kind[]): Promise<void>;
  make(look: Look): Figure;
};

/** Which bones a point of the film speaks for. */
const TOLD: Record<string, number[]> = {
  head: [P.head], neck: [P.neck], hips: [P.rHip, P.lHip], spine: [P.rHip, P.lHip], chest: [P.rShoulder, P.lShoulder],
  upperChest: [P.rShoulder, P.lShoulder], stick: [P.butt, P.heel], stickLower: [P.heel], stickBlade: [P.toe],
  rightShoulder: [P.rShoulder], rightUpperArm: [P.rShoulder, P.rElbow], rightLowerArm: [P.rElbow, P.rWrist], rightHand: [P.rWrist],
  rightUpperLeg: [P.rHip, P.rKnee], rightLowerLeg: [P.rKnee, P.rAnkle], rightFoot: [P.rAnkle],
  leftShoulder: [P.lShoulder], leftUpperArm: [P.lShoulder, P.lElbow], leftLowerArm: [P.lElbow, P.lWrist], leftHand: [P.lWrist],
  leftUpperLeg: [P.lHip, P.lKnee], leftLowerLeg: [P.lKnee, P.lAnkle], leftFoot: [P.lAnkle],
};
const told = (bone: string) =>
  TOLD[bone] ?? (bone.startsWith("hem") ? [P.rHip, P.lHip] : bone.startsWith("right") ? [P.rWrist] : bone.startsWith("left") ? [P.lWrist] : [P.rHip]);

/** Adds the paler look of what was not seen to a material of three.js. */
function paler(material: Material, bones: number, known: { value: Float32Array }) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.known = known;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float known[${bones}];\nvarying float vKnown;`)
      .replace(
        "#include <skinning_vertex>",
        "#include <skinning_vertex>\nvKnown = known[int(skinIndex.x)] * skinWeight.x + known[int(skinIndex.y)] * skinWeight.y + known[int(skinIndex.z)] * skinWeight.z + known[int(skinIndex.w)] * skinWeight.w;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vKnown;")
      .replace(
        "#include <map_fragment>",
        "#include <map_fragment>\nfloat pale = 0.42 * (1.0 - smoothstep(0.12, 0.6, vKnown));\ndiffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), vec3(0.72, 0.78, 0.82), 0.62), pale);",
      );
  };
  material.customProgramCacheKey = () => `known${bones}`;
}

/** The clear shape: bright at its edges, thin in its middle. */
function clear(color: string, strength: number) {
  const material = new MeshStandardMaterial({ color, transparent: true, depthWrite: false, roughness: 0.6 });
  const force = { value: strength };
  material.userData.force = force;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.force = force;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float force;")
      .replace(
        "#include <opaque_fragment>",
        "float rim = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 1.7);\noutgoingLight = diffuse * (0.55 + 0.75 * rim);\ndiffuseColor.a = clamp((0.2 + 0.8 * rim) * force, 0.0, 1.0);\n#include <opaque_fragment>",
      );
  };
  material.customProgramCacheKey = () => "clear";
  return material;
}

/** Before everything else, though its own near parts still hide its far ones. */
function nearest(material: Material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\ngl_Position.z = (gl_Position.z - 9.0 * gl_Position.w) / 10.0;");
  };
  material.customProgramCacheKey = () => "nearest";
}

/** Places as plain numbers in meters. Turns stay as they are: packing only moves and scales. */
function inMeters(geometry: BufferGeometry, by: Matrix4) {
  const at = geometry.getAttribute("position");
  const out = new Float32Array(at.count * 3);
  const v = new Vector3();
  for (let i = 0; i < at.count; i++) v.fromBufferAttribute(at, i).applyMatrix4(by).toArray(out, 3 * i);
  geometry.setAttribute("position", new BufferAttribute(out, 3));
}

async function open(data: ArrayBuffer, on: typeof layout): Promise<Model> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(data, "");
  const { rig, bind } = Object.fromEntries(
    Object.entries(scene.userData).map(([k, v]) => [k, typeof v === "string" ? JSON.parse(v) : v]),
  ) as { rig: Rig; bind: Record<string, number[]> };
  const parts: Model["parts"] = [];
  let bones: string[] = [];
  scene.traverse((one) => {
    if (!(one instanceof SkinnedMesh)) return;
    const [, name, level] = /^(.*?)_?(\d)$/.exec(one.name) ?? [undefined, one.name, "0"];
    const names = one.skeleton.bones.map((bone) => bone.name);
    if (bones.length && names.join() !== bones.join()) throw new Error("meshes with different bones");
    bones = names;
    // A packed mesh has a space of its own, hidden in its bind matrices: back to meters.
    const rest = new Matrix4().fromArray(bind[names[0] as string] as number[]);
    inMeters(one.geometry, rest.multiply(one.skeleton.boneInverses[0] as Matrix4));
    parts.push({ name: name as string, level: Number(level), geometry: one.geometry, material: one.material as MeshStandardMaterial });
  });
  if (!bones.length) throw new Error("no figure in the file");
  // A joint's place alone is the bind here: what the solver gives is the turn from it.
  const inverses = bones.map((name) => {
    const at = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(bind[name] as number[]));
    return new Matrix4().makeTranslation(-at.x, -at.y, -at.z);
  });
  return { rig, parts, bones, inverses, layout: on };
}

/** Corner colors of a kit: the zone of a corner is in its second pair of UVs. */
function tinted(geometry: BufferGeometry, colors: Record<string, string>) {
  const zones = geometry.getAttribute("uv1");
  if (!zones) return geometry;
  const table = ZONES.map((name) => linear(colors[name] as string));
  const out = new Float32Array(zones.count * 3);
  for (let i = 0; i < zones.count; i++)
    out.set(table[Math.floor(zones.getX(i) * 32)] ?? [1, 1, 1], 3 * i);
  const own = geometry.clone();
  for (const [name, attribute] of Object.entries(geometry.attributes)) own.setAttribute(name, attribute);
  own.setIndex(geometry.index);
  own.setAttribute("color", new BufferAttribute(out, 3));
  return own;
}

/** Gets a file by name: from a folder, or from wherever a page keeps them. */
export type Fetch = (name: string) => Promise<ArrayBuffer>;
const from =
  (at: string): Fetch =>
  async (name) => {
    const answer = await fetch(`${at}${name}`);
    if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
    return answer.arrayBuffer();
  };

export function openFigures({
  get = from("/figure/"),
  sweater = 1024,
}: { get?: Fetch; /** Side of a sweater's picture. */ sweater?: number } = {}): Figures {
  const models = new Map<string, Model>();
  const coming = new Map<string, Promise<void>>();
  /** One set of colored corners for every kit, however many wear it. */
  const dressed = new Map<string, BufferGeometry>();

  function load(style: StyleName, kinds: Kind[] = ["skater", "goalie"]) {
    const { model, shade } = STYLES[style];
    const key = `${model}/${kinds}${shade === "glass" ? "+bones" : ""}`;
    const wait =
      coming.get(key) ??
      Promise.all(
        [...kinds, ...(shade === "glass" ? ["bones" as const] : [])].map(async (kind) => {
          const name = kind === "bones" ? "bones" : `${model}-${kind}`;
          if (models.has(name)) return;
          const own = STYLES[style].model;
          const on =
            own === "real"
              ? layout
              : (JSON.parse(new TextDecoder().decode(await get(`${own}-sweater.json`))) as typeof layout);
          models.set(name, await open(await get(`${name}.glb`), on));
        }),
      ).then(() => undefined);
    coming.set(key, wait);
    wait.catch(() => coming.delete(key));
    return wait;
  }

  function make(first: Look): Figure {
    const kind = first.kind ?? "skater";
    const style = first.style ?? "playbook";
    const { shade, model: which, drawing }: Style = STYLES[style];
    const model = models.get(`${which}-${kind}`);
    if (!model) throw new Error(`${style} is not loaded`);
    const inside = shade === "glass" ? models.get("bones") : undefined;
    const { solve, newPose } = solver(model.rig, kind === "goalie" ? GOALIE : SKATER);
    const cloth = swinger(model.rig, kind === "goalie" ? 0.17 : 0.135);
    const object = new Group();
    const bones = model.bones.map((name) => Object.assign(new Bone(), { name }));
    for (const bone of bones) object.add(bone);
    const skeleton = new Skeleton(bones, model.inverses);
    const known = { value: new Float32Array(bones.length).fill(1) };
    const posed = newPose();
    const turned = newStance();
    const own = new Map<Material, Material>();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = sweater;
    const print = new CanvasTexture(canvas);
    print.colorSpace = SRGBColorSpace;
    print.flipY = false;
    print.anisotropy = 8;
    let look = first;
    let level = 0;
    let through: { color: Material; depth: Material } | null = null;
    const mark = newMark();
    const middle = { value: new Vector3() };
    inkOf(mark, null);
    const parts = model.parts.map((part) => {
      let material = own.get(part.material);
      if (!material) {
        const file = part.material as MeshStandardMaterial;
        const plain = file.clone();
        if (part.name === "sweater") {
          plain.map = print;
          plain.vertexColors = false;
        } else plain.vertexColors = part.geometry.hasAttribute("uv1") && part.name !== "visor";
        material = drawing && part.name !== "visor" ? drawnMaterial(plain, drawing, middle) : shaded(plain, shade, part.name);
        paler(material, bones.length, known);
        own.set(part.material, material);
      }
      const mesh = new SkinnedMesh(part.geometry, material);
      mesh.name = part.name;
      mesh.bind(skeleton, new Matrix4());
      mesh.frustumCulled = false;
      mesh.castShadow = part.name !== "visor";
      mesh.receiveShadow = true;
      // The clear shape hides its own back: depth first, then color.
      const veil = new SkinnedMesh(part.geometry, material);
      veil.bind(skeleton, new Matrix4());
      veil.frustumCulled = false;
      veil.visible = false;
      veil.renderOrder = 2;
      object.add(mesh, veil);
      // Wires are lines already; all else gets the pen's.
      if (part.name !== "visor" && part.name !== "cage") marked(mesh, { figure: mark, group: { sweater: 8, skin: 9 }[part.name] ?? -1 });
      return { ...part, mesh, veil, own: material };
    });
    // Inside the X-ray: the bones, on the same joints.
    if (inside) {
      const order = inside.bones.map((name) => bones[model.bones.indexOf(name)] as Bone);
      const frame = new Skeleton(order, inside.inverses);
      for (const part of inside.parts.filter((one) => one.level === 0)) {
        const plain = new MeshStandardMaterial(
          part.name === "joints" ? { color: "#12e8ca", emissive: "#0b8f7c", roughness: 0.4 } : { color: "#f3efe6", roughness: 0.55 },
        );
        const mesh = new SkinnedMesh(part.geometry, drawing ? drawnMaterial(plain, drawing, middle) : plain);
        marked(mesh, { figure: mark, group: part.name === "joints" ? 21 : 20, front: true });
        mesh.bind(frame, new Matrix4());
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        object.add(mesh);
      }
    }

    const shows = (name: string) => {
      const right = figure.posedShoots === "right";
      if (name === "cage") return (look.face ?? "cage") === "cage" || kind === "goalie";
      if (name === "visor" || name === "strap") return look.face === "visor" && kind === "skater";
      if (name === "stickRight") return figure.hasStick && right;
      if (name === "stickLeft") return figure.hasStick && !right;
      return true;
    };
    function refresh() {
      const most = new Map<string, number>();
      for (const part of parts) most.set(part.name, Math.max(most.get(part.name) ?? 0, part.level));
      for (const part of parts) {
        const on = part.level === Math.min(level, most.get(part.name) as number) && shows(part.name);
        part.mesh.visible = on;
        part.veil.visible = on && !!through;
      }
    }

    const figure: Figure & { posedShoots: "right" | "left"; hasStick: boolean } = {
      object,
      kind,
      posed,
      honest: false,
      parts: parts.map((part) => part.mesh),
      posedShoots: "right",
      hasStick: true,
      pose(given, dt) {
        const flipped = kind === "goalie" && look.catches === "right";
        const stance = flipped ? mirrored(given, turned) : given;
        solve(stance, posed);
        cloth.swing(posed, dt);
        middle.value.copy(posed.at.hips as Vector3);
        const stick = stance.stick > 0;
        if (stance.shoots !== figure.posedShoots || stick !== figure.hasStick) {
          figure.posedShoots = stance.shoots;
          figure.hasStick = stick;
          refresh();
        }
        for (const [i, bone] of bones.entries()) {
          bone.position.copy(posed.at[bone.name] as Vector3);
          bone.quaternion.copy(posed.turn[bone.name] as Bone["quaternion"]);
          const list = told(bone.name);
          known.value[i] = figure.honest
            ? list.reduce((sum, n) => sum + (stance.known[n] as number), 0) / list.length
            : 1;
        }
      },
      wear(next) {
        look = next;
        object.scale.x = kind === "goalie" && look.catches === "right" ? -1 : 1;
        const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        paint(ctx, sweater, look, model.layout, object.scale.x < 0);
        print.needsUpdate = true;
        const colors = palette(look.kit, kind === "goalie");
        if (shade === "glass") figure.ghost(look.kit.main, 0.5);
        const key = JSON.stringify(colors);
        for (const part of parts) {
          if (!part.geometry.hasAttribute("uv1")) continue;
          const id = `${which}/${kind}/${part.name}/${part.level}/${key}`;
          const has = dressed.get(id) ?? tinted(part.geometry, colors);
          dressed.set(id, has);
          part.mesh.geometry = has;
          part.veil.geometry = has;
        }
        refresh();
      },
      detail(next) {
        if (next === level) return;
        level = next;
        refresh();
      },
      ghost(color, strength = 0.8) {
        through?.color.dispose();
        through?.depth.dispose();
        inkOf(mark, color && shade !== "glass" ? color : null);
        // An X-ray is always clear: what is inside has to show.
        if (!color && shade === "glass") [color, strength] = [look.kit.main, 0.5];
        through = color
          ? {
              color: drawing
                ? new MeshBasicMaterial({ color, transparent: true, opacity: (inside ? 0.34 : 0.2) * strength, depthWrite: false, toneMapped: false, fog: false })
                : clear(color, strength),
              depth: new MeshBasicMaterial({ colorWrite: false, depthWrite: !inside }),
            }
          : null;
        // A drawn ghost is a sheet of its own over the drawing: it never cuts through a body.
        const sheet = !!through && !!drawing && !inside;
        if (through && sheet) for (const one of [through.color, through.depth]) nearest(one);
        for (const part of parts) if (part.mesh.userData.mark) part.mesh.userData.mark.over = sheet;
        for (const part of parts) {
          part.mesh.material = through ? through.depth : part.own;
          part.mesh.castShadow = !through && part.name !== "visor";
          part.mesh.renderOrder = through ? 1 : 0;
          if (through) part.veil.material = through.color;
        }
        refresh();
      },
      dispose() {
        for (const material of own.values()) material.dispose();
        through?.color.dispose();
        through?.depth.dispose();
        print.dispose();
        skeleton.dispose();
        object.removeFromParent();
      },
    };
    figure.wear(first);
    return figure;
  }
  return { load, make };
}

/** Left for right: a goalie who catches with the right hand. */
function mirrored(from: Stance, into: Stance): Stance {
  const pairs = [5, 4, 3, 2, 1, 0, 6, 7, 13, 12, 11, 10, 9, 8, 14, 15, 16];
  for (const [n, m] of pairs.entries()) {
    into.points[3 * n] = -(from.points[3 * m] as number);
    into.points[3 * n + 1] = from.points[3 * m + 1] as number;
    into.points[3 * n + 2] = from.points[3 * m + 2] as number;
    into.known[n] = from.known[m] as number;
  }
  const s = from.skates;
  into.skates.set([-(s[2] as number), s[3] as number, -(s[0] as number), s[1] as number]);
  into.onIce.set([from.onIce[1] as number, from.onIce[0] as number]);
  into.hold.set([from.hold[1] as number, from.hold[0] as number]);
  for (const [n, m] of [1, 0, 3, 2, 5, 4, 6].entries())
    into.ways.set([-(from.ways[3 * m] as number), from.ways[3 * m + 1] as number, from.ways[3 * m + 2] as number], 3 * n);
  into.look.set([-(from.look[0] as number), from.look[1] as number, from.look[2] as number]);
  into.velocity.set([-(from.velocity[0] as number), from.velocity[1] as number, from.velocity[2] as number]);
  into.stick = from.stick;
  into.shoots = from.shoots === "right" ? "left" : "right";
  return into;
}

export type { Kit };
