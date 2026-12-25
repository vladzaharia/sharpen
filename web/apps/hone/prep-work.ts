import { isRisk, type Metric, topics } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import type { Read } from "./prep-words";
import type { Surface } from "./review/model";
import { drillFor } from "./training-choice";

/** "Work on it Tuesday": the day of the practice that is next, if one is. */
export function workWords({ next, timeZone }: HoneData) {
  if (next?.kind !== "practice") return "Work on it";
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: timeZone ?? "America/Los_Angeles",
  }).format(next.startsAt * 1000);
  return `Work on it ${day}`;
}

/** A cue of ours that did not come off every time. A risk is one that happened. */
const missed = ({ finding: { key, hits, seen }, subject }: Read) =>
  subject.kind !== "scout" && (isRisk(key) ? hits > 0 : hits < seen);

/** The cue a played game gives to practise: the chosen one if it was missed,
 * or the first that was while none is chosen. */
export function toWorkOn(items: readonly Read[], selected?: Metric | null) {
  const chosen = items.find((item) => item.finding.key === selected);
  return chosen ? (missed(chosen) ? chosen : undefined) : items.find(missed);
}

/** Adds the habit's drill to the plan. Someone in goal who meets the other
 * club's habit takes the goaltender's answer to it. */
export function workOn({ data, work }: Surface, read: Read) {
  const { key } = read.finding;
  const counter =
    data.practice.position === "goalie" && topics[key].kind === "scout";
  const drill = drillFor(key, counter);
  if (!work || !drill) return;
  return {
    words: workWords(data),
    disabled: work.disabled,
    press: () => work.add({ i: drill.i, x: drill.x }),
  };
}
