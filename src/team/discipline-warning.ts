import { DISC_DECIDED, DISC_REASONS } from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { claimAlert, resolveAlert } from "./alerts";
import { applyDisciplineAction, type DisciplineContext } from "./discipline";

export type Warning = {
  id: string;
  person_id: string;
  team_id: string;
  game_id: string;
  minimum: number | null;
  open_ended: number;
  warning: string;
};

/** An early warning ("likely suspension") by its id, compared exactly. */
export const warningById = (core: Core, id: string): Warning | undefined =>
  core.storage.sql
    .exec<Warning>(
      "SELECT id, person_id, team_id, game_id, minimum, open_ended, warning FROM discipline_events WHERE id = ?",
      id,
    )
    .toArray()[0];

export type WarningAnswer = {
  decision: "apply" | "keep";
  /** `keep`: why it is dismissed, one of the reasons the Discord form offers. */
  reason?: string;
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
  const { who, now, zone } = ctx;
  if (warning.warning !== "open") throw new InputError(DISC_DECIDED);
  if (answer.decision === "keep") {
    const reason = answer.reason;
    if (!DISC_REASONS.some(([value]) => value === reason))
      throw new InputError("Pick a reason.", "target");
    const done = sql.exec(
      "UPDATE discipline_events SET warning = 'dismissed', dismiss_reason = ?, decided_by = ?, decided_at = ?, version = version + 1 WHERE id = ? AND warning = 'open'",
      reason,
      who.actorId,
      now,
      warning.id,
    ).rowsWritten;
    if (!done) throw new InputError(DISC_DECIDED);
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
  // The alert of this warning ends with the decision, wherever it was made.
  for (const alert of sql
    .exec<{ id: string }>(
      "SELECT id FROM ca_alerts WHERE kind = 'suspension' AND resolved_at IS NULL AND json_extract(detail, '$.key') = ?",
      `warn:${warning.id}`,
    )
    .toArray()) {
    if (ctx.personId) claimAlert(core, alert.id, ctx.personId, now);
    resolveAlert(core, alert.id, now, undefined, "person");
  }
}
