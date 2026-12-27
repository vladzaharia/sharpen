// The film's own lens: every step to the side is the same angle, up to half the
// way around. A page opened from disk may not put a video into WebGL, so the
// figures go through this lens instead and lie over the plain video. It is one
// more way to project, in every material of three.js: a projection whose last
// number is 2 means it.
import { Matrix4, PerspectiveCamera, ShaderChunk, Vector3 } from "three";

export const FOOT = 0.3048;

ShaderChunk.project_vertex += /* glsl */ `
#ifndef ORTHOGRAPHIC_ONLY
if ( projectionMatrix[ 3 ][ 3 ] > 1.5 ) {
  vec3 ray = mvPosition.xyz;
  float around = atan( ray.x, - ray.z );
  float up = atan( ray.y, length( ray.xz ) );
  gl_Position = vec4(
    around * projectionMatrix[ 0 ][ 0 ] + projectionMatrix[ 3 ][ 0 ],
    up * projectionMatrix[ 1 ][ 1 ] + projectionMatrix[ 3 ][ 1 ],
    projectionMatrix[ 2 ][ 2 ] - projectionMatrix[ 3 ][ 2 ] / max( length( ray ), 1e-3 ),
    1.0 );
  // Behind the camera: outside the picture.
  if ( abs( around ) > 2.2 ) gl_Position.z = - 5.0;
}
#endif
`;

/** The camera of a record, in feet and in pixels of the whole film. */
export type FilmCamera = { at: [number, number, number]; yaw: number; pitch: number; roll: number; pixel: number; row: number; column: number };
/** A part of the film, in its pixels: the middle, and how wide. */
export type Crop = { x: number; y: number; wide: number };

export function lens(film: FilmCamera) {
  const [a, b, c, d, e, f] = [Math.cos(film.yaw), Math.sin(film.yaw), Math.cos(film.pitch), Math.sin(film.pitch), Math.cos(film.roll), Math.sin(film.roll)];
  const times = (m: number[][], n: number[][]) => m.map((r) => (n[0] as number[]).map((_, j) => r.reduce((sum, v, k) => sum + v * ((n[k] as number[])[j] as number), 0)));
  const turn = times(times([[a, 0, b], [0, 1, 0], [-b, 0, a]], [[1, 0, 0], [0, c, -d], [0, d, c]]), [[e, -f, 0], [f, e, 0], [0, 0, 1]]);
  // Its axes: right, down, ahead; each in the record's right, down, away.
  const axis = (j: number) => new Vector3(turn[0]?.[j], -(turn[1]?.[j] as number), -(turn[2]?.[j] as number));
  const [right, down, ahead] = [axis(0), axis(1), axis(2)] as [Vector3, Vector3, Vector3];
  const at = new Vector3((film.at[0] - 100) * FOOT, film.at[2] * FOOT, (42.5 - film.at[1]) * FOOT);
  const own = new Matrix4().makeBasis(right, down.clone().negate(), ahead.clone().negate()).setPosition(at);
  const back = own.clone().invert();
  const [near, far] = [0.3, 120];
  return {
    at,
    /** Where a place on the rink, in meters, lies in the film. */
    pixel(place: Vector3): [number, number] {
      const ray = place.clone().applyMatrix4(back);
      return [Math.atan2(ray.x, -ray.z) / film.pixel + film.column, -Math.atan2(ray.y, Math.hypot(ray.x, ray.z)) / film.pixel + film.row];
    },
    /** The way a pixel of the film looks. */
    ray(x: number, y: number): Vector3 {
      const [around, low] = [(x - film.column) * film.pixel, (y - film.row) * film.pixel];
      return new Vector3(Math.sin(around) * Math.cos(low), -Math.sin(low), -Math.cos(around) * Math.cos(low)).transformDirection(own);
    },
    /** Makes a camera show exactly this part of the film. */
    aim(camera: PerspectiveCamera, crop: Crop, aspect: number) {
      own.decompose(camera.position, camera.quaternion, camera.scale);
      camera.updateMatrixWorld();
      const high = crop.wide / aspect;
      const [sx, sy] = [2 / (crop.wide * film.pixel), 2 / (high * film.pixel)];
      const m = camera.projectionMatrix.identity().elements;
      m[0] = sx;
      m[5] = sy;
      m[12] = (2 * (film.column - crop.x)) / crop.wide;
      m[13] = (2 * (crop.y - film.row)) / high;
      m[10] = (far + near) / (far - near);
      m[14] = (2 * far * near) / (far - near);
      m[11] = -1;
      m[15] = 2;
      camera.projectionMatrixInverse.identity();
    },
    /** An upright angle of view like that of a crop, for leaving the film. */
    angle: (crop: Crop, aspect: number) => (Math.min(1.9, (crop.wide / aspect) * film.pixel) * 180) / Math.PI,
  };
}
export type Lens = ReturnType<typeof lens>;
