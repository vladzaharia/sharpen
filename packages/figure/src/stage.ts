// The light of an arena and the ice under it: rows of lamps under a pale roof,
// one soft sun for the shadows, and ice that gives back a little of what stands on it.
import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  FrontSide,
  Group,
  HemisphereLight,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PerspectiveCamera,
  Plane,
  PMREMGenerator,
  Scene,
  type Texture,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";

/** What shiny things see: roof, lamps, boards and ice of a rink. */
export function arenaLight(renderer: WebGLRenderer, wall = "#5a6072"): Texture {
  const scene = new Scene();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, glow = 1, inner = false) => {
    const mesh = new Mesh(
      new BoxGeometry(w, h, d),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(glow), side: inner ? BackSide : FrontSide }),
    );
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  box(80, 12, 46, 0, 5.4, 0, wall, 0.55, true);
  box(79, 0.2, 45, 0, 11.2, 0, "#cfd4d8", 0.6);
  box(61, 0.1, 26, 0, -0.55, 0, "#f3f8fb", 0.92);
  for (const z of [-13, 13]) box(61, 1.1, 0.2, 0, 0, z, "#ffffff", 0.85);
  for (const x of [-30.5, 30.5]) box(0.2, 1.1, 26, x, 0, 0, "#ffffff", 0.85);
  for (let i = -3; i <= 3; i++) for (const z of [-9, -3, 3, 9]) box(2.6, 0.12, 0.7, i * 8.4, 10.4, z, "#fffaf0", 17);
  const make = new PMREMGenerator(renderer);
  const made = make.fromScene(scene, 0.012, 0.1, 200).texture;
  make.dispose();
  return made;
}

export type Lights = { group: Group; /** Keeps the shadows sharp where one looks. */ follow(at: Vector3, wide: number): void; /** Soft shadows, or with an edge as if cut. */ soft(on: boolean): void };
export function lights({ shadow = 2048 } = {}): Lights {
  const group = new Group();
  const sky = new HemisphereLight("#eef4ff", "#c9d6e0", 0.35);
  const sun = new DirectionalLight("#fff6e8", 3.1);
  sun.castShadow = shadow > 0;
  sun.shadow.mapSize.set(shadow, shadow);
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.018;
  sun.shadow.radius = 5;
  const back = new DirectionalLight("#dfeaff", 1.3);
  back.position.set(-6, 9, -10);
  group.add(sky, sun, sun.target, back, back.target);
  const from = new Vector3(5.5, 12, 6.5);
  return {
    group,
    soft(on) {
      sun.shadow.radius = on ? 5 : 0;
    },
    follow(at, wide) {
      // In whole texels, so that a shadow does not crawl while the view moves.
      const step = (2 * wide) / Math.max(1, shadow);
      const spot = new Vector3(Math.round(at.x / step) * step, 0, Math.round(at.z / step) * step);
      sun.target.position.copy(spot);
      sun.position.copy(spot).add(from);
      const c = sun.shadow.camera;
      if (c.right !== wide) {
        c.left = c.bottom = -wide;
        c.right = c.top = wide;
        c.near = 1;
        c.far = 40;
        c.updateProjectionMatrix();
      }
    },
  };
}

export type Ice = {
  material: MeshStandardMaterial;
  /** Draws what the ice gives back. Before every picture, with the ice itself hidden by it. */
  reflect(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, ice: Object3D): void;
  strength: { value: number };
};

/** Ice for a mesh lying at height 0. `marks`: a normal picture of cuts, repeated. */
export function iceMaterial({ map, marks, size = 1024 }: { map?: Texture; marks?: Texture; size?: number }): Ice {
  const target = new WebGLRenderTarget(size, size / 2, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, samples: 0 });
  const matrix = { value: new Matrix4() };
  const strength = { value: 0.34 };
  const material = new MeshStandardMaterial({ map: map ?? null, roughness: 0.42, metalness: 0, normalMap: marks ?? null, envMapIntensity: 0.55 });
  if (marks) material.normalScale.set(0.35, 0.35);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { mirrored: { value: target.texture }, mirror: matrix, strength });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform mat4 mirror;\nvarying vec4 vMirror;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvMirror = mirror * modelMatrix * vec4(transformed, 1.0);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D mirrored;\nuniform float strength;\nvarying vec4 vMirror;")
      .replace(
        "#include <opaque_fragment>",
        `vec2 spot = vMirror.xy / vMirror.w + normal.xz * 0.012;
         vec3 back = vec3(0.0);
         for (int i = -2; i <= 2; i++) back += textureLod(mirrored, spot + vec2(0.0, float(i) * 0.004), 2.4).rgb;
         back /= 5.0;
         float graze = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
         outgoingLight = mix(outgoingLight, back, strength * (0.35 + 0.65 * graze));
         #include <opaque_fragment>`,
      );
  };
  const eye = new PerspectiveCamera();
  const flip = new Matrix4().makeScale(1, -1, 1);
  const clip = new Plane();
  return {
    material,
    strength,
    reflect(renderer, scene, camera, ice) {
      if (strength.value <= 0) return;
      camera.updateMatrixWorld();
      eye.projectionMatrix.copy(camera.projectionMatrix);
      eye.matrixWorld.copy(flip).multiply(camera.matrixWorld);
      // A mirrored picture turns every face around; turning the picture's x turns them back.
      eye.projectionMatrix.premultiply(new Matrix4().makeScale(-1, 1, 1));
      eye.matrixWorld.multiply(new Matrix4().makeScale(-1, 1, 1));
      eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
      eye.projectionMatrix.copy(camera.projectionMatrix);
      // Nothing from under the ice: the near side is laid on the ice itself.
      clip.setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), new Vector3(0, 0.002, 0)).applyMatrix4(eye.matrixWorldInverse);
      const p = eye.projectionMatrix.elements;
      const plane = new Vector4(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant);
      const q = new Vector4(
        (Math.sign(plane.x) + (p[8] as number)) / (p[0] as number),
        (Math.sign(plane.y) + (p[9] as number)) / (p[5] as number),
        -1,
        (1 + (p[10] as number)) / (p[14] as number),
      );
      plane.multiplyScalar(2 / plane.dot(q));
      [p[2], p[6], p[10], p[14]] = [plane.x, plane.y, plane.z + 1, plane.w];
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      eye.matrixAutoUpdate = eye.matrixWorldAutoUpdate = false;
      matrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
      const shadows = renderer.shadowMap.autoUpdate;
      const before = renderer.getRenderTarget();
      const tone = renderer.toneMapping;
      ice.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.toneMapping = 0;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, eye);
      renderer.setRenderTarget(before);
      renderer.toneMapping = tone;
      renderer.shadowMap.autoUpdate = shadows;
      ice.visible = true;
    },
  };
}
