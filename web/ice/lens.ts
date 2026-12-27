import {
  Euler,
  Matrix3,
  Matrix4,
  Mesh,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

/** Spherical camera calibration in the original film's pixels, angles in radians. */
export type Lens = {
  at: number[];
  yaw: number;
  pitch: number;
  roll: number;
  column: number;
  row: number;
  pixel: number;
  pixelY?: number;
};

export type Crop = { x: number; y: number; width: number; height: number };

export function optics(lens: Lens, length: number, width: number) {
  const { at, column, row, pixel, pixelY = pixel } = lens;
  const eye = new Vector3(
    (at[0] as number) - length / 2,
    at[2],
    width / 2 - (at[1] as number),
  );
  const map = new Matrix4().makeRotationFromEuler(
    new Euler(lens.pitch, lens.yaw, lens.roll, "YXZ"),
  );
  const toWorld = new Matrix3().setFromMatrix4(
    new Matrix4().makeScale(1, -1, -1).multiply(map),
  );
  const toFilm = toWorld.clone().transpose();
  function project(p: Vector3) {
    const v = p.clone().sub(eye).applyMatrix3(toFilm);
    return new Vector2(
      column + Math.atan2(v.x, v.z) / pixel,
      row + Math.atan2(v.y, Math.hypot(v.x, v.z)) / pixelY,
    );
  }
  function ray(x: number, y: number) {
    const a = (x - column) * pixel,
      b = (y - row) * pixelY;
    return new Vector3(
      Math.sin(a) * Math.cos(b),
      Math.sin(b),
      Math.cos(a) * Math.cos(b),
    ).applyMatrix3(toWorld);
  }
  function cameraPose(camera: PerspectiveCamera, crop: Crop) {
    const x = crop.x + crop.width / 2,
      y = crop.y + crop.height / 2;
    const a = (x - column) * pixel,
      b = (y - row) * pixelY;
    const right = new Vector3(Math.cos(a), 0, -Math.sin(a)).applyMatrix3(
      toWorld,
    );
    const back = ray(x, y).negate();
    const up = new Vector3().crossVectors(back, right);
    camera.position.copy(eye);
    camera.quaternion.setFromRotationMatrix(
      new Matrix4().makeBasis(right, up, back),
    );
    // Bound the complete spherical window with a single perspective frustum.
    let u = 0,
      v = 0;
    for (let j = 0; j <= 8; j++)
      for (const i of [0, 0.5, 1]) {
        const d = ray(crop.x + i * crop.width, crop.y + (j / 8) * crop.height);
        const z = -d.dot(back);
        u = Math.max(u, Math.abs(d.dot(right) / z));
        v = Math.max(v, Math.abs(d.dot(up) / z));
      }
    camera.fov = (2 * Math.atan(v * 1.002) * 180) / Math.PI;
    camera.aspect = u / v;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return { u: u * 1.002, v: v * 1.002, b };
  }
  return { eye, project, ray, cameraPose };
}

/** Reproject the 3D camera to the spherical lens. A perspective-only view
 * would put the side boards and players at different film pixels. */
export function filmCamera(lens: Lens, length: number, width: number) {
  const view = optics(lens, length, width);
  const texture = new WebGLRenderTarget(1, 1, { samples: 2 });
  const material = new ShaderMaterial({
    uniforms: {
      picture: { value: texture.texture },
      angle: { value: new Vector2() },
      centre: { value: 0 },
      extent: { value: new Vector2() },
    },
    vertexShader: `
      varying vec2 st;
      void main() { st=uv-.5; gl_Position=vec4(position.xy,0.,1.); }
    `,
    fragmentShader: `
      uniform sampler2D picture;
      uniform vec2 angle;
      uniform float centre;
      uniform vec2 extent;
      varying vec2 st;
      void main(){
        float a=st.x*angle.x, b=centre-st.y*angle.y;
        float v=sin(b), w=cos(a)*cos(b);
        float depth=cos(centre)*w+sin(centre)*v;
        vec2 tangent=vec2(sin(a)*cos(b),sin(centre)*w-cos(centre)*v)/depth;
        gl_FragColor=texture2D(picture,.5+.5*tangent/extent);
        #include <colorspace_fragment>
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const plane = new Mesh(new PlaneGeometry(2, 2), material);
  plane.frustumCulled = false;
  const scene = new Scene(),
    ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  scene.add(plane);
  const res = new Vector2();
  return {
    ...view,
    aim(camera: PerspectiveCamera, crop: Crop) {
      const { u, v, b } = view.cameraPose(camera, crop);
      material.uniforms.angle?.value.set(
        crop.width * lens.pixel,
        crop.height * (lens.pixelY ?? lens.pixel),
      );
      material.uniforms.extent?.value.set(u, v);
      if (material.uniforms.centre) material.uniforms.centre.value = b;
    },
    draw(renderer: WebGLRenderer, world: Scene, camera: PerspectiveCamera) {
      renderer.getDrawingBufferSize(res);
      texture.setSize(Math.ceil(res.x * 1.18), Math.ceil(res.y * 1.18));
      renderer.setRenderTarget(texture);
      renderer.render(world, camera);
      renderer.setRenderTarget(null);
      renderer.render(scene, ortho);
    },
    dispose() {
      texture.dispose();
      plane.geometry.dispose();
      material.dispose();
    },
  };
}
