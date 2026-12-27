import {
  Color,
  DepthTexture,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  NearestFilter,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

// Screen-space contouring keeps every part readable at the same stroke width.
// The depth test also picks up the space between crossed legs and a glove
// in front of the jersey, without drawing all the seams in a piece of gear.
export function playbook(floor: Mesh) {
  const paper = new Color("#d2e1e7");
  const original = floor.material as MeshStandardMaterial;
  const white = new MeshBasicMaterial({ map: original.map });
  white.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      float lightest=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
      float line=1.-smoothstep(.49,.765,lightest);
      outgoingLight=mix(vec3(.963,.98,.974),mix(vec3(.974),outgoingLight,.76),line);
      #include <opaque_fragment>
    `,
    );
  };
  const depth = new DepthTexture(1, 1);
  depth.minFilter = depth.magFilter = NearestFilter;
  const target = new WebGLRenderTarget(1, 1, {
    depthTexture: depth,
    samples: 2,
  });
  const screen = new Scene(),
    ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  const resolution = new Vector2(),
    radius = new Vector2(),
    planes = new Vector2();
  const paint = new ShaderMaterial({
    uniforms: {
      colorImage: { value: target.texture },
      depthImage: { value: depth },
      radius: { value: radius },
      planes: { value: planes },
    },
    vertexShader: `
      varying vec2 at;
      void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}
    `,
    fragmentShader: `
      uniform sampler2D colorImage;
      uniform sampler2D depthImage;
      uniform vec2 radius;
      uniform vec2 planes;
      varying vec2 at;
      float distanceAt(vec2 uv){
        float d=texture2D(depthImage,uv).x;
        return planes.x*planes.y/(planes.y+d*(planes.x-planes.y));
      }
      float line(vec2 delta,float here) {
        float a=distanceAt(at+delta),b=distanceAt(at-delta);
        float nearZ=min(here,min(a,b));
        float stepSize=.035+nearZ*.010;
        // Ignore gradual depth changes on the ice, even near the horizon.
        float jump=abs(a+b-2.*here);
        return smoothstep(stepSize,stepSize*3.,jump)*mix(1.,.67,smoothstep(22.,100.,nearZ));
      }
      void main(){
        float z=distanceAt(at);
        vec3 color=texture2D(colorImage,at).rgb;
        float edge=line(vec2(radius.x,0.),z)+line(vec2(0.,radius.y),z);
        edge+=line(radius*.7071,z)+line(radius*vec2(-.7071,.7071),z);
        float amount=smoothstep(.45,2.85,edge);
        gl_FragColor=vec4(mix(color,vec3(.0035,.009,.021),amount*.97),1.);
        #include <colorspace_fragment>
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new Mesh(new PlaneGeometry(2, 2), paint);
  mesh.frustumCulled = false;
  screen.add(mesh);
  return {
    set(active: boolean, world: Scene) {
      floor.material = active ? white : original;
      if (active) world.background = paper;
      else if (world.background === paper)
        world.background = new Color("#384b60");
      if (!active && target.width > 1) target.setSize(1, 1);
    },
    draw(
      renderer: WebGLRenderer,
      world: Scene,
      camera: PerspectiveCamera,
      wide: boolean,
    ) {
      renderer.getDrawingBufferSize(resolution);
      target.setSize(resolution.x, resolution.y);
      const pen = renderer.getPixelRatio() * (wide ? 0.74 : 1.23);
      radius.set(pen / resolution.x, pen / resolution.y);
      planes.set(camera.near, camera.far);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(world, camera);
      renderer.setRenderTarget(previous);
      renderer.render(screen, ortho);
    },
    dispose() {
      floor.material = original;
      white.dispose();
      paint.dispose();
      mesh.geometry.dispose();
      target.dispose();
    },
  };
}
