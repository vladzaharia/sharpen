import { BackSide, DoubleSide, ShaderMaterial, type Texture } from "three";

// The first 84 texels of a row are quaternion/translation pairs. The
// remaining texels carry the anchor, colours, number and evidence flags.
export const COLUMNS = 89;

const vertexShader = `
uniform highp sampler2D palette;
attribute vec4 joints,weights;
attribute vec3 ink, thread;
attribute float zone, actor;
varying vec2 panel;
varying vec3 facing, eye, tint;
varying float soft;
flat out vec4 cloth, trim, printInk, info;
flat out int materialId;

vec4 readRow(int column) {
  return texelFetch(palette, ivec2(column, int(actor)), 0);
}
vec3 turn(vec4 q, vec3 v) {
  return v + 2.0*cross(q.xyz, cross(q.xyz,v)+q.w*v);
}
void main(){
  vec4 at = readRow(84);
  cloth = readRow(85);
  trim = readRow(86);
  printInk = readRow(87);
  info = readRow(88);
  int first=int(joints.x);
  if(first>=35 && first<=37 && info.x<0.5){
    gl_Position=vec4(0.,0.,2.,1.);
    return;
  }
  vec3 p=vec3(0.), n=vec3(0.);
  float uncertain=0.;
  for(int i=0;i<4;i++){
    float w = weights[i];
    if(w==0.) continue;
    int j=int(joints[i])*2;
    vec4 rot=readRow(j), offset=readRow(j+1);
    p += w*(turn(rot,position)+offset.xyz);
    #ifdef PEN
      n += w*turn(rot,ink);
    #else
      n += w*turn(rot,normal);
    #endif
    uncertain += w*offset.w;
  }
  p *= 3.280839895;
  #ifdef PEN
    p+=n*at.w;
  #endif
  p+=vec3(at.x,0.,-at.y);
  vec4 world = modelMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*viewMatrix*world;
  facing=n;
  eye=cameraPosition-world.xyz;
  soft=max(uncertain,at.z);
  panel=uv*2048.;
  materialId=int(zone);
  tint=thread;
}
`;
const fragmentShader = `
uniform sampler2D panels, digits;
varying vec2 panel;
varying vec3 facing, eye, tint;
varying float soft;
flat in vec4 cloth, trim, printInk, info;
flat in int materialId;
const vec3 navy=vec3(.00518,.00972,.02315);
const vec3 shell=vec3(.00518,.01298,.0356);

vec3 applyNumber(vec3 base, vec2 center, float height, float width, vec2 pixel){
  // The hundreds, tens and units are resolved in the shared glyph map.
  float count=printInk.a;
  if(count<1.)return base;
  float advance=min(width/(count*110.-20.),height/146.);
  float x=(panel.x-center.x)/advance+count*55.;
  float y=(panel.y-center.y)*146./height;
  if(x<0.||x>=110.*count||y< -9.||y>155.)return base;
  float index=floor(x/110.);
  float d=mod(floor(cloth.a/(index==count-1.?1.:(index==count-2.?10.:100.))),10.);
  vec2 g=vec2(mod(d,5.)*120.+mod(x,110.)+5., floor(d/5.)*180.+y+17.);
  // A digit boundary jumps to a different part of the atlas. Derivatives
  // of the wrapped UV would create a bright rectangular seam at that edge.
  float footprint=max(pixel.x/advance,pixel.y*146./height)*.7;
  float level=clamp(log2(max(1.,footprint)),0.,2.65);
  vec3 glyph=textureLod(digits,g/vec2(600.,360.),level).rgb;
  glyph*=1.-smoothstep(19.,33.,footprint);
  vec3 rim=mix(navy,vec3(1.),trim.a);
  vec3 sewn=glyph.r*rim+glyph.g*trim.rgb+glyph.b*printInk.rgb;
  vec3 color=sewn+base*max(0.,1.-dot(glyph,vec3(1.)));
  if(info.z>0.5 && y>151. && mod(x,32.)<18.)color=printInk.rgb;
  return color;
}
vec3 uniformColor(){
  vec2 pixel=fwidth(panel);
  vec3 clothMask=texture2D(panels,panel/2048.).rgb;
  vec3 base=clothMask.r*cloth.rgb+clothMask.g*trim.rgb+clothMask.b*printInk.rgb
        +navy*max(0.,1.-dot(clothMask,vec3(1.)));
  if(info.y>0.5){
    if(panel.y>=1024. && panel.x>=1024.) return navy;
    if(panel.y>1285. && panel.y<1420.) return vec3(.96,.13,.016);
    return mod(panel.x,112.)<55.?vec3(.96):navy;
  }
  if(panel.y<1024.){
    if(panel.x>=1024.)return applyNumber(base,vec2(1536.,211.),460.,540.,pixel);
    #ifdef BOOK
      return applyNumber(base,vec2(512.,244.),434.,546.,pixel);
    #endif
  }else if(panel.x<1024.){
    #ifdef BOOK
      return applyNumber(base, vec2(512.,1220.),232.,332.,pixel);
    #else
      return applyNumber(base, vec2(512.,1220.),201.,308.,pixel);
    #endif
  }
  return base;
}
vec3 finish(){
  if(materialId==0)return uniformColor();
  if(materialId==1)return printInk.rgb;
  #ifdef BOOK
    if(materialId==2)return cloth.rgb;
    if(materialId==5)return shell;
  #else
    if(materialId==2)return trim.rgb;
    if(materialId==5)return info.y>0.5?navy:cloth.rgb;
  #endif
  if(materialId==6)return vec3(.54,.85,1.);
  if(materialId==7)return shell;
  if(materialId==9)return navy;
  return vec3(1.);
}
void main(){
 #ifdef PEN
  gl_FragColor=vec4(navy,1.);
 #else
  vec3 n=normalize(facing)*(gl_FrontFacing?1.:-1.);
  vec3 v=normalize(eye);
  vec3 light=normalize(vec3(.33,1.,.54));
  float front=abs(dot(n,v)), plane=dot(n,light);
  vec3 base=tint*finish();
  vec3 color;
  #ifdef BOOK
    float tone=.69+.31*smoothstep(-.20,-.17,plane)+.095*smoothstep(.74,.82,plane);
    color=mix(navy,base*tone,smoothstep(.085,.14,front));
  #else
    // A broad cool fill from the ice, warm lamps above, softer cloth and
    // a tight second light on the helmet, skate steel and the visor.
    bool hard=materialId==5||materialId==4||materialId==6;
    float shine=pow(max(0.,dot(n,normalize(light+v))),hard?44.:18.);
    float edge=pow(1.-min(1.,front),3.);
    float side=max(dot(n,normalize(vec3(-.8,.35,-.7))),0.);
    vec3 ambient=mix(vec3(.46,.52,.62),vec3(.76,.82,.90),n.y*.5+.5);
    color=base*(ambient+max(plane,0.)*vec3(.63,.61,.59)+.17*side);
    color+=vec3(.75,.87,1.)*(shine*(hard?.49:.026)+edge*(hard?.21:.052)+side*side*.042);
    if(materialId==0){
      float spacing=length(fwidth(panel));
      float weave=(sin(panel.x*1.3)*cos(panel.y*1.6))*(1.-smoothstep(.15,1.9,spacing));
      color*=1.+.052*weave;
    }
    float lightness=dot(color,vec3(.24,.65,.11));
    // Retain the team's hue on a filled body and soften fine contrast.
    color=mix(color,vec3(lightness*.92+.052),clamp(soft*.29,0.,1.));
    color/=vec3(1.)+.28*max(color-vec3(.56),vec3(0.));
    color*=1.-.13*smoothstep(.52,1.,lightness);
    if(info.w>.5)color=mix(color,vec3(.64,.71,.78),.54);
  #endif
  gl_FragColor=vec4(color,materialId==6?.145+.30*pow(1.-min(front,1.),3.):1.);
 #endif
 #include <colorspace_fragment>
}
`;

export function sweater(
  book: boolean,
  pen: boolean,
  palette: Texture,
  panels: Texture,
  digits: Texture,
) {
  return new ShaderMaterial({
    uniforms: {
      palette: { value: palette },
      panels: { value: panels },
      digits: { value: digits },
    },
    defines: { ...(book && { BOOK: 1 }), ...(pen && { PEN: 1 }) },
    side: pen ? BackSide : DoubleSide,
    vertexShader,
    fragmentShader,
  });
}
