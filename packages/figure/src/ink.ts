// The pen: a line around every figure and between its parts, as wide as a hand
// would draw it. First each thing writes who and how far it is into a hidden
// picture; where neighbors differ there is a line, and the line is laid over
// the finished picture.
import {
  Color, DataTexture, FloatType, HalfFloatType, type Mesh, NearestFilter, type Object3D, type PerspectiveCamera, RGBAFormat, type Scene,
  ShaderMaterial, type Texture, Vector2, Vector4, WebGLRenderTarget, type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { groups, SIZE } from "./drawing";

export type Pen = {
  ink: string;
  /** Around a figure, between its parts, along its folds: in meters. */
  line: readonly [number, number, number];
  /** In pixels of the page, however far or near. */
  least: number;
  most: number;
  /** 0: full lines, 1: broken like chalk. */
  grain?: number;
  /** How far a line strays, in pixels. */
  shake?: number;
  /** A second, looser line: how strong. */
  twice?: number;
};

/** Things with this layer get a line. */
export const INKED = 7;
/** Says who a mesh belongs to, for the pen. `line` over a pen's own color. */
export type Mark = { figure: number; group: number; thin?: boolean; /** Shows through what is before it: bones in a clear body. */ front?: boolean; /** A second sheet laid over the first: its lines never mix with the others'. */ over?: boolean };
let last = 0;
/** A number for a new thing to draw. */
export const newMark = () => (last = (last % 62) + 1);
/** Colors of single figures, by number; others have the pen's. */
const own = new DataTexture(new Float32Array(64 * 4), 64, 1, RGBAFormat, FloatType);
export function inkOf(figure: number, color: string | null) {
  const c = new Color(color ?? "#000");
  (own.image.data as Float32Array).set([c.r, c.g, c.b, color ? 1 : 0], figure * 4);
  own.needsUpdate = true;
}

const who = new ShaderMaterial({
  uniforms: { mark: { value: new Vector4() }, groups: { value: groups } },
  vertexShader: /* glsl */ `
    #include <common>
    #include <skinning_pars_vertex>
    #ifdef ZONED
      attribute vec2 uv1;
      varying float vZone;
    #endif
    uniform vec4 mark;
    varying vec3 vN;
    varying vec3 vP;
    void main() {
      #include <beginnormal_vertex>
      #include <skinbase_vertex>
      #include <skinnormal_vertex>
      #include <defaultnormal_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      #include <project_vertex>
      #ifdef ZONED
        vZone = uv1.x * 32.0;
      #endif
      if (mark.w > 0.5) gl_Position.z = (gl_Position.z - 9.0 * gl_Position.w) / 10.0;
      vN = transformedNormal;
      vP = mvPosition.xyz;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec4 mark;
    uniform float groups[32];
    #ifdef ZONED
      varying float vZone;
    #endif
    varying vec3 vN;
    varying vec3 vP;
    void main() {
      float group = mark.y;
      #ifdef ZONED
        group = groups[int(floor(vZone + 0.01))];
        // Wires are lines already.
        if (group > 11.5 && group < 12.5) discard;
      #endif
      vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
      gl_FragColor = vec4(mark.x * 32.0 + group + (mark.z > 0.5 ? 0.5 : 0.0), n.xy, length(vP));
    }`,
});
const zoned = who.clone();
zoned.defines = { ZONED: "" };
zoned.uniforms.groups = who.uniforms.groups as never;

/** Puts a mesh before the pen. */
export function marked(mesh: Mesh, mark: Mark) {
  mesh.layers.enable(INKED);
  mesh.userData.mark = mark;
}

const whole = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const REACH = 6;
const seeds = new ShaderMaterial({
  uniforms: { who: { value: null as Texture | null }, width: { value: new Vector4() }, least: { value: 1 }, most: { value: 6 }, size: { value: new Vector2() } },
  vertexShader: whole,
  fragmentShader: /* glsl */ `
    uniform sampler2D who;
    uniform vec4 width; // meters: around, between, folds; pixels one meter takes at one meter
    uniform float least;
    uniform float most;
    uniform vec2 size;
    vec4 look(ivec2 p) { return texelFetch(who, clamp(p, ivec2(0), ivec2(size) - 1), 0); }
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      vec4 a = look(p);
      float wide = 0.0;
      vec4 best = a;
      for (int i = 0; i < 2; i++) {
        ivec2 step1 = i == 0 ? ivec2(1, 0) : ivec2(0, 1);
        vec4 b = look(p + step1);
        if (a.r < 0.25 && b.r < 0.25) continue;
        float fa = floor(a.r / 32.0), fb = floor(b.r / 32.0);
        bool aNear = b.r < 0.25 || (a.r > 0.25 && a.a <= b.a);
        vec4 near = aNear ? a : b;
        float w = 0.0;
        if (fa != fb) w = width.x;
        else if (floor(a.r) != floor(b.r)) w = width.y;
        else {
          // A step in depth: more than the surface itself goes on by.
          float before = look(p - step1).a, after = look(p + 2 * step1).a;
          float jump = abs(a.a - b.a);
          float slope = max(abs(a.a - before), abs(b.a - after));
          if (jump > 0.035 + 0.0015 * near.a && jump > 3.0 * min(abs(a.a - before), abs(b.a - after)) + 0.01) w = width.y;
          else {
            vec3 n = vec3(a.gb, sqrt(max(0.0, 1.0 - dot(a.gb, a.gb))));
            vec3 m = vec3(b.gb, sqrt(max(0.0, 1.0 - dot(b.gb, b.gb))));
            if (dot(n, m) < 0.62 && mod(floor(near.r), 32.0) != 9.0) w = width.z; // A face is painted, not creased.
          }
        }
        if (w <= 0.0) continue;
        if (fract(near.r) > 0.25) w = min(w, width.z);
        float px = clamp(w * width.w / max(near.a, 0.1), least * (w >= width.x ? 1.35 : w >= width.y ? 1.0 : 0.8), most);
        if (px > wide) { wide = px; best = near; }
      }
      if (wide <= 0.0) { gl_FragColor = vec4(1e3, 0.0, 0.0, 1.0); return; }
      float r = max(0.0, (wide - 1.0) * 0.5);
      gl_FragColor = vec4(-r * r, r, floor(best.r / 32.0), 1.0);
    }`,
});
const across = new ShaderMaterial({
  uniforms: { from: { value: null as Texture | null } },
  vertexShader: whole,
  fragmentShader: /* glsl */ `
    uniform sampler2D from;
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      int most = textureSize(from, 0).x - 1;
      vec4 best = vec4(1e3, 0.0, 0.0, 1.0);
      for (int i = -${REACH}; i <= ${REACH}; i++) {
        vec4 one = texelFetch(from, ivec2(clamp(p.x + i, 0, most), p.y), 0);
        one.r += float(i * i);
        if (one.r < best.r) best = one;
      }
      gl_FragColor = best;
    }`,
});
const lay = new ShaderMaterial({
  uniforms: {
    from: { value: null as Texture | null }, own: { value: own }, ink: { value: new Color() }, corner: { value: new Vector2() },
    hand: { value: new Vector4() },
  },
  vertexShader: whole,
  fragmentShader: /* glsl */ `
    uniform sampler2D from;
    uniform sampler2D own;
    uniform vec3 ink;
    uniform vec2 corner;
    uniform vec4 hand; // grain, shake, twice, pixels of the page
    float hash1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float noise1(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
    }
    vec2 line(vec2 at) {
      vec4 best = vec4(1e3, 0.0, 0.0, 1.0);
      ivec2 size = textureSize(from, 0) - 1;
      ivec2 p = ivec2(floor(at));
      float off = fract(at.y) - 0.5;
      for (int i = -${REACH}; i <= ${REACH}; i++) {
        vec4 one = texelFetch(from, clamp(p + ivec2(0, i), ivec2(0), size), 0);
        float d = float(i) - off;
        one.r += d * d;
        if (one.r < best.r) best = one;
      }
      return vec2(clamp(1.0 + best.g - sqrt(max(0.0, best.r + best.g * best.g)), 0.0, 1.0), best.b);
    }
    void main() {
      vec2 at = gl_FragCoord.xy - corner;
      vec2 page = at / hand.w;
      vec2 stray = (vec2(noise1(page / 26.0), noise1(page / 26.0 + 31.0)) - 0.5) * 2.0 * hand.y * hand.w;
      vec2 one = line(at + stray);
      float strong = one.x;
      if (hand.z > 0.0) {
        vec2 more = (vec2(noise1(page / 34.0 + 71.0), noise1(page / 34.0 + 113.0)) - 0.5) * 5.0 * hand.y * hand.w;
        vec2 two = line(at + more);
        if (two.x * hand.z > strong) one = two;
        strong = max(strong, two.x * hand.z);
      }
      if (strong <= 0.0) discard;
      float tooth = noise1(page * vec2(0.5, 0.85)) * 0.5 + noise1(page * 0.16 + 9.0) * 0.5;
      strong *= 1.0 - hand.x * smoothstep(0.4, 0.8, tooth);
      vec4 mine = texelFetch(own, ivec2(int(one.y + 0.5), 0), 0);
      gl_FragColor = vec4(mix(ink, mine.rgb, mine.a), strong);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= gl_FragColor.a;
    }`,
  transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false, toneMapped: false,
});

export type Inker = {
  /** Before a drawn picture: how large it is. */
  ready(): void;
  /** After it: the lines, over what is there. */
  draw(scene: Scene, camera: PerspectiveCamera, pen: Pen): void;
  dispose(): void;
};
/** One pen for a renderer. Draws into whatever part of the page is set as its viewport. */
export function openInk(renderer: WebGLRenderer): Inker {
  const make = (depthBuffer: boolean) =>
    new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer, generateMipmaps: false });
  const [known, first, second] = [make(true), make(false), make(false)] as const;
  const quad = new FullScreenQuad();
  const view = new Vector4();
  const clear = new Color();
  const pass = (material: ShaderMaterial, into: WebGLRenderTarget | null) => {
    renderer.setRenderTarget(into);
    quad.material = material;
    quad.render(renderer);
  };
  const measure = () => {
    renderer.getCurrentViewport(view);
    const ratio = renderer.getPixelRatio();
    SIZE.view.value = [view.z, view.w];
    SIZE.pixels.value = ratio;
    return ratio;
  };
  const lines = (camera: PerspectiveCamera, pen: Pen, into: WebGLRenderTarget | null, ratio: number, wide: number, high: number) => {
    renderer.autoClear = false;
    const u = seeds.uniforms;
    (u.who as { value: unknown }).value = known.texture;
    // Through the film's lens a pixel is an angle; else it is a step on the picture.
    const each = ((camera.projectionMatrix.elements[5] as number) * high) / 2;
    (u.width as { value: Vector4 }).value.set(...pen.line, each);
    (u.least as { value: number }).value = pen.least * ratio;
    (u.most as { value: number }).value = Math.min(pen.most * ratio, 2 * REACH + 1);
    (u.size as { value: Vector2 }).value.set(wide, high);
    pass(seeds, first);
    (across.uniforms.from as { value: unknown }).value = first.texture;
    pass(across, second);
    const v = lay.uniforms;
    (v.from as { value: unknown }).value = second.texture;
    (v.ink as { value: Color }).value.set(pen.ink);
    (v.corner as { value: Vector2 }).value.set(view.x, view.y);
    (v.hand as { value: Vector4 }).value.set(pen.grain ?? 0, pen.shake ?? 0, pen.twice ?? 0, ratio);
    pass(lay, into);
  };
  return {
    ready: () => void measure(),
    draw(scene, camera, pen) {
      const ratio = measure();
      const [wide, high] = [Math.round(view.z), Math.round(view.w)];
      for (const one of [known, first, second]) one.setSize(wide, high);
      const before = {
        target: renderer.getRenderTarget(), auto: renderer.autoClear, shadows: renderer.shadowMap.autoUpdate, back: scene.background, fog: scene.fog,
        alpha: renderer.getClearAlpha(), layers: camera.layers.mask,
      };
      renderer.getClearColor(clear);
      const all: { mesh: Mesh; mark: Mark; material: Mesh["material"] }[] = [];
      scene.traverseVisible((one: Object3D) => {
        const mark = one.userData.mark as Mark | undefined;
        if (mark) all.push({ mesh: one as Mesh, mark, material: (one as Mesh).material });
      });
      scene.background = null;
      scene.fog = null;
      renderer.shadowMap.autoUpdate = false;
      camera.layers.set(INKED);
      renderer.setClearColor(0, 0);
      for (const over of [false, true]) {
        const mine = all.filter(({ mark }) => !!mark.over === over);
        if (!mine.length) continue;
        // Who is where: only what the pen is to draw.
        for (const one of all) one.mesh.layers.disable(INKED);
        for (const { mesh, mark } of mine) {
          const material = mesh.geometry.hasAttribute("uv1") && mark.group < 0 ? zoned : who;
          mesh.layers.enable(INKED);
          mesh.material = material;
          mesh.onBeforeRender = () => {
            (material.uniforms.mark as { value: Vector4 }).value.set(mark.figure, Math.max(0, mark.group), mark.thin ? 1 : 0, mark.front ? 1 : 0);
            material.uniformsNeedUpdate = true;
          };
        }
        renderer.autoClear = true;
        renderer.setRenderTarget(known);
        renderer.render(scene, camera);
        for (const { mesh, material } of mine) {
          mesh.material = material;
          mesh.onBeforeRender = () => {};
        }
        lines(camera, pen, before.target, ratio, wide, high);
      }
      for (const one of all) one.mesh.layers.enable(INKED);
      camera.layers.mask = before.layers;
      scene.background = before.back;
      scene.fog = before.fog;
      renderer.shadowMap.autoUpdate = before.shadows;
      renderer.setClearColor(clear, before.alpha);
      renderer.setRenderTarget(before.target);
      renderer.autoClear = before.auto;
    },
    dispose() {
      for (const one of [known, first, second]) one.dispose();
      quad.dispose();
    },
  };
}
