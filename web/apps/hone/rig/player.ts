import {
  CanvasTexture,
  type Group,
  type Material,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  SkinnedMesh,
  SRGBColorSpace,
  type Texture,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { type Finish, finishes } from "./looks";
import { Pose, type Stance } from "./pose";
import { clubColours, type Uniform, uniformCanvas } from "./uniform";

const marks: Record<string, number> = {
  thighR: 2,
  shinR: 1,
  footR: 0,
  thighL: 3,
  shinL: 4,
  footL: 5,
  pelvis: 2,
  spine: 6,
  chest: 6,
  neck: 6,
  head: 7,
  upperR: 10,
  foreR: 9,
  wristR: 8,
  handR: 8,
  upperL: 11,
  foreL: 12,
  wristL: 13,
  handL: 13,
  stick: 18,
  blade: 20,
};

// The tint follows the same skin weights as the cloth, including bends. It
// never changes a joint or feeds a value back into the record.
function evidence(
  material: MeshStandardMaterial,
  values: Float32Array,
  style: Finish,
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.evidence = { value: values };
    shader.vertexShader = `uniform float evidence[${values.length}];
    varying float unobserved;
    ${shader.vertexShader}`.replace(
      "#include <skinning_vertex>",
      `
      #include <skinning_vertex>
      unobserved = dot(skinWeight, vec4(evidence[int(skinIndex.x)], evidence[int(skinIndex.y)],
        evidence[int(skinIndex.z)], evidence[int(skinIndex.w)]));
    `,
    );
    shader.fragmentShader = `varying float unobserved;
    ${shader.fragmentShader}`.replace(
      "#include <color_fragment>",
      `
      #include <color_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42,.51,.57), unobserved);
    `,
    );
    // Keep skinning and shadows in the standard material. Only the final
    // lighting response changes. The GLB also has its own modelled costume.
    const ink = style === "ink";
    if (ink || style === "toon") {
      const contour = ink ? ".31" : ".19";
      const light = ink
        ? `
        float shadowHatch=step(.56,fract((gl_FragCoord.x*.53+gl_FragCoord.y)*.196));
        float halftone=step(.34,length(fract(gl_FragCoord.xy*.155)-.5));
        vec3 printed=mix(diffuseColor.rgb*.33,diffuseColor.rgb*1.27,step(.08,ndl));
        printed*=mix(.22,1.,max(shadowHatch,step(.1,ndl)));
        printed*=mix(.55,1.,max(halftone,step(.36,ndl)));
        printed=mix(printed,vec3(1.),step(.97,ndl)*.49);
      `
        : `
        float band=.53+smoothstep(.015,.035,ndl)*.44+smoothstep(.67,.69,ndl)*.32;
        vec3 printed=diffuseColor.rgb*band+outgoingLight*.15;
        printed+=vec3(.11,.13,.15)*smoothstep(.94,.95,ndl);
      `;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float ndl=dot(normal,normalize(mat3(viewMatrix)*vec3(.48,1.,.64)));
        float rim=abs(dot(normal,normalize(vViewPosition)));
        ${light}
        outgoingLight=mix(vec3(.003,.006,.012),printed,smoothstep(${contour}-.025,${contour},rim));
        #include <opaque_fragment>
      `,
      );
    }
    if (style === "playbook") {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float facingMark=abs(dot(normal,normalize(vViewPosition)));
        float softLight=dot(normal,normalize(mat3(viewMatrix)*vec3(.33,1.,.54)));
        float plane=.69+.31*smoothstep(-.20,-.17,softLight)+.095*smoothstep(.74,.82,softLight);
        vec3 poster=diffuseColor.rgb*plane;
        vec3 edgeInk=vec3(.003,.011,.026);
        outgoingLight=mix(edgeInk,poster,smoothstep(.085,.14,facingMark));
        #include <opaque_fragment>
      `,
      );
    }
    if (style === "cutaway" && material.transparent) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float grazing=1.-abs(dot(normal,normalize(vViewPosition)));
        diffuseColor.a*=.42+2.2*pow(grazing,2.);
        outgoingLight=mix(outgoingLight,vec3(.02,.43,.38),.32);
        #include <opaque_fragment>
      `,
      );
    }
  };
  material.customProgramCacheKey = () =>
    `player-${style}-${values.length}-${material.transparent}`;
}

function guide() {
  const material = new MeshBasicMaterial({
    color: 0x007a73,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying float rim;
    ${shader.vertexShader}`.replace(
      "#include <project_vertex>",
      `
      #include <project_vertex>
      rim = 1.0 - abs(dot(normalize(transformedNormal), normalize(-mvPosition.xyz)));
    `,
    );
    shader.fragmentShader = `varying float rim;
    ${shader.fragmentShader}`.replace(
      "#include <color_fragment>",
      `
      #include <color_fragment>
      diffuseColor.a = .12 + .7 * pow(rim,2.);
    `,
    );
  };
  return material;
}

function part(root: Object3D, name: string) {
  const node = root.getObjectByName(name);
  if (!node) throw new Error("Incomplete player");
  return node;
}

/** Share the mesh and immutable textures between skaters. Each player has
 * independent bones, uniform, evidence and stick visibility. */
export class Player {
  readonly group: Object3D;
  readonly style: Finish;
  readonly left: Object3D;
  readonly right: Object3D;
  readonly hip: Object3D;
  readonly stick: Object3D;
  private readonly solver: Pose;
  private readonly goalie: boolean;
  private readonly cloth: MeshStandardMaterial[] = [];
  private readonly materials = new Set<Material>();
  private readonly bones: number[];
  private readonly tint: Float32Array;
  private atlas?: CanvasTexture;

  constructor(template: Group, goalie: boolean, coach = false) {
    const player = clone(template);
    this.group = player;
    this.goalie = goalie;
    this.style = Object.hasOwn(finishes, template.userData.style)
      ? template.userData.style
      : "match";
    this.solver = new Pose(player);
    this.left = part(player, "footL");
    this.right = part(player, "footR");
    this.hip = part(player, "pelvis");
    this.stick = part(player, "HockeyStick");
    const base = part(player, "Player_sweater") as SkinnedMesh;
    this.bones = base.skeleton.bones.map((b) => marks[b.name] ?? -1);
    this.tint = new Float32Array(this.bones.length);
    const overlay = coach ? guide() : undefined;
    // Discard duplicate skeletons created for GLB primitives. They all use
    // one set of joints and inverse binds, and need one bone texture.
    player.traverse((node) => {
      if (!(node instanceof SkinnedMesh)) return;
      node.skeleton = base.skeleton;
      node.frustumCulled = false;
      node.castShadow = !coach && node.material.name !== "visor";
      node.receiveShadow = !coach;
      if (overlay) {
        node.material = overlay;
        this.materials.add(overlay);
        node.renderOrder = 4;
        return;
      }
      const material = node.material.clone() as MeshStandardMaterial;
      node.material = material;
      if (material.name === "visor") material.depthWrite = false;
      this.materials.add(material);
      this.cloth.push(material);
      evidence(material, this.tint, this.style);
    });
  }

  /** Set the transform once, in the same centred feet as the replay camera. */
  onIce(length: number, width: number) {
    this.group.position.set(-length / 2, 0, width / 2);
    this.group.scale.setScalar(1 / 0.3048);
    return this;
  }

  wear(kit: Uniform, resolution = 1024) {
    const colors: Record<string, string> = clubColours(kit, this.style);
    this.atlas?.dispose();
    const atlas = new CanvasTexture(uniformCanvas(kit, resolution, this.style));
    this.atlas = atlas;
    atlas.flipY = false;
    atlas.anisotropy = 4;
    atlas.colorSpace = SRGBColorSpace;
    for (const material of this.cloth) {
      if (material.name === "sweater") material.map = atlas;
      const color = colors[material.name];
      if (color) material.color.set(color);
    }
    return this;
  }

  show(stance: Stance | null) {
    this.group.visible = !!stance;
    if (!stance) return;
    this.solver.apply(stance, this.goalie);
    this.stick.visible =
      stance.as[18] !== 3 &&
      stance.as[19] !== 3 &&
      stance.as[20] !== 3 &&
      Number.isFinite(stance.points[54]) &&
      Number.isFinite(stance.points[57]) &&
      Number.isFinite(stance.points[60]);
    for (const [i, j] of this.bones.entries()) {
      const how = stance.as[j];
      this.tint[i] = how === 1 ? 0.085 : how === 2 ? 0.235 : 0;
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.atlas?.dispose();
    for (const material of this.materials) material.dispose();
    (part(this.group, "Player_sweater") as SkinnedMesh).skeleton.dispose();
  }
}

export async function openPlayer(glb: ArrayBuffer, goalie = false) {
  const { scene } = await new GLTFLoader().parseAsync(glb, "");
  return {
    create: (coach = false) => new Player(scene, goalie, coach),
    dispose() {
      const maps = new Set<Texture>();
      scene.traverse((node) => {
        if (!(node instanceof SkinnedMesh)) return;
        node.geometry.dispose();
        const m = node.material as MeshStandardMaterial;
        if (m.map) maps.add(m.map);
        if (m.normalMap) maps.add(m.normalMap);
        m.dispose();
        node.skeleton.dispose();
      });
      for (const map of maps) {
        map.dispose();
        (map.image as ImageBitmap | undefined)?.close?.();
      }
    },
  };
}
