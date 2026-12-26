// The drawn rinks of the Hone+ page, made once at build time from the product's own plays.

import topics from "../../../src/team/coaching/topics.json" with {
  type: "json",
};
import { exercises } from "../../../src/training/away/catalog.ts";
import { workouts } from "../../../src/training/away/presets.ts";
import catalog from "../../../src/training/catalog.json" with { type: "json" };

type Words = {
  wrong: string;
  right: string;
  steps: string[];
  observed: string;
  action: string;
};

/** A part of a play that has to be there, or the page is not built. */
function known<T>(part: T | undefined, name: string): T {
  if (part === undefined) throw new Error(`No ${name}`);
  return part;
}

const dot = (x: number, y: number) =>
  `<circle cx="${x}" cy="${y}" r="15"/><circle class="ice__dot" cx="${x}" cy="${y}" r="1.1"/>`;
/** A sheet of 200 by 85 feet. */
export const sheet = `<g class="ice__lines"><rect class="ice__boards" width="200" height="85" rx="28"/><path class="ice__blue" d="M75 0V85M125 0V85"/><path class="ice__center" d="M100 0V85"/><circle cx="100" cy="42.5" r="15"/><path d="M11 7V78M189 7V78M11 38.5H15.5A5 5 0 0 1 15.5 46.5H11M189 38.5H184.5A5 5 0 0 0 184.5 46.5H189"/>${dot(31, 20.5)}${dot(31, 64.5)}${dot(169, 20.5)}${dot(169, 64.5)}<g class="ice__dot"><circle cx="80" cy="20.5" r="1.1"/><circle cx="80" cy="64.5" r="1.1"/><circle cx="120" cy="20.5" r="1.1"/><circle cx="120" cy="64.5" r="1.1"/></g></g>`;

/** The product's words for a moment. */
export const topic = (key: string) => {
  const found = (topics as Record<string, Words>)[key];
  if (!found) throw new Error(`No topic ${key}`);
  return found;
};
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
