import type { Plan } from "../../../src/mobile/model";
import { TRIP_NAMES } from "./privacy";
import { planName } from "./trip-list";

type Names = Record<string, [name: string, end: number]>;
const KEPT_FOR = 14 * 86_400_000;

function read(scope: string): Names {
  try {
    const value = JSON.parse(localStorage.getItem(TRIP_NAMES + scope) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

/** A shared computer holds one account's names at a time. */
function forgetOthers(scope: string) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(TRIP_NAMES) && key !== TRIP_NAMES + scope)
        localStorage.removeItem(key);
    }
  } catch {
    // Without storage there are no names to forget.
  }
}

/** Notes what each trip is called. A private appointment is never written. */
export function keepNames(
  scope: string,
  entries: {
    plan: Pick<Plan, "id" | "kind" | "title" | "opponent" | "end">;
  }[],
  now: number,
) {
  forgetOthers(scope);
  const names = read(scope);
  for (const { plan } of entries)
    if (plan.kind !== "busy") names[plan.id] = [planName(plan), plan.end];
  for (const [id, [, end]] of Object.entries(names))
    if (end < now - KEPT_FOR) delete names[id];
  try {
    localStorage.setItem(TRIP_NAMES + scope, JSON.stringify(names));
  } catch {
    // Without storage, a trip that is gone is "that plan".
  }
}

export const keptName = (scope: string, id: string | undefined) =>
  id ? read(scope)[id]?.[0] : undefined;
