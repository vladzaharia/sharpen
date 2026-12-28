import type { XY } from "../../../../../src/team/coaching/record/form";
import {
  type Box,
  cloth,
  inkOnKit,
  measurements,
  type Scene,
  shownLanes,
  sureEnough,
} from "./seen";
import { clear, type Line, type Safe, whole } from "./visible";

type Point = { x: number; y: number };

export type Label = Point & {
  key: string;
  text: string;
  unit?: "ft" | "mph";
  kind: "speed" | "feet" | "net" | "team" | "number" | "unsure";
  fill?: string;
  ink?: string;
  focus?: "blocked" | "chosen";
  mine?: boolean;
};

const centred = (x: number, y: number, w: number, h: number): Box => ({
  x: x - w / 2,
  y: y - h / 2,
  w,
  h,
});

type Layout = {
  places: ReadonlyMap<number, XY>;
  project(at: XY, up: number): Point | null;
  helmet(id: number): Point | null | undefined;
  size: { w: number; h: number };
  area?: Box;
  safe: Safe;
  rinkWidth: number;
  dot: { puck: { at: XY }; r: number } | null;
  asked: number | null;
  following?: number;
  ours?: "a" | "b" | null;
  mine?: number;
  playing: boolean;
  passingOpen?: boolean;
  numbers: boolean;
};

/** A gap between crossing players can be clear for a single frame. Wait
 * for room to read a number. Never hold it over a player who has left. */
export function rinkLabels() {
  let arrived = new Map<string, number>();
  let last = -Infinity;
  return (found: Scene, layout: Layout & { now: number }) => {
    const next = labels(found, layout);
    const { now } = layout;
    if (!layout.playing || now < last || now - last > 0.35) arrived.clear();
    last = now;
    if (!layout.playing) return next;
    const visible = new Map<string, number>();
    const steady = next.filter((tag) => {
      if (tag.focus || tag.kind !== "number") return true;
      const id = tag.key + "/" + tag.text + "/" + tag.fill;
      const start = arrived.get(id) ?? now;
      visible.set(id, start);
      return now - start >= 0.2;
    });
    arrived = visible;
    return steady;
  };
}

/** Work in screen pixels. A measurement may sit next to its own number
 * or player, never across the ice on an unrelated sweater. */
function labels(found: Scene, layout: Layout): Label[] {
  const { places, project, size, safe, dot, asked, playing, passingOpen } =
    layout;
  const taken: Box[] = [];
  const lines: Line[] = [];
  const players = new Map<
    number,
    { top: Point; foot: Point; half: number; tall: number }
  >();
  for (const [id, p] of places) {
    const foot = project(p, 0),
      top = layout.helmet(id) ?? project(p, 5.4);
    if (!foot || !top) continue;
    const tall = Math.abs(foot.y - top.y);
    const half = Math.max(6, tall * 0.33);
    const x = Math.min(foot.x, top.x) - half;
    const y = Math.min(foot.y, top.y) - 3;
    taken.push({ x, y, w: Math.abs(foot.x - top.x) + half * 2, h: tall + 6 });
    players.set(id, { top, foot, half, tall });
  }
  if (dot) {
    const d = (dot.r + 3) * 2;
    taken.push(centred(...dot.puck.at, d, d));
  }
  const area = layout.area;
  if (found.hidden)
    taken.push({
      x: (area ? area.x + area.w : size.w) - 110,
      y: area?.y ?? 0,
      w: 110,
      h: safe.y + 44,
    });
  if (area && found.skaters.some((one) => one.known === "hollow")) {
    // On narrow screens the outline key sits just below the view switch.
    const x = size.h > size.w ? area.x : area.x + area.w - 144;
    taken.push({ x, y: area.y, w: 144, h: 36 });
  }
  for (const ghost of found.ghosts) {
    const at = project([ghost.x, layout.rinkWidth - ghost.y], 0);
    if (at) taken.push(centred(at.x, at.y, 24, 14));
  }
  for (const lane of shownLanes(found)) {
    const from = project([lane.from[0], layout.rinkWidth - lane.from[1]], 0);
    const end = project([lane.end[0], layout.rinkWidth - lane.end[1]], 0);
    if (from && end) lines.push([from, end]);
  }
  const free = (at: Box) =>
    (!area ||
      (at.x >= area.x &&
        at.y >= area.y &&
        at.x + at.w <= area.x + area.w &&
        at.y + at.h <= area.y + area.h)) &&
    whole(at, size, safe) &&
    clear(at, taken, lines);
  const list: Label[] = [];
  const put = (
    label: Omit<Label, "x" | "y">,
    w: number,
    h: number,
    tries: XY[],
  ) => {
    for (const [cx, cy] of tries) {
      const x = Math.round(cx),
        y = Math.round(cy);
      const box = centred(x, y, w + 2, h + 2);
      if (!free(box)) continue;
      const placed = { ...label, x, y };
      taken.push(box);
      list.push(placed);
      return placed;
    }
  };
  const badges = new Map<number, Label>();
  const inspected = found.lanes.find((lane) => lane.inspected);
  const priority = (id: number) =>
    id === found.passer?.id ||
    id === found.origin?.id ||
    id === found.receiver?.id ||
    id === inspected?.blocker;
  const active = (s: Scene["skaters"][number]) => s.chosen || priority(s.id);
  const numberWidth = (text: string) => Math.max(22, 6 + text.length * 8);

  // A held team query is anchored to the player under the pointer.
  const queried = asked !== null && players.get(asked);
  if (queried) {
    const { top, foot } = queried;
    put({ key: "team", kind: "team", text: "Team not known" }, 116, 22, [
      [top.x, top.y - 17],
      [foot.x, foot.y + 17],
      [top.x + 68, top.y - 17],
      [top.x - 68, top.y - 17],
    ]);
  }
  if (layout.numbers) {
    const picked = found.skaters.some(active);
    const rank = (one: Scene["skaters"][number]) =>
      active(one) ? 2 : one.id === layout.mine ? 1 : 0;
    for (const one of [...found.skaters].sort((a, b) => rank(b) - rank(a))) {
      const { id, look } = one;
      if (look.number === null || look.kind === "official") continue;
      const shape = players.get(id);
      if (!shape) continue;
      const { top, foot, tall, half } = shape;
      const focus = active(one);
      if (tall > 108 && (!focus || id === layout.following)) continue;
      const unsure = look.sure < sureEnough || one.known === "hollow";
      if (
        playing &&
        !focus &&
        (picked ||
          unsure ||
          tall >= 55 ||
          (layout.ours && look.side !== layout.ours))
      )
        continue;
      const text = String(look.number);
      const w = numberWidth(text);
      const fill = look.kit ?? cloth(look.color);
      const side = half + w / 2 + 4;
      const badge = put(
        {
          key: "id" + id,
          text,
          fill,
          ink: inkOnKit(fill),
          focus:
            inspected?.blocker === id
              ? "blocked"
              : focus
                ? "chosen"
                : undefined,
          kind: unsure ? "unsure" : "number",
        },
        w + 2,
        24,
        // In motion an obscured number must never jump to another skater's
        // feet. Only look for an alternate place in a still picture.
        playing
          ? [[top.x, top.y - 17]]
          : [
              [top.x, top.y - 17],
              [foot.x, foot.y + 17],
              [Math.max(top.x, foot.x) + side, top.y],
              [Math.min(top.x, foot.x) - side, top.y],
              [Math.max(top.x, foot.x) + side, (top.y + foot.y) / 2],
              [Math.min(top.x, foot.x) - side, (top.y + foot.y) / 2],
              [Math.max(top.x, foot.x) + side, foot.y],
              [Math.min(top.x, foot.x) - side, foot.y],
            ],
      );
      if (badge) badges.set(id, badge);
    }
  }
  for (const tag of measurements(found, size.w - safe.x, passingOpen)) {
    const shape = players.get(tag.id);
    if (!shape) continue;
    const { top, foot, half } = shape;
    const kind = tag.net ? "net" : tag.unit === "mph" ? "speed" : "feet";
    const w = tag.text.length * 8 + (tag.net ? 48 : kind === "speed" ? 39 : 26);
    const middle = (top.y + foot.y) / 2;
    const side = half + 5 + w / 2;
    const badge = badges.get(tag.id);
    const tries: XY[] = [];
    if (badge) {
      const pad = (numberWidth(badge.text) + w) / 2 + 4;
      tries.push([badge.x + pad, badge.y], [badge.x - pad, badge.y]);
    }
    tries.push(
      [Math.max(top.x, foot.x) + side, middle],
      [Math.min(top.x, foot.x) - side, middle],
      [top.x, top.y - 17],
      [foot.x, foot.y + 17],
      [Math.min(top.x, foot.x) - side, top.y],
      [Math.max(top.x, foot.x) + side, top.y],
    );
    put(
      {
        key: tag.id + "-" + (tag.net ? "net" : tag.unit),
        kind,
        mine: tag.mine,
        unit: tag.unit,
        text: tag.text + " " + tag.unit,
      },
      w,
      22,
      tries,
    );
  }
  return list;
}
