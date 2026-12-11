import {
  CA_ONLY,
  SCHEDULE_CLOSED,
  SCHEDULE_EXPIRED,
  SCHEDULE_PAST_SHORT,
  type ScheduleSource,
  scheduleAuto,
  scheduleKept,
  scheduleOurs,
  scheduleSays,
  scheduleTitle,
  scheduleUsed,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { escapeMarkdown } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { alertMessage, alertRef, raiseAlert, resolveAlert } from "./alerts";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { standing as seatOf } from "./game-discord";
import type { Who } from "./games";
import { decideReview } from "./league/sync";
import {
  openQuestions,
  questionById,
  SCHEDULE_FIELDS,
  SCHEDULE_KEEP,
  SCHEDULE_KIND,
  SCHEDULE_USE,
  type ScheduleQuestion,
  whoWords,
} from "./schedule-question";

type AlertRow = {
  id: string;
  team_id: string;
  game_id: string | null;
  resolved_at: number | null;
  detail: string;
};

const keyOf = (detail: string) =>
  (JSON.parse(detail) as { key?: string }).key ?? "";

const sourceEmoji = (source: ScheduleSource) =>
  textEmoji(source === "rink" ? "rink" : "league");

const opponentOf = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<{ opponent: string | null }>(
      "SELECT opponent FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0]?.opponent;

const titleOf = (core: Core, question: ScheduleQuestion) => {
  const opponent = opponentOf(core, question.gameId);
  return `${scheduleTitle(question.field)}${opponent ? ` · vs ${escapeMarkdown(opponent)}` : ""}`;
};

/** The facts of an open question, in words: what the game has, what the source says, and that a passed time can only be kept. */
const openLines = (question: ScheduleQuestion) => [
  `${textEmoji("game")} ${scheduleOurs(escapeMarkdown(question.oursText))}`,
  `${sourceEmoji(question.source)} ${scheduleSays(question.source, escapeMarkdown(question.sourceText))}`,
  ...(question.past ? [`${textEmoji("warning")} ${SCHEDULE_PAST_SHORT}`] : []),
];

const nameOfDiscord = (core: Core, discordId: string | null) =>
  discordId
    ? core.storage.sql
        .exec<{ name: string }>(
          "SELECT p.name FROM profiles pr JOIN people p ON p.id = pr.person_id WHERE pr.discord_id = ?",
          discordId,
        )
        .toArray()[0]?.name
    : undefined;

/** How an answered, applied or closed question reads: who, which way, and when. */
function doneLines(core: Core, question: ScheduleQuestion): string[] {
  const at = question.decidedAt ? ` · <t:${question.decidedAt}:R>` : "";
  const name = escapeMarkdown(
    whoWords(nameOfDiscord(core, question.decidedBy)),
  );
  const ours = escapeMarkdown(question.oursText);
  const theirs = escapeMarkdown(question.sourceText);
  switch (question.outcome) {
    case "use":
      return [
        `${textEmoji("complete")} ${scheduleUsed(name, question.source, theirs)}${at}`,
      ];
    case "keep":
      return [`${textEmoji("complete")} ${scheduleKept(name, ours)}${at}`];
    case "auto":
      return [
        `${textEmoji("complete")} ${scheduleAuto(question.source, theirs)}${at}`,
      ];
    case "expired":
      return [`${textEmoji("cancel")} ${SCHEDULE_EXPIRED}${at}`];
    default:
      return [`${textEmoji("cancel")} ${SCHEDULE_CLOSED}${at}`];
  }
}

/** A game that is archived or called off has nothing left to decide. */
const gone = (sql: Core["storage"]["sql"], gameId: string) =>
  sql
    .exec(
      "SELECT 1 FROM games WHERE id = ? AND (archived_at IS NOT NULL OR status = 'cancelled')",
      gameId,
    )
    .toArray().length > 0;

/**
 * Keeps the Captains' alert in step with the questions: one alert per open question (keyed by its id, so a changed value
 * edits it in place), ended with who answered and which way when the question is answered, applies on its own or closes.
 * Safe to run on every tick and after every answer.
 */
export function syncScheduleAlerts(core: Core, now: number) {
  const sql = core.storage.sql;
  const games = sql
    .exec<{ game_id: string }>(
      `SELECT DISTINCT game_id FROM league_review WHERE kind = 'edited' AND decision IS NULL AND game_id IS NOT NULL
         AND field IN (${SCHEDULE_FIELDS.map(() => "?").join(",")}) AND json_extract(detail, '$.source') IS NOT NULL`,
      ...SCHEDULE_FIELDS,
    )
    .toArray();
  for (const { game_id } of games)
    for (const question of openQuestions(sql, game_id, now)) {
      const game = sql
        .exec<{ archived_at: number | null; cancelled: number }>(
          "SELECT archived_at, status = 'cancelled' AS cancelled FROM games WHERE id = ?",
          game_id,
        )
        .toArray()[0];
      if (!game || game.archived_at !== null || game.cancelled) continue;
      raiseAlert(core, {
        kind: SCHEDULE_KIND,
        teamId: question.teamId,
        gameId: question.gameId,
        key: question.id,
        title: titleOf(core, question),
        lines: openLines(question),
        seen: question.seenAt,
        value: question.sourceText,
        mention: true,
        now,
      });
    }
  for (const alert of sql
    .exec<AlertRow>(
      "SELECT id, team_id, game_id, resolved_at, detail FROM ca_alerts WHERE kind = ? AND resolved_at IS NULL",
      SCHEDULE_KIND,
    )
    .toArray()) {
    const question = questionById(sql, keyOf(alert.detail), now);
    if (question?.outcome === "open" && !gone(sql, question.gameId)) continue;
    if (!question) {
      resolveAlert(core, alert.id, now);
      continue;
    }
    const closed = question.outcome === "open";
    resolveAlert(
      core,
      alert.id,
      now,
      {
        title: titleOf(core, question),
        lines: closed
          ? [`${textEmoji("cancel")} ${SCHEDULE_CLOSED}`]
          : doneLines(core, question),
      },
      question.outcome === "use" || question.outcome === "keep"
        ? "person"
        : undefined,
    );
  }
}

/** The moments an open question's source time passes, when the alert must offer only Keep ours. */
export function scheduleWakes(core: Core, now: number): number[] {
  return core.storage.sql
    .exec<{ at: number }>(
      `SELECT CAST(json_extract(detail, '$.key') AS INTEGER) AS at FROM league_review
        WHERE kind = 'edited' AND decision IS NULL AND field = 'time' AND json_extract(detail, '$.source') IS NOT NULL`,
    )
    .toArray()
    .filter((row) => row.at > now)
    .map((row) => row.at * 1000);
}

/**
 * The one answer, from Discord and from Game Day: the review's own decision with its rules and refusals (who may answer,
 * the first answer wins, an answer to a value that has since changed does nothing), and a time that has passed can only be
 * kept. The alert is brought up to date in the same step.
 */
export function answerSchedule(
  core: Core,
  who: Who,
  now: number,
  id: string,
  decision: "apply" | "keep",
  seenAt: number | undefined,
) {
  const question = questionById(core.storage.sql, id, now);
  if (!question) throw new InputError("Change not found.");
  if (decision === "apply" && question.past && question.outcome === "open")
    throw new InputError(SCHEDULE_PAST_SHORT);
  const row = decideReview(
    core.storage.sql,
    who,
    now,
    id,
    decision,
    undefined,
    core,
    seenAt,
  );
  syncScheduleAlerts(core, now);
  return row;
}

const alertOf = (core: Core, ref: string) =>
  core.storage.sql
    .exec<AlertRow & { kind: string }>(
      "SELECT id, team_id, game_id, resolved_at, detail, kind FROM ca_alerts WHERE kind = ?",
      SCHEDULE_KIND,
    )
    .toArray()
    .find((row) => alertRef(row.id) === ref);

/** The caller as a Captain or Alternate of the team (a manager answers on the dashboard), or null. */
function leadOf(context: TeamContext, teamId: string): Who | null {
  const seat = seatOf(context, context.actor);
  const rank = seat?.who.rank(teamId);
  if (!seat || (rank !== "captain" && rank !== "alternate")) return null;
  return {
    access: { manager: false },
    rank: seat.who.rank,
    actorId: context.actor.id,
  };
}

/** Use or Keep ours on a schedule question (`tm:alert:<ref>:sched-use|sched-keep:<seen marker>`). */
export const scheduleAlert: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const found = alertOf(core, target.subject);
    if (!found) return privateReply("Alert not found", refusalRows(context.dm));
    const who = leadOf(context, found.team_id);
    if (!who) return privateReply(CA_ONLY, refusalRows(context.dm));
    const now = Math.floor(Date.now() / 1000);
    const id = keyOf(found.detail);
    let seen = target.arg === undefined ? undefined : Number(target.arg);
    // The source rewrote the same value after this message was posted: the press still answers what was shown.
    const live = questionById(core.storage.sql, id, now);
    const shown = JSON.parse(found.detail) as { seen?: number; value?: string };
    if (
      live?.outcome === "open" &&
      seen !== undefined &&
      seen !== live.seenAt &&
      shown.seen === seen &&
      shown.value === live.sourceText
    )
      seen = live.seenAt;
    try {
      answerSchedule(
        core,
        who,
        now,
        id,
        target.action === SCHEDULE_USE ? "apply" : "keep",
        seen,
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      // A stale or second press shows the question as it stands now.
      syncScheduleAlerts(core, now);
    }
    const fresh = core.storage.sql
      .exec<Parameters<typeof alertMessage>[1]>(
        "SELECT * FROM ca_alerts WHERE id = ?",
        found.id,
      )
      .one();
    return privateMessage(alertMessage(core, fresh, context.dm, now));
  });
};
