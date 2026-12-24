import {
  compareTraining,
  effortLabels,
  levels,
  matchesWords,
  peakRating,
  type Rating,
} from "../../../src/training/platform";
import {
  type Activity,
  previewDrill,
  ratingFor,
} from "../../../src/training/practice";
import { quickSessions } from "../../../src/training/sessions";
import { type Skill, skills, stages } from "../../../src/training/skills";
import { goalieSessionPace, summaries } from "../../../src/training/summary";
import {
  fitsTime,
  fitsTraining,
  lengths,
  type Selection,
} from "./practice/catalog";
import type { DrillChoice, Group } from "./practice/session";

export type SessionFilters = Selection & { group?: string; basics?: boolean };

export const GROUPS = ["Any size", "Solo", "Pair", "Trio"];
export const TIMES = lengths.filter((label) =>
  quickSessions.some((s) => fitsTime(s.setup.minutes, label)),
);

const low = (word = "") => word.toLowerCase();

/** "Beginner, high intensity". */
export const effort = ({ difficulty, intensity }: Rating) =>
  `${levels[difficulty]}, ${low(effortLabels[intensity])} intensity`;

/** "Solo", "2 skaters" as one word for a line, and a goalie beside them. */
export function groupWord(people: number, goalie: boolean) {
  if (!goalie) return GROUPS[people] ?? `${people} skaters`;
  const skaters = people - 1;
  if (!skaters) return "Goalie alone";
  return skaters === 1 ? "Goalie and shooter" : `Goalie and ${skaters}`;
}

/** The first sentence, without its full stop. */
export const firstSentence = (text: string) =>
  (/^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text).replace(/\.$/, "");

/** The drills of a session as they stand in it. */
export function drillsOf(ids: readonly number[], group: Group): DrillChoice[] {
  return ids.flatMap((i) => {
    const x =
      previewDrill(i, { count: group.people, net: group.goalie }) ??
      previewDrill(i);
    return x ? [{ i, x }] : [];
  });
}

/** A long name stands on two lines, broken where they come out most equal. */
export function posterLines(title: string): string[] {
  const words = title.split(" ");
  if (title.length < 15 || words.length < 2) return [title];
  let best = [title];
  let least = Number.POSITIVE_INFINITY;
  for (let at = 1; at < words.length; at++) {
    const lines = [words.slice(0, at).join(" "), words.slice(at).join(" ")];
    const longest = Math.max(...lines.map((line) => line.length));
    if (longest < least) {
      least = longest;
      best = lines;
    }
  }
  return best;
}

export function sessionRows(f: SessionFilters, onlyGoalies: boolean) {
  return quickSessions
    .flatMap((session, i) => {
      const { title, setup, drills, rating } = session;
      const { people, goalie, minutes, basics } = setup;
      if (onlyGoalies && !goalie) return [];
      if ((f.basics && !basics) || (f.group && f.group !== GROUPS[people]))
        return [];
      const pace = goalie ? goalieSessionPace(drills) : undefined;
      const role = goalie ? ("goalie" as const) : ("skater" as const);
      const row = {
        id: String(i),
        i,
        title,
        role,
        rating,
        minutes,
        session,
        line: `${groupWord(people, goalie)}, ${low(effort(rating))}`,
      };
      if (
        !fitsTraining(row, f) ||
        !matchesWords(f.query ?? "", [
          title,
          role,
          GROUPS[people],
          pace,
          levels[rating.difficulty],
          effortLabels[rating.intensity],
          basics ? "basics" : "",
          ...drills.flatMap((d) => [
            summaries[d]?.title,
            summaries[d]?.skill,
            summaries[d]?.gear,
          ]),
        ])
      )
        return [];
      return [row];
    })
    .sort((a, b) => compareTraining(a, b, f.sort, f.query));
}
export type SessionRow = ReturnType<typeof sessionRows>[number];

export const skillDrills = (skill: Skill) =>
  stages(skill).flatMap((step) => {
    const x: Activity | null | undefined | false = previewDrill(step.i, step);
    return x ? [{ i: step.i, x, detail: step.detail }] : [];
  });

export function skillRows(f: Selection, goalie: boolean) {
  return skills
    .flatMap((skill) => {
      if (skill.goalie !== goalie) return [];
      const drills = skillDrills(skill);
      if (!drills.length) return [];
      const row = {
        id: skill.id,
        title: skill.title,
        role: skill.goalie ? ("goalie" as const) : ("skater" as const),
        rating: peakRating(drills.map(({ x }) => ratingFor(x))),
        minutes: drills.reduce((sum, { x }) => sum + x.minutes, 0),
        skill,
        drills,
      };
      return fitsTraining(row, { ...f, role: undefined }) &&
        matchesWords(f.query ?? "", [
          skill.title,
          row.role,
          skill.cue,
          ...drills.flatMap(({ x }) => [x.title, x.skill]),
        ])
        ? [row]
        : [];
    })
    .sort((a, b) => compareTraining(a, b, f.sort, f.query));
}
export type SkillRow = ReturnType<typeof skillRows>[number];

/** Nothing fits: the three that come closest, with one wish less at a time,
 * then each word alone, then anything. */
export function nearest<F extends { query?: string }, T>(
  wants: F,
  none: F,
  keys: (keyof F)[],
  find: (f: F) => T[],
  id: (row: T) => string | number,
): T[] {
  const tries = keys
    .filter((key) => wants[key] && wants[key] !== none[key])
    .map((key) => ({ ...wants, [key]: none[key] }) as F);
  const words = wants.query?.trim().split(/\s+/) ?? [];
  if (words[0]) {
    for (const query of words) tries.push({ ...wants, query } as F);
    tries.push({ ...wants, query: "" } as F);
  }
  tries.push(none);
  const out = new Map<string | number, T>();
  for (const next of tries) {
    for (const row of find(next)) {
      if (out.size === 3) break;
      out.set(id(row), row);
    }
  }
  return [...out.values()];
}
