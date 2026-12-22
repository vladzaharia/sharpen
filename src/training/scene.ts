import type { Point, Scene, Track } from "./motion";

/** A leading minus is their player. The puck, "p", belongs to nobody. */
export const isOurs = (id: string) => !id.startsWith("-");

/** The same scene with these players on their side. A drill's feeder is a
 * teammate at practice, but stands for their player in a read of a game. */
export function asTheirs(scene: Scene, ids: readonly string[]): Scene {
  const name = (id: string) => (ids.includes(id) ? `-${id}` : id);
  return {
    ...scene,
    tracks: Object.fromEntries(
      Object.entries(scene.tracks).map(([id, track]) => [name(id), track]),
    ),
    ...(scene.exit && {
      exit: [name(scene.exit[0]), scene.exit[1]] as [string, number],
    }),
  };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The scene looking out of our goalie's net: the whole rink turned a quarter,
 * 85 feet wide and 200 long, so his crease is at the bottom and his right stays
 * on the right. Call corners are places on the screen and stay. A scene without
 * our goalie has no such view. */
export function fromNet(scene: Scene): Scene | undefined {
  const goalie = scene.tracks.G;
  if (!goalie) return;
  const x = typeof goalie[0] === "number" ? goalie[0] : goalie[0]?.[1];
  if (x === undefined) return;
  const left = x < 100;
  const point = ([a, b]: Point): Point =>
    left ? [b, round(200 - a)] : [round(85 - b), a];
  const track = (value: Track): Track =>
    typeof value[0] === "number"
      ? point(value as Point)
      : (value as Exclude<Track, Point>).map(([time, a, b]) => [
          time,
          ...point([a, b]),
        ]);
  const turned = left ? -90 : 90;
  const [vx, vy, w, h] = scene.view;
  // A bench runs along the length of the rink, which a turned scene cannot say.
  // No scene with a goalie in it has one.
  const { bench: _, ...rest } = scene;
  return {
    ...rest,
    turned,
    view: left
      ? [vy, round(200 - vx - w), h, w]
      : [round(85 - vy - h), vx, h, w],
    tracks: Object.fromEntries(
      Object.entries(scene.tracks).map(([id, t]) => [id, track(t)]),
    ),
    ...(scene.cones && { cones: scene.cones.map(point) }),
    ...(scene.sight && {
      sight: scene.sight.map(([start, end, a, b]) => [
        start,
        end,
        ...point([a, b]),
      ]),
    }),
    ...(scene.guideLine && {
      guideLine: [point(scene.guideLine[0]), point(scene.guideLine[1])],
    }),
    ...(scene.targetRing && { targetRing: point(scene.targetRing) }),
    ...(scene.facing && {
      facing: scene.facing.map(([time, degrees]) => [time, degrees + turned]),
    }),
  };
}
