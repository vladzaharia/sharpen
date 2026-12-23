// The drawn rinks of the Hone+ page, made once at build time from the product's own plays.

import topics from "../../../src/team/coaching/topics.json" with {
  type: "json",
};
import { exercises } from "../../../src/training/away/catalog.ts";
import { workouts } from "../../../src/training/away/presets.ts";
import catalog from "../../../src/training/catalog.json" with { type: "json" };
import { motion } from "../../../src/training/motion-data.ts";
import { headOf, lineOf, playOf } from "../../apps/hone/replay/answer-ice.ts";

type Point = [number, number];
type Words = {
  wrong: string;
  right: string;
  steps: string[];
  observed: string;
  action: string;
};
const STEPS = 60;
const round = (value: number) => Math.round(value * 10) / 10;

/** A part of a play that has to be there, or the page is not built. */
function known<T>(part: T | undefined, name: string): T {
  if (part === undefined) throw new Error(`No ${name}`);
  return part;
}

const dot = (x: number, y: number) =>
  `<circle cx="${x}" cy="${y}" r="15"/><circle class="ice__dot" cx="${x}" cy="${y}" r="1.1"/>`;
/** A sheet of 200 by 85 feet. */
export const sheet = `<g class="ice__lines"><rect class="ice__boards" width="200" height="85" rx="28"/><path class="ice__blue" d="M75 0V85M125 0V85"/><path class="ice__center" d="M100 0V85"/><circle cx="100" cy="42.5" r="15"/><path d="M11 7V78M189 7V78M11 38.5H15.5A5 5 0 0 1 15.5 46.5H11M189 38.5H184.5A5 5 0 0 0 184.5 46.5H189"/>${dot(31, 20.5)}${dot(31, 64.5)}${dot(169, 20.5)}${dot(169, 64.5)}<g class="ice__dot"><circle cx="80" cy="20.5" r="1.1"/><circle cx="80" cy="64.5" r="1.1"/><circle cx="120" cy="20.5" r="1.1"/><circle cx="120" cy="64.5" r="1.1"/></g></g>`;

const NUMBERS: Record<string, string> = { C: "19", G: "30" };

/** One play. `half` turns it around, so that it runs the way the film does. */
export function drawing(
  key: string,
  side: "show" | "avoid",
  {
    half = false,
    view,
    still,
    label,
    ours = "ice-owls-dark",
    theirs = "northshore-light",
  }: {
    half?: boolean;
    view: string;
    still: number;
    label: string;
    ours?: string;
    theirs?: string;
  },
) {
  const scene = known(motion[key], key)[side];
  const play = playOf(scene);
  const turn = ([x, y]: Point): Point =>
    half ? [round(200 - x), round(85 - y)] : [round(x), round(y)];
  const ways = Object.fromEntries(
    Object.entries(play.way).map(([id, at]) => [
      id,
      Array.from({ length: STEPS + 1 }, (_, i) =>
        turn(at((i / STEPS) * 100) as Point),
      ),
    ]),
  );
  const way = (id: string) => known(ways[id], id);
  const now = Math.round((still / 100) * STEPS);
  const spare = ["4", "19", "9", "12"];
  const others = ["7", "22", "15", "3", "11"];
  const man = (role: (typeof play.roles)[number]) => {
    const [x, y] = known(way(role.id)[now], role.id);
    const size = role.acts ? 11 : 9;
    const number = !role.ours
      ? others.shift()
      : (NUMBERS[role.id] ?? (role.acts ? "8" : spare.shift()));
    const kit = role.ours ? ours : theirs;
    const body = `<svg x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" viewBox="0 0 200 200"><use href="#s-${kit}-${number}"/></svg>`;
    return `<g class="ice__man" data-id="${role.id}" transform="translate(${x} ${y})"><g transform="skewX(9)">${body}</g></g>`;
  };
  const own = way(scene.focus);
  const puck = way("p");
  const [px, py] = known(puck[now], "puck");
  return `<svg class="ice" viewBox="${view}" role="img" aria-label="${label}" data-seconds="${scene.duration}" data-focus="${scene.focus}" data-still="${now}" data-ways='${JSON.stringify(ways)}'><g transform="translate(6.7 0) skewX(-9)">${sheet}<path class="ice__pass" d="${lineOf(puck)}"/><path class="ice__way" d="${lineOf(own)}"/><path class="ice__done" d="${lineOf(own.slice(0, now + 1))}"/><path class="ice__head" d="${headOf(own, 2.6)}"/>${play.roles
    .toSorted((a, b) => Number(a.acts) - Number(b.acts))
    .map(man)
    .join(
      "",
    )}<circle class="ice__puck" cx="${px}" cy="${py}" r="1.25"/></g></svg>`;
}

/** The product's words for a moment. */
export const topic = (key: string) => {
  const found = (topics as Record<string, Words>)[key];
  if (!found) throw new Error(`No topic ${key}`);
  return found;
};
/** Where number 8 skated in the film of the rink, two shifts of it. */
export function skated(parts: unknown[][][]) {
  const shift = (index: number) =>
    known(parts[index], `shift ${index}`).flatMap((tick) =>
      (tick[4] as (number | string)[][])
        .filter((seen) => Number(seen[14]) === 8)
        .map(
          (seen): Point => [
            round(100 + Number(seen[5]) / 10),
            round(42.5 - Number(seen[6]) / 10),
          ],
        ),
    );
  return { late: shift(2), other: shift(3), line: lineOf };
}
export const drill = known(catalog[0], "drill").summary;
const first = known(workouts[0], "workout");
const names = first.exercises.map((id) =>
  known(
    exercises.find((exercise) => exercise.id === id),
    id,
  ).title.toLowerCase(),
);
const list = `${names.slice(0, -1).join(", ")} and ${names.at(-1)}.`;
export const workout = {
  ...first,
  list: `${list[0]?.toUpperCase()}${list.slice(1)}`,
};
export { highlightNames } from "../../../src/team/coaching/replay-highlights.ts";
