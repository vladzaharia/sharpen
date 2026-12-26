import {
  andMore,
  answeredBy,
  GAME_DAY,
  KEEP_OURS,
  keepOursOn,
  keepValue,
  leagueMoved,
  leagueSays,
  leagueWas,
  SCHEDULE_PAST_SHORT,
  type ScheduleField,
  type ScheduleSource,
  takeAll,
  takeValue,
  USE_LEAGUE,
  USE_RINK_SCHEDULE,
} from "../copy";
import {
  clock,
  clockOfDay,
  dayOfDate,
  gameDateTime,
  monthOf,
} from "../core/game-clock";
import type { Core } from "../core/module";
import { gameRinkPath } from "../core/rink-guides";
import { alert, jobs, name, press } from "../discord/parts";
import { webUrl } from "../discord-layout";
import type { Message, MessageRows } from "../protocol";
import { sha256Hex } from "../sha256";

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

/** The key prefix of an alert that holds the questions raised together: one round, `many:<when it began>`. */
export const SCHEDULE_MANY = "many:";
/** Where a round keeps which questions it asked. */
export const roundKey = (teamId: string, key: string) =>
  `sched-round:${teamId}:${key}`;
export const SCHEDULE_ALL = "sched-all";

type GameRow = {
  opponent: string | null;
  starts_at: number;
  time_zone: string;
  team: string;
};
const gameOfQuestion = (sql: Sql, gameId: string) =>
  sql
    .exec<GameRow>(
      "SELECT g.opponent, g.starts_at, g.time_zone, t.name AS team FROM games g JOIN teams t ON t.id = g.team_id WHERE g.id = ?",
      gameId,
    )
    .one();

/** Every open question of a team, by game date. */
export const openOfTeam = (sql: Sql, teamId: string, now: number) =>
  sql
    .exec<ReviewRow>(
      `${ROW_SQL} AND decision IS NULL AND team_id = ? AND game_id IN (SELECT id FROM games WHERE archived_at IS NULL AND status <> 'cancelled')
       ORDER BY (SELECT starts_at FROM games WHERE games.id = league_review.game_id), created_at, id`,
      teamId,
    )
    .toArray()
    .flatMap((row) => questionOf(row, now) ?? []);

/** What Take all would take: a press answers only what its button stood under. */
export const allMark = (questions: readonly ScheduleQuestion[]) =>
  sha256Hex(
    new TextEncoder().encode(
      questions.map((q) => `${q.id}:${q.seenAt}`).join("|"),
    ),
  ).slice(0, 8);

/** What a round asked that is still open. */
export const openOfRound = (
  core: Pick<Core, "storage">,
  teamId: string,
  key: string,
  now: number,
) => {
  const asked = new Set(
    core.storage.kv.get<string[]>(roundKey(teamId, key)) ?? [],
  );
  return openOfTeam(core.storage.sql, teamId, now).filter((question) =>
    asked.has(question.id),
  );
};

/** The two values of a question as a person says them: a time on the same day is its hour alone. */
function values(sql: Sql, question: ScheduleQuestion, game: GameRow) {
  if (question.field !== "time")
    return { theirs: question.sourceText, ours: question.oursText };
  const row = sql
    .exec<{ at: number }>(
      "SELECT CAST(json_extract(detail, '$.key') AS INTEGER) AS at FROM league_review WHERE id = ?",
      question.id,
    )
    .one();
  const at = (seconds: number) => gameDateTime(seconds, game.time_zone);
  const same = at(row.at)
    .toPlainDate()
    .equals(at(game.starts_at).toPlainDate());
  const words = (seconds: number) =>
    `${same ? "" : `${dayName(at(seconds))}, `}${clock(seconds, game.time_zone)}`;
  return { theirs: words(row.at), ours: words(game.starts_at) };
}

/** A stored wall time ("2027-01-02 19:00") as a person says it; anything else as it is. */
export const wallWords = (value: string) => {
  const [, date, hour, minute, offset] =
    value.match(/^(\d{4}-\d\d-\d\d) (\d\d):(\d\d)([+-]\d\d:\d\d)?$/) ?? [];
  if (!date) return value;
  const time = clockOfDay(Number(hour) * 60 + Number(minute));
  return `${dayOfDate(date, null)}, ${time}${offset ? ` (${offset})` : ""}`;
};

/** The team's own practice that the league's new time would run into. */
function practiceThen(sql: Sql, question: ScheduleQuestion, zone: string) {
  if (question.field !== "time") return;
  const practice = sql
    .exec<{ starts_at: number }>(
      `SELECT p.starts_at FROM league_review r JOIN games g ON g.id = r.game_id
       JOIN games p ON p.team_id = g.team_id AND p.source = 'manual' AND p.kind = 'practice' AND p.status = 'scheduled' AND p.archived_at IS NULL
         AND p.starts_at < CAST(json_extract(r.detail, '$.key') AS INTEGER) + g.ends_at - g.starts_at
         AND p.ends_at > CAST(json_extract(r.detail, '$.key') AS INTEGER)
       WHERE r.id = ? ORDER BY p.starts_at LIMIT 1`,
      question.id,
    )
    .toArray()[0];
  return practice && `Practice is at ${clock(practice.starts_at, zone)}`;
}

/** The first line with the team in front, or without it where that runs past a phone's title. */
const titled = (team: string, line: string, short?: string) => {
  const full = `${name(team)}: ${line}`;
  if (full.length <= 60) return full;
  const bare = `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
  return bare.length <= 60 || !short ? bare : short;
};

const dayName = (date: ReturnType<typeof gameDateTime>) =>
  dayOfDate(date, null);
const dayOf = (game: GameRow) =>
  dayName(gameDateTime(game.starts_at, game.time_zone));

/**
 * The open question, or all of them, as the Captain reads it: in the Captains thread with the
 * alert's own ids, in a direct message with that message's ids. Undefined once nothing is open.
 */
export function scheduleMessage(
  core: Core,
  given: { teamId: string; key: string; ref: string },
  dm: boolean,
  now: number,
): Message | undefined {
  const { sql, kv } = core.storage;
  const guildId = kv.get<string>("guild-id") ?? "";
  const to = (subject: string, action: string, arg: string | number) =>
    dm
      ? `tm:dm:${guildId}:${subject}:${action}:${arg}`
      : `tm:alert:${given.ref}:${action}:${arg}`;
  if (!given.key.startsWith(SCHEDULE_MANY)) {
    const question = questionById(sql, given.key, now);
    if (question?.outcome !== "open") return;
    const game = gameOfQuestion(sql, question.gameId);
    const { theirs, ours } = values(sql, question, game);
    const press_ = (action: string) => to(question.id, action, question.seenAt);
    return alert({
      say: titled(
        game.team,
        leagueSays(question.source, name(theirs), name(ours)),
        `The ${question.source} has another ${question.field === "time" ? "time" : question.field === "rink" ? "rink" : "locker room"}. Which one?`,
      ),
      note: question.past ? SCHEDULE_PAST_SHORT : undefined,
      facts: [
        [
          "game",
          "",
          `${dayOf(game)}${game.opponent ? ` vs ${name(game.opponent)}` : ""}`,
        ],
      ],
      buttons: [
        ...(question.past
          ? []
          : [
              press("use", press_(SCHEDULE_USE), {
                label: takeValue(theirs),
              }),
            ]),
        press("keep", press_(SCHEDULE_KEEP), { label: keepValue(ours) }),
      ] as unknown as Parameters<typeof alert>[0]["buttons"],
    });
  }
  const questions = openOfRound(core, given.teamId, given.key, now);
  const [first] = questions;
  if (!first) return;
  const said = questions.map((question) => {
    const game = gameOfQuestion(sql, question.gameId);
    const { theirs, ours } = values(sql, question, game);
    const date = gameDateTime(game.starts_at, game.time_zone);
    const day = `${monthOf(date)} ${date.day}`;
    return {
      say: `${dayOf(game)}${game.opponent ? ` vs ${name(game.opponent)}` : ""}`,
      note: [
        leagueWas(name(theirs), name(ours), question.past),
        practiceThen(sql, question, game.time_zone),
      ]
        .filter(Boolean)
        .join(". "),
      button: press(
        "keep",
        dm
          ? to(question.id, SCHEDULE_KEEP, question.seenAt)
          : to(
              "",
              SCHEDULE_KEEP,
              `${question.seenAt}.${question.id.slice(0, 8)}`,
            ),
        { label: keepOursOn(ours, day) },
      ),
    };
  });
  // A message has room for eight with a button each; the rest are named in a line, so Take all takes nothing unseen.
  const items = said.slice(0, 8);
  const rest = said.slice(8).map(({ say, note }) => `${say}: ${note}`);
  const takable = questions.filter((question) => !question.past);
  const built = jobs({
    say: titled(
      gameOfQuestion(sql, first.gameId).team,
      leagueMoved(
        first.source,
        new Set(questions.map((q) => q.gameId)).size,
        questions.every((q) => q.field !== "locker_room"),
      ),
    ),
    items,
    buttons: [
      ...(takable.length
        ? [
            press("use", to(given.teamId, SCHEDULE_ALL, allMark(takable)), {
              label: takeAll(takable.length),
            }),
          ]
        : []),
      press("calendar", webUrl(gameRinkPath(first.gameId), guildId)),
    ] as unknown as Parameters<typeof jobs>[0]["buttons"],
  });
  if (rest.length)
    (built.components as unknown[]).splice(-2, 0, {
      type: 10,
      content: andMore(rest),
    });
  return built;
}
