import {
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  type Scene,
  ShaderMaterial,
  Vector2,
} from "three";

/** Feet in the source rink frame. Facing is atan2(dy, dx) in the same frame. */
export type Spot = { x: number; y: number };
export type BoardMarks = {
  history?: Spot[][];
  actual?: Spot;
  target?: Spot;
  facing?: number;
  /** Subsequent recorded samples, split at gaps just like history. */
  future?: Spot[][];
  lanes?: Spot[];
  passer?: Spot;
  pen?: Spot[][];
};

const navy = new Color(0x102436);
const teal = new Color(0x008f81);
const next = new Color(0x506a81);
const lane = new Color(0x5e849a);
const marker = new Color(0xb64112);
const white = new Color(0xffffff);

// A segment, a ring or an arrowhead fits in one on-ice quad. Stroke dimensions
// are feet. Only the pen width adapts to zoom, keeping measured positions fixed.
const line = 0;
const circle = 1;
const head = 2;
const stride = 11;
function batch(count: number) {
  const data = new InstancedInterleavedBuffer(
    new Float32Array(count * stride),
    stride,
  );
  data.setUsage(DynamicDrawUsage);
  const geometry = new InstancedBufferGeometry();
  geometry.instanceCount = 0;
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute("ends", new InterleavedBufferAttribute(data, 4, 0));
  geometry.setAttribute("stroke", new InterleavedBufferAttribute(data, 4, 4));
  geometry.setAttribute("ink", new InterleavedBufferAttribute(data, 3, 8));
  return { geometry, data };
}

function paint(length: number, width: number, pixels: { value: number }) {
  return new ShaderMaterial({
    uniforms: {
      halfSheet: { value: new Vector2(length / 2, width / 2) },
      pixels,
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -0.5,
    polygonOffsetUnits: -1,
    vertexShader: `
      uniform vec2 halfSheet;
      uniform float pixels;
      attribute vec4 ends;
      attribute vec4 stroke;
      attribute vec3 ink;
      varying vec2 rink,local;
      varying vec3 tint;
      varying vec4 style;
      varying float span;

      void main() {
        vec2 stepXY=ends.zw-ends.xy;
        span=length(stepXY);
        vec2 along=span>0.00001?stepXY/span:vec2(1.,0.);
        vec2 across=vec2(-along.y,along.x);
        vec2 origin=ends.xy-halfSheet;
        vec2 center=origin+stepXY*.5;
        vec4 clip=projectionMatrix*modelViewMatrix*vec4(center.x,0.,-center.y,1.);
        float footPerPixel=2.*abs(clip.w)/(pixels*projectionMatrix[1][1]);
        // At ice level a line across the camera can be subpixel thin.
        // Compensate perpendicular to its direction, never along its path.
        vec2 eye=cameraPosition.xz-vec2(center.x,-center.y);
        float skew=dot(eye,vec2(across.x,-across.y))/max(.1,abs(cameraPosition.y));
        float stretch=stroke.z==0.?min(4.5,sqrt(1.+skew*skew)):1.;
        float scale=clamp(16.*footPerPixel*stretch,.5,3.7);
        float a=stroke.x*scale;
        float b=stroke.y*scale;
        float bound=max(a,b);
        if(stroke.z==1.) {
          b=stroke.y;
          a=min(a,b*.34);
          bound=a+b;
        } else if(stroke.z==2.) {
          a=stroke.x*clamp(scale,.85,1.45);
          bound=a;
        }
        style=vec4(a,b,stroke.z,stroke.w*scale);
        float pad=bound+style.w+min(footPerPixel*stretch*2.,.75);
        local=vec2(mix(-pad,span+pad,position.x),position.y*pad);
        rink=origin+along*local.x+across*local.y;
        tint=ink;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(rink.x,.016,-rink.y,1.);
      }
    `,
    fragmentShader: `
      uniform vec2 halfSheet;
      varying vec2 rink,local;
      varying vec3 tint;
      varying vec4 style;
      varying float span;
      void main() {
        // Match the 28-foot rounded dasher corners, including a pen dragged
        // past the boards. Front faces alone keep marks out of reflections.
        float radius=min(28.,min(halfSheet.x,halfSheet.y));
        vec2 edge=max(abs(rink)-halfSheet+radius,vec2(0.));
        float t=clamp(local.x,0.,span);
        float d=length(local-vec2(t,0.))-mix(style.x,style.y,t/max(.00001,span));
        // Some WebGL backends lose a low bit interpolating a constant
        // attribute. Classify by interval so no pixel changes primitive.
        if(style.z>.5&&style.z<1.5) {
          d=abs(length(local)-style.y)-style.x;
        } else if(style.z>1.5) {
          float slope=style.x/span;
          float side=(abs(local.y)+slope*(local.x-span))/sqrt(1.+slope*slope);
          float notch=.21*span*(1.-abs(local.y)/style.x)-local.x;
          d=max(side,notch);
        }
        d-=style.w;
        float aa=max(.00001,.52*max(fwidth(d),style.z<.5?fwidth(local.y):0.));
        if(d>aa||dot(edge,edge)>radius*radius)discard;
        gl_FragColor=vec4(tint,1.-smoothstep(-aa,aa,d));
        #include <colorspace_fragment>
      }
    `,
  });
}

const distance = (a: Spot, b: Spot) => Math.hypot(b.x - a.x, b.y - a.y);

/** One draw call. White keylines go under each whole stroke so joins stay solid. */
export function board(scene: Scene, length: number, width: number) {
  let parts = batch(512);
  const pixels = { value: 1 };
  const material = paint(length, width, pixels);
  const mesh = new Mesh(parts.geometry, material);
  mesh.name = "Coaching marks";
  mesh.visible = false;
  mesh.frustumCulled = false;
  // The source quad is expanded only on the GPU. Keep picking on the ice.
  mesh.raycast = () => {};
  mesh.renderOrder = -2;
  const size = new Vector2();
  mesh.onBeforeRender = (renderer) => {
    pixels.value = Math.max(1, renderer.getSize(size).y);
  };
  scene.add(mesh);

  function valid(p?: Spot): p is Spot {
    return (
      !!p &&
      p.x >= -length &&
      p.x <= 2 * length &&
      p.y >= -width &&
      p.y <= 2 * width
    );
  }

  let count = 0;
  function mark(
    a: Spot,
    b: Spot,
    r: number,
    s: number,
    color: Color,
    edge: number,
    kind = line,
  ) {
    if (count >= parts.data.count) {
      const bigger = batch(parts.data.count * 2);
      bigger.data.array.set(parts.data.array);
      parts.geometry.dispose();
      parts = bigger;
      mesh.geometry = parts.geometry;
    }
    const data = parts.data.array;
    let i = count++ * stride;
    data[i++] = a.x;
    data[i++] = a.y;
    data[i++] = b.x;
    data[i++] = b.y;
    data[i++] = r;
    data[i++] = s;
    data[i++] = kind;
    data[i++] = edge;
    data[i++] = color.r;
    data[i++] = color.g;
    data[i] = color.b;
  }

  function path(runs: Spot[][], pen: boolean) {
    // The taper follows travelled distance, independent of sampling rate.
    // A missing interval contributes neither distance nor connecting ink.
    let total = 0;
    if (!pen)
      for (const points of runs)
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1],
            b = points[i];
          if (valid(a) && valid(b)) total += distance(a, b);
        }
    if (!total && !pen) return;
    for (const edge of [0.065, 0]) {
      const color = edge ? white : pen ? marker : navy;
      let travelled = 0;
      let r = pen ? 0.105 : 0.032;
      for (const points of runs) {
        const first = count;
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1],
            b = points[i];
          if (!valid(a) || !valid(b)) continue;
          const d = distance(a, b);
          if (d < 0.0001) continue;
          travelled += d;
          const s = pen ? r : 0.032 + (0.093 * travelled) / total;
          mark(a, b, r, s, color, edge);
          r = s;
        }
        if (pen && first === count && valid(points[0]))
          mark(points[0], points[0], r, r, color, edge);
      }
    }
  }

  // Sample by distance along each recorded polyline. No extrapolation or
  // connection between the last point of one run and the start of the next.
  function dots(points: Spot[]) {
    let at = 1.4;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (!valid(a) || !valid(b)) {
        at = 1.4;
        continue;
      }
      const d = distance(a, b);
      while (at <= d && d > 0) {
        const p = {
          x: a.x + ((b.x - a.x) * at) / d,
          y: a.y + ((b.y - a.y) * at) / d,
        };
        mark(p, p, 0.137, 0.137, white, 0.055);
        mark(p, p, 0.137, 0.137, next, 0);
        at += 1.4;
      }
      at -= d;
    }
  }

  function proposal(a: Spot, b: Spot) {
    const d = distance(a, b);
    const radius = Math.min(1.62, Math.max(0.72, d * 0.24, 1.62 - 0.52 * d));
    const along = (s: number) => ({
      x: a.x + ((b.x - a.x) * s) / d,
      y: a.y + ((b.y - a.y) * s) / d,
    });
    const tip = d - radius - Math.min(0.23, d * 0.049);
    const size = Math.min(1.79, d * 0.29);
    const start = Math.min(1, d * 0.15);
    const shaft = tip - size * 0.7 - start;
    const dashes = Math.max(d > 3.35 ? 2 : 1, Math.round(shaft / 2.64 + 0.41));
    const pitch = shaft / (dashes - 0.41);
    for (const edge of [0.068, 0]) {
      const color = edge ? white : teal;
      // For a near-coincident correction the ring can overlap the subject.
      // Never draw a reversed arrow to make room for a head.
      if (tip - size > 0 && shaft > 0) {
        for (let i = 0; i < dashes; i++) {
          const from = start + i * pitch;
          const r = Math.min(0.126, pitch * 0.09);
          mark(along(from), along(from + 0.59 * pitch), r, r, color, edge);
        }
        mark(along(tip - size), along(tip), size * 0.48, 0, color, edge, head);
      }
      mark(b, b, 0.12, radius, color, edge, circle);
    }
  }

  return {
    draw(marks?: BoardMarks) {
      count = 0;
      const actual = marks?.actual;
      const passer = marks?.passer ?? actual;
      if (valid(passer)) {
        for (const endpoint of marks?.lanes ?? []) {
          if (!valid(endpoint) || !distance(passer, endpoint)) continue;
          for (const edge of [0.045, 0]) {
            const ink = edge ? white : lane;
            mark(passer, endpoint, 0.06, 0.06, ink, edge);
            mark(endpoint, endpoint, 0.139, 0.139, ink, edge);
          }
        }
      }
      for (const points of marks?.future ?? []) dots(points);
      if (marks?.history) path(marks.history, false);
      const facing = marks?.facing;
      if (valid(actual)) {
        if (facing !== undefined && Number.isFinite(facing)) {
          const p = (d: number) => ({
            x: actual.x + d * Math.cos(facing),
            y: actual.y + d * Math.sin(facing),
          });
          mark(p(1.8), p(2.68), 0.48, 0, white, 0.067, head);
          mark(p(1.8), p(2.68), 0.48, 0, navy, 0, head);
        }
        if (valid(marks?.target)) proposal(actual, marks.target);
      }
      if (marks?.pen) path(marks.pen, true);
      parts.geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (!count) return;
      parts.data.clearUpdateRanges();
      parts.data.addUpdateRange(0, count * stride);
      parts.data.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      parts.geometry.dispose();
      material.dispose();
    },
  };
}
