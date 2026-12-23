import { activity } from "../../../src/training/practice";
import { validSetup } from "../../../src/training/summary";
import type { Skate } from "./practice/session";
import { catchUp, type Run } from "./runner-clock";

/** A session in progress: its drills and its clock, never a name. */
export type Kept = {
  /** The id its log is sent under. */
  id: string;
  skate: Skate;
  run: Run;
  offset: number;
  started: number;
};
type Stored = Kept & { place: string };

const key = "sharpen:hone:session";

/** The address it runs at and who runs it, so another team or person in the
 * same tab never meets it. */
const placeOf = (self?: string) =>
  JSON.stringify([location.pathname, location.search, self]);

/** Kept in this tab alone. A phone that slept on the bench loads the page
 * again, and the session has to be there with the time it has by now. */
export function keepSession(kept: Kept, self?: string) {
  try {
    const stored: Stored = { ...kept, place: placeOf(self) };
    sessionStorage.setItem(key, JSON.stringify(stored));
  } catch {
    // In a restricted browser the session lives as long as the page.
  }
}

export function dropSession() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

/** The session as it stands now. However long ago, it is there to be logged. */
export function keptSession(self?: string): Kept | undefined {
  try {
    const value = sessionStorage.getItem(key);
    if (!value) return;
    const { place, ...kept }: Stored = JSON.parse(value);
    if (place !== placeOf(self)) return;
    const { drills, people, goalie } = kept.skate;
    if (drills[kept.run.step] !== undefined)
      if (drills.every((i) => validSetup(i, people, goalie))) {
        const minutes = drills.map((i) => activity(i, people, goalie).minutes);
        return { ...kept, run: catchUp(kept.run, minutes, Date.now()).run };
      }
  } catch {
    // What cannot be read is no session.
  }
  dropSession();
}
