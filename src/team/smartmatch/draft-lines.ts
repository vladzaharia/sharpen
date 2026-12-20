import { slotLine, slotTitle } from "../lineup-slots";
import type { RosterSlot } from "../roster";
import type { DraftHistory } from "./build";
import type { ReplayExample } from "./film";
import type { Ranking } from "./ranking";
import { pairKey } from "./rating";
import type { DraftLine } from "./reasons";

// The first pass can use confirmed shared ice. The swap comparison uses
// only historical pairs, so read the difference for the current line once.
// Segregated goalies, unconfirmed dates and disjoint replies get no bonus.
function sharedIce(ids: string[], history: DraftHistory, role: "F" | "D") {
  const { pairs, historicalPairs } = history;
  if (!pairs || !historicalPairs) return false;
  return ids.some((a, i) =>
    ids.slice(i + 1).some((b) => {
      const key = pairKey(role, a, b);
      return (pairs[key] ?? 0) > (historicalPairs[key] ?? 0);
    }),
  );
}

type Lines = DraftHistory & {
  replayExamples?: ReadonlyMap<string, ReplayExample>;
  chartExamples?: ReadonlyMap<string, ReplayExample>;
};
function sightings(places: RosterSlot[], examples: Lines["replayExamples"]) {
  if (!examples?.size) return;
  let best: DraftLine["connected"];
  for (const [i, a] of places.entries()) {
    if (!a.personId) continue;
    for (const b of places.slice(i + 1)) {
      if (!b.personId) continue;
      const row = examples.get(pairKey("F", a.personId, b.personId));
      if (
        row &&
        (!best ||
          row.days > best.days ||
          (row.days === best.days && row.seconds > best.seconds))
      )
        best = { slots: [a.slot, b.slot], ...row };
    }
  }
  return best;
}

/** Match by actual group and number, never by index. An empty line still
 * has vacancies and locks but no scored facts. */
export function draftLines(
  slots: RosterSlot[],
  current: Ranking["current"],
  history: Lines,
): DraftLine[] {
  const disabled = history.projection?.disabled ?? [];
  const units = current.flatMap((choice) => choice.units);
  const groups = new Set(slots.map((s) => slotTitle(s.slot)));
  const lines: DraftLine[] = [];
  for (const title of groups) {
    const places = slots.filter((s) => slotTitle(s.slot) === title);
    const first = places[0];
    if (!first) continue;
    const ids = places.flatMap((s) => s.personId ?? []);
    const line: DraftLine = {
      slot: first.slot,
      filled: ids.length,
      locked: places.filter((s) => s.locked).length,
      vacancies: places.filter((s) => !s.personId).map((s) => s.slot),
    };
    lines.push(line);
    if (!ids.length || first.position === "G") continue;
    const group =
      first.position === "W" || first.position === "C" ? "F" : first.position;
    const unit = units.find(
      (u) => u.line === slotLine(first.slot) && u.group === group,
    );
    if (!unit) continue;
    const preferred = places.filter(
      (s) => s.personId && s.rankUsed === 1,
    ).length;
    if (group !== "X" && preferred) line.first = preferred;
    if (
      !disabled.includes("equalTime") &&
      (unit.starts !== unit.size || unit.ends !== unit.size)
    )
      line.rotation = [unit.starts, unit.ends];
    if (!disabled.includes("chemistry")) {
      const pair =
        !disabled.includes("video") &&
        (sightings(places, history.replayExamples) ??
          sightings(places, history.chartExamples));
      if (pair) line.connected = pair;
      else if (sharedIce(ids, history, group === "D" ? "D" : "F"))
        line.sharedIce = true;
      else if (unit.shared > 0) line.familiar = true;
    }
    if (!disabled.includes("production") && unit.observed)
      line.scoring = unit.observed;
    if (!disabled.includes("skillCover") && unit.mix > 0) line.mixed = true;
    if (!disabled.includes("video")) {
      if (unit.outlet) line.outlet = true;
      if (unit.attack) line.attack = true;
    }
  }
  return lines;
}
