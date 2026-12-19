import type { Film } from "../film-types";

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
export type Scrimmage = ScrimmageReport & {
  myNumber?: number;
  links?: { number: number; personId: string; withheld?: true }[];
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
  person: string | null;
  dates: string[];
};
export function scrimmageVideo(feed: ScrimmageVideo, at = 0) {
  if (
    !/^[\w-]{11}$/.test(feed.id) ||
    !Number.isFinite(feed.start) ||
    !Number.isFinite(at) ||
    at < 0
  )
    return;
  const start = Math.max(0, Math.floor(feed.start + at));
  return `https://www.youtube.com/watch?v=${feed.id}&t=${start}s`;
}
export const scrimmageKey = (date: string) => `scrimmage-${date}`;
