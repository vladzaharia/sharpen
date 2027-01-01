import { evenings, reportHalf } from "../../../../src/team/coaching/evening";
import { directGames } from "../../../../src/team/coaching/reads";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import { keyOf } from "../../../../src/team/coaching/report-key";
import {
  type Scrimmage,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import {
  type Finding,
  isMetric,
  type Metric,
} from "../../../../src/team/coaching/topics";
import type { HoneData, Recap } from "../../../../src/team/coaching/view";
import { clubZone } from "../club-zone";
import type { Visit } from "../data";
import { personalIce } from "../ice/model";
import { type Dated, datedReplay } from "../one/dates";
import { clipsOf, type Seen } from "../review/clips";
import {
  forGame,
  type PersonalGame,
  person,
  personalGame,
  resolve,
} from "../review/model";
import { scoring } from "../scrimmages/score";

/** Whose date it is. */
export type DateSubject =
  { kind: "personal" } | { kind: "team" } | { kind: "player"; id: string };

export type DateClip = Seen & { habit: Metric };

/** What there is of a date. Each stands without the others.
 * `clips`: there is film to watch. `expired`: it was counted, and the film has
 * gone. `counted`: the numbers came first. `film`: nobody looked at it yet. */
export type Standing = "clips" | "expired" | "counted" | "film" | "none";

export type DateModel = {
  subject: DateSubject;
  title: string;
  game: string;
  /** The date itself. Nothing where no list has it. */
  date?: Dated;
  /** Every date of this subject, the newest first. A recording that is no
   * date says where it opens. */
  dates: (Dated & { open?: Visit })[];
  findings: Finding[];
  clips: DateClip[];
  review?: Recap;
  replay?: NonNullable<HoneData["replays"]>[number];
  /** What the film of a scrimmage holds of everybody on it. */
  session?: Scrimmage;
  standing: Standing;
  /** Nobody said yet which of the two sides on the film is ours. */
  sides: boolean;
};

/** Where a recording that is no date opens: open ice on its session or its
 * replay, a scrimmage without a date of its own on its replay. */
export function recordingVisit(
  listing: NonNullable<HoneData["replays"]>[number],
  ice: ReadonlySet<string>,
  id: string,
): Visit | undefined {
  const { sessionId } = listing;
  if (sessionId && ice.has(sessionId))
    return { page: "ice", detail: sessionId };
  if (sessionId || (listing.kind === "scrimmage" && !isScrimmage(id)))
    return { page: "replays", game: listing.id };
}

/** The address of a scrimmage starts with this. */
export const isScrimmage = (game: string) => game.startsWith("scrimmage-");

/** Who the address names, among those this reader may see. A player goes by an
 * opaque key: a name is never in an address. */
export function subjectOf(
  data: HoneData,
  staff: boolean,
  asked?: string,
): DateSubject {
  if (asked === "team" || asked === "group") return { kind: "team" };
  if (staff && asked?.startsWith("player-")) {
    const key = asked.slice(7);
    const known = [
      ...(data.evidence?.players ?? []).map((p) => p.id),
      ...(data.reviews ?? []).map((r) => r.personId),
    ].find((id) => id === key || keyOf(id) === key);
    if (known) return { kind: "player", id: known };
  }
  return staff || !data.practice.self ? { kind: "team" } : { kind: "personal" };
}

export const subjectKey = (subject: DateSubject) =>
  subject.kind === "player" ? `player-${keyOf(subject.id)}` : subject.kind;

const personOf = (data: HoneData, subject: DateSubject) =>
  subject.kind === "player"
    ? subject.id
    : subject.kind === "personal"
      ? data.practice.self?.id
      : undefined;

/** Everything one date says of one subject, from what the page has read. */
export function dateModel(
  data: HoneData,
  subject: DateSubject,
  asked: string,
): DateModel {
  const evening = evenings(data, clubZone());
  const game = evening.id(asked);
  const { title, findings: all = [] } = resolve(data, subject);
  const id = personOf(data, subject);
  const reviews = (data.reviews ?? []).filter(
    (r) => id !== undefined && r.personId === id,
  );
  const rows = new Map<string, DateModel["dates"][number]>();
  const ice = new Set(personalIce(data.replays).map((i) => i.sessionId));
  // The film has the least to say of a date, so what was seen in it wins.
  for (const listing of data.replays ?? []) {
    const row = datedReplay(listing);
    const open = evening.session(row.id)
      ? undefined
      : recordingVisit(listing, ice, row.id);
    const id = evening.id(row.id);
    rows.set(id, {
      ...row,
      id,
      ...(open ? { open } : { note: "Not reviewed" }),
    });
  }
  for (const r of reviews) {
    const id = evening.id(r.gameId);
    rows.set(id, {
      id,
      at: r.startsAt,
      title: r.title,
      ...((isScrimmage(id) || evening.session(id)) && {
        session: "scrimmage" as const,
      }),
    });
  }
  for (const { games } of all)
    for (const { id, at, title, session } of games)
      rows.set(evening.id(id), { id: evening.id(id), at, title, session });
  for (const one of data.scrimmages?.sessions ?? []) {
    const id = evening.id(scrimmageKey(one.date));
    rows.set(id, {
      id,
      at: one.startsAt,
      title: one.opponent,
      session: "scrimmage",
      end: one.goals.length ? scoring(one).score : undefined,
    });
  }

  const findings = forGame(all, game);
  const clips = findings
    .flatMap((f) => clipsOf(f).map((clip) => ({ ...clip, habit: f.key })))
    .toSorted((a, b) => +a.matched - +b.matched);
  const session = evening.session(game);
  // What still goes by the archive's address stands behind the game's own.
  const archive = session && scrimmageKey(session.date);
  const review =
    reviews.find((r) => r.gameId === game) ??
    reviews.find((r) => r.gameId === archive);
  const replay =
    data.replays?.find((r) => r.game === game) ??
    data.replays?.find((r) => r.game === archive);
  const standing: Standing = clips.length
    ? "clips"
    : findings.length
      ? "expired"
      : review
        ? "counted"
        : replay
          ? "film"
          : "none";
  return {
    subject,
    title: title ?? "",
    game,
    date: rows.get(game),
    dates: [...rows.values()].sort((a, b) => b.at - a.at),
    findings,
    clips,
    review,
    replay,
    session,
    standing,
    sides:
      standing === "film" &&
      !!replay &&
      // The server takes the answer for a scrimmage's film alone.
      replay.id.startsWith("scrimmage-") &&
      !!data.filmSides &&
      !data.filmSides[replay.id],
  };
}

/** The habit on top: the one that was asked for, or the first with a clip. */
export function habitOf(
  { clips, findings }: Pick<DateModel, "clips" | "findings">,
  asked?: string,
): Metric | undefined {
  if (isMetric(asked) && findings.some((f) => f.key === asked)) return asked;
  return clips[0]?.habit ?? findings[0]?.key;
}

/** The clip on a page. One clip can count for two habits, so the habit it was
 * chosen under tells the two rows apart. */
export function shownClip(
  clips: DateClip[],
  picked: { id?: string; habit?: string },
  habit = picked.habit,
): DateClip | undefined {
  return (
    clips.find((c) => c.id === picked.id && c.habit === picked.habit) ??
    clips.find((c) => c.id === picked.id) ??
    clips.find((c) => c.habit === habit)
  );
}

/** The jersey a scrimmage opens on. An address can name another, or "all". */
export function jerseyOf(
  {
    session,
    subject,
    review,
  }: Pick<DateModel, "session" | "subject" | "review">,
  asked?: string,
) {
  const own =
    subject.kind === "personal"
      ? session?.myNumber
      : subject.kind === "player"
        ? (session?.links?.find((l) => !l.withheld && l.personId === subject.id)
            ?.number ?? review?.number)
        : undefined;
  const number =
    asked === "all"
      ? undefined
      : asked && /^\d{1,3}$/.test(asked)
        ? Number(asked)
        : own;
  return {
    own: own ?? undefined,
    number: session?.skaters.some((s) => s.number === number)
      ? (number ?? undefined)
      : undefined,
  };
}

/** What "Report a wrong jersey" is about. A scrimmage says which jersey it is.
 * One that is also a game of ours reports the jersey its plays were graded by,
 * and the archive's where none was. */
export function reportOf(
  data: HoneData,
  { game, session }: Pick<DateModel, "game" | "session">,
): PersonalGame | undefined {
  const archive = session && scrimmageKey(session.date);
  const graded = archive !== game ? personalGame(data, game) : undefined;
  if (graded || !session || !archive) return graded;
  const id = reportHalf(game, session, false);
  const version = data.reviewVersions?.[id];
  return session.myNumber !== undefined && version
    ? {
        id,
        version,
        at: session.startsAt,
        title: printLabel(printKey(session.myNumber, session.myColor)),
      }
    : personalGame(data, id);
}

/** The players somebody can read on this date, in the order of the roster. */
export function playersOn(data: HoneData, game: string) {
  const ids = new Set<string>();
  for (const { id, findings } of data.evidence?.players ?? [])
    if (forGame(findings, game).length) ids.add(id);
  const evening = evenings(data, clubZone());
  for (const r of data.reviews ?? [])
    if (evening.id(r.gameId) === game) ids.add(r.personId);
  return [...ids]
    .flatMap((id) => {
      const who = person(data, id);
      return who
        ? [{ id, key: keyOf(id), name: who.name, number: who.number }]
        : [];
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The lengths of the shifts, drawn against the longest. */
export function shiftBars(seconds: readonly number[] = []) {
  const longest = Math.max(0, ...seconds);
  const at = seconds.indexOf(longest);
  return seconds.map((length, n) => ({
    n: n + 1,
    seconds: length,
    share: longest ? length / longest : 0,
    longest: n === at,
  }));
}

/** The address of one date, with what stands in the page's own words. */
export const dateVisit = (
  subject: DateSubject | "personal" | "team",
  game: string,
  more: Pick<Visit, "detail" | "half" | "role"> = {},
): Visit => ({
  page: "date",
  game,
  filters: {
    subject: typeof subject === "string" ? subject : subjectKey(subject),
  },
  ...more,
});

/** The film of one subject that no date of theirs holds, of the chosen game
 * where one was chosen. */
export const watchVisit = (subject: string, game?: string): Visit => ({
  page: "watch",
  filters: { subject, game },
});

/** A reported jersey is one subject's, on one date. */
export const reportKey = (subject: DateSubject, game: string) =>
  `${subjectKey(subject)} ${game}`;

/** What those who run the team keep with a date of theirs: the opponent whose
 * lines they met that day, and their own notes. */
export function benchOf(
  data: Pick<HoneData, "evidence" | "notes">,
  staff: boolean,
  subject: DateSubject,
  game: string,
) {
  if (!staff || subject.kind !== "team") return { notes: [] };
  return {
    met: data.evidence?.matchups.find((m) =>
      directGames(m).some((g) => g.id === game),
    ),
    notes: (data.notes ?? []).filter((n) => n.game === game && n.note),
  };
}
