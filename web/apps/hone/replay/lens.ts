import type { ReplayTick } from "../../../../src/team/coaching/replay-format";
import { across, down, type Lens, share, spanOf } from "./picture";

export type { Lens };
export type Pose = [yaw: number, pitch: number, fov: number];
export type Point = [number, number];
export type Mark = { x: number; y: number };
type Vector = [number, number, number];
type Basis = [Vector, Vector, Vector];
const rad = Math.PI / 180;
const aspect = 16 / 9;
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
function interpolate(
  a: Pose | ReplayTick,
  b: Pose | ReplayTick,
  t: number,
): Pose {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// The movie's first exposure need not coincide with a scan. Never round
// forward to a future observation, even after a fractional segment split.
function measuredIndex(map: readonly ReplayTick[], us: number) {
  let lo = 0;
  let hi = map.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((map[mid]?.[5] ?? Infinity) <= us) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function linked(a: ReplayTick, b: ReplayTick) {
  return b[4]?.some(
    (spot) => spot[9] === 1 && a[4]?.some((prior) => prior[0] === spot[0]),
  );
}

// Cross a movie boundary only when the neighboring file is authorized,
// movement is plausible, and an actual track continues. Only the three
// camera angles can carry over. No markers, confidence or identity do.
export function seamPose(
  map: readonly ReplayTick[],
  us: number,
  edge: { end: number; tick: ReplayTick },
): Pose | undefined {
  const last = map.at(-1);
  const next = edge.tick;
  if (!last || !linked(last, next)) return;
  const start = last[5] ?? (map.length - 1) * 200_000;
  const end = Math.round(edge.end * 1e6);
  const duration = end + (next[5] ?? 0) - start;
  const periods = duration / 200_000;
  if (
    us < start ||
    us > end ||
    duration <= 0 ||
    duration > 300_000 ||
    Math.abs(next[0] - last[0]) > 8 * periods ||
    Math.abs(next[1] - last[1]) > 5 * periods ||
    Math.abs(next[2] - last[2]) > 5 * periods
  )
    return;
  return interpolate(last, next, (us - start) / duration);
}

// Interpolate the lens only. Track positions and confidence are observations
// from this tick, never estimates derived from the next frame.
export function replayTickAt(
  map: readonly ReplayTick[],
  partSeconds: number,
  edge?: { end: number; tick: ReplayTick },
  options?: { holdMissing: boolean; leading?: Pose },
): ReplayTick | null {
  const first = map[0];
  if (!first || !Number.isFinite(partSeconds) || partSeconds < 0) return null;
  const timed = first[5] !== undefined;
  const us = Math.floor(partSeconds * 1e6 + 1e-6);
  const i = timed ? measuredIndex(map, us) : Math.floor(us / 200_000);
  if (i < 0) {
    const pose: Pose =
      options?.leading && first[5]
        ? interpolate(options.leading, first, us / first[5])
        : [first[0], first[1], first[2]];
    return [...pose, 0, null];
  }
  const current = map[i];
  if (!current) return null;
  const start = current[5] ?? i * 200_000;
  const elapsed = us - start;
  if (!elapsed || (options?.holdMissing && !current[4])) return current;
  const adjacent = map[i + 1];
  if (adjacent) {
    const duration = adjacent[5] === undefined ? 200_000 : adjacent[5] - start;
    if (timed && !linked(current, adjacent)) return current;
    return [
      ...interpolate(current, adjacent, elapsed / duration),
      current[3],
      current[4],
    ];
  }
  const pose = edge && partSeconds < edge.end && seamPose(map, us, edge);
  return pose ? [...pose, current[3], current[4]] : current;
}

type CameraStep = {
  tick: ReplayTick;
  pose: Pose;
  seconds: number;
  from: Pose;
  start: number;
  repeated: boolean;
};

// A deck may deliver the same measured tick for several frames instead of
// sampling the path ahead. In that case move toward each *received* pose
// over one sample interval. Already interpolated input passes straight through.
export function advanceCamera(
  tick: ReplayTick,
  seconds: number,
  previous?: CameraStep,
): CameraStep {
  const target: Pose = [tick[0], tick[1], tick[2]];
  if (
    !previous ||
    seconds < previous.seconds ||
    seconds - previous.seconds > 0.2
  )
    return {
      tick,
      seconds,
      pose: target,
      from: target,
      start: seconds,
      repeated: false,
    };
  const repeated = previous.tick === tick;
  const from = repeated
    ? previous.from
    : previous.repeated
      ? previous.pose
      : target;
  const start = repeated ? previous.start : previous.seconds;
  return {
    tick,
    seconds,
    pose: interpolate(from, target, clamp((seconds - start) * 5, 0, 1)),
    from,
    start,
    repeated,
  };
}

// Right, down, forward in rink coordinates. The lens includes roll, the
// perspective view stays level. All public angles are in degrees.
function axes(yaw: number, pitch: number, roll = 0): Basis {
  const c = Math.cos(yaw * rad),
    s = Math.sin(yaw * rad);
  const t = Math.cos(pitch * rad),
    p = Math.sin(pitch * rad);
  const u = Math.cos(roll * rad),
    v = Math.sin(roll * rad);
  return [
    [u * c - v * p * s, v * t, -u * s - v * p * c],
    [-u * p * s - v * c, u * t, -u * p * c + v * s],
    [s * t, p, c * t],
  ];
}

function dot(a: Vector, b: Vector) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function inBasis(v: Vector, b: Basis): Vector {
  return [dot(v, b[0]), dot(v, b[1]), dot(v, b[2])];
}

// The span of a lens's picture in radians, and how far a view may reach in it.
// Leave two native pixels beyond the outermost texel centre. Longitude is
// bounded by the corners. Latitude can also peak inside each edge.
function bounds(lens: Lens) {
  const [wide, high] = spanOf(lens).map((degrees) => degrees * rad) as [
    number,
    number,
  ];
  const margin = (2.5 * wide) / across;
  return {
    wide,
    high,
    horizontal: Math.tan(wide / 2 - margin),
    vertical: Math.sin(high / 2 - margin),
  };
}
type Bounds = ReturnType<typeof bounds>;

function sourceRay(x: number, y: number, { wide, high }: Bounds): Vector {
  const [u, v] = share(x, y);
  const lon = (u - 0.5) * wide;
  const lat = (v - 0.5) * high;
  return [
    Math.sin(lon) * Math.cos(lat),
    Math.sin(lat),
    Math.cos(lon) * Math.cos(lat),
  ];
}

function edgeFits(
  y: number,
  slope: number,
  span: number,
  q: number,
  vertical: number,
) {
  if (y === 0) return true;
  const t = (q * slope) / y;
  return (
    Math.abs(t) >= span ||
    Math.abs(y + t * slope) <= vertical * Math.sqrt(q + t * t)
  );
}

function fits(
  [r, d, f]: Basis,
  a: number,
  b: number,
  { horizontal, vertical }: Bounds,
) {
  const corner = vertical * Math.sqrt(1 + a * a + b * b);
  for (let i = -1; i <= 1; i += 2) {
    for (let j = -1; j <= 1; j += 2) {
      const z = f[2] + i * a * r[2] + j * b * d[2];
      if (
        z <= 0 ||
        Math.abs(f[0] + i * a * r[0] + j * b * d[0]) > horizontal * z ||
        Math.abs(f[1] + i * a * r[1] + j * b * d[1]) > corner
      )
        return false;
    }
    if (
      !edgeFits(f[1] + i * a * r[1], d[1], b, 1 + a * a, vertical) ||
      !edgeFits(f[1] + i * b * d[1], r[1], a, 1 + b * b, vertical)
    )
      return false;
  }
  return true;
}

export type Camera = {
  lens: Lens;
  pose: Pose;
  // Texture coordinates start at the top left. Spot pixels use integer centres.
  uv: (u: number, v: number) => Point;
  project: (x: number, y: number) => Point | null;
  reframe: (from: Point, to: Point, scale?: number) => Pose;
};

export function camera(lens: Lens, requested: Pose): Camera | null {
  if (!lens.every(Number.isFinite) || !requested.every(Number.isFinite))
    return null;
  const source = axes(lens[0], lens[1], lens[2]);
  const picture = bounds(lens);
  // A picture with its own span can be too low or too narrow for a view that
  // every 2:1 film holds.
  const spanned = lens.length > 3;
  let yaw = clamp(requested[0], -90, 90);
  const pitch = clamp(requested[1], -10, 75);
  let fov = clamp(requested[2], 23, 94);
  let a = Math.tan((fov * rad) / 2),
    b = a / aspect;
  function at(y: number, p: number, area = picture) {
    const [right, down, forward] = axes(y, p);
    const basis: Basis = [
      inBasis(right, source),
      inBasis(down, source),
      inBasis(forward, source),
    ];
    return fits(basis, a, b, area) ? { y, p, basis } : null;
  }
  type View = NonNullable<ReturnType<typeof at>>;
  // As far from a view that fits toward one that may not as still fits.
  function toward(from: View, y: number, p: number) {
    const whole = at(y, p);
    if (whole) return whole;
    let view = from,
      low = 0,
      high = 1;
    for (let i = 0; i < 16; i++) {
      const t = (low + high) / 2;
      const candidate = at(
        from.y + t * (y - from.y),
        from.p + t * (p - from.p),
      );
      if (candidate) {
        view = candidate;
        low = t;
      } else high = t;
    }
    return view;
  }
  function zoom(to: number) {
    fov = to;
    a = Math.tan((fov * rad) / 2);
    b = a / aspect;
  }
  /** Zooms in from here, no further than `floor`, until a view fits. */
  function narrow(floor: number, y: number, p: number) {
    let low = floor,
      high = fov;
    for (let i = 0; i < 16; i++) {
      zoom((low + high) / 2);
      if (at(y, p)) low = fov;
      else high = fov;
    }
    zoom(low);
  }
  /** The tilt that stays on the picture's middle line at a turn. */
  const middle = (y: number) =>
    Math.atan(Math.tan(lens[1] * rad) * Math.cos((y - lens[0]) * rad)) / rad;
  // On a picture with its own span the zoom gives way before the turn does.
  if (spanned && !at(yaw, middle(yaw))) {
    // The sides stop the turn, as on 2:1; only the height narrows the zoom.
    const tall = { ...picture, vertical: Math.sin(Math.PI / 4) };
    if (!at(yaw, middle(yaw), tall) && at(lens[0], lens[1], tall)) {
      let low = 0,
        high = 1;
      for (let i = 0; i < 16; i++) {
        const t = (low + high) / 2,
          y = lens[0] + t * (yaw - lens[0]);
        if (at(y, middle(y), tall)) low = t;
        else high = t;
      }
      yaw = lens[0] + low * (yaw - lens[0]);
    }
    if (!at(yaw, middle(yaw))) narrow(23, yaw, middle(yaw));
  }
  let axis = at(lens[0], lens[1]);
  if (!axis && spanned) {
    narrow(0, lens[0], lens[1]);
    axis = at(lens[0], lens[1]);
  }
  let view = at(yaw, pitch);
  if (!view) {
    if (!axis) return null;
    if (spanned) {
      // Keep the turn before the tilt: go along the picture's middle first.
      let low = 0,
        high = 1,
        along = axis;
      for (let i = 0; i < 16; i++) {
        const t = i ? (low + high) / 2 : 1;
        const y = lens[0] + t * (yaw - lens[0]);
        const candidate = at(y, middle(y));
        if (candidate) {
          along = candidate;
          low = t;
        } else high = t;
        if (low === 1) break;
      }
      view = toward(along, along.y, pitch);
    } else view = toward(axis, yaw, pitch);
  }
  const {
    y,
    p,
    basis: [r, d, f],
  } = view;
  return {
    lens,
    pose: [y, p, fov],
    uv(u, v) {
      const x = (2 * u - 1) * a,
        z = (2 * v - 1) * b;
      const X = f[0] + x * r[0] + z * d[0],
        Y = f[1] + x * r[1] + z * d[1],
        Z = f[2] + x * r[2] + z * d[2];
      return [
        0.5 + Math.atan2(X, Z) / picture.wide,
        0.5 + Math.atan2(Y, Math.sqrt(X * X + Z * Z)) / picture.high,
      ];
    },
    project(x, y) {
      const ray = sourceRay(x, y, picture);
      const depth = dot(f, ray);
      if (depth <= 0) return null;
      return [
        0.5 + dot(r, ray) / (2 * a * depth),
        0.5 + dot(d, ray) / (2 * b * depth),
      ];
    },
    // Anchor a drag or pinch to the original rink ray. Recompute from the
    // gesture start so coalesced pointer events don't accumulate drift.
    reframe([u, v], [targetU, targetV], scale = 1) {
      const x = (2 * u - 1) * a,
        z = (2 * v - 1) * b;
      const c = Math.cos(p * rad),
        s = Math.sin(p * rad);
      const azimuth = y * rad + Math.atan2(x, c - z * s);
      const down = (s + z * c) / Math.sqrt(1 + x * x + z * z);
      const zoom = clamp((2 * Math.atan(a / scale)) / rad, 23, 94);
      const tangent = Math.tan((zoom * rad) / 2);
      const tx = (2 * targetU - 1) * tangent,
        ty = ((2 * targetV - 1) * tangent) / aspect;
      const angle =
        Math.asin(
          clamp(down * Math.sqrt(1 + (tx * tx) / (1 + ty * ty)), -1, 1),
        ) - Math.atan(ty);
      return [
        (azimuth - Math.atan2(tx, Math.cos(angle) - ty * Math.sin(angle))) /
          rad,
        angle / rad,
        zoom,
      ];
    },
  };
}

export function onPano({ x, y }: Mark) {
  return x >= 0 && x < across && y >= 0 && y < down;
}

// Keep the original shot for unselected marks. A requested freeze frame
// can get closer to the play, the goal mouth or a jersey.
// Widen any new view until every mark has room. A step wider than the safe
// perspective uses the full source for that paused frame.
export function focusCamera(
  view: Camera,
  marks: readonly Mark[],
  framing?: "net" | "jersey" | "play",
): Camera | null {
  const points = marks.filter(onPano);
  const close = framing === "net" && points.length === 2;
  const inspect = framing === "jersey" && points.length === 1;
  const play = framing === "play" && points.length > 1;
  const contains = (candidate: Camera) =>
    points.every(({ x, y }) =>
      candidate.project(x, y)?.every((n) => n >= 0.075 && n <= 0.925),
    );
  if (!close && !inspect && !play && contains(view)) return view;
  const { lens } = view;
  const [right, under, forward] = axes(lens[0], lens[1], lens[2]);
  const picture = bounds(lens);
  let left = Infinity,
    top = Infinity,
    bottom = -Infinity,
    end = -Infinity;
  for (const { x, y } of points) {
    const [a, b, c] = sourceRay(x, y, picture);
    const u = a * right[0] + b * under[0] + c * forward[0];
    const v = a * right[1] + b * under[1] + c * forward[1];
    const w = a * right[2] + b * under[2] + c * forward[2];
    const yaw = Math.atan2(u, w) / rad,
      pitch = Math.atan2(v, Math.hypot(u, w)) / rad;
    left = Math.min(left, yaw);
    end = Math.max(end, yaw);
    top = Math.min(top, pitch);
    bottom = Math.max(bottom, pitch);
  }
  // The marks anchor the top corners. Centre the opening below the bar,
  // leaving room to see the incoming skaters and the ice in front.
  const initial = close
    ? 23
    : inspect
      ? 26
      : Math.min(play ? 40 : 46, view.pose[2]);
  const below = close ? Math.min(2, (end - left) / 2) : 0;
  for (let fov = initial; ; fov = Math.min(94, fov + 4)) {
    const candidate = camera(view.lens, [
      (left + end) / 2,
      (top + bottom) / 2 + below,
      fov,
    ]);
    if (candidate && contains(candidate)) return candidate;
    if (fov === 94) return null;
  }
}

// Equal screen spacing and a fixed clip-space w give affine texture sampling
// in each triangle. Reuse the grid for all frames of a player.
export function mesh(cols: number, rows: number) {
  const count = (cols + 1) * (rows + 1);
  const positions = new Float32Array(2 * count);
  const uv = new Float32Array(2 * count);
  const indices = new Uint16Array(6 * cols * rows);
  let n = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const k = j * (cols + 1) + i;
      positions[2 * k] = (2 * i) / cols - 1;
      positions[2 * k + 1] = 1 - (2 * j) / rows;
      if (i && j) {
        indices[n++] = k - cols - 2;
        indices[n++] = k - cols - 1;
        indices[n++] = k - 1;
        indices[n++] = k;
        indices[n++] = k - 1;
        indices[n++] = k - cols - 1;
      }
    }
  }
  let last: Camera | undefined;
  function update(view: Camera) {
    if (
      last?.pose.every((value, i) => value === view.pose[i]) &&
      last.lens.length === view.lens.length &&
      last.lens.every((value, i) => value === view.lens[i])
    )
      return false;
    let k = 0;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const [u, v] = view.uv(i / cols, j / rows);
        uv[k++] = u;
        uv[k++] = v;
      }
    }
    last = view;
    return true;
  }
  return { positions, indices, uv, update };
}

// A single texture upload per decoded frame. On a paused reframe the texture
// stays put. The shader samples the original sRGB image without tint or gain.
export function videoMesh(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    failIfMajorPerformanceCaveat: true,
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl || gl.isContextLost()) return null;
  const program = gl.createProgram();
  if (!program) return null;
  const attach = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  };
  attach(
    gl.VERTEX_SHADER,
    `#version 300 es
    layout(location=0) in vec2 position;
    layout(location=1) in vec2 texturePoint;
    uniform bool pano;
    uniform vec2 size;
    out vec2 uv;
    void main() {
      gl_Position = vec4(position * size, 0., 1.);
      uv = pano ? vec2(.5) + position * vec2(.5,-.5) : texturePoint;
    }`,
  );
  attach(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision highp float;
    uniform sampler2D frame;
    in vec2 uv;
    out vec4 colour;
    void main() { colour = texture(frame, uv); }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API, not a React hook.
  gl.useProgram(program);
  const pano = gl.getUniformLocation(program, "pano");
  const size = gl.getUniformLocation(program, "size");
  const grid = mesh(80, 45);
  const positions = gl.createBuffer(),
    uv = gl.createBuffer(),
    indices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positions);
  gl.bufferData(gl.ARRAY_BUFFER, grid.positions, gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, grid.indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, uv);
  gl.bufferData(gl.ARRAY_BUFFER, grid.uv.byteLength, gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(1);
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  let texture: WebGLTexture | null = null;
  let slow = 0;
  const clear = () => {
    gl.deleteTexture(texture);
    texture = null;
    gl.clear(gl.COLOR_BUFFER_BIT);
  };
  return {
    upload(video: HTMLVideoElement | VideoFrame) {
      const width =
        "videoWidth" in video ? video.videoWidth : video.displayWidth;
      const height =
        "videoHeight" in video ? video.videoHeight : video.displayHeight;
      if (gl.isContextLost() || width > max || height > max) return false;
      const first = !texture;
      if (first) {
        texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      const start = performance.now();
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        video,
      );
      // Software WebGL can synchronously copy a whole 4K decoder surface.
      // Keep the frame budget for playback when this consistently stalls.
      if (!first) slow = performance.now() - start > 14 ? slow + 1 : 0;
      return slow < 3 && (!first || gl.getError() === gl.NO_ERROR);
    },
    draw(view: Camera | null, width: number, height: number) {
      if (view && grid.update(view))
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, grid.uv);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1i(pano, view ? 0 : 1);
      gl.uniform2f(size, width, height);
      gl.drawElements(gl.TRIANGLES, grid.indices.length, gl.UNSIGNED_SHORT, 0);
    },
    clear,
    dispose() {
      clear();
      gl.deleteBuffer(positions);
      gl.deleteBuffer(uv);
      gl.deleteBuffer(indices);
      gl.deleteProgram(program);
    },
  };
}

// Canvas fallback for browsers without WebGL. Each cell draws only its own
// source rectangle. Clip triangles overlap slightly to avoid antialias seams.
export function drawPerspective(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  view: Camera,
) {
  const cols = view.pose[2] > 70 ? 24 : 16,
    rows = Math.ceil(cols / aspect);
  const w = ctx.canvas.width / cols,
    h = ctx.canvas.height / rows;
  function vertex(i: number, j: number): Point {
    const [u, v] = view.uv(i / cols, j / rows);
    return [u * src.width, v * src.height];
  }
  function triangle(
    x: number,
    y: number,
    sign: number,
    [u, v]: Point,
    [bx, by]: Point,
    [cx, cy]: Point,
  ) {
    const du = bx - u,
      dv = by - v,
      eu = cx - u,
      ev = cy - v;
    const inverse = sign / (du * ev - dv * eu);
    const a = w * ev * inverse,
      b = -h * dv * inverse,
      c = -w * eu * inverse,
      d = h * du * inverse;
    const left = Math.min(u, bx, cx) - 4,
      top = Math.min(v, by, cy) - 4;
    const width = Math.max(u, bx, cx) + 4 - left,
      height = Math.max(v, by, cy) + 4 - top;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x - sign, y - sign);
    ctx.lineTo(x + sign * (w + 3), y - sign);
    ctx.lineTo(x - sign, y + sign * (h + 3));
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(a, b, c, d, x - u * a - v * c, y - u * b - v * d);
    ctx.drawImage(src, left, top, width, height, left, top, width, height);
    ctx.restore();
  }
  const row = Array.from({ length: cols + 1 }, (_, i) => vertex(i, 0));
  for (let j = 1; j <= rows; j++) {
    let left = vertex(0, j);
    for (let i = 1; i <= cols; i++) {
      const right = vertex(i, j),
        top = row[i],
        corner = row[i - 1];
      if (top && corner) {
        triangle((i - 1) * w, (j - 1) * h, 1, corner, top, left);
        triangle(i * w, j * h, -1, right, left, top);
      }
      row[i - 1] = left;
      left = right;
    }
    row[cols] = left;
  }
}
