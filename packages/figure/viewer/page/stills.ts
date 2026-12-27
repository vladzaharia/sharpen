// Small pictures of the styles for the panel: taken once by the page's own
// renderer, one after the other, when the page itself already stands.
import { PerspectiveCamera, Vector3 } from "three";
import { ahead, type Look, newStance, openTrack, STYLES, type Style, type StyleName } from "../../src";
import { MOVES } from "../../src/moves";
import broadcast from "./broadcast.webp";
import { ready } from "./files";
import type { World } from "./world";

/** In CSS pixels, twice as large as shown at the most. */
const SIZE = { wide: 120, high: 88 };
const pictures = new Map<StyleName, HTMLElement>();

/** Fills the tiles of `node`, whose inputs are named by style. Stops when `wanted` says no more; goes on the next time. */
export async function stills(world: World, node: HTMLElement, look: Look, wanted: () => boolean) {
  const rest = () => new Promise((done) => setTimeout(done, 120));
  const { track: written } = MOVES.stride as (typeof MOVES)[string];
  const track = openTrack(written());
  const stance = newStance();
  if (!track?.at(0.35, stance)) return;
  const eye = new PerspectiveCamera(20, 1, 0.1, 100);
  for (const input of node.querySelectorAll("input")) {
    const style = input.value as StyleName;
    if (pictures.has(style) || !ready(style, "skater")) continue;
    // The one that is not drawn needs programs of its own, seconds of them: its picture comes with the page.
    if (!(STYLES[style] as Style).drawing) {
      const picture = Object.assign(new Image(), { src: broadcast, alt: "" });
      pictures.set(style, picture);
      input.after(picture);
      continue;
    }
    await world.figures.load(style, ["skater"]);
    await rest();
    if (!wanted()) return;
    if (pictures.has(style)) continue;
    const figure = world.figures.make({ ...look, style, kind: "skater" });
    figure.pose(stance, 0);
    const middle = (figure.posed.at.chest as Vector3).clone();
    const way = ahead(stance).applyAxisAngle(new Vector3(0, 1, 0), 0.6).setY(0.3).normalize();
    eye.position.copy(middle).addScaledVector(way, 3.6);
    eye.lookAt(middle.setY(middle.y + 0.04));
    figure.object.visible = false;
    world.scene.add(figure.object);
    await world.prepare(style);
    if (!wanted()) return figure.dispose();
    // Alone on the ice for one picture; the page's own follows before anything is shown.
    const hidden = world.scene.children.filter((one) => one.visible && one !== world.rink.group && one !== world.light.group);
    for (const one of hidden) one.visible = false;
    figure.object.visible = true;
    world.light.follow(middle, 2.6);
    world.shot(style, { x: 0, y: 0, ...SIZE }, eye);
    const picture = document.createElement("canvas");
    const ratio = world.renderer.getPixelRatio();
    [picture.width, picture.height] = [SIZE.wide * ratio, SIZE.high * ratio];
    picture.getContext("2d")?.drawImage(world.canvas, 0, 0, picture.width, picture.height, 0, 0, picture.width, picture.height);
    figure.dispose();
    for (const one of hidden) one.visible = true;
    world.update(0);
    world.draw();
    pictures.set(style, picture);
    input.after(picture);
  }
}
