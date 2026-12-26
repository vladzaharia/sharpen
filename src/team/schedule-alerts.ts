import {
  CA_ONLY,
  LEAGUE_ANSWERED,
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
  timesRefused,
} from "../copy";
import { clockOfDay, dayOfDate } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { escapeMarkdown } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { accountNames } from "../people/facts";
import { alertMessage, alertRef, raiseAlert, resolveAlert } from "./alerts";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { captainSeat } from "./game-discord";
import type { Who } from "./games";
import { decideReview } from "./league/sync";
import {
  allMark,
  openOfRound,
  openOfTeam,
  questionById,
  roundKey,
  SCHEDULE_ALL,
  SCHEDULE_FIELDS,
  SCHEDULE_KEEP,
  SCHEDULE_KIND,
  SCHEDULE_MANY,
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

/** A stored wall time ("2027-01-02 19:00") as a person says it; anything else as it is. */
const said = (value: string) => {
  const [, date, hour, minute, offset] =
    value.match(/^(\d{4}-\d\d-\d\d) (\d\d):(\d\d)([+-]\d\d:\d\d)?$/) ?? [];
  if (!date) return escapeMarkdown(value);
  const time = clockOfDay(Number(hour) * 60 + Number(minute));
  return `${dayOfDate(date, null)}, ${time}${offset ? ` (${offset})` : ""}`;
};

/** The facts of an open question, in words: what the game has, what the source says, and that a passed time can only be kept. */
const openLines = (question: ScheduleQuestion) => [
  `${textEmoji("game")} ${scheduleOurs(said(question.oursText))}`,
  `${sourceEmoji(question.source)} ${scheduleSays(question.source, said(question.sourceText))}`,
  ...(question.past ? [`${textEmoji("warning")} ${SCHEDULE_PAST_SHORT}`] : []),
];

const nameOfDiscord = (core: Core, discordId: string | null) =>
  discordId
    ? accountNames(core.storage.sql, [discordId]).get(discordId)
    : undefined;

/** How an answered, applied or closed question reads: who, which way, and when. */
function doneLines(core: Core, question: ScheduleQuestion): string[] {
  const at = question.decidedAt ? ` · <t:${question.decidedAt}:R>` : "";
  const name = escapeMarkdown(
    whoWords(nameOfDiscord(core, question.decidedBy), question.answeredAs),
  );
  const ours = said(question.oursText);
  const theirs = said(question.sourceText);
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
 * Keeps the Captains' alerts in step with the questions. A question nobody has been asked rings: alone, keyed by its id,
 * or in one round with the others new at the same time. A changed value edits the alert that asked. An alert ends with who
 * answered and which way, or how it closed. Safe to run on every tick and after every answer.
 */
export function syncScheduleAlerts(core: Core, now: number) {
  const sql = core.storage.sql;
  const teams = sql
    .exec<{ team_id: string }>(
      `SELECT DISTINCT team_id FROM league_review WHERE kind = 'edited' AND decision IS NULL AND game_id IS NOT NULL
         AND field IN (${SCHEDULE_FIELDS.map(() => "?").join(",")}) AND json_extract(detail, '$.source') IS NOT NULL`,
      ...SCHEDULE_FIELDS,
    )
    .toArray();
  const openAlerts = () =>
    sql
      .exec<AlertRow>(
        "SELECT id, team_id, game_id, resolved_at, detail FROM ca_alerts WHERE kind = ? AND resolved_at IS NULL",
        SCHEDULE_KIND,
      )
      .toArray();
  const raiseRound = (
    teamId: string,
    key: string,
    questions: ScheduleQuestion[],
  ) =>
    raiseAlert(core, {
      kind: SCHEDULE_KIND,
      teamId,
      key,
      title: scheduleTitle("time"),
      lines: questions.flatMap(openLines),
      value: allMark(questions),
      mention: true,
      now,
    });
  const raiseOne = (question: ScheduleQuestion) =>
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
  for (const { team_id } of teams) {
    const questions = openOfTeam(sql, team_id, now);
    const asked = new Set<string>();
    for (const alert of openAlerts()) {
      if (alert.team_id !== team_id) continue;
      const key = keyOf(alert.detail);
      if (!key.startsWith(SCHEDULE_MANY)) {
        const question = questions.find((one) => one.id === key);
        if (!question) continue;
        asked.add(key);
        raiseOne(question);
        continue;
      }
      const round = openOfRound(core, team_id, key, now);
      for (const question of round) asked.add(question.id);
      if (round.length) raiseRound(team_id, key, round);
    }
    const added = questions.filter((question) => !asked.has(question.id));
    const [only] = added;
    if (!only) continue;
    if (added.length === 1) {
      // Asked and answered before: the league changed it again, so its alert opens and rings once more.
      sql.exec(
        "UPDATE ca_alerts SET detail = json_remove(detail, '$.done', '$.ended') WHERE kind = ? AND team_id = ? AND resolved_at IS NOT NULL AND json_extract(detail, '$.key') = ?",
        SCHEDULE_KIND,
        team_id,
        only.id,
      );
      raiseOne(only);
      continue;
    }
    const n = sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM ca_alerts WHERE kind = ? AND team_id = ?",
        SCHEDULE_KIND,
        team_id,
      )
      .one().n;
    const key = `${SCHEDULE_MANY}${now}.${n}`;
    core.storage.kv.put(
      roundKey(team_id, key),
      added.map((question) => question.id),
    );
    raiseRound(team_id, key, added);
  }
  for (const alert of openAlerts()) {
    const key = keyOf(alert.detail);
    if (key.startsWith(SCHEDULE_MANY)) {
      if (openOfRound(core, alert.team_id, key, now).length) continue;
      resolveAlert(core, alert.id, now, {
        title: LEAGUE_ANSWERED,
        lines: answeredLines(core, alert.team_id, key, now),
      });
      continue;
    }
    const question = questionById(sql, key, now);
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

/** How the last answers of a team read: the ones decided in the last day, newest last. */
const answeredLines = (core: Core, teamId: string, key: string, now: number) =>
  core.storage.sql
    .exec<{ id: string }>(
      "SELECT id FROM league_review WHERE kind = 'edited' AND team_id = ? AND decision IS NOT NULL AND id IN (SELECT value FROM json_each(?)) ORDER BY decided_at, id LIMIT 8",
      teamId,
      JSON.stringify(
        core.storage.kv.get<string[]>(roundKey(teamId, key)) ?? [],
      ),
    )
    .toArray()
    .flatMap(({ id }) => {
      const question = questionById(core.storage.sql, id, now);
      return question ? doneLines(core, question) : [];
    });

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
  const seat = captainSeat(context, teamId);
  if (!seat) return null;
  return {
    access: { manager: false },
    rank: seat.who.rank,
    actorId: context.actor.id,
  };
}

/**
 * One press by a Captain or Alternate. A stale or second press shows the question as it stands now. Says whether a new
 * time was refused: the question it was pressed for is still open as it was.
 */
function answerAt(
  core: Core,
  who: Who,
  now: number,
  id: string,
  decision: "apply" | "keep",
  seen: number | undefined,
): boolean {
  try {
    answerSchedule(core, who, now, id, decision, seen);
    return false;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    syncScheduleAlerts(core, now);
    const left = questionById(core.storage.sql, id, now);
    return (
      decision === "apply" &&
      left?.field === "time" &&
      left.outcome === "open" &&
      left.seenAt === seen
    );
  }
}

const openRounds = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<{ detail: string }>(
      "SELECT detail FROM ca_alerts WHERE kind = ? AND team_id = ? AND resolved_at IS NULL ORDER BY created_at DESC, id DESC",
      SCHEDULE_KIND,
      teamId,
    )
    .toArray()
    .map((row) => keyOf(row.detail))
    .filter((key) => key.startsWith(SCHEDULE_MANY));

/**
 * Takes every value the button stood under: the round whose values are still those. One that changed since leaves all of
 * them open.
 */
function takeEvery(
  core: Core,
  who: Who,
  now: number,
  teamId: string,
  mark: string | undefined,
) {
  for (const key of openRounds(core, teamId)) {
    const takable = openOfRound(core, teamId, key, now).filter(
      (question) => !question.past,
    );
    if (allMark(takable) !== mark) continue;
    const refused = takable.filter((question) =>
      answerAt(core, who, now, question.id, "apply", question.seenAt),
    ).length;
    return { key, refused };
  }
  syncScheduleAlerts(core, now);
  return { key: openRounds(core, teamId)[0], refused: 0 };
}

/** The answer a Captain reads, with a line for new times that could not be used. */
const answered = (message: object, refused: number): object => {
  if (refused)
    (message as { components: unknown[] }).components.splice(1, 0, {
      type: 10,
      content: timesRefused(refused),
    });
  return message;
};

const fresh = (core: Core, alertId: string, dm: boolean, now: number): object =>
  privateMessage(
    alertMessage(
      core,
      core.storage.sql
        .exec<Parameters<typeof alertMessage>[1]>(
          "SELECT * FROM ca_alerts WHERE id = ?",
          alertId,
        )
        .one(),
      dm,
      now,
    ),
  );

/** Use, Keep ours or Take all in the Captains thread (`tm:alert:<ref>:sched-use|sched-keep|sched-all:<seen marker>`). */
export const scheduleAlert: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const found = alertOf(core, target.subject);
    if (!found) return privateReply("Alert not found", refusalRows(context.dm));
    const who = leadOf(context, found.team_id);
    if (!who) return privateReply(CA_ONLY, refusalRows(context.dm));
    const now = Math.floor(Date.now() / 1000);
    if (target.action === SCHEDULE_ALL) {
      const { refused } = takeEvery(core, who, now, found.team_id, target.arg);
      return answered(fresh(core, found.id, context.dm, now), refused);
    }
    const [marker, short] = (target.arg ?? "").split(".");
    const id = short
      ? openOfTeam(core.storage.sql, found.team_id, now).find((question) =>
          question.id.startsWith(short),
        )?.id
      : keyOf(found.detail);
    let seen = marker ? Number(marker) : undefined;
    // The source rewrote the same value after this message was posted: the press still answers what was shown.
    const live = id ? questionById(core.storage.sql, id, now) : null;
    const shown = JSON.parse(found.detail) as { seen?: number; value?: string };
    if (
      live?.outcome === "open" &&
      seen !== undefined &&
      seen !== live.seenAt &&
      shown.seen === seen &&
      shown.value === live.sourceText
    )
      seen = live.seenAt;
    const refused =
      id &&
      answerAt(
        core,
        who,
        now,
        id,
        target.action === SCHEDULE_USE ? "apply" : "keep",
        seen,
      );
    return answered(fresh(core, found.id, context.dm, now), refused ? 1 : 0);
  });
};

/** The same presses in a direct message: the subject is the question, or the team for Take all. */
const direct: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const now = Math.floor(Date.now() / 1000);
    const all = target.action === SCHEDULE_ALL;
    const teamId = all
      ? target.subject
      : questionById(core.storage.sql, target.subject, now)?.teamId;
    const who = teamId ? leadOf(context, teamId) : null;
    if (!teamId || !who) return privateReply(CA_ONLY, refusalRows(context.dm));
    let round: string | undefined;
    let refused = 0;
    if (all)
      ({ key: round, refused } = takeEvery(core, who, now, teamId, target.arg));
    else
      refused = answerAt(
        core,
        who,
        now,
        target.subject,
        target.action === SCHEDULE_USE ? "apply" : "keep",
        target.arg === undefined ? undefined : Number(target.arg),
      )
        ? 1
        : 0;
    // The message the press came from: its round, or this question's own.
    const mine = core.storage.sql
      .exec<{ id: string; detail: string }>(
        "SELECT id, detail FROM ca_alerts WHERE kind = ? AND team_id = ? ORDER BY resolved_at IS NOT NULL, created_at DESC, id DESC",
        SCHEDULE_KIND,
        teamId,
      )
      .toArray()
      .find((alert) => {
        const key = keyOf(alert.detail);
        if (all) return key === round;
        return (
          key === target.subject ||
          (core.storage.kv.get<string[]>(roundKey(teamId, key)) ?? []).includes(
            target.subject,
          )
        );
      });
    if (!mine) return privateReply("Alert not found", refusalRows(context.dm));
    return answered(fresh(core, mine.id, context.dm, now), refused);
  });
};

export const DM_SCHEDULE_HANDLERS: Partial<Record<string, TeamHandler>> = {
  [SCHEDULE_USE]: direct,
  [SCHEDULE_KEEP]: direct,
  [SCHEDULE_ALL]: direct,
};
