import {
  DISC_ALREADY_DISMISSED,
  DISC_ALREADY_SUSPENSION,
  DISC_DECIDED,
  DISC_NOT_DISMISSED,
  DISC_REASONS,
  DISC_WARNING_CHANGED,
  DISC_WARNING_EXPIRED,
  DISC_WARNING_GONE,
  DISC_WARNING_WITHDRAWN,
} from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { claimAlert, resolveAlert } from "./alerts";
import { applyDisciplineAction, type DisciplineContext } from "./discipline";
import { reopenWarningAlert, warningFacts } from "./discipline-record";
import { evaluatePerson } from "./penalties";

export type Warning = {
  id: string;
  person_id: string;
  team_id: string;
  game_id: string;
  minimum: number | null;
  open_ended: number;
  warning: string;
  ordinal: number;
  basis: string;
  version: number;
};

/** An early warning ("likely suspension") by its id, compared exactly. */
export const warningById = (core: Core, id: string): Warning | undefined =>
  core.storage.sql
    .exec<Warning>(
      "SELECT id, person_id, team_id, game_id, minimum, open_ended, warning, ordinal, basis, version FROM discipline_events WHERE id = ?",
      id,
    )
    .toArray()[0];

const isReason = (reason: unknown): reason is string =>
  DISC_REASONS.some(([value]) => value === reason);

/** The alert of this warning ends with the decision, wherever it was made. */
function endAlert(core: Core, ctx: DisciplineContext, id: string) {
  for (const alert of core.storage.sql
    .exec<{ id: string }>(
      "SELECT id FROM ca_alerts WHERE kind = 'suspension' AND resolved_at IS NULL AND json_extract(detail, '$.key') = ?",
      `warn:${id}`,
    )
    .toArray()) {
    if (ctx.personId) claimAlert(core, alert.id, ctx.personId, ctx.now);
    resolveAlert(core, alert.id, ctx.now, undefined, "person");
  }
}

function audit(
  sql: SqlStorage,
  ctx: DisciplineContext,
  warning: Warning,
  before: string,
  after: string,
) {
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    warning.team_id,
    warning.person_id,
    `discipline-warning:${warning.id}`,
    before,
    after,
    ctx.who.actorId,
    ctx.now * 1000,
  );
}

/**
 * The one place a warning is dismissed. Every surface reads open warnings only, so a dismissed one counts nowhere.
 * The dashboard's Dismiss asks for no reason.
 */
function dismiss(
  core: Core,
  ctx: DisciplineContext,
  warning: Warning,
  reason: string | null,
) {
  const sql = core.storage.sql;
  sql.exec(
    "UPDATE discipline_events SET warning = 'dismissed', dismiss_reason = ?, facts = ?, decided_by = ?, decided_at = ?, version = version + 1 WHERE id = ?",
    reason,
    warningFacts(sql, { ...warning, openEnded: warning.open_ended === 1 }),
    ctx.who.actorId,
    ctx.now,
    warning.id,
  );
  audit(sql, ctx, warning, "open", "dismissed");
  endAlert(core, ctx, warning.id);
}

/** Why a warning in this state cannot be changed. */
const REFUSALS: Record<string, string> = {
  open: DISC_NOT_DISMISSED,
  dismissed: DISC_ALREADY_DISMISSED,
  published: DISC_ALREADY_SUSPENSION,
  withdrawn: DISC_WARNING_WITHDRAWN,
  expired: DISC_WARNING_EXPIRED,
};

export type WarningAction = "warning-dismiss" | "warning-restore";

export const isWarningAction = (action: unknown): action is WarningAction =>
  action === "warning-dismiss" || action === "warning-restore";

/**
 * Front Office's Dismiss and its undo, inside the caller's transaction: a refusal throws and nothing is kept.
 * Answers with the warning's game.
 */
export function applyWarningAction(
  core: Core,
  ctx: DisciplineContext,
  action: WarningAction,
  payload: Record<string, unknown>,
) {
  const sql = core.storage.sql;
  const warning = warningById(core, String(payload.id ?? ""));
  if (!warning?.warning) throw new InputError(DISC_WARNING_GONE, "target");
  const from = action === "warning-dismiss" ? "open" : "dismissed";
  if (warning.warning !== from)
    throw new InputError(REFUSALS[warning.warning] ?? DISC_WARNING_GONE);
  if (warning.version !== payload.expectedVersion)
    throw new InputError(DISC_WARNING_CHANGED);
  if (action === "warning-dismiss") {
    const reason = payload.reason ?? null;
    if (reason !== null && !isReason(reason))
      throw new InputError("Pick a reason.", "target");
    dismiss(core, ctx, warning, reason);
  } else {
    sql.exec(
      "UPDATE discipline_events SET warning = 'open', dismiss_reason = NULL, decided_by = NULL, decided_at = NULL, version = version + 1 WHERE id = ?",
      warning.id,
    );
    // The league may have ruled, the sheet changed or the 14 days passed since it was dismissed.
    evaluatePerson(sql, warning.person_id, ctx.now);
    const state = warningById(core, warning.id)?.warning;
    if (state !== "open")
      throw new InputError(REFUSALS[state ?? ""] ?? DISC_WARNING_WITHDRAWN);
    reopenWarningAlert(sql, warning.id);
    audit(sql, ctx, warning, "dismissed", "open");
  }
  return { gameId: warning.game_id };
}

export type WarningAnswer = {
  decision: "apply" | "keep";
  /** `keep`: why it is dismissed, one of the reasons the Discord form offers. */
  reason?: string;
  /** `keep`: the version of the warning the person was shown. */
  version?: unknown;
  /** `apply`: the suspension's length and its start date, both chosen by the person. */
  games?: unknown;
  openEnded?: boolean;
  date?: unknown;
};

/**
 * Decides an open early warning: `apply` adds the suspension (Add suspension), `keep` dismisses it (Dismiss). The
 * Discord alert's buttons and the Game Day review both call this, and the alert of the warning ends with the decision,
 * so deciding in one place ends the other. A warning already decided is refused.
 */
export function decideWarning(
  core: Core,
  ctx: DisciplineContext,
  warning: Warning,
  answer: WarningAnswer,
) {
  const sql = core.storage.sql;
  const { who, now } = ctx;
  if (warning.warning !== "open") throw new InputError(DISC_DECIDED);
  if (answer.decision === "keep") {
    if (warning.version !== answer.version)
      throw new InputError(DISC_WARNING_CHANGED);
    const reason = answer.reason;
    if (!isReason(reason)) throw new InputError("Pick a reason.", "target");
    dismiss(core, ctx, warning, reason);
  } else {
    // The person chooses the length and the date, as the Discord form asks; nothing is assumed for them.
    const open = answer.openEnded === true;
    if (answer.date === undefined || answer.date === "")
      throw new InputError("Choose a date.", "date");
    const added = applyDisciplineAction(ctx, {
      action: "susp-add",
      teamId: warning.team_id,
      personId: warning.person_id,
      ...(open ? { openEnded: true } : { games: answer.games }),
      date: answer.date,
    });
    if (added.suspensionId === undefined || added.suspensionId === null)
      throw new Error("The suspension was not recorded.");
    sql.exec(
      "UPDATE discipline_events SET warning = 'published', suspension_id = ?, decided_by = ?, decided_at = ?, version = version + 1 WHERE id = ? AND warning = 'open'",
      String(added.suspensionId),
      who.actorId,
      now,
      warning.id,
    );
  }
  if (answer.decision === "apply") endAlert(core, ctx, warning.id);
}
