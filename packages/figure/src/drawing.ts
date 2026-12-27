// Drawn looks: the paper, the pen and how a shaded side is filled. One drawing
// covers the figures, the rink under them and the line around both.
import { Color, type Material, type MeshStandardMaterial, MeshLambertMaterial, Vector4 } from "three";
import type { Pen } from "./ink";
import { ZONES } from "./kit";

/** How the dark side is filled: a second color, dots, strokes of a pen, or rubbed chalk. */
export type Fill = "flat" | "dots" | "strokes" | "chalk";
export type Drawing = Pen & {
  /** The ice, and everything white on it. */
  paper: string;
  /** Around the rink. */
  back: string;
  /** The shadow on the ice, and the color a shaded side goes toward. */
  shade: string;
  fill: Fill;
  /** 0: the kit's color as it is, 1: all paper. */
  wash: number;
  /** How much of the kit's color is left at all; 0 is a drawing in one ink. */
  color: number;
  /** What shines on black gear. */
  shine: string;
  /** The lines of the rink: 0 as painted, 1 in the ink of the drawing. */
  lines: number;
  /** Where the shaded side begins: higher is more shade. */
  turn: number;
  /** How much darker the shaded side is. */
  deep: number;
};

export const DRAWINGS = {
  playbook: {
    ...{ paper: "#ffffff", back: "#e3e9ed", shade: "#cfd9e0", ink: "#0b0f13", shine: "#3c4852" },
    ...{ line: [0.015, 0.007, 0.004], least: 0.75, most: 7, fill: "flat", wash: 0, color: 1, lines: 0, turn: -0.12, deep: 0.3 },
  },
  comic: {
    ...{ paper: "#fbf3df", back: "#f2b632", shade: "#3f7fb0", ink: "#14110f", shine: "#4a6f96" },
    ...{ line: [0.021, 0.009, 0.005], least: 0.9, most: 10, fill: "dots", wash: 0, color: 1, lines: 0, turn: 0.12, deep: 0.55 },
  },
  chalk: {
    ...{ paper: "#22332d", back: "#17231f", shade: "#16221e", ink: "#f4f1e4", shine: "#6d7f78" },
    ...{ line: [0.016, 0.008, 0.005], least: 0.9, most: 7, fill: "chalk", wash: 0.3, color: 1, lines: 0.55, turn: 0.1, deep: 0.55 },
    ...{ grain: 0.55, shake: 1.2 },
  },
  blueprint: {
    ...{ paper: "#143f78", back: "#0f3261", shade: "#0f3261", ink: "#e4f0ff", shine: "#3d6ca8" },
    ...{ line: [0.012, 0.006, 0.004], least: 0.7, most: 4, fill: "flat", wash: 0.4, color: 1, lines: 1, turn: 0, deep: 0.6 },
  },
  pencil: {
    ...{ paper: "#f8f5ec", back: "#ece7d9", shade: "#8d8b86", ink: "#2a2a2e", shine: "#77777c" },
    ...{ line: [0.012, 0.007, 0.004], least: 0.8, most: 5, fill: "strokes", wash: 0.25, color: 1, lines: 0.2, turn: 0.18, deep: 0.55 },
    ...{ grain: 0.4, shake: 1.6, twice: 0.55 },
  },
  xray: {
    ...{ paper: "#0e2230", back: "#091721", shade: "#091721", ink: "#d9f2ff", shine: "#49657a" },
    ...{ line: [0.012, 0.004, 0.003], least: 0.45, most: 4, fill: "flat", wash: 0, color: 1, lines: 0.8, turn: -0.05, deep: 0.55 },
  },
  spot: {
    ...{ paper: "#ffffff", back: "#ffffff", shade: "#0d0d0f", ink: "#0d0d0f", shine: "#ffffff" },
    ...{ line: [0.014, 0.007, 0.005], least: 0.8, most: 7, fill: "flat", wash: 0, color: 1, lines: 0.75, turn: -0.3, deep: 1 },
  },
} as const satisfies Record<string, Drawing>;

/** Parts a line is drawn between, by zone: trim belongs to what it is on. */
const GROUPS: Record<string, number> = {
  ...{ helmet: 1, helmetTrim: 1, glove: 2, gloveTrim: 2, pants: 3, pantsTrim: 3, sock: 4, sockTrim: 4 },
  ...{ skate: 5, skateTrim: 5, shaft: 6, shaftTrim: 6, tape: 6, grip: 6, pad: 7, padTrim: 7 },
  ...{ jersey: 8, jerseyTrim: 8, skin: 9, holder: 10, steel: 10, strap: 11, cage: 12 },
};
export const groups = Float32Array.from({ length: 32 }, (_, i) => GROUPS[ZONES[i] ?? ""] ?? 0);

/** Shared by figures and rink. `lit` is 1 in the light; `at` and `far` place dots and strokes. */
const TONES = /* glsl */ `
uniform vec3 paper;
uniform vec3 shade;
uniform vec3 inkColor;
uniform vec4 press; // fill, deep, wash, color
float edge1(float v) { float w = max(fwidth(v), 1e-4); return clamp(v / w + 0.5, 0.0, 1.0); }
float hash1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise1(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
}
/** How much ink lies here, for a side that is this dark: 0 to 1. */
float inked(float dark, vec2 at) {
  if (press.x < 0.5) return edge1(dark);
  if (dark <= 0.0) return 0.0;
  if (press.x < 1.5) {
    vec2 cell = mat2(0.7071, 0.7071, -0.7071, 0.7071) * at;
    float r = length(fract(cell) - 0.5);
    return edge1(sqrt(clamp(dark * 1.6, 0.0, 1.0)) * 0.62 - r);
  }
  if (press.x < 2.5) {
    float line = abs(fract((at.x + at.y) * 0.7071 + 0.35 * noise1(at * 0.15)) - 0.5) * 2.0;
    float cross = abs(fract((at.x - at.y) * 0.7071 + 0.35 * noise1(at * 0.15 + 7.0)) - 0.5) * 2.0;
    float more = clamp((dark - 0.5) * 1.5, 0.0, 0.4);
    return max(edge1(clamp(dark * 1.5, 0.0, 0.42) - line), more > 0.0 ? edge1(more - cross) : 0.0);
  }
  float rub = noise1(at * vec2(0.55, 2.6)) * 0.6 + noise1(at * 3.1) * 0.4;
  return smoothstep(0.0, 0.35, dark * 1.3 - rub * 0.55);
}
`;

/** The markings of a rink by the book, in feet from its middle: sharp from any height. How much red, blue and crease there is. */
const MARKS = /* glsl */ `
float over(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-4), 0.0, 1.0); }
/** A thin line stays one pixel wide, only paler. */
float thin(float d, float wide) {
  float w = max(fwidth(d), 1e-4);
  return clamp(0.5 - (abs(d) - max(wide, 0.45 * w)) / w, 0.0, 1.0) * clamp(0.45 + wide / w, 0.0, 1.0);
}
float bar(vec2 p, vec2 middle, vec2 half1) {
  vec2 d = abs(p - middle) - half1;
  return over(max(d.x, d.y));
}
vec3 marks(vec2 at) {
  vec2 p = abs(at);
  float red = 0.0, blue = 0.0;
  // Middle line, with its white bites; blue lines; goal lines inside the round corners.
  red = max(red, over(p.x - 0.5) * (1.0 - over(max(p.x - 0.29, abs(mod(at.y + 42.0, 4.0) - 2.0) - 1.0))));
  blue = max(blue, over(abs(p.x - 25.5) - 0.5));
  red = max(red, thin(p.x - 89.0, 0.0833));
  blue = max(blue, thin(length(at) - 15.0, 0.0833));
  red = max(red, thin(length(at - vec2(0.0, 42.5)) - 10.0, 0.0833));
  vec2 e = p - vec2(69.0, 22.0);
  red = max(red, thin(length(e) - 15.0, 0.0833));
  vec2 q = abs(e);
  red = max(red, bar(q, vec2(4.0, 0.8333), vec2(2.0, 0.0833)));
  red = max(red, bar(q, vec2(2.0833, 2.25), vec2(0.0833, 1.5)));
  red = max(red, bar(q, vec2(2.0833, 16.0), vec2(0.0833, 1.0)));
  vec2 n = p - vec2(20.5, 22.0);
  for (int i = 0; i < 2; i++) {
    vec2 o = i == 0 ? e : n;
    float r = length(o);
    float bite = over(max(r - 0.8333, 0.66 - abs(o.x)));
    red = max(red, over(r - 1.0) * (1.0 - bite));
  }
  vec2 c = vec2(89.0 - p.x, p.y);
  float inside = over(-c.x);
  red = max(red, thin(length(c) - 5.9167, 0.0833) * inside);
  return vec3(red, blue, over(max(max(length(c) - 5.8333, p.y - 4.0), -c.x)));
}
`;

const FILLS: Record<Fill, number> = { flat: 0, dots: 1, strokes: 2, chalk: 3 };
function uniforms(d: Drawing) {
  return {
    paper: { value: new Color(d.paper) },
    shade: { value: new Color(d.shade) },
    inkColor: { value: new Color(d.ink) },
    press: { value: new Vector4(FILLS[d.fill], d.deep, d.wash, d.color) },
    shine: { value: new Color(d.shine) },
    turnAt: { value: d.turn },
  };
}

/** A part of a figure in this drawing. `middle` is where the figure is: dots and strokes go with it. */
export function drawnMaterial(from: MeshStandardMaterial, d: Drawing, middle: { value: { x: number; y: number; z: number } }): Material {
  const { color, map, vertexColors, normalMap, normalScale } = from;
  const material = new MeshLambertMaterial({ color, map, vertexColors, normalMap, normalScale, toneMapped: false, fog: false });
  const own = { ...uniforms(d), middle };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec3 middle;\nvarying vec4 vMiddle;\nvarying float vFar;")
      .replace(
        "#include <project_vertex>",
        `{
          vec4 keep = gl_Position;
          vec3 transformed = ( inverse( modelMatrix ) * vec4( middle, 1.0 ) ).xyz;
          #include <project_vertex>
          vMiddle = gl_Position;
          vFar = length( mvPosition.xyz );
          gl_Position = keep;
        }
        #include <project_vertex>`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TONES}\nuniform vec3 shine;\nuniform float turnAt;\nvarying vec4 vMiddle;\nvarying float vFar;`)
      .replace(
        "#include <opaque_fragment>",
        `{
          vec3 base = diffuseColor.rgb;
          float light = dot(base, vec3(0.2126, 0.7152, 0.0722));
          base = mix(vec3(light), base, press.w);
          // Of the small folds only half: large shapes read, specks do not.
          vec3 n = normalize(mix(nonPerturbedNormal, normal, 0.4));
          float lit = dot(n, normalize(vec3(-0.5, 0.72, 0.42)));
          // Dots and strokes as wide as eight to sixteen pixels, whatever the distance.
          vec2 at = (gl_FragCoord.xy - vMiddle.xy / vMiddle.w * 0.5 * viewSize) / (pitch * pixels);
          float black = 1.0 - smoothstep(0.012, 0.05, light);
          vec3 plain = mix(base, paper, press.z * (1.0 - 0.35 * black));
          vec3 dark = press.x < 0.5 ? mix(plain, plain * shade * 0.9, press.y) : mix(plain, press.x > 2.5 ? paper : inkColor, press.y);
          float down = inked(press.x < 0.5 ? turnAt - lit : (turnAt - lit) * 0.9 + 0.12, at);
          vec3 color = mix(plain, dark, down * (1.0 - black));
          float gleam = edge1(lit - 0.66) * black;
          outgoingLight = mix(color, shine, gleam);
        }
        #include <opaque_fragment>`,
      )
      .replace("uniform float turnAt;", "uniform float turnAt;\nuniform vec2 viewSize;\nuniform float pitch;\nuniform float pixels;");
    Object.assign(shader.uniforms, { viewSize: SIZE.view, pitch: SIZE.pitch, pixels: SIZE.pixels });
  };
  material.customProgramCacheKey = () => "drawn";
  return material;
}
/** Of the picture being drawn: set by the pen before it draws. */
export const SIZE = { view: { value: [1, 1] as [number, number] }, pitch: { value: 9 }, pixels: { value: 1 } };

/** Lets a material of the rink be drawn too. Returns how to switch it: a drawing, or null for as it was. */
export function drawable(material: MeshStandardMaterial) {
  const own = { ...uniforms(PLAIN), drawnOn: { value: 0 }, recolor: { value: 0 }, tooth: { value: 0 } };
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  if (material.name === "ice") material.defines = { ...material.defines, MARKS: "", SHADED: "" };
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPlace;\nvarying vec4 vLens;\nvarying vec3 vFlat;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;
        // A lens that bends lines has a 2 at the end of its projection.
        vLens = vec4(projectionMatrix[0][0], projectionMatrix[3][0], projectionMatrix[1][1], projectionMatrix[3][1]);
        vFlat = vec3(gl_Position.xy, projectionMatrix[3][3] > 1.5 ? 1.0 : 0.0);`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TONES}\n${MARKS}\nuniform float drawnOn;\nuniform float recolor;\nuniform float tooth;\nvarying vec3 vPlace;\nvarying vec4 vLens;\nvarying vec3 vFlat;`)
      .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>")
      .replace(
        "#include <opaque_fragment>",
        `if (drawnOn > 0.5) {
          vec3 place = vPlace;
          #ifdef MARKS
            // Through the film's lens a corner's place says nothing exact of what lies between: the pixel's own ray does.
            if (vFlat.z > 0.5) {
              float across = (vFlat.x - vLens.y) / vLens.x, high = (vFlat.y - vLens.w) / vLens.z;
              vec3 ray = transpose(mat3(viewMatrix)) * vec3(sin(across) * cos(high), sin(high), -cos(across) * cos(high));
              place = cameraPosition - ray * (cameraPosition.y / min(ray.y, -1e-3));
            }
          #endif
          #ifdef MARKS
            vec3 all = marks(place.xz / 0.3048);
            vec3 raw = vec3(1.0);
          #else
            vec3 raw = diffuseColor.rgb;
          #endif
          float most = max(raw.r, max(raw.g, raw.b));
          float least = min(raw.r, min(raw.g, raw.b));
          float hue = 1.0 - least / max(most, 1e-3);
          #ifdef MARKS
            // The crease is a tint, never as strong as a line.
            float cover = max(max(all.x, all.y), all.z * mix(0.5, 0.16, recolor));
            raw = all.x > 0.0 && all.x >= all.y ? vec3(0.62, 0.01, 0.03) : all.y > 0.0 ? vec3(0.02, 0.09, 0.42) : vec3(0.4, 0.72, 0.95);
            most = max(raw.r, max(raw.g, raw.b));
          #else
            float cover = smoothstep(0.1, 0.42, max(hue, 1.0 - most));
          #endif
          vec3 line = mix(raw / max(most, 1e-3) * mix(most, 1.0, recolor), inkColor, recolor);
          float each = 0.045 * exp2(max(0.0, ceil(log2(length(fwidth(place.xz)) * 7.0 / 0.045))));
          if (tooth > 0.0) cover *= 1.0 - tooth * smoothstep(0.35, 0.8, noise1(place.xz / each * 2.3) * 0.6 + noise1(place.xz / each * 0.7) * 0.4);
          outgoingLight = mix(paper, line, cover);
          #ifdef SHADED
            float dark = 1.0 - getShadowMask();
          #else
            float dark = 0.0;
          #endif
          float down = press.x < 0.5 ? edge1(dark - 0.45) : inked(smoothstep(0.25, 0.7, dark) * (press.x < 1.5 ? 0.5 : 0.42), place.xz / each);
          outgoingLight = mix(outgoingLight, press.x < 0.5 ? shade * mix(vec3(1.0), outgoingLight / max(paper, vec3(1e-3)), 0.8) : shade, down);
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `drawable ${key}`;
  const { toneMapped, fog } = material;
  return (d: Drawing | null) => {
    own.drawnOn.value = d ? 1 : 0;
    if (d) {
      const next = uniforms(d);
      own.paper.value.copy(next.paper.value);
      own.shade.value.copy(next.shade.value);
      own.inkColor.value.copy(next.inkColor.value);
      own.press.value.copy(next.press.value);
      own.recolor.value = d.lines;
      own.tooth.value = (d.grain ?? 0) * 0.7;
    }
    // From drawing to drawing only numbers change; the program stays.
    if (material.toneMapped === (d ? false : toneMapped)) return;
    material.toneMapped = d ? false : toneMapped;
    material.fog = d ? false : fog;
    material.needsUpdate = true;
  };
}
const PLAIN: Drawing = DRAWINGS.playbook;
