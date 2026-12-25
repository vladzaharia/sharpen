import { Temporal } from "@js-temporal/polyfill";
import { namesOf } from "../people/facts";

/**
 * A person's penalty record as the dashboard shows it (design 11.4, 18.12): the three-penalty games and majors in the
 * window, and the early warnings the penalties raised. Reads only; the evaluator in penalties.ts writes the events.
 */

type Sql = Pick<SqlStorage, "exec">;

/** The window the panel counts over: the design's "12 months". */
export const RECORD_MONTHS = 12;

export type PenaltyLine = {
  period: string;
  clock: string;
  infraction: string;
  class: string;
  seconds: number | null;
  source: "league" | "upload" | "ca";
  sheetDiffers: boolean;
};

export type WarningView = {
  id: string;
  personId: string;
  opponent: string;
  localDate: string;
  penalties: PenaltyLine[];
  version: number;
};

/** A dismissed warning, with who dismissed it and when, so it can be brought back. */
export type DismissedWarningView = WarningView & {
  by: string | null;
  at: number | null;
  reason: string | null;
};

export type RecordRow = {
  personId: string;
  name: string;
  /** Three-penalty games in the window. */
  threePenalty: number;
  majors: number;
  /** An open early warning: a suspension is likely until the league decides. */
  likely: boolean;
};

type EventRow = {
  id: string;
  kind: string;
  person_id: string;
  team_id: string;
  game_id: string;
  local_date: string;
  ordinal: number;
  minimum: number | null;
  open_ended: number;
  league_decides: number;
  basis: string;
  warning: string | null;
  version: number;
  decided_by: string | null;
  dismiss_reason: string | null;
  decided_at: number | null;
  opponent: string;
  starts_at: number;
};

/** The first date inside the window ending on `today`. */
export const windowStart = (today: string, months = RECORD_MONTHS) =>
  Temporal.PlainDate.from(today)
    .subtract({ months })
    .add({ days: 1 })
    .toString();

const EVENTS = `SELECT e.id, e.kind, e.person_id, e.team_id, e.game_id, e.local_date, e.ordinal, e.minimum, e.open_ended,
  e.league_decides, e.basis, e.warning, e.version, e.decided_by, e.decided_at, e.dismiss_reason, g.opponent, g.starts_at
  FROM discipline_events e JOIN games g ON g.id = e.game_id
  WHERE e.kind <> 'ineligible-forfeit' AND (e.warning IS NULL OR e.warning <> 'withdrawn')`;

/** The penalties an event used, in game order. */
export function penaltiesOf(sql: Sql, basis: string): PenaltyLine[] {
  const ids = (JSON.parse(basis) as { penalties?: string[] }).penalties ?? [];
  return ids.flatMap((id) =>
    sql
      .exec<{
        period: string;
        clock: string;
        infraction: string;
        class: string;
        seconds: number | null;
        source: PenaltyLine["source"];
        pim_mismatch: number;
      }>(
        "SELECT period, clock, infraction, class, seconds, source, pim_mismatch FROM penalties WHERE id = ? AND superseded_at IS NULL",
        id,
      )
      .toArray()
      .map((row) => ({
        period: row.period,
        clock: row.clock,
        infraction: row.infraction,
        class: row.class,
        seconds: row.seconds,
        source: row.source,
        sheetDiffers: row.pim_mismatch === 1,
      })),
  );
}

/**
 * What a warning says happened and asks: its place in the count, the suspension and its penalties as the sheet has them.
 * A dismissal holds only while this is unchanged. Penalty ids are left out, so the league's copy of the same sheet
 * changes nothing.
 */
export function warningFacts(
  sql: Sql,
  warning: {
    ordinal: number;
    minimum: number | null;
    openEnded: boolean;
    basis: string;
  },
) {
  return JSON.stringify([
    warning.ordinal,
    warning.minimum,
    warning.openEnded,
    penaltiesOf(sql, warning.basis)
      .map(({ period, clock, infraction, class: penalty, seconds }) =>
        JSON.stringify([period, clock, infraction, penalty, seconds]),
      )
      .sort(),
  ]);
}

/** Lets the alert of a warning that is open again be raised again: a person had ended it. */
export function reopenWarningAlert(sql: Sql, id: string) {
  sql.exec(
    "UPDATE ca_alerts SET detail = json_remove(detail, '$.ended') WHERE kind = 'suspension' AND json_extract(detail, '$.key') = ?",
    `warn:${id}`,
  );
}

/**
 * The people with a record in the window and the open warnings, for the events `shown` lets through. A person has a
 * record row when they have a count or an open warning; suspensions are added by the caller.
 */
export function teamRecord(
  sql: Sql,
  today: string,
  shown: (event: { person_id: string; team_id: string }) => boolean,
): {
  rows: RecordRow[];
  warnings: WarningView[];
  dismissed: DismissedWarningView[];
} {
  const events = sql
    .exec<EventRow>(
      `${EVENTS} AND e.local_date >= ? ORDER BY e.local_date, e.id`,
      windowStart(today),
    )
    .toArray()
    .filter(shown);
  const names = namesOf(
    sql,
    events.map((event) => event.person_id),
  );
  const rows = new Map<string, RecordRow>();
  const warnings: WarningView[] = [];
  const dismissed: DismissedWarningView[] = [];
  for (const event of events) {
    const row = rows.get(event.person_id) ?? {
      personId: event.person_id,
      name: names.get(event.person_id) ?? "Player",
      threePenalty: 0,
      majors: 0,
      likely: false,
    };
    rows.set(event.person_id, row);
    if (event.kind === "three-penalty") row.threePenalty++;
    if (event.kind === "major") row.majors++;
    if (event.warning !== "open" && event.warning !== "dismissed") continue;
    const view = {
      id: event.id,
      personId: event.person_id,
      opponent: event.opponent,
      localDate: event.local_date,
      penalties: penaltiesOf(sql, event.basis),
      version: event.version,
    };
    if (event.warning === "dismissed") {
      dismissed.push({
        ...view,
        by: event.decided_by,
        at: event.decided_at,
        reason: event.dismiss_reason,
      });
      continue;
    }
    row.likely = true;
    warnings.push(view);
  }
  return {
    rows: [...rows.values()].filter(
      (row) => row.likely || row.threePenalty > 0 || row.majors > 0,
    ),
    warnings,
    dismissed,
  };
}

/** One person's counts in the window, for their own profile. */
export function personCounts(sql: Sql, personId: string, today: string) {
  const counts = { threePenalty: 0, majors: 0 };
  for (const row of sql
    .exec<{ kind: string; n: number }>(
      `SELECT kind, COUNT(*) n FROM discipline_events WHERE person_id = ? AND kind IN ('three-penalty','major')
         AND (warning IS NULL OR warning <> 'withdrawn') AND local_date BETWEEN ? AND ? GROUP BY kind`,
      personId,
      windowStart(today),
      today,
    )
    .toArray()) {
    if (row.kind === "three-penalty") counts.threePenalty = row.n;
    else counts.majors = row.n;
  }
  return counts;
}

/**
 * The one rule for "open early warning": an unwithdrawn warning in the window, by person and origin team. The panel,
 * the Overview metric and the Players filter all read it.
 */
export const openWarningPeople = (sql: Sql, today: string) => {
  const seen = new Set<string>();
  return openWarningRows(sql, today).filter((row) => {
    const key = `${row.person_id}:${row.team_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** The open early warnings of the window, oldest first, for one team or for all: the one predicate every reader uses. */
export const openWarningRows = (sql: Sql, today: string, teamId?: string) =>
  sql
    .exec<{
      id: string;
      person_id: string;
      team_id: string;
      minimum: number | null;
      open_ended: number;
      version: number;
    }>(
      `SELECT id, person_id, team_id, minimum, open_ended, version FROM discipline_events
        WHERE warning = 'open' AND kind <> 'ineligible-forfeit' AND local_date >= ? AND (? IS NULL OR team_id = ?)
        ORDER BY local_date, id`,
      windowStart(today),
      teamId ?? null,
      teamId ?? null,
    )
    .toArray();

/** People with an open early warning: the Overview metric, for managers only. */
export const openWarnings = (sql: Sql, today: string) =>
  new Set(openWarningPeople(sql, today).map((row) => row.person_id)).size;
