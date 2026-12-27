import {
  away,
  home,
  practice,
  practicePuck,
  sheet,
} from "../apps/hone/rig/demo/drill";
import { bytes } from "./library";
import { moved, readTracks, type Tracks } from "./paths";
import type { Picture } from "./world";

type Drawn = {
  people: { id: string; number: string | null; team: string; kind: string }[];
  tracks: Tracks;
  rate: number;
  seconds: number;
  puck: { x: (number | null)[]; y: (number | null)[]; from: number };
};

export function discAt(p: Drawn["puck"], frame: number) {
  const time = frame - p.from;
  const i = Math.floor(time),
    f = time - i;
  const x = p.x[i],
    y = p.y[i],
    nextX = p.x[i + 1],
    nextY = p.y[i + 1];
  if (x != null && y != null && nextX != null && nextY != null) {
    return { x: x + f * (nextX - x), y: y + f * (nextY - y) };
  }
  const a = f < 0.5 ? x : nextX,
    b = f < 0.5 ? y : nextY;
  return a == null || b == null ? null : { x: a, y: b };
}

export function demoTeam(time: number): Picture {
  const people = [];
  for (const side of [-1, 1])
    for (let i = 0; i < 6; i++) {
      const phase = time * 0.45 + 1.26 * i;
      const keeper = i === 5;
      const x = keeper
        ? side < 0
          ? 15
          : 185
        : sheet.length / 2 + side * (i * 12 + 9) + 10 * Math.sin(phase);
      const y = keeper
        ? 42.5 + 3 * Math.cos(phase)
        : sheet.width / 2 + 22 * Math.cos(phase);
      const stance = practice(
        keeper ? "goalie" : "stride",
        (time * (keeper ? 0.37 : 0.91) + i * 0.18) % 1,
        x,
        y,
      );
      const yaw = keeper
        ? (-side * Math.PI) / 2
        : Math.atan2(-22 * Math.sin(phase), 10 * Math.cos(phase)) + Math.PI / 2;
      people.push({
        id: String(side * (1 + i)),
        goalie: keeper,
        stance: moved(stance, 0, 0, yaw),
        kit: {
          ...(side > 0 ? home : away),
          number: String(keeper ? 31 : 10 + i),
          rehearsal: undefined,
        },
      });
    }
  const [x, y] = practicePuck(people[0]?.stance ?? practice("stride", 0));
  return { people, puck: { x, y } };
}

export async function example() {
  const input = JSON.parse(
    new TextDecoder().decode(await bytes("example")),
  ) as Drawn | null;
  if (!input) return demoTeam;
  const at = readTracks(input.tracks, input.rate);
  return (time: number): Picture => {
    const people = [];
    for (const p of input.people) {
      const stance = at(p.id, time, false);
      if (!stance) continue;
      const kit = p.team === "a" ? home : away;
      people.push({
        id: p.id,
        stance,
        goalie: p.kind === "goalie",
        kit: {
          primary: kit.primary,
          secondary: kit.secondary,
          number: p.number,
          official: p.kind === "official",
        },
      });
    }
    return { people, puck: discAt(input.puck, input.rate * time) };
  };
}
