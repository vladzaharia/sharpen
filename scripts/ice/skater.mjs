import {
  Bone,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  Scene,
  Skeleton,
  SkinnedMesh,
  SRGBColorSpace,
  Uint8BufferAttribute,
  Uint16BufferAttribute,
  Vector3,
} from "three";
import { clubColours, uniformCanvas } from "../../web/apps/hone/rig/uniform.ts";
import { alternateGear } from "./alternate-gear.mjs";
import { gear } from "./gear.mjs";
import { cutaway, tailor, visor } from "./looks.mjs";
import { pads } from "./pads.mjs";
import { proGear } from "./pro-gear.mjs";
import { stick } from "./stick.mjs";
import { sweater } from "./sweater.mjs";

// Bind points are in metres. Keeping each joint's rest axes aligned with glTF
// makes the same rotation solver usable on both sets of equipment.
function joints(scene, stickOnly) {
  const bones = new Map();
  function add(name, parent, x, y, z = 0) {
    const bone = new Bone();
    bone.name = name;
    const at = new Vector3(x, y, z);
    const base = bones.get(parent);
    bone.position.copy(at);
    if (base) bone.position.sub(base.at);
    (base?.bone ?? scene).add(bone);
    bones.set(name, { bone, at, index: bones.size });
  }
  add("rig", null, 0, 0);
  if (!stickOnly) {
    add("pelvis", "rig", 0, 1.01);
    add("spine", "pelvis", 0, 1.19);
    add("chest", "spine", 0, 1.35);
    add("neck", "chest", 0, 1.58);
    add("head", "neck", 0, 1.69);
    for (const [s, m] of [
      ["R", -1],
      ["L", 1],
    ]) {
      add(`upper${s}`, "chest", 0.2 * m, 1.46);
      add(`fore${s}`, `upper${s}`, 0.2 * m, 1.16);
      add(`wrist${s}`, `fore${s}`, 0.2 * m, 0.89);
      add(`hand${s}`, `wrist${s}`, 0.2 * m, 0.89, 0.075);
      add(`thigh${s}`, "pelvis", 0.11 * m, 1.01);
      add(`shin${s}`, `thigh${s}`, 0.11 * m, 0.56);
      add(`foot${s}`, `shin${s}`, 0.11 * m, 0.12);
    }
  }
  add("stick", "rig", 0, 0);
  add("blade", "stick", 0, 0);
  scene.updateMatrixWorld(true);
  return bones;
}

// Small repeating normal texture for knitted mesh. No photographic assets.
function knit(pro) {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const a = (i * Math.PI) / 4;
      const b = (j * Math.PI) / 8;
      // Interlocking pairs of ribs, with a repeating hole in the mesh.
      const hole = pro
        ? Math.max(
            0,
            Math.cos(a / 2 + 0.53 * Math.sin(b * 0.5)) + Math.cos(b) - 1.2,
          )
        : 0;
      const x =
        0.27 * Math.sin(a + Math.sin(b) * 0.81) + 0.65 * hole * Math.sin(a / 2);
      const y = 0.21 * Math.cos(b + Math.sin(a)) + 0.65 * hole * Math.sin(b);
      const k = 126 / Math.hypot(x, y, 1);
      pixels.set([128 + x * k, 128 + y * k, 128 + k, 255], (j * size + i) * 4);
    }
  const tex = new DataTexture(pixels, size, size);
  tex.name = "Knit";
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(pro ? 19 : 35, pro ? 21 : 35);
  tex.needsUpdate = true;
  return tex;
}

const paint = {
  black: "#141a27",
  leather: "#303845",
  rubber: "#0d1017",
  white: "#f7fafb",
  face: "#ba8161",
  tan: "#bd7851",
  beard: "#462e28",
  brow: "#231c20",
  sclera: "#ffefda",
  iris: "#487674",
  lip: "#955043",
  weave: "#232a33",
  vinyl: "#14191f",
  skin: "#a3785e",
  tape: "#c9d3da",
  carbon: "#171d26",
  steel: "#b4c5d3",
  saddle: "#955532",
  hide: "#40271f",
  suede: "#bd8461",
  oak: "#dba368",
  cream: "#ffefcf",
};

function material(name, kit, low, style) {
  const colors = {
    ...clubColours(kit, style),
    core: "#006d79",
    pivot: "#ddfdff",
  };
  const m = new MeshStandardMaterial({
    name,
    color: colors[name] ?? 0xffffff,
    vertexColors: true,
    roughness: 0.62,
  });
  if (name === "steel") {
    m.roughness = 0.285;
    m.metalness = 0.64;
  }
  if (name === "shell") m.roughness = style === "pro" ? 0.18 : 0.245;
  if (name === "visor") {
    m.side = DoubleSide;
    m.roughness = 0.075;
    m.metalness = 0.055;
    m.transparent = true;
    m.opacity = 0.19;
    m.depthWrite = false;
    m.color.set("#c2edff");
  }
  if (name === "sweater") {
    const tex = new CanvasTexture(
      uniformCanvas(
        kit,
        low || style === "ink"
          ? 512
          : style === "pro" || style === "signature"
            ? 2048
            : 1024,
        style,
      ),
    );
    tex.colorSpace = SRGBColorSpace;
    tex.flipY = false;
    tex.name = "Sweater, sleeves, socks and breezers";
    m.map = tex;
    m.roughness = 0.91;
    if (!low && ["match", "pro", "vintage"].includes(style))
      m.normalMap = knit(style === "pro");
  }
  if (style === "cutaway") {
    if (name === "pivot") m.emissive.set("#86f6eb");
    else if (name !== "core" && name !== "stickFinish") {
      m.transparent = true;
      m.opacity = name === "sweater" ? 0.24 : 0.37;
      m.depthWrite = false;
    }
  }
  return m;
}

// One indexed primitive per finish. Clothes carry two influences at bends,
// hard equipment one. Normalized bytes keep the weights exact and compact.
class Batch {
  positions = [];
  normals = [];
  colors = [];
  uv = [];
  indices = [];
  joints = [];
  weights = [];

  append(geometry, tint, bind, bones, influences) {
    const base = this.positions.length / 3;
    const { position, normal, uv, color } = geometry.attributes;
    const point = new Vector3();
    const dir = new Vector3();
    const paint = new Color(tint);
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      if (bind) point.add(bind.at);
      this.positions.push(point.x, point.y, point.z);
      dir.fromBufferAttribute(normal, i).normalize();
      if (!dir.lengthSq()) dir.set(0, 1, 0);
      this.normals.push(dir.x, dir.y, dir.z);
      const shade = (v, coefficient) =>
        Math.round(255 * Math.min(1, (v ?? 1) * coefficient));
      this.colors.push(
        shade(color?.getX(i), paint.r),
        shade(color?.getY(i), paint.g),
        shade(color?.getZ(i), paint.b),
        255,
      );
      if (influences) {
        const [[a, t], [b]] = Object.entries(
          influences(point.x, point.y, point.z, i),
        );
        const part = Math.round(t * 255);
        this.joints.push(
          part ? bones.get(a).index : 0,
          part < 255 ? bones.get(b).index : 0,
          0,
          0,
        );
        this.weights.push(part, 255 - part, 0, 0);
      } else {
        this.joints.push(bind.index, 0, 0, 0);
        this.weights.push(255, 0, 0, 0);
      }
      if (uv && influences)
        this.uv.push(
          Math.round(uv.getX(i) * 65535),
          Math.round(uv.getY(i) * 65535),
        );
    }
    if (geometry.index)
      for (const id of geometry.index.array) this.indices.push(base + id);
    else for (let i = 0; i < position.count; i++) this.indices.push(base + i);
  }

  finish(name, normalMap) {
    const g = new BufferGeometry();
    g.name = name;
    g.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    g.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    g.setAttribute("color", new Uint8BufferAttribute(this.colors, 4, true));
    g.setAttribute("skinIndex", new Uint8BufferAttribute(this.joints, 4));
    g.setAttribute(
      "skinWeight",
      new Uint8BufferAttribute(this.weights, 4, true),
    );
    if (name === "sweater") {
      if (this.uv.length * 3 !== this.positions.length * 2)
        throw new Error("Unmapped clothing");
      g.setAttribute("uv", new Uint16BufferAttribute(this.uv, 2, true));
    }
    g.setIndex(this.indices);
    if (normalMap) g.computeTangents();
    return g;
  }
}

export function skater(
  kit,
  low = false,
  goalie = false,
  stickOnly = false,
  style = "match",
) {
  const scene = new Scene();
  scene.name = stickOnly ? "Hockey stick" : goalie ? "Goaltender" : "Skater";
  scene.userData = { style, goalie };
  const bones = joints(scene, stickOnly);
  const batches = new Map();
  function add(bone, finish, geo, weights) {
    const held = bone === "stick" || bone === "blade";
    const name = held
      ? "stickFinish"
      : finish === "steel"
        ? "steel"
        : paint[finish]
          ? "equipment"
          : finish;
    if (!batches.has(name)) batches.set(name, new Batch());
    const color =
      style === "vintage" && held
        ? ({ carbon: "oak", white: "cream", tape: "saddle", black: "hide" }[
            finish
          ] ?? finish)
        : finish;
    batches
      .get(name)
      .append(
        tailor(geo, bone, finish, style),
        paint[color] ?? (held ? 0xa2b6c5 : 0xffffff),
        bones.get(bone),
        bones,
        weights,
      );
  }
  const simple = low || style === "facets" || style === "cutaway";
  if (!stickOnly) {
    sweater(add, simple, goalie, style);
    if (style === "pro" || style === "signature")
      proGear(add, low, goalie, style === "signature");
    else if (style === "toon" || style === "vintage")
      alternateGear(add, low, goalie, style);
    else if (style === "facets") {
      gear(
        (bone, ...params) => {
          if (bone !== "neck" && bone !== "head") add(bone, ...params);
        },
        true,
        goalie,
      );
      visor(add, goalie);
    } else gear(add, simple, goalie);
    if (goalie) {
      const leather = {
        white: "suede",
        team: "saddle",
        trim: "cream",
        black: "hide",
        tape: "saddle",
        leather: "hide",
      };
      pads(
        style === "vintage"
          ? (joint, color, shape) => add(joint, leather[color] ?? color, shape)
          : add,
        simple,
        style === "pro" || style === "signature",
      );
    }
    if (style === "cutaway") cutaway(add, low, bones);
  }
  stick(add, simple, goalie);
  const skeleton = new Skeleton(Array.from(bones.values(), (b) => b.bone));
  for (const [name, batch] of batches) {
    const finish = material(name, kit, low, style);
    const mesh = new SkinnedMesh(batch.finish(name, finish.normalMap), finish);
    mesh.name = name === "stickFinish" ? "HockeyStick" : `Player_${name}`;
    mesh.frustumCulled = false;
    mesh.bind(skeleton);
    scene.add(mesh);
  }
  return scene;
}
