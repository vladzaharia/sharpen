import {
  type Scrimmage,
  type ScrimmageSkater,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import type { HoneData, Recap } from "../../../../src/team/coaching/view";
import { plural } from "../../../team/format";
import type { HubData, Visit } from "../data";
import { type Shift, shiftsOf } from "../date/hour-model";
import type { DateSubject } from "../date/model";
import { playerReads, type SkatingRead, teamReads } from "../date/skating";
import { playerReplay } from "../review/model";
import type { FilmDate } from "../reviews/model";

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

/** What "Watch replay" opens for a date: its recording, or the film of its
 * scrimmage with the open jersey in it. */
export function dateReplay(
  { data, staff }: { data: HoneData; staff: boolean },
  game: string,
  { review, number }: { review?: Recap; number?: number } = {},
): Visit | undefined {
  const session = data.scrimmages?.sessions.find(
    (s) => scrimmageKey(s.date) === game,
  );
  const replay = data.replays?.find((r) => r.game === game);
  return (
    playerReplay(data, staff, game, review) ??
    (session && atSecond(session, number, 0)) ??
    (replay && { page: "replays", game: replay.id, at: 0 })
  );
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

/** What a team has on film where no play of it was graded: how much, the newest
 * recording, and what each scrimmage shows of where the team stood. */
export function teamFilm(
  viewer: { data: HubData; staff: boolean },
  film: FilmDate[],
) {
  const all = (list: FilmDate["list"]) => film.every((d) => d.list === list);
  const noun = all("scrimmages")
    ? "scrimmage"
    : // A practice stands among the games and is none.
      all("games") && !film.some((d) => d.session)
      ? "game"
      : "date";
  let watch: Visit | undefined;
  for (const { id, open } of film) {
    // Open ice is the reader's own, never the team's.
    if (open.page === "ice") continue;
    watch = open.page === "replays" ? open : dateReplay(viewer, id);
    if (watch) break;
  }
  return {
    words: plural(film.length, noun),
    watch,
    moments: (viewer.data.scrimmages?.sessions ?? [])
      .toSorted((a, b) => b.startsAt - a.startsAt)
      .flatMap((session) => {
        const moments = teamReads(session);
        return moments.length
          ? { game: scrimmageKey(session.date), session, shifts: [], moments }
          : [];
      }),
  };
}
