import {
  type Scrimmage,
  type ScrimmageSkater,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import type { HoneData } from "../../../../src/team/coaching/view";
import type { HubData, Visit } from "../data";
import { type Shift, shiftsOf } from "../date/hour-model";
import type { DateSubject } from "../date/model";
import { playerReads, type SkatingRead } from "../date/skating";

export type OwnShift = Shift & { visit: Visit };

/** One scrimmage with this player's jersey on its film. */
export type OwnFilm = {
  game: string;
  session: Scrimmage;
  skater: ScrimmageSkater;
  shifts: OwnShift[];
  seconds: number;
  moments: SkatingRead[];
};

/** The film of a scrimmage at one second, with the open jersey in it. */
export function atSecond(
  session: Scrimmage | undefined,
  number: number | undefined,
  at: number,
  shift?: number,
): Visit {
  const date = session?.date ?? "";
  return {
    page: "scrimmages",
    game: date,
    detail: String(number ?? ""),
    at,
    ...(number !== undefined && { playerView: true }),
    ...(shift !== undefined && { bookmark: { game: date, at, shift } }),
  };
}

/** The jersey the link of a person has here. Who may not see it got none. */
const jerseyOf = (session: Scrimmage, subject: DateSubject) =>
  subject.kind === "personal"
    ? session.myNumber
    : subject.kind === "player"
      ? session.links?.find((l) => !l.withheld && l.personId === subject.id)
          ?.number
      : undefined;

/** The shifts of one person, each with what plays it. The newest scrimmage is
 * first. */
export function ownShifts(
  data: HoneData,
  subject: DateSubject,
): Omit<OwnFilm, "moments">[] {
  return (data.scrimmages?.sessions ?? [])
    .flatMap((session) => {
      const number = jerseyOf(session, subject);
      const skater = session.skaters.find((s) => s.number === number);
      if (!skater) return [];
      const shifts = shiftsOf(session, skater).map((shift) => ({
        ...shift,
        visit: atSecond(session, skater.number, shift.from, shift.index),
      }));
      if (!shifts.length) return [];
      return {
        game: scrimmageKey(session.date),
        session,
        skater,
        shifts,
        seconds: shifts.reduce((sum, { from, to }) => sum + to - from, 0),
      };
    })
    .sort((a, b) => b.session.startsAt - a.session.startsAt);
}

/** The same with the moments on them, in the order of the film. */
export function ownFilm(
  viewer: { data: HubData; staff: boolean },
  subject: DateSubject,
): OwnFilm[] {
  const { data } = viewer;
  const id = subject.kind === "player" ? subject.id : data.practice.self?.id;
  return ownShifts(data, subject).map((film) => {
    const review = data.reviews?.find(
      (r) =>
        r.gameId === film.game &&
        r.personId === id &&
        r.role === "skater" &&
        r.number === film.skater.number,
    );
    return {
      ...film,
      moments: review
        ? playerReads(viewer, review).sort((a, b) => a.at - b.at)
        : [],
    };
  });
}
