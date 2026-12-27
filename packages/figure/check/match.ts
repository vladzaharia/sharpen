// Draws the figure from the film camera's place and lays it over the film.
import { Matrix4, Mesh, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer, AgXToneMapping, CircleGeometry, ShadowMaterial } from "three";
import { kitFrom, newStance, openFigures, openInk, openTrack, type RawTrack, STYLES, type Style, type StyleName } from "../src";
import { arenaLight, lights } from "../src/stage";

type View = { t: number; person: number; ahead: number[]; right: number[]; up: number[]; half: number };
const size = 640;
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setPixelRatio(1);
renderer.setSize(size, size);
renderer.shadowMap.enabled = true;
renderer.toneMapping = AgXToneMapping;
const figures = openFigures({ get: async (name) => (await fetch(`/models/${name}`)).arrayBuffer(), sweater: 2048 });
/** Feet on the rink to the scene's axes. */
const turned = (v: number[]) => new Vector3(v[0], v[2], -(v[1] as number));
const place = (v: number[]) => new Vector3((v[0] as number) - 100, v[2], 42.5 - (v[1] as number)).multiplyScalar(0.3048);

async function picture(name: string) {
  const image = new Image();
  image.src = `/film/${name}`;
  await image.decode();
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(image, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size);
}
const light = arenaLight(renderer);
const ink = openInk(renderer);

/** `who`: the track and the kit color of everybody the views speak of. */
async function match(who: Record<number, { raw: RawTrack; color: string }>, at: number[], views: View[], options: { style: StyleName; number: number; shifts: number[]; sizes: number[]; strip?: boolean }) {
  await figures.load(options.style);
  const one = figures.make({ kit: kitFrom("#4aa3df"), number: options.number, style: options.style });
  const scene = new Scene();
  scene.environment = light;
  const sun = lights();
  const ice = new Mesh(new CircleGeometry(60, 40).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.25 }));
  ice.receiveShadow = true;
  scene.add(sun.group, one.object, ice);
  const stance = newStance();
  const { drawing }: Style = STYLES[options.style];
  const camera = new PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.copy(place(at));
  const sheet = document.createElement("canvas");
  // One moment under the other, or as a strip of film: ours under it.
  sheet.width = size * (options.strip ? views.length : 4);
  sheet.height = size * (options.strip ? 3 : views.length);
  const spot = (n: number, what: number): [number, number] => (options.strip ? [n * size, what * size] : [what * size, n * size]);
  const ctx = sheet.getContext("2d") as CanvasRenderingContext2D;
  const aim = (view: View) => {
    camera.fov = (2 * view.half * 180) / Math.PI;
    camera.updateProjectionMatrix();
    camera.quaternion.copy(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(turned(view.right), turned(view.up), turned(view.ahead).negate())));
  };
  const shape = () => {
    renderer.setClearColor(0, 0);
    ice.visible = false;
    ink.ready();
    renderer.render(scene, camera);
    if (drawing) ink.draw(scene, camera, drawing);
    ice.visible = true;
    const small = new OffscreenCanvas(size, size);
    const c = small.getContext("2d") as OffscreenCanvasRenderingContext2D;
    c.drawImage(renderer.domElement, 0, 0);
    return c.getImageData(0, 0, size, size);
  };
  const results = [];
  for (const [n, view] of views.entries()) {
    aim(view);
    const { raw, color } = who[view.person] as (typeof who)[number];
    const track = openTrack(raw);
    one.wear({ kit: kitFrom(color), number: options.number, style: options.style });
    const film = await picture(`film-${n}.png`);
    const mask = await picture(`mask-${n}.png`);
    let best = { iou: -1, shift: 0, size: 1, inside: 0, covered: 0 };
    let plain = 0;
    let mine: ImageData | undefined;
    for (const shift of options.shifts)
      for (const big of options.sizes) {
        if (!track?.at(view.t + shift, stance)) continue;
        one.pose(stance, 0);
        const hips = one.posed.at.hips as Vector3;
        one.object.scale.setScalar(big);
        one.object.position.set(hips.x * (1 - big), 0, hips.z * (1 - big));
        sun.follow(hips, 3);
        const got = shape();
        // Only what belongs to this person: the film's shape near the figure's own.
        let [both, either, own, real] = [0, 0, 0, 0];
        const near = new Uint8Array(size * size);
        const reach = 34;
        for (let y = 0; y < size; y += 2)
          for (let x = 0; x < size; x += 2) {
            if ((got.data[4 * (y * size + x) + 3] as number) < 128) continue;
            for (let dy = -reach; dy <= reach; dy += 8)
              for (let dx = -reach; dx <= reach; dx += 8) {
                const [a, b] = [x + dx, y + dy];
                if (a >= 0 && b >= 0 && a < size && b < size) near[(b >> 3) * size + (a >> 3)] = 1;
              }
          }
        for (let y = 0; y < size; y += 2)
          for (let x = 0; x < size; x += 2) {
            const i = y * size + x;
            const a = (got.data[4 * i + 3] as number) > 128;
            const b = (mask.data[4 * i] as number) > 128 && near[(y >> 3) * size + (x >> 3)] === 1;
            if (a) own++;
            if (b) real++;
            if (a && b) both++;
            if (a || b) either++;
          }
        const iou = both / Math.max(1, either);
        if (shift === 0 && big === 1) plain = iou;
        if (iou > best.iou) best = { iou, shift, size: big, inside: both / Math.max(1, own), covered: both / Math.max(1, real) };
        if (shift === 0 && big === 1) mine = got;
      }
    results.push({ person: view.person, t: view.t, asGiven: +plain.toFixed(3), best: { ...best, iou: +best.iou.toFixed(3), inside: +best.inside.toFixed(3), covered: +best.covered.toFixed(3) } });
    // The sheet: film, figure, one over the other, and the two shapes.
    track?.at(view.t, stance);
    one.object.scale.setScalar(1);
    one.object.position.set(0, 0, 0);
    one.pose(stance, 0);
    renderer.setClearColor("#e4eaee", 1);
    ink.ready();
    renderer.render(scene, camera);
    if (drawing) ink.draw(scene, camera, drawing);
    ctx.putImageData(film, ...spot(n, 0));
    ctx.drawImage(renderer.domElement, ...spot(n, 1));
    ctx.putImageData(film, ...spot(n, 2));
    renderer.setClearColor(0, 0);
    ice.visible = false;
    ink.ready();
    renderer.render(scene, camera);
    if (drawing) ink.draw(scene, camera, drawing);
    ice.visible = true;
    ctx.globalAlpha = 0.6;
    ctx.drawImage(renderer.domElement, ...spot(n, 2));
    ctx.globalAlpha = 1;
    if (options.strip) continue;
    const pair = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const a = (mine?.data[4 * i + 3] ?? 0) > 128;
      const b = (mask.data[4 * i] as number) > 128;
      pair.data.set(a && b ? [240, 240, 240, 255] : a ? [18, 232, 202, 255] : b ? [240, 90, 60, 255] : [20, 26, 32, 255], 4 * i);
    }
    ctx.putImageData(pair, ...spot(n, 3));
  }
  return { results, sheet: sheet.toDataURL("image/jpeg", 0.88) };
}
Object.assign(window, { match });
