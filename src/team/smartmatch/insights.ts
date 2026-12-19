import { POSITION_GROUP_NAMES, SKATERS } from "../../copy";
import { goaliesIn, seated } from "../availability";
import { matchupAdvisory } from "../coaching/signals";
import { onIce, slotTitle } from "../lineup-slots";
import { teamPlayerKinds } from "../positions";
import { isPositionsNote, REBUILD_FAILED, readRoster } from "../roster";
import { draftLines } from "./draft-lines";
import { SMARTMATCH_GENERATOR } from "./engine";
import { lineupSettings } from "./method";
import {
  type Comparison,
  compareDraft,
  type Seat,
  validShape,
} from "./ranking";
import type { DraftLine } from "./reasons";
import type { Contribution } from "./sources";
import { levelsFor, modelVersion, pairsFor } from "./store";

type Sql = Pick<SqlStorage, "exec">;

export type DraftInsights = {
  revision: number;
  evidenceVersion: number;
  skaters: number;
  goalies: number;
  locked: number;
  open: number;
  /** Older cached reads contain only the summary copy. */
  lines?: DraftLine[];
  comparison?: { gains: string[]; costs: string[]; caution?: string };
  highlights: string[];
  tradeoffs: string[];
  matchup: {
    pressure: "one" | "two";
    games: number;
    attempts: number;
    reviewedOnly?: true;
    unclear?: number;
  } | null;
  alternative: { from: string; to: string } | null;
};

const differences: Record<Contribution, [string, string]> = {
  production: [
    "Scoring is more evenly distributed",
    "Scoring is less evenly distributed",
  ],
  skillCover: [
    "Better mix of goals and assists",
    "Less balance between goals and assists",
  ],
  familiarity: ["More experience together", "Less experience together"],
  equalTime: [
    "More even rotation around arrivals and departures",
    "Less even rotation around arrivals and departures",
  ],
  video: [
    "More skills covered on reviewed plays",
    "Fewer skills covered on reviewed plays",
  ],
  matchup: ["Better support against pressure", "Less support against pressure"],
};

function describe(change: Comparison, slots: Seat[]) {
  const { before, after, from, to } = change;
  // A trade can improve one factor but cost more elsewhere. This is a
  // comparison, never a recommendation to override an existing draft.
  const place = slots.find((s) => s.slot === from)?.position;
  const role = place && place !== "X" ? POSITION_GROUP_NAMES[place] : SKATERS;
  const units = `${slotTitle(from)} and ${slotTitle(to)}`.toLowerCase();
  const title = `Compare ${role.toLowerCase()} on ${units}`;
  const gains: string[] = [];
  const costs: string[] = [];
  for (const id of Object.keys(differences) as Contribution[]) {
    const delta = (after.trace[id] ?? 0) - (before.trace[id] ?? 0);
    if (delta > 1e-9) gains.push(differences[id][0]);
    if (delta < -1e-9) costs.push(differences[id][1]);
  }
  const caution = change.pressureDependent
    ? "Depends on the opponent’s forecheck"
    : change.sensitive
      ? "Removing one game changes the comparison"
      : undefined;
  return {
    comparison: { gains, costs, caution },
    // Older clients still show the comparison as a single list.
    tradeoffs: [title, ...gains, ...costs, ...(caution ? [caution] : [])],
  };
}

/** Called only after Rally has checked Captain or Alternate access. Work on
 * the current editable slots. Never send ratings, identities or training data. */
export function draftInsights(
  sql: Sql,
  teamId: string,
  gameId: string,
  now = Math.floor(Date.now() / 1000),
): DraftInsights | null {
  const { options, honePlusEnabled } = lineupSettings(sql, teamId);
  if (!options.lineupEnabled || options.method !== "smartmatch") return null;
  const game = sql
    .exec(
      `SELECT 1 FROM games g JOIN teams t ON t.id=g.team_id JOIN rosters r ON r.game_id=g.id
       WHERE g.team_id=? AND g.id=? AND t.archived_at IS NULL AND g.archived_at IS NULL
         AND g.status='scheduled' AND g.starts_at>? AND g.ends_at>g.starts_at AND r.paused=0 AND r.generator=?`,
      teamId,
      gameId,
      now,
      SMARTMATCH_GENERATOR,
    )
    .toArray()[0];
  if (!game) return null;
  const roster = readRoster(sql, gameId);
  if (
    !roster ||
    roster.needsReview.includes(REBUILD_FAILED) ||
    roster.needsReview.some(isPositionsNote)
  )
    return null;
  const slots = roster.slots.filter((s) => onIce(s.slot));
  const ids = slots.flatMap((s) => s.personId ?? []);
  const eligible = seated(sql, gameId);
  if (
    !validShape(slots, options.matchPositions) ||
    ids.some((id) => !eligible.has(id))
  )
    return null;
  const inNet = new Set(
    goaliesIn(sql, gameId, eligible, teamPlayerKinds(sql, teamId)),
  );
  if (
    slots.some(
      (s) =>
        s.personId !== null && (s.position === "G") !== inNet.has(s.personId),
    )
  )
    return null;
  const history = pairsFor(sql, teamId, ids)(
    gameId,
    options.matchPositions,
    "smartmatch",
  );
  const { historicalPairs, projection } = history;
  const comparison = compareDraft(
    slots,
    projection ?? {
      gameId,
      positional: options.matchPositions,
      availability: [],
      production: [],
      signals: null,
    },
    levelsFor(sql, teamId, ids),
    historicalPairs ?? {},
  );
  const { current, alternative } = comparison;
  const units = current.flatMap((c) => c.units);
  const highlights: string[] = [];
  const skaters = units.reduce((n, u) => n + u.size, 0);
  const samples = units.reduce((n, u) => n + u.observed, 0);
  const familiar = units.filter((u) => u.shared > 0).length;
  const mix = units.filter((u) => u.mix > 0).length;
  const outlets = units.filter((u) => u.outlet).length;
  const total = `${units.length} ${units.length === 1 ? "unit" : "units"}`;
  const disabled = projection?.disabled ?? [];
  if (samples && !disabled.includes("production"))
    highlights.push(
      `Scoring history for ${samples} of ${skaters} ${skaters === 1 ? "skater" : "skaters"}`,
    );
  if (familiar && !disabled.includes("chemistry"))
    highlights.push(`Familiar teammates on ${familiar} of ${total}`);
  if (mix && !disabled.includes("skillCover"))
    highlights.push(
      `Goals and assists from different skaters on ${mix} of ${total}`,
    );
  if (!disabled.includes("video")) {
    const finishing = units.filter((u) => u.attack).length;
    if (outlets)
      highlights.push(`Recovery and support on ${outlets} of ${total}`);
    if (finishing)
      highlights.push(`Support and finishing on ${finishing} of ${total}`);
  }
  if (
    !disabled.includes("equalTime") &&
    units.some((u) => u.starts !== u.size || u.ends !== u.size)
  ) {
    const count = (key: "starts" | "ends") =>
      units.reduce((total, u) => total + u[key], 0);
    highlights.push(
      `Skaters available · ${count("starts")} to start · ${count("ends")} to finish`,
    );
  }
  const signals = projection?.signals;
  const matchup =
    signals?.pressure && current.some((c) => c.trace.matchup !== undefined)
      ? {
          pressure: signals.pressure,
          games: signals.games,
          attempts: signals.attempts,
        }
      : honePlusEnabled && !disabled.includes("matchup")
        ? matchupAdvisory(sql, teamId, gameId)
        : null;
  const goalies = slots.filter((s) => s.position === "G" && s.personId).length;
  return {
    revision: roster.revision,
    evidenceVersion: modelVersion(sql, teamId, gameId),
    skaters,
    goalies,
    locked: slots.filter((s) => s.locked).length,
    open: slots.length - ids.length,
    highlights,
    lines: draftLines(slots, current, history),
    ...(alternative ? describe(alternative, slots) : { tradeoffs: [] }),
    matchup,
    alternative: alternative
      ? { from: alternative.from, to: alternative.to }
      : null,
  };
}
