import { gameDateTime, monthDay } from "../../core/game-clock";
import { DEFAULT_TIMEZONE } from "../../zones";
import { comparableFilm, filmClock } from "../film-facts";
import type { DateRow } from "./reads";
import { scrimmageKey } from "./scrimmage-types";
import type { HoneData, Recap } from "./view";

// A dated assignment can change while a review is open. A roster number
// (or the same number on another recording) is not a personal match.
export function personalSession(
  { data, staff }: { data: HoneData; staff: boolean },
  recap: Recap,
) {
  if (
    staff ||
    recap.role !== "skater" ||
    !recap.personId ||
    recap.personId !== data.practice.self?.id
  )
    return;
  return data.scrimmages?.sessions.find(
    (s) =>
      scrimmageKey(s.date) === recap.gameId &&
      s.startsAt === recap.startsAt &&
      s.myNumber === recap.number &&
      s.skaters.some((p) => p.number === recap.number),
  );
}

export function reviewHistory(data: HoneData, staff: boolean) {
  return staff
    ? data.reviews
    : data.reviews?.filter(
        (r) =>
          r.personId === data.practice.self?.id &&
          (!r.gameId.startsWith("scrimmage-") ||
            personalSession({ data, staff }, r)),
      );
}

// gameDates returns the newest recording first, including doubleheaders.
export function reviewRange(dates: DateRow[]) {
  const first = dates.at(-1),
    last = dates[0];
  if (!first || !last) return;
  const year = (at: number) => gameDateTime(at, DEFAULT_TIMEZONE).year;
  const same = year(first.at) === year(last.at);
  if (
    same &&
    monthDay(first.at, Date.now() / 1000) ===
      monthDay(last.at, Date.now() / 1000)
  )
    return monthDay(first.at, Date.now() / 1000);
  return [first, last]
    .map(({ at }) =>
      same
        ? monthDay(at, Date.now() / 1000)
        : `${monthDay(at, null)}, ${year(at)}`,
    )
    .join(" – ");
}

function totalTime(seconds: number) {
  const remainder = filmClock(seconds % 3600);
  return seconds < 3600
    ? remainder
    : `${Math.floor(seconds / 3600)}:${remainder.padStart(5, "0")}`;
}

// Compare like recordings. Count each dated report once, never the number
// of findings, clips or appearances in the date picker.
export function reviewTotals(reviews: Recap[]) {
  const groups: {
    first: Recap;
    rows: Recap[];
    seconds: number;
    shifts: number;
  }[] = [];
  const ids = new Set<string>();
  for (const r of [...reviews].sort((a, b) => b.startsAt - a.startsAt)) {
    if (ids.has(r.gameId)) continue;
    ids.add(r.gameId);
    const first = r.gameId.startsWith("scrimmage-")
      ? { ...r, kind: "scrimmage" }
      : r;
    let group = groups.find((g) => comparableFilm(g.first, first));
    if (!group) {
      group = { first, rows: [], seconds: 0, shifts: 0 };
      groups.push(group);
    }
    group.rows.push(first);
    group.seconds += r.seconds;
    if (r.role === "skater") group.shifts += r.shifts;
  }
  return groups.map(({ first, rows, seconds, shifts }) => {
    const games = rows.length;
    const goalie = first.role === "goalie";
    const unit =
      first.kind === "scrimmage"
        ? "scrimmage"
        : first.kind === "practice"
          ? "practice"
          : first.kind === "game" || first.kind === "playoff"
            ? "game"
            : "recording";
    const divisor = goalie ? games : shifts;
    return {
      unit,
      games,
      rows,
      goalie,
      ice: totalTime(seconds),
      shifts,
      average: divisor > 1 ? filmClock(seconds / divisor) : undefined,
    };
  });
}
