import type { Film } from "../film-types";
import { viewerFirst } from "../viewer-first.ts";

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
  myNumber?: number;
  myColor?: number;
  links?: {
    number: number;
    personId: string;
    withheld?: true;
    // A staff-only choice for this recording, independent of the shift link.
    sweater?: { colors: number[]; color?: number };
  }[];
};
export type ScrimmageHistory = {
  sessions: Scrimmage[];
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

export function skaterChoices(session: Scrimmage) {
  return viewerFirst(
    [...session.skaters].sort((a, b) => a.number - b.number),
    (s) => s.number === session.myNumber,
  );
}

export function onIceJerseys(session: Scrimmage, numbers?: number[]) {
  return numbers && viewerFirst(numbers, (n) => n === session.myNumber);
}
