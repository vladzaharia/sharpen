// Pictures of figures for looking at: one tile for each figure, stance and view.
import {
  NeutralToneMapping, CircleGeometry, Color, Mesh, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from "three";
import { kitFrom, type Look, newStance, openFigures, openTrack, type RawTrack } from "../src";
import { openInk } from "../src/ink";
import { STYLES, type Style } from "../src/styles";
import { openRink, type Rink } from "../src/rink";
import { type Move, MOVES } from "../src/moves";
import { arenaLight, iceMaterial, lights } from "../src/stage";

export type Tile = { look?: Partial<Look> & { color?: string }; track: RawTrack; /** One of the moves instead of a track. */ move?: string; t: number; view: string; near?: number; high?: number; ghost?: string; level?: number; /** On the whole rink; `from` and `to` in meters. */ rink?: "plain" | "skin"; from?: [number, number, number]; to?: [number, number, number]; wide?: number };

const canvas = document.createElement("canvas");
document.body.append(canvas);
const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.toneMapping = NeutralToneMapping;
renderer.toneMappingExposure = 0.92;
const light = arenaLight(renderer);
const get = async (name: string) => (await fetch(`/models/${name}`)).arrayBuffer();
const figures = openFigures({ get, sweater: 2048 });
let rink: Rink | null = null;
const pen = openInk(renderer);

async function sheet(tiles: Tile[], wide: number, high: number, columns: number) {
  const rows = Math.ceil(tiles.length / columns);
  renderer.setPixelRatio(1);
  renderer.setSize(wide * columns, high * rows);
  renderer.setScissorTest(true);
  renderer.autoClear = true;
  for (const [n, tile] of tiles.entries()) {
    const look: Look = { kit: kitFrom(tile.look?.color ?? "#4aa3df", "stripes"), number: 72, name: "Shoresy", ...tile.look };
    await figures.load(look.style ?? "playbook", [look.kind ?? "skater"]);
    const scene = new Scene();
    const { drawing }: Style = STYLES[look.style ?? "playbook"];
    scene.background = new Color(drawing?.back ?? "#b9c4cc");
    scene.environment = light;
    scene.environmentIntensity = 0.75;
    const sun = lights();
    sun.soft(!drawing);
    scene.add(sun.group);
    let ice = iceMaterial({ size: 1024 });
    ice.material.color.set("#eef4f8");
    let floor: Mesh = new Mesh(new CircleGeometry(9, 60).rotateX(-Math.PI / 2), ice.material);
    floor.receiveShadow = true;
    if (tile.rink || drawing) {
      rink ??= await openRink({ get });
      await rink.skin(tile.rink === "skin" ? { ice: await get("ice.webp"), boards: await get("boards.webp"), arena: await get("arena.webp") } : null);
      rink.dress({ ice: "#ffffff", boards: "#ffffff", lines: 1, mirror: drawing ? 0 : 0.34, hall: !drawing, drawing });
      ({ ice, floor } = rink);
      scene.add(rink.group);
    } else scene.add(floor);
    const track = openTrack(tile.move ? (MOVES[tile.move] as Move).track() : tile.track);
    const stance = newStance();
    const one = figures.make(look);
    if (tile.level) one.detail(tile.level);
    if (!track?.at(tile.t, stance)) continue;
    one.pose(stance, 0);
    if (tile.ghost) one.ghost(tile.ghost);
    scene.add(one.object);
    const hips = one.posed.at.hips as Vector3;
    if (floor !== rink?.floor) floor.position.set(hips.x, 0, hips.z);
    const ahead = new Vector3(0, 0, 1).applyQuaternion(one.posed.turn.hips as never).setY(0).normalize();
    const side = new Vector3(ahead.z, 0, -ahead.x);
    const [a, s, up] = ({ front: [1, 0, 0.18], side: [0, 1, 0.18], back: [-1, 0, 0.18], three: [0.8, 0.75, 0.35], left: [0, -1, 0.18], threeback: [-0.8, 0.7, 0.4], high: [0.5, 0.6, 1.1], low: [0.85, 0.5, -0.02] } as Record<string, [number, number, number]>)[tile.view] ?? [1, 0, 0.2];
    const camera = new PerspectiveCamera(24, wide / high, 0.05, 100);
    const at = new Vector3(hips.x, tile.high ?? 0.86, hips.z).addScaledVector(ahead, 0.15);
    camera.position.copy(at).add(new Vector3().addScaledVector(ahead, a).addScaledVector(side, s).add(new Vector3(0, up, 0)).normalize().multiplyScalar(tile.near ?? 5.4));
    camera.lookAt(at);
    if (tile.from) {
      camera.position.set(...tile.from);
      camera.lookAt(...(tile.to ?? [0, 0, 0]));
      camera.fov = tile.wide ?? 50;
      camera.near = 0.1;
      camera.far = 200;
      camera.updateProjectionMatrix();
    }
    sun.follow(hips, 4);
    if (tile.rink) rink?.open(camera.position);
    const x = (n % columns) * wide;
    const y = (rows - 1 - Math.floor(n / columns)) * high;
    ice.reflect(renderer, scene, camera, floor);
    renderer.setViewport(x, y, wide, high);
    renderer.setScissor(x, y, wide, high);
    pen.ready();
    renderer.render(scene, camera);
    if (drawing) pen.draw(scene, camera, drawing);
    one.dispose();
  }
}
Object.assign(window, { sheet, info: () => renderer.info.render });
