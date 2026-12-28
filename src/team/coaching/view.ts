import { nameOf, namesOf } from "../../people/facts";
import { sha256Hex } from "../../sha256";
import { seated } from "../availability";
import { playerFilm } from "../film";
import { filmDrill, filmPlan, isGoaliePlan } from "../film-plan";
import type { Plan, Review } from "../film-types";
import type { GameRow } from "../games";
import { gameDaySlotOrder, slotKind, slotLine } from "../lineup-slots";
import { readRoster, slotWords } from "../roster";
import { type DraftInsights, draftInsights } from "../smartmatch/insights";
import { lineupSettings } from "../smartmatch/method";
import { type DraftRoster, draftLabels } from "../smartmatch/reasons";
import { type GameLine, gameLines } from "../stats";
import { fixtureHome, opponentMark, teamMarks } from "../team-marks";
import { type ClipCue, clipSends } from "./clip-sends";
import { type Evidence, reviewEvidence } from "./evidence";
import { type FilmSide, filmSides } from "./film-sides";
import { iceReviewSql } from "./ice-sql";
import { linkedFixture, resolvedOpponent } from "./identity";
import { learningState, practiceOrder } from "./learning";
import type { Learning, StudyKits } from "./learning-types";
import { practiceState } from "./practice";
import type { PracticeActor, PracticeState } from "./practice-api";
import { trainingPosition } from "./practice-reads";
import type { RateData } from "./rating-types";
import { type Kept, ratedReport, viewRatings } from "./ratings";
import {
  forGame,
  gameDates,
  goalieCounters,
  lastly,
  roleOf,
  sharedCounters,
  staffReads,
} from "./reads";
import type { ReplayListing } from "./replay-format";
import { type GoingSessions, gameReplays } from "./replays";
import type { ScrimmageHistory } from "./scrimmage-types";
import { scrimmageHistory } from "./scrimmages";
import { kitChoices } from "./study-library";
import { type TeamNumber, teamNumbers } from "./team-numbers";
import { type Finding, isRisk, topics } from "./topics";

type Sql = Pick<SqlStorage, "exec">;
export type HoneGame = {
  id: string;
  title: string;
  rink?: string;
  opponent: string;
  /** The other club's color. Without one the page keeps its own paint. */
  color?: string;
  /** Whether we are the home team, which changes last. */
  home?: boolean;
  /** The final score, ours first. */
  score?: [number, number];
  startsAt: number;
  endsAt: number;
  kind: string;
  spot: string | null;
  role?: "skater" | "goalie" | null;
  unit: { name: string; number: string; position: string; self: boolean }[];
  official: GameLine | null;
};
export type Recap = Review & {
  title: string;
  name: string;
  plan: Plan;
  drill: number;
  official: GameLine | null;
};
export type HoneData = {
  /** Clips sent to this viewer. */
  cues?: ClipCue[];
  /** For a Captain or Alternate: "player.clip" for every clip already sent. */
  sent?: string[];
  eventAction?: { game: string; section: "video" | "camera" };
  learning?: Learning;
  studyKits?: StudyKits[];
  team: string;
  name: string;
  now: number;
  /** The team's. Every date a person reads is in it. */
  timeZone?: string;
  hone: boolean;
  plus: boolean;
  practice: PracticeState;
  next: HoneGame | null;
  last: HoneGame | null;
  draft?: DraftInsights | null;
  draftRoster?: DraftRoster;
  evidence?: Evidence;
  scrimmages?: ScrimmageHistory;
  /** The end the viewer said is theirs, by film. */
  filmSides?: Record<string, FilmSide>;
  replays?: ReplayListing[];
  reviews?: Recap[];
  reviewVersions?: Record<string, string>;
  /** The viewer's own thumbs. Absent: they rate nothing. */
  rate?: RateData;
  notes?: { game: string; title: string; at: number; note: string }[];
  corrections?: {
    id: string;
    job: string;
    player: string;
    number: number;
    color?: number;
    at: number;
  }[];
};
export type CoachingActor = Omit<PracticeActor, "priorities"> & {
  guildId: string;
  admin: boolean;
  review: boolean;
};

export function nextGame(sql: Sql, team: string, now: number) {
  return (
    sql
      .exec<GameRow>(
        `SELECT * FROM games WHERE team_id=? AND archived_at IS NULL AND status='scheduled'
    AND ends_at>? ORDER BY starts_at,id LIMIT 1`,
        team,
        now,
      )
      .toArray()[0] ?? null
  );
}

export function opponentFor(sql: Sql, team: string, now: number) {
  const next = nextGame(sql, team, now);
  return next && (next.kind === "game" || next.kind === "playoff")
    ? resolvedOpponent(sql, next) || undefined
    : undefined;
}

export const gameTitle = (g: { kind: string; opponent: string }) =>
  g.opponent.trim() ||
  (g.kind === "practice"
    ? "Practice"
    : g.kind === "scrimmage"
      ? "Scrimmage"
      : "Game");

/** A seat's name as it reads after the line or pair. */
const seatAfter = (slot: string) => {
  const name = seat(slot);
  return name.charAt(0).toLowerCase() + name.slice(1);
};
function seat(slot: string) {
  if (/^L\d+W[12]$/.test(slot))
    return slot.endsWith("1") ? "Left wing" : "Right wing";
  if (/^L\d+C$/.test(slot)) return "Center";
  if (/^P\d+[LR]$/.test(slot)) return slot.endsWith("L") ? "Left D" : "Right D";
  return slotWords(slot);
}
function gameView(
  sql: Sql,
  game: GameRow | null,
  a: CoachingActor,
  numberFor: TeamNumber,
): HoneGame | null {
  if (!game) return null;
  const id = game.id;
  const home = fixtureHome(game);
  const color = opponentMark(
    game,
    teamMarks(sql, [game.opponent_team_id]),
  ).opponentColor;
  const roster = readRoster(sql, id);
  const available = game.status === "scheduled" ? seated(sql, id) : null;
  const published =
    roster?.state === "published"
      ? (roster.publishedSlots ?? []).filter(
          (p) => !available || available.has(p.personId),
        )
      : [];
  const mine = published.find((p) => p.personId === a.personId);
  const slot =
    mine && !(game.kind === "scrimmage" && slotKind(mine.slot) === "goal")
      ? mine.slot
      : undefined;
  const role = slot
    ? slotKind(slot) === "goal"
      ? "goalie"
      : slotKind(slot) === "line" || slotKind(slot) === "pair"
        ? "skater"
        : null
    : undefined;
  const mates =
    slot && role
      ? published
          .filter(
            (p) =>
              slotKind(p.slot) === slotKind(slot) &&
              slotLine(p.slot) === slotLine(slot),
          )
          .sort((x, y) => gameDaySlotOrder(x.slot, y.slot))
      : [];
  const unit = mates.length
    ? sql
        .exec<{ id: string; number: string; slot: string }>(
          `SELECT p.id,p.number,json_extract(m.value,'$.slot') slot
           FROM json_each(?) m JOIN people p ON p.id=json_extract(m.value,'$.personId')
           WHERE p.merged_into IS NULL ORDER BY m.key`,
          JSON.stringify(mates),
        )
        .toArray()
        .map((p) => ({
          name: nameOf(sql, p.id),
          number: numberFor(p.id, p.number),
          position: seat(p.slot),
          self: p.id === a.personId,
        }))
    : [];
  const official = a.personId
    ? (gameLines(sql, a.personId, [id]).get(id) ?? null)
    : null;
  const spot = slot
    ? /^L\d+(?:C|W[12])$/.test(slot)
      ? `Line ${slotLine(slot)}, ${seatAfter(slot)}`
      : /^P\d+[LR]$/.test(slot)
        ? `Pair ${slotLine(slot)}, ${seatAfter(slot)}`
        : slotWords(slot)
    : null;
  return {
    id,
    title: gameTitle(game),
    ...(game.rink?.trim() && { rink: game.rink }),
    kind: game.kind,
    opponent:
      game.kind === "game" || game.kind === "playoff"
        ? resolvedOpponent(sql, game)
        : "",
    ...(color && { color }),
    ...(home !== null && { home }),
    ...(game.goals_for !== null &&
      game.goals_against !== null && {
        score: [game.goals_for, game.goals_against] as [number, number],
      }),
    startsAt: game.starts_at,
    endsAt: game.ends_at,
    spot,
    role,
    unit,
    official,
  };
}

function sessionHistory(sql: Sql, a: CoachingActor, report: Evidence): Recap[] {
  const people = a.staff
    ? sql
        .exec<{ person_id: string }>(
          `SELECT person_id FROM (
      SELECT f.person_id,g.starts_at FROM game_film f JOIN games g ON f.game_id=g.id
      JOIN people p ON p.id=f.person_id AND p.merged_into IS NULL WHERE g.team_id=?1 AND g.archived_at IS NULL AND g.starts_at<=?2
      UNION ALL SELECT person_id,starts_at FROM confirmed_scrimmage_film WHERE team_id=?1 AND ends_at<=?2
    ) GROUP BY person_id ORDER BY max(starts_at) DESC,person_id LIMIT 50`,
          a.teamId,
          a.now,
        )
        .toArray()
        .map((r) => r.person_id)
    : a.personId
      ? [a.personId]
      : [];
  return people
    .flatMap((id) => {
      const list = playerFilm(sql, a.teamId, id, a.now);
      if (!list.length) return [];
      const games = sql
        .exec<{ id: string; opponent: string; kind: string }>(
          "SELECT id,opponent,kind FROM games WHERE id IN (SELECT value FROM json_each(?))",
          JSON.stringify(list.map((r) => r.gameId)),
        )
        .toArray();
      const name = nameOf(sql, id);
      const lines = gameLines(
        sql,
        id,
        list.map((r) => r.gameId),
      );
      // Include every linked archive date in the player's current history.
      // Use the unfiltered index for the plan as of each recording.
      const shown = { skater: 0, goalie: 0 };
      return list.flatMap((r, i) => {
        if (
          a.staff &&
          ++shown[r.role] > 3 &&
          !r.gameId.startsWith("scrimmage-")
        )
          return [];
        const game = games.find((g) => g.id === r.gameId);
        const known = a.staff
          ? report.players.find((p) => p.id === id)?.findings
          : report.personal;
        const focus = forGame(known ?? [], r.gameId).find(
          (f) => roleOf(f) === "goalie" && f.hits < f.seen,
        )?.key;
        const plan = filmPlan(
          list.slice(i),
          isGoaliePlan(focus) ? focus : undefined,
        );
        const line = lines.get(r.gameId);
        return {
          ...r,
          url: "",
          name,
          title: game
            ? gameTitle(game)
            : r.kind === "scrimmage"
              ? "Scrimmage"
              : "Game",
          plan,
          drill: filmDrill(plan),
          official: line && line.goalie === (r.role === "goalie") ? line : null,
        };
      });
    })
    .sort((x, y) => y.startsAt - x.startsAt || x.name.localeCompare(y.name));
}

export function recommendation(findings: Finding[]) {
  return findings
    .filter(
      (f) => f.seen >= 2 && (isRisk(f.key) ? f.hits > 0 : f.hits < f.seen),
    )
    .map((f) => topics[f.key].drill);
}

export function honeView(
  sql: Sql,
  a: CoachingActor,
  going?: GoingSessions,
  kept?: Kept,
): HoneData {
  const { options, honePlusEnabled: plus } = lineupSettings(sql, a.teamId);
  const { name } = sql
    .exec<{ name: string }>(
      "SELECT name FROM teams WHERE id=? AND archived_at IS NULL",
      a.teamId,
    )
    .one();
  const upcoming = nextGame(sql, a.teamId, a.now);
  const previous =
    sql
      .exec<GameRow>(
        `SELECT * FROM games WHERE team_id=? AND archived_at IS NULL AND
    status IN ('scheduled','final') AND ends_at<=? ORDER BY starts_at DESC,id LIMIT 1`,
        a.teamId,
        a.now,
      )
      .toArray()[0] ?? null;
  const numberFor = teamNumbers(sql, a.teamId);
  const next = gameView(sql, upcoming, a, numberFor),
    last = gameView(sql, previous, a, numberFor);
  const review = plus
    ? reviewEvidence(sql, a.teamId, a.now, a.personId, a.staff, next?.opponent)
    : undefined;
  // Versions and lineups go by the film as it was read, everything shown by the reader's own ratings too.
  const asRead = review?.report;
  const rated = asRead && ratedReport(sql, a, { plus }, asRead, kept);
  const report = rated?.report;
  const later = rated?.rate?.last.topics;
  const reviews = report ? sessionHistory(sql, a, report) : undefined;
  const practice = practiceState(sql, { ...a, priorities: [] }, numberFor);
  const data: HoneData = {
    team: a.teamId,
    name,
    now: a.now,
    hone: options.honeEnabled,
    plus,
    practice,
    next,
    last,
    ...(rated?.rate && { rate: rated.rate }),
  };
  const eligible =
    !a.staff && report
      ? trainingPosition({ ...data, evidence: report, reviews }, false)
      : undefined;
  // Keep a dated skater recommendation available to a registered goalie
  // until a specific view is chosen. A profile is not a historical assignment.
  const reviewed = reviews?.filter(
    (r) => !practice.position || r.role === practice.position,
  );
  const personal =
    report?.personal.filter((f) => !eligible || roleOf(f) === eligible) ?? [];
  const scout = report?.scouts.find((s) => s.id === next?.opponent);
  const isLater = (f: Finding) => !!later?.includes(f.key);
  const reads = a.staff && report ? staffReads(report) : personal;
  const priorities = report
    ? [
        ...new Set([
          ...recommendation(reads.filter((f) => !isLater(f))),
          ...(a.staff ? [] : (reviewed ?? []))
            .filter(
              (r) =>
                practice.position ||
                next?.kind !== "scrimmage" ||
                r.role === "skater",
            )
            .slice(0, a.staff ? 4 : 1)
            .map((r) => r.drill),
          ...[...sharedCounters(scout)]
            .sort(lastly(later))
            .flatMap((f) => {
              const response = goalieCounters[f.key];
              return eligible === "goalie"
                ? response
                  ? [response.drill]
                  : []
                : [topics[f.key].drill];
            })
            .slice(0, 2),
          ...recommendation(reads.filter(isLater)),
        ]),
      ]
    : [];
  if (practice.self) practice.priorities = priorities;
  if (a.staff && options.honeEnabled && next)
    data.draft = draftInsights(sql, a.teamId, next.id, a.now, asRead);
  if (plus) {
    const snapshots = new Map<string, unknown[]>();
    const archive = scrimmageHistory(sql, a, snapshots);
    if (archive) data.scrimmages = archive;
    const replays = gameReplays(sql, a, going);
    if (replays.length) data.replays = replays;
    // Scrimmage films ask too. Without a linked person no answer can be kept.
    if (a.personId) data.filmSides = filmSides(sql, a);
    data.evidence = report;
    data.reviews = reviews;
    if (report) Object.assign(data, clipSends(sql, a, report));
    if (!a.review) {
      if (
        a.staff &&
        next &&
        data.draft?.lines?.length &&
        practice.roster.length
      ) {
        const roster = readRoster(sql, next.id);
        if (roster?.revision === data.draft.revision) {
          const labels = draftLabels(roster.slots, practice.roster);
          if (labels.length)
            data.draftRoster = {
              game: next.id,
              team: a.teamId,
              revision: roster.revision,
              version: data.draft.evidenceVersion,
              labels,
            };
        }
      }
      const guide = learningState(sql, a, data, (...asked) => {
        const found = review?.recall?.(...asked);
        return found && rated ? rated.mark(found) : found;
      });
      if (guide) {
        data.learning = guide;
        data.practice.priorities = practiceOrder(data, a.staff);
      }
      const kits = kitChoices(sql, a);
      if (kits.length) data.studyKits = kits;
    }
    // What a Captain may pin was settled above, by the order the habits were read in.
    if (report && later?.length)
      data.evidence = {
        ...report,
        scouts: report.scouts.map((s) => ({
          ...s,
          findings: [...s.findings].sort(lastly(later)),
          ...(s.group && { group: [...s.group].sort(lastly(later)) }),
        })),
      };
    if (report && !a.staff && a.personId) {
      // A released and later reclaimed jersey can produce identical findings.
      // Never allow a stale confirmation to remove the newer match.
      const dates = gameDates(report.personal, reviews).map((g) => g.id);
      const sessions = dates.filter((id) => id.startsWith("ice-"));
      if (sessions.length) {
        for (const row of sql.exec<{
          game: string;
          id: string;
          revision: number;
        }>(
          `SELECT ${iceReviewSql} game,j.id,j.revision FROM hone_jobs j JOIN hone_numbers n ON n.job=j.id
           WHERE j.team_id=? AND j.level='own' AND j.game_id IS NULL AND n.person_id=? AND n.disputed=0
             AND ${iceReviewSql} IN (SELECT value FROM json_each(?)) ORDER BY j.id`,
          a.teamId,
          a.personId,
          JSON.stringify(sessions),
        )) {
          const entries = snapshots.get(row.game) ?? [];
          entries.push(row.id, row.revision);
          snapshots.set(row.game, entries);
        }
      }
      data.reviewVersions = Object.fromEntries(
        [...new Set([...dates, ...snapshots.keys()])].map((id) => [
          id,
          sha256Hex(
            new TextEncoder().encode(
              JSON.stringify([
                a.guildId,
                a.teamId,
                a.userId,
                a.personId,
                id,
                snapshots.get(id),
                reviews?.find((r) => r.gameId === id),
                forGame(asRead?.personal ?? [], id),
              ]),
            ),
          ).slice(0, 24),
        ]),
      );
    }
    if (a.staff) {
      data.notes = sql
        .exec<{ game: string; title: string; at: number; note: string }>(
          `SELECT g.id game,g.opponent title,g.starts_at at,f.note
        FROM film_notes f JOIN games g ON g.id=f.game_id WHERE g.team_id=? AND g.starts_at<=? AND g.archived_at IS NULL
        AND g.status IN ('scheduled','final') ORDER BY g.starts_at DESC LIMIT 10`,
          a.teamId,
          a.now,
        )
        .toArray();
      const corrections = sql
        .exec<{
          id: string;
          job: string;
          number: number;
          color: number;
          at: number;
        }>(
          `SELECT n.person_id id,n.job,n.number,n.color,j.starts_at at
        FROM hone_numbers n JOIN hone_jobs j ON j.id=n.job JOIN people p ON p.id=n.person_id
        LEFT JOIN games g ON g.id=j.game_id WHERE j.team_id=? AND j.active=1 AND ${linkedFixture} AND n.disputed=1 ORDER BY j.starts_at DESC LIMIT 50`,
          a.teamId,
        )
        .toArray();
      const called = namesOf(
        sql,
        corrections.map((c) => c.id),
      );
      data.corrections = corrections.map((c) => ({
        ...c,
        player: called.get(c.id) ?? "Player",
      }));
    }
    const rate = viewRatings(sql, a, data);
    if (rate) data.rate = rate;
  }
  return data;
}
