import { recordingDates } from "../../../src/team/coaching/practice-reads";
import { dayLabel, stamp } from "../../team/format";

/** The club's time zone, for every date these pages show. One club is open at
 * a time, and its workspace says which before anything below it is drawn. */
let zone: string | undefined;

export function setClubZone(next: string | undefined) {
  zone = next;
}

export const clubDay = (at: number) => dayLabel(at, zone);

export const clubStamp = (at: number) => stamp(at, zone);

export const clubDates = (starts: number[]) => recordingDates(starts, zone);
