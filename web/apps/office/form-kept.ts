import type { ParsedLocation } from "@tanstack/react-router";
import { onNewPerson } from "../../shell/memory";

/** One value as it was saved and as it was typed. */
export type Diff = {
  id: string;
  /** The field it belongs to. */
  field: string;
  label: string;
  was: string;
  now: string;
};
export type Edit = { draft: unknown; base: unknown };
export type Edits = Record<string, Edit>;
type Kept = { key: string; edits: Edits; diffs: Diff[] };

// New grants, a module that went off and a session that ran out take the form
// away. What was typed on this visit outlives it: the form picks it up again,
// or the page says what is lost.
let kept = new WeakMap<ParsedLocation, Kept>();
onNewPerson(() => {
  kept = new WeakMap();
});

export const keptOn = (visit: ParsedLocation, key?: string) => {
  const found = kept.get(visit);
  return found && (key === undefined || found.key === key) ? found : undefined;
};
export const keep = (visit: ParsedLocation, value: Kept) =>
  void kept.set(visit, value);
export const forget = (visit: ParsedLocation) => void kept.delete(visit);
