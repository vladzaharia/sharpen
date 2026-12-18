import lessons from "./details.json" with { type: "json" };
import {
  catalogEntry,
  type DrillSummary,
  summaries,
  TrainingError,
} from "./summary";

type Notes = {
  players: string;
  setup: string;
  progression: string;
  why: string;
  fix: string;
  resource: string;
  watch: string;
};
export type Drill = DrillSummary &
  Notes & {
    id: string;
    url: string;
    space: [label: string, instructions: string];
  };

type Demo = { channel: string; topic: string; watch: string };
type Lesson = Notes & {
  space: string[];
  primary: Demo;
  more: (Demo & { id: string; seconds: number | null })[];
};
const details: Record<string, Lesson> = lessons;

export function lessonFor(id: string): Lesson {
  const entry = details[id];
  if (!entry) throw new TrainingError("missing_lesson", id);
  return entry;
}

export const drills: Drill[] = summaries.map((summary, i) => {
  const { id, guide } = catalogEntry(i);
  const {
    space: [label, instructions],
    primary,
    more,
    ...notes
  } = lessonFor(id);
  if (!label || !instructions) throw new TrainingError("missing_lesson", id);
  return { ...summary, id, url: guide, ...notes, space: [label, instructions] };
});

export function drillAt(i: number): Drill {
  const drill = drills[i];
  if (!Number.isInteger(i) || !drill)
    throw new TrainingError("unknown_drill", i);
  return drill;
}
