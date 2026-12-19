import { counted } from "../../copy";
import { isSkaterSlot, slotKind, slotTitle } from "../lineup-slots";
import type { DraftInsights } from "./insights";

/** A representative slot labels the group, never a player. Only the editor
 * resolves names from its own, revision-matched roster. */
export type DraftLine = {
  slot: string;
  filled: number;
  locked: number;
  vacancies: string[];
  first?: number;
  rotation?: [start: number, finish: number];
  familiar?: true;
  sharedIce?: true;
  scoring?: number;
  mixed?: true;
  outlet?: true;
  attack?: true;
};

export function draftSummary(draft: DraftInsights) {
  const groups = draft.lines ?? [];
  const count = (kind: "line" | "pair") =>
    groups.filter((line) => slotKind(line.slot) === kind).length;
  const lines = count("line");
  const pairs = count("pair");
  return [
    lines ? counted(lines, "line") : null,
    pairs ? counted(pairs, "pair") : null,
    !lines && !pairs ? counted(draft.skaters, "skater") : null,
    counted(draft.goalies, "goalie"),
    draft.open ? `${draft.open} open` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function vacancies(slots: string[]) {
  const labels = slots.map((slot) => {
    if (slotKind(slot) === "goal")
      return slot === "G1" ? "starting spot" : "backup spot";
    if (slotKind(slot) === "pair") return "defense spot";
    if (isSkaterSlot(slot)) return "spot";
    return slot.endsWith("C") ? "center" : "wing";
  });
  return [...new Set(labels)].map(
    (label) =>
      `${counted(labels.filter((l) => l === label).length, label)} open`,
  );
}

function factsFor(line: DraftLine) {
  const facts = vacancies(line.vacancies);
  if (line.rotation) {
    const [start, finish] = line.rotation;
    facts.push(`${start} to start · ${finish} to finish`);
  }
  if (line.sharedIce)
    facts.push("Two teammates shared ice in multiple sessions");
  else if (line.familiar) facts.push("Teammates previously assigned together");
  if (line.outlet) facts.push("Video shows puck recovery and support");
  if (line.attack) facts.push("Video shows support and finishing");
  if (line.mixed) facts.push("Goals and assists from different skaters");
  else if (line.scoring)
    facts.push(`Scoring history for ${line.scoring} of ${line.filled}`);
  if (line.locked) facts.push(`${line.locked} locked`);
  if (line.first)
    facts.push(
      line.first === 1
        ? "1 in a preferred position"
        : `${line.first} in preferred positions`,
    );
  if (isSkaterSlot(line.slot) && line.filled) facts.push("No fixed positions");
  if (slotKind(line.slot) === "goal" && line.filled && !line.vacancies.length)
    facts.push(
      line.filled > 1
        ? `Starter and ${counted(line.filled - 1, "backup")}`
        : "Starting goalie",
    );
  if (!facts.length)
    facts.push(
      counted(
        line.filled,
        slotKind(line.slot) === "pair" ? "defender" : "forward",
      ),
    );
  return facts;
}

export function draftReasons(draft: DraftInsights) {
  return (draft.lines ?? []).map((line) => ({
    title: slotTitle(line.slot),
    facts: factsFor(line),
  }));
}
