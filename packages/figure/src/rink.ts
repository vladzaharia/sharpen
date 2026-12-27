// The rink from rink.glb: ice, boards, glass, nets and the building around them.
// Comes plain; `skin` puts on the pictures of a real rink.
import { type Color, Group, Mesh, MeshStandardMaterial, type Object3D, SRGBColorSpace, Texture, type Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { type Drawing, drawable } from "./drawing";
import type { Fetch } from "./figure";
import { marked, newMark } from "./ink";
import { type Ice, iceMaterial } from "./stage";

/** How the place around the figures looks: it goes with their style. */
export type Setting = {
  ice: string;
  boards: string;
  /** 0: bare ice and boards, 1: all that is painted on them. */
  lines: number;
  /** How much the ice gives back. */
  mirror: number;
  /** Whether the building stands around it. */
  hall: boolean;
  /** Drawn, like the figures on it. */
  drawing?: Drawing;
};

/** The pictures of one rink. Those left out stay plain. */
export type Skin = Partial<Record<"ice" | "boards" | "arena", ArrayBuffer>>;

export type Rink = {
  group: Group;
  ice: Ice;
  floor: Mesh;
  dress(setting: Setting): void;
  skin(files: Skin | null): Promise<void>;
  /** 0: only what stands on it, 1: all of it. For laying it over a film. */
  fade(amount: number): void;
  /** Takes away what would stand between this eye and the ice. Before every picture. */
  open(eye: Vector3): void;
};

const PAINTED = { ice: "ice", boards: "boards", arena: "wall" } as const;
const HALL = ["arena", "roof", "lamps", "netting", "floor", "walls", "wallNear", "benches"];

/** Mixes a painted picture with the bare color under it. */
function barer(material: MeshStandardMaterial, lines: { value: number }) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.lines = lines;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float lines;")
      .replace("#include <map_fragment>", "vec3 bare = diffuseColor.rgb;\n#include <map_fragment>\ndiffuseColor.rgb = mix(bare, diffuseColor.rgb, lines);");
  };
  material.customProgramCacheKey = () => `barer ${material.name}`;
}

async function picture(file: ArrayBuffer, like: Texture): Promise<Texture> {
  const made = new Texture(await createImageBitmap(new Blob([file])));
  made.flipY = false;
  made.colorSpace = SRGBColorSpace;
  [made.wrapS, made.wrapT, made.channel, made.anisotropy] = [like.wrapS, like.wrapT, like.channel, like.anisotropy];
  made.needsUpdate = true;
  return made;
}

export async function openRink({ get, reflection = 1024 }: { get: Fetch; /** Width of the picture the ice gives back. */ reflection?: number }): Promise<Rink> {
  const file = await new GLTFLoader().parseAsync(await get("rink.glb"), "");
  const group = new Group().add(...file.scene.children);
  const part = (name: string): Object3D => {
    const found = group.getObjectByName(name);
    if (!found) throw new Error(`rink.glb has no ${name}`);
    return found;
  };

  const goals = newMark();
  const lines = { value: 1 };
  const floor = part("ice") as Mesh;
  const flat = floor.material as MeshStandardMaterial;
  const ice = iceMaterial({ map: flat.map ?? undefined, marks: flat.normalMap ?? undefined, size: reflection });
  ice.material.name = "ice";
  ice.material.roughnessMap = flat.roughnessMap;
  if (flat.roughnessMap) ice.material.roughness = 1;
  floor.material = ice.material;

  const materials = new Map<string, MeshStandardMaterial>();
  group.traverse((one) => {
    // Through a film's lens three cannot tell what is outside the picture.
    one.frustumCulled = false;
    if (!(one instanceof Mesh)) return;
    const material = one.material as MeshStandardMaterial;
    materials.set(material.name, material);
    one.receiveShadow = !material.transparent;
    one.castShadow = material.name.startsWith("goal") && material.name !== "goalNet";
    if (material.transparent) {
      material.depthWrite = false;
      one.renderOrder = material.name === "goalNet" ? 1 : 3;
    }
    if (material.map) material.map.anisotropy = 8;
  });
  for (const name of ["ice", "boards"]) barer(materials.get(name) as MeshStandardMaterial, lines);

  const draws = [...materials.values()].filter((one) => one instanceof MeshStandardMaterial).map(drawable);
  // Goals and the top of the boards get a thin line of the pen; the boards only hide what is behind them.
  group.traverse((one) => {
    if (!(one instanceof Mesh)) return;
    const { name } = one.material as MeshStandardMaterial;
    if (/^(goalRed|goalWhite|goalPad|rail)$/.test(name)) marked(one, { figure: goals, group: 1, thin: true });
    else if (name === "boards") marked(one, { figure: 0, group: 0 });
  });

  const own = new Map([...materials].map(([name, { opacity, transparent, color }]) => [name, { opacity, transparent, color: color.clone() as Color }]));
  const plain = new Map([...materials].map(([name, { map }]) => [name, map]));
  const hall = HALL.map((name) => group.getObjectByName(name)).filter((one) => one !== undefined);
  const roof = [part("roof"), part("lamps")];
  const low = 7.5;

  let around = true;
  let shown = 1;
  const show = () => {
    group.visible = shown > 0.001;
    for (const one of hall) one.visible = around && shown > 0.999;
  };

  return {
    group,
    ice,
    floor,
    dress(setting) {
      ice.material.color.set(setting.ice);
      ice.strength.value = setting.mirror;
      materials.get("boards")?.color.set(setting.boards);
      lines.value = setting.lines;
      around = setting.hall;
      for (const draw of draws) draw(setting.drawing ?? null);
      show();
    },
    async skin(files) {
      for (const [file, name] of Object.entries(PAINTED)) {
        const material = materials.get(name);
        const first = plain.get(name);
        if (!material || !first) continue;
        const given = files?.[file as keyof Skin];
        const next = given ? await picture(given, first) : first;
        if (material.map !== first) material.map?.dispose();
        material.map = next;
      }
    },
    fade(amount) {
      if (amount === shown) return;
      shown = amount;
      for (const [name, material] of materials) {
        const { opacity, transparent } = own.get(name) as { opacity: number; transparent: boolean };
        const clear = transparent || amount < 0.999;
        if (material.transparent !== clear) {
          material.transparent = clear;
          material.needsUpdate = true;
        }
        material.opacity = opacity * amount;
      }
      show();
    },
    open(eye) {
      if (!around || shown <= 0.999) return;
      for (const one of roof) one.visible = eye.y < low;
    },
  };
}
