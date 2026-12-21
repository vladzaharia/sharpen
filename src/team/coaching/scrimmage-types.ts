import type { Film } from "../film-types";
import { viewerFirst } from "../viewer-first.ts";
import type { ShiftObservation, TeamObservation } from "./observations";
import { printKey, printLabel } from "./replay-print.ts";
import type { SkatingRead } from "./study-skating";

export type ScrimmageVideo = { id: string; start: number };
export type ScrimmageSkater = Film & {
  role: "skater";
  shiftStarts: number[];
  shiftSeconds: number[];
};

// All event times are seconds from the opening faceoff. Each feed has its
// own offset into the source recording. Camera offsets and the source’s playback lead-in can be fractional.
export type ScrimmageReport = {
  date: string;
  startsAt: number;
  endsAt: number;
  rink: string;
  opponent: string;
  offensive: number;
  goals: {
    at: number;
    forTeam: boolean;
    watchAt?: number;
    onIce?: number[];
    unmatched?: number;
  }[];
  video: { follow: ScrimmageVideo; rink: ScrimmageVideo };
  skaters: ScrimmageSkater[];
};
export type Scrimmage = Omit<ScrimmageReport, "video"> & {
  /** The facility verified alongside this report's sheet at import. */
  venue?: string;
  routes?: SkatingRead[];
  observations?: TeamObservation[];
  positions?: ShiftObservation[];
  /** Chapters in the complete replay, including those outside the recent picker. */
  study?: { plays: number; highlights: number };
  myNumber?: number;
  myColor?: number;
  links?: {
    number: number;
    personId: string;
    automatic?: true;
    withheld?: true;
    // A staff-only choice for this recording, independent of the shift link.
    sweater?: { colors: number[]; color?: number };
  }[];
};
export type ScrimmageHistory = {
  sessions: Scrimmage[];
  reviewRoster?: true;
  roster?: { id: string; name: string; number: string }[];
  version?: string;
};
export type ScrimmageChange = {
  action: "scrimmage-link";
  version: string;
  number: number;
} & (
  | {
      person: string | null;
      dates: string[];
      sweater?: never;
      confirmed?: never;
    }
  | { person: string; dates: [string]; sweater: number | null; confirmed: true }
);
export const scrimmageKey = (date: string) => `scrimmage-${date}`;

// A shift is context for a team play. It never attributes the play.
export function reportedShift(s: Scrimmage, number: number, at: number) {
  const skater = s.skaters.find((p) => p.number === number);
  if (!skater) return;
  const windows = skater.shiftStarts.flatMap((start, i) => {
    const duration = skater.shiftSeconds[i];
    return duration && start <= at && at < start + duration ? [i + 1] : [];
  });
  return windows.length === 1 ? windows[0] : undefined;
}

export function sessionJersey(session: Scrimmage, number: number) {
  return printLabel(
    printKey(number, session.myNumber === number ? session.myColor : undefined),
  );
}

export function skaterChoices(session: Scrimmage) {
  return viewerFirst(
    [...session.skaters].sort((a, b) => a.number - b.number),
    (s) => s.number === session.myNumber,
  );
}

export function onIceJerseys(session: Scrimmage, numbers?: number[]) {
  return numbers && viewerFirst(numbers, (n) => n === session.myNumber);
}
