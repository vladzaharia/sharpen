import {
  LinearMipmapLinearFilter,
  type Mesh,
  type MeshStandardMaterial,
  PerspectiveCamera,
  type Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

// A rough, low-resolution reflection of the actual equipment just above the
// ice. Only for close orbit views. No second render of a whole team or film.
export function reflectedIce(floor: Mesh) {
  const paint = floor.material as MeshStandardMaterial;
  const texture = new WebGLRenderTarget(1, 1, {
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
  });
  const reflected = new PerspectiveCamera();
  const around = new Vector3();
  const up = new Vector3(0, 1, 0);
  const size = new Vector2();
  const amount = { value: 0 };
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.reflection = { value: texture.texture };
    shader.uniforms.frameSize = { value: size };
    shader.uniforms.reflectedLightAmount = amount;
    shader.fragmentShader = `
      uniform sampler2D reflection;
      uniform vec2 frameSize;
      uniform float reflectedLightAmount;
      ${shader.fragmentShader}`.replace(
      "#include <opaque_fragment>",
      `
      if(reflectedLightAmount>0.){
        vec2 uv=gl_FragCoord.xy/frameSize;
        uv.x=1.-uv.x;
        vec3 reflectionNormal=mat3(viewMatrix)*vec3(0.,1.,0.);
        float facingIce=clamp(dot(normalize(vViewPosition),reflectionNormal),0.,1.);
        // Scratches break up the reflected image. The far wall is more
        // diffuse than the runner directly under a skate.
        uv+=.035*(normal.xy-reflectionNormal.xy);
        float blur=clamp(3.8*uv.y+.6,1.,4.);
        vec3 bounce=texture2D(reflection,uv,blur).rgb;
        float gloss=.065+.19*pow(1.-facingIce,3.);
        outgoingLight=mix(outgoingLight,bounce*vec3(.90,.97,1.),gloss*reflectedLightAmount);
      }
      #include <opaque_fragment>
      `,
    );
  };
  return {
    render(
      renderer: WebGLRenderer,
      scene: Scene,
      camera: PerspectiveCamera,
      enabled: boolean,
    ) {
      const dir = camera.getWorldDirection(around);
      amount.value =
        enabled && camera.position.y > 0.03
          ? 1 - Math.min(1, Math.max(0, (-dir.y - 0.39) * 3.2))
          : 0;
      if (!amount.value) return;
      renderer.getDrawingBufferSize(size);
      const scale = Math.min(0.5, 530 / Math.max(size.x, size.y));
      texture.setSize(Math.ceil(size.x * scale), Math.ceil(size.y * scale));
      reflected.projectionMatrix.copy(camera.projectionMatrix);
      reflected.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      reflected.position.copy(camera.position).reflect(up);
      reflected.up.copy(up).applyQuaternion(camera.quaternion).reflect(up);
      reflected.lookAt(dir.reflect(up).add(reflected.position));
      // On an above-ice scene the sheet is the only occluder of the reflected
      // camera. Exclude it, and share the real camera's shadow map.
      const old = renderer.getRenderTarget(),
        update = renderer.shadowMap.autoUpdate;
      floor.visible = false;
      renderer.shadowMap.autoUpdate = false;
      try {
        renderer.setRenderTarget(texture);
        renderer.render(scene, reflected);
      } finally {
        renderer.setRenderTarget(old);
        renderer.shadowMap.autoUpdate = update;
        floor.visible = true;
      }
    },
    dispose() {
      texture.dispose();
    },
  };
}
