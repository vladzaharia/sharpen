import type { SweaterColors } from "../../../packages/ui/src/ice";
import type { Point, Scene } from "../../../src/training/motion";
import { at, clamp, layout } from "../../apps/hone/lesson/geometry";
import {
  type Jerseys,
  markerNumber,
  rinkCue,
  side,
} from "../../apps/hone/lesson/jersey";
import type { LessonActor, LessonAnchor, LessonFrame } from "../stage";
import { performer } from "./motion";
import { lessonColors, partOf, scriptFor } from "./plays";

export type Lesson = {
  scene: Scene;
  kit: Jerseys;
  wrong?: boolean;
  other?: Scene;
  /** An answer supplies its own smooth player routes and straight puck. */
  way?: Record<string, (time: number) => Point>;
  clubs?: { ours: SweaterColors; theirs: SweaterColors };
};

/** Undo fromNet, then convert diagram Y to the shared rink's Y exactly once. */
export function rink({ turned }: Scene, [x, y]: Point): Point {
  if (turned === -90) return [200 - y, 85 - x];
  if (turned === 90) return [y, x];
  return [x, 85 - y];
}

export function prepare({ scene, kit, clubs, way, wrong, other }: Lesson) {
  const script = scriptFor(scene);
  if (!script) throw new Error("No authored lesson");
  const { actors, calls } = layout(scene, !!scene.calls?.length);
  const paths = actors.map(({ id, frames }) => {
    const smooth = way?.[id];
    const position = (time: number) =>
      rink(scene, smooth ? smooth(time) : at(frames, time));
    const keys =
      smooth && id !== "p"
        ? Array.from({ length: 51 }, (_, i) => i * 2)
        : frames.map(([time]) => time);
    return {
      id,
      position,
      route: keys.map((time) => ({ time, xy: position(time) })),
    };
  });
  const puck = paths.find(({ id }) => id === "p");
  if (!puck) throw new Error("Missing authored puck");
  const diskAt = puck.position;
  const skaters = paths
    .filter(({ id }) => id !== "p")
    .map(({ id, position }) => {
      const part = script.parts[partOf(id)];
      if (!part) throw new Error("Missing authored role");
      const team = side(scene, id, kit);
      const player: LessonActor = {
        key: id,
        xy: position(0),
        label: markerNumber(scene, id, kit) ?? "",
        role: part.move === "shuffle" ? "goalie" : "skater",
        kit: clubs
          ? team === "opponent"
            ? clubs.theirs
            : clubs.ours
          : lessonColors[team],
      };
      return {
        player,
        position,
        sample: performer(part, scene.duration, position, diskAt),
      };
    });
  const visible: LessonActor[] = [];
  function frame(percent: number): LessonFrame {
    const time = clamp(percent);
    const disk = diskAt(time);
    visible.length = 0;
    for (const { player, position, sample } of skaters) {
      if (scene.exit?.[0] === player.key && time > scene.exit[1] + 2) continue;
      const point = position(time);
      player.xy = point;
      player.pose = sample(time, point, disk);
      visible.push(player);
    }
    return { actors: visible, puck: disk, focus: scene.focus };
  }

  // Frame the union of both approved routes, including the longer cut.
  // There is no camera movement at a pause or while changing sides.
  const anchors: LessonAnchor[] = [];
  for (const { id, route } of paths) {
    for (const { xy } of route)
      anchors.push({ xy, height: id === "p" ? 0.2 : 5.8 });
  }
  if (other) {
    for (const { id, frames } of layout(other, false).actors) {
      for (const [, x, y] of frames) {
        anchors.push({
          xy: rink(other, [x, y]),
          height: id === "p" ? 0.2 : 5.8,
        });
      }
    }
  }
  const cones = scene.cones?.map((point) => rink(scene, point));
  for (const xy of cones ?? []) anchors.push({ xy, height: 1.25 });
  return {
    scene,
    frame,
    anchors,
    bearing: scene.turned ?? script.bearing,
    paths,
    answer: !!way,
    wrong,
    cones,
    calls: calls.map((call) => ({
      ...call,
      text: rinkCue(call.text, scene, kit),
    })),
  };
}

export type Prepared = ReturnType<typeof prepare>;
