import { counted } from "../../copy";
import { filmClock } from "../film-facts";
import { isSkaterSlot, onIce, slotKind, slotTitle } from "../lineup-slots";
import type { DraftInsights } from "./insights";

/** Send only display labels already visible to the viewing captain. The
 * ranking result itself contains neither names nor person IDs. */
export type DraftRoster = {
  team: string;
  game: string;
  revision: number;
  version: number;
  labels: [slot: string, name: string][];
};

export function draftLabels(
  slots: readonly { slot: string; personId?: string | null }[],
  people: readonly { id: string; name: string; number?: string | null }[],
): DraftRoster["labels"] {
  const available = new Map(people.map((p) => [p.id, p]));
  const labels: DraftRoster["labels"] = [];
  for (const { slot, personId } of slots) {
    if (!onIce(slot) || !personId) continue;
    const person = available.get(personId);
    if (!person?.name) continue;
    const { id, name, number } = person;
    const namesakes = people.filter((p) => p.name === name && p.id !== id);
    if (
      namesakes.length &&
      (!number || namesakes.some((p) => p.number === number))
    )
      continue;
    labels.push([slot, namesakes.length ? `#${number} ${name}` : name]);
  }
  return labels;
}

export function hubNames(
  draft: DraftInsights,
  team?: string,
  next?: string,
  roster?: DraftRoster,
) {
  if (
    !team ||
    !next ||
    !roster ||
    roster.team !== team ||
    roster.game !== next ||
    roster.revision !== draft.revision ||
    roster.version !== draft.evidenceVersion
  )
    return;
  return new Map(roster.labels);
}

type Names = ReadonlyMap<string, string>;

// Only a complete set of roster matches can describe who took part.
export function groupLabel(slots: string[], names?: Names) {
  const players = slots.map((s) => names?.get(s));
  return players.every(Boolean)
    ? players.join(", ")
    : counted(slots.length, "skater");
}

/** A representative slot labels the group, never a player. */
export type DraftLine = {
  slot: string;
  filled: number;
  locked: number;
  vacancies: string[];
  first?: number;
  rotation?: [start: number, finish: number];
  familiar?: true;
  sharedIce?: true;
  connected?: {
    slots: [string, string];
    days: number;
    seconds: number;
    source: string;
    at: number;
  };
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
  if (line.connected)
    facts.push(
      `Two skaters in view together for ${filmClock(line.connected.seconds)} across ${counted(line.connected.days, "date")}`,
    );
  else if (line.sharedIce)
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
