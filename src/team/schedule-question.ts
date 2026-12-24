import {
  answeredBy,
  GAME_DAY,
  KEEP_OURS,
  type ScheduleField,
  type ScheduleSource,
  USE_LEAGUE,
  USE_RINK_SCHEDULE,
} from "../copy";
import { webUrl } from "../discord-layout";
import type { MessageRows } from "../protocol";

type Sql = Pick<SqlStorage, "exec">;

/** The fields a Captain or Alternate decides on a game: time, rink and locker room only. */
export const SCHEDULE_FIELDS = ["time", "rink", "locker_room"] as const;
export const SCHEDULE_KIND = "schedule-change";
export const SCHEDULE_USE = "sched-use";
export const SCHEDULE_KEEP = "sched-keep";

type ReviewRow = {
  id: string;
  game_id: string | null;
  team_id: string | null;
  field: string;
  detail: string;
  decision: "apply" | "keep" | "closed" | null;
  decided_by: string | null;
  decided_at: number | null;
};

/** What happened to a question: still open, answered one way or the other, applied on its own, or closed. */
export type Outcome = "open" | "use" | "keep" | "auto" | "expired" | "closed";

export type ScheduleQuestion = {
  id: string;
  gameId: string;
  teamId: string;
  field: ScheduleField;
  source: ScheduleSource;
  /** The source's value and the game's, in words. */
  sourceText: string;
  oursText: string;
  seenAt: number;
  /** The source's time has already passed: only keeping ours is left. */
  past: boolean;
  outcome: Outcome;
  decidedBy: string | null;
  answeredAs: string | undefined;
  decidedAt: number | null;
};

const SHARPEN_ACTOR = "Sharpen";

/** The question a review row is, or null when the row is not a time, rink or locker room difference with a source. */
export function questionOf(
  row: ReviewRow,
  now: number,
): ScheduleQuestion | null {
  if (!row.game_id || !row.team_id) return null;
  if (!(SCHEDULE_FIELDS as readonly string[]).includes(row.field)) return null;
  const detail = JSON.parse(row.detail) as {
    source?: string;
    league?: unknown;
    yours?: unknown;
    key?: unknown;
    seenAt?: number;
    answeredAs?: string;
  };
  if (detail.source !== "league" && detail.source !== "rink") return null;
  const field = row.field as ScheduleField;
  const past = field === "time" && Number(detail.key) <= now;
  const outcome: Outcome =
    row.decision === null
      ? "open"
      : row.decision === "keep"
        ? "keep"
        : row.decision === "apply"
          ? row.decided_by === SHARPEN_ACTOR
            ? "auto"
            : "use"
          : row.decided_by === SHARPEN_ACTOR
            ? "expired"
            : "closed";
  return {
    id: row.id,
    gameId: row.game_id,
    teamId: row.team_id,
    field,
    source: detail.source,
    sourceText: String(detail.league ?? ""),
    oursText: String(detail.yours ?? ""),
    seenAt: Number(detail.seenAt ?? 0),
    past,
    outcome,
    decidedBy: row.decided_by,
    answeredAs: detail.answeredAs,
    decidedAt: row.decided_at,
  };
}

const ROW_SQL = `SELECT id, game_id, team_id, field, detail, decision, decided_by, decided_at FROM league_review WHERE kind = 'edited'`;

export const questionById = (sql: Sql, id: string, now: number) => {
  const row = sql.exec<ReviewRow>(`${ROW_SQL} AND id = ?`, id).toArray()[0];
  return row ? questionOf(row, now) : null;
};

/** The open questions about a game, oldest first. */
export const openQuestions = (sql: Sql, gameId: string, now: number) =>
  sql
    .exec<ReviewRow>(
      `${ROW_SQL} AND decision IS NULL AND game_id = ? ORDER BY created_at, id`,
      gameId,
    )
    .toArray()
    .flatMap((row) => questionOf(row, now) ?? []);

/** The two answers, in one place for Discord and Game Day: a time that has passed offers only Keep ours. */
export const choicesOf = (question: ScheduleQuestion) => [
  ...(question.past
    ? []
    : [
        {
          decision: "apply" as const,
          label: question.source === "rink" ? USE_RINK_SCHEDULE : USE_LEAGUE,
        },
      ]),
  { decision: "keep" as const, label: KEEP_OURS },
];

/** The controls of an open question: `tm:alert:<ref>:sched-use|sched-keep:<seen marker>`. A direct message carries none. */
export function scheduleButtons(
  question: ScheduleQuestion | null,
  ref: string,
  dm: boolean,
): MessageRows[number]["components"] {
  if (question?.outcome !== "open" || dm) return [];
  return choicesOf(question).map((choice) => ({
    type: 2 as const,
    style: choice.decision === "apply" ? (1 as const) : (2 as const),
    label: choice.label,
    custom_id: `tm:alert:${ref}:${choice.decision === "apply" ? SCHEDULE_USE : SCHEDULE_KEEP}:${question.seenAt}`,
  }));
}

export const whoWords = (name: string | undefined, role: unknown) =>
  name ?? answeredBy(role);

/** The alert's controls: the answers while the question is open, otherwise the game in Game Day. */
export function scheduleRows(
  sql: Sql,
  reviewId: string,
  ref: string,
  dm: boolean,
  gameId: string | undefined,
  now: number,
): MessageRows[number]["components"] {
  const answers = scheduleButtons(questionById(sql, reviewId, now), ref, dm);
  if (answers.length) return answers;
  return [
    {
      type: 2,
      style: 5,
      label: GAME_DAY,
      url: webUrl(gameId ? `/apps/gameday/${gameId}` : "/apps/gameday"),
    },
  ];
}
