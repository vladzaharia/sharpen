import {
  BufferAttribute,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
} from "three";

export type Point = readonly [number, number];
export const TEAL = "#12e8ca";

// All footprints, contact shadows and focus rings share one quad.
// Its origin is always the ice anchor, even for a leaning skater.
export function contacts(capacity: number) {
  const geo = new InstancedBufferGeometry();
  geo.setAttribute(
    "position",
    new BufferAttribute(
      new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]),
      3,
    ),
  );
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  const centers = new InstancedBufferAttribute(
    new Float32Array(capacity * 4),
    4,
  ).setUsage(DynamicDrawUsage);
  geo.setAttribute("spot", centers);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
   attribute vec4 spot;
   varying vec2 p;
   flat out float flags;
   void main(){
     p=position.xz;
     flags=spot.z;
     gl_Position=projectionMatrix*modelViewMatrix*vec4(spot.x+p.x*spot.w,.038,-spot.y+p.y*spot.w,1.);
   }`,
    fragmentShader: `
   varying vec2 p;
   flat in float flags;
   void main(){
     float d=length(p);
     float aa=max(.01,fwidth(d));
     int mode=int(flags);
     bool focus=(mode&1)!=0;
     bool hollow=(mode&2)!=0;
     bool ghost=(mode&4)!=0;
     bool moved=(mode&8)!=0;
     bool block=(mode&16)!=0;
     float shadow=(ghost?0.:.34)*(1.-smoothstep(.0,.79,length(p*vec2(.92,1.22))));
     vec3 ink=vec3(.01,.02,.04);
     float alpha=shadow;
     if(focus||hollow||ghost||moved||block){
       float edge=abs(d-.79);
       float band=1.-smoothstep(.045,.05+aa,edge);
       bool broken=ghost||hollow;
       if(broken&&cos(atan(p.y,p.x)*13.)<-.15)band=0.;
       vec3 color=block?vec3(.59,.026,.05):(focus||moved?vec3(.005,.81,.60):vec3(.13,.18,.21));
       if(!broken)alpha=max(alpha,.9*(1.-smoothstep(.092,.102+aa,edge)));
       ink=mix(ink,color,band);
       alpha=max(alpha,band);
       if(focus&&d<.69){
         ink=mix(ink,color,.55);
         alpha=max(alpha,.17);
       }
     }
     gl_FragColor=vec4(ink,alpha);
     #include <colorspace_fragment>
   }`,
  });
  const mesh = new Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  let active = 0;
  return {
    mesh,
    add(at: Point, flags: number, radius: number) {
      if (active < capacity)
        centers.setXYZW(active++, at[0], at[1], flags, radius);
    },
    finish() {
      mesh.visible = active !== 0;
      geo.instanceCount = active;
      centers.needsUpdate = active !== 0;
      active = 0;
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
