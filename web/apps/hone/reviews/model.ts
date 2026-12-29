import { scoring } from "../../../../src/team/coaching/scrimmage-review";
import {
  type ClipMarker,
  isMetric,
  type Metric,
  teaching,
} from "../../../../src/team/coaching/topics";
import type { HoneData } from "../../../../src/team/coaching/view";
import type { Visit } from "../data";
import { type DateSubject, dateVisit, subjectKey } from "../date/model";
import { personalIce } from "../ice/model";
import { type Dated, datedReplay } from "../one/dates";
import { clipsOf, type Seen } from "../review/clips";
import { resolve } from "../review/model";

export type List = "all" | "games" | "scrimmages" | "ice";

/** A date in the list of film, and the page it opens. */
export type FilmDate = Dated & {
  list: Exclude<List, "all">;
  open: Visit;
  /** Its recording and the first clip of it, each where there is one. */
  replay?: string;
  clip?: ClipMarker;
};

/** One date of the habit: a clip to look at, a clip to keep, how often. */
export type HabitDate = {
  id: string;
  at: number;
  title: string;
  session?: Dated["session"];
  hits: number;
  seen: number;
  clips: (Seen | undefined)[];
};

const SCRIMMAGE = "scrimmage-";

/** A date opens its own page. A scrimmage still has one apart. */
export const openDate = (
  subject: DateSubject,
  game: string,
  more?: Pick<Visit, "detail" | "half" | "role">,
): Visit =>
  game.startsWith(SCRIMMAGE)
    ? { page: "scrimmages", game: game.slice(SCRIMMAGE.length) }
    : dateVisit(subject, game, more);

export const reviewsVisit = (
  subject: DateSubject,
  more: Pick<Visit, "detail" | "half" | "role" | "list"> = {},
): Visit => ({
  page: "reviews",
  filters: { subject: subjectKey(subject) },
  ...more,
});

/** Everything the film says of one subject, over all its dates. */
export function reviewsModel(data: HoneData, subject: DateSubject) {
  const { findings = [] } = resolve(data, subject);
  const me = subject.kind === "personal" ? data.practice.self?.id : undefined;
  const reviews = (data.reviews ?? []).filter(
    (r) => me !== undefined && r.personId === me,
  );
  const film = new Map<string, FilmDate>();
  const ice = new Set(personalIce(data.replays).map((i) => i.sessionId));
  const add = (row: Dated & Pick<FilmDate, "replay" | "clip">) => {
    const { replay, clip, end } = film.get(row.id) ?? {};
    film.set(row.id, {
      replay,
      clip,
      end,
      ...row,
      session: row.id.startsWith(SCRIMMAGE) ? "scrimmage" : row.session,
      list: row.id.startsWith(SCRIMMAGE) ? "scrimmages" : "games",
      open: openDate(subject, row.id),
    });
  };
  for (const listing of data.replays ?? []) {
    const row = datedReplay(listing);
    const { sessionId } = listing;
    if (sessionId)
      film.set(row.id, {
        ...row,
        replay: listing.id,
        list: "ice",
        open: ice.has(sessionId)
          ? { page: "ice", detail: sessionId }
          : { page: "replays", game: listing.id },
      });
    else if (listing.kind === "scrimmage" && !row.id.startsWith(SCRIMMAGE))
      film.set(row.id, {
        ...row,
        replay: listing.id,
        list: "scrimmages",
        open: { page: "replays", game: listing.id },
      });
    else add({ ...row, replay: listing.id, note: "Not reviewed" });
  }
  for (const s of data.scrimmages?.sessions ?? [])
    add({
      id: `${SCRIMMAGE}${s.date}`,
      at: s.startsAt,
      title: s.opponent ?? "",
      session: "scrimmage",
      ...(s.goals.length > 0 && { end: scoring(s).score }),
    });
  for (const r of reviews)
    add({ id: r.gameId, at: r.startsAt, title: r.title });
  for (const { games } of findings)
    for (const { id, at, title, session, clips } of games) {
      const clip = film.get(id)?.clip ?? clips?.at(0);
      add({ id, at, title, session, ...(clip && { clip }) });
    }
  return {
    findings,
    reviews,
    film: [...film.values()].sort((a, b) => b.at - a.at),
  };
}

/** Two columns where a clip is to improve or to repeat, one where it is only
 * looked at. */
export const columnsOf = (habit: Metric) => [
  ...new Set([teaching(habit, false), teaching(habit, true)]),
];

/** The same habit, date by date, the newest first. */
export function habitDates(
  finding: Parameters<typeof clipsOf>[0],
): HabitDate[] {
  const clips = clipsOf(finding);
  const columns = columnsOf(finding.key);
  return finding.games
    .filter((g) => g.seen > 0)
    .toSorted((a, b) => b.at - a.at)
    .map(({ id, at, title, session, hits, seen }) => ({
      id,
      at,
      title,
      session,
      hits,
      seen,
      clips: columns.map((word) =>
        clips.find(
          (c) => c.row.id === id && teaching(finding.key, c.matched) === word,
        ),
      ),
    }));
}

/** Pages this place took over. A date, a skating read, a clip and a page
 * opened from the place itself keep their own. In Rally one player is a page
 * under Players, and another club is not a subject of this place. */
export function inReviews(visit: Visit, staff = false): Visit {
  const { page, game, detail, player, filters = {}, role, half } = visit;
  if (visit.inside || visit.example || visit.film !== undefined || visit.move)
    return visit;
  if (filters.spacing || filters.teamNote || filters.game || game) return visit;
  const position =
    role ?? (detail === "goalie" || detail === "skater" ? detail : undefined);
  const { subject } = filters;
  const asked = filters.topic ?? detail;
  const habit = isMetric(asked) && { detail: asked };
  if (staff && subject?.startsWith("player-") && page in TOOK)
    return {
      page: "players",
      player: subject.slice(7),
      ...habit,
      ...((half || page === "coaching") && { half: "do" }),
    };
  const other = /^(scout|club)-/.test(subject ?? "");
  const open = (more: Partial<Visit> = {}): Visit => ({
    page: "reviews",
    ...(position && { role: position }),
    ...habit,
    ...((staff || subject === "team" || subject === "group") && {
      filters: { subject: "team" },
    }),
    ...more,
  });
  switch (page) {
    case "findings":
      if (staff && other) return visit;
      return subject === "recordings" ? open({ list: "scrimmages" }) : open();
    case "goalies":
      if (detail !== "findings") return visit;
      return staff ? { page: "players" } : open({ role: "goalie" });
    case "coaching":
      return staff && other ? visit : open({ half: "do" });
    case "watch":
      return other ? visit : open();
    case "review":
    case "players":
      if (!staff) return open();
      if (player) return { page: "players", player };
      return page === "players" ? visit : open();
    case "team":
      return open({ filters: { subject: "team" } });
    case "replays":
      return visit.at === undefined ? open({ list: "games" }) : visit;
    case "scrimmages":
      return visit.at === undefined && !detail
        ? open({ list: "scrimmages" })
        : visit;
    default:
      return visit;
  }
}

const TOOK = { reviews: 1, findings: 1, goalies: 1, coaching: 1, watch: 1 };
