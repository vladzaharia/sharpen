import { useState } from "react";
import { Button } from "../../../packages/ui/src";
import { counted } from "../../../src/copy";
import type { PlayerRow } from "../../../src/team/players";
import { ApiError } from "../../client";
import { OfficePane, type PaneRow, PaneRows } from "./parts/office-pane";
import {
  BATCH_LIMIT,
  type Batch,
  batchChanged,
  batchOf,
  chipText,
  leagueWords,
  type MatchReview,
  matchVerb,
  playerName,
  reasons,
  teamIds,
} from "./players-list";

type Match = MatchReview["matches"][number];

const matchRow = (match: Match): PaneRow => ({
  key: match.personId,
  number: match.number,
  name: match.name,
  under: [
    [
      [...new Set([match.teamName, match.leagueTeam])]
        .filter(Boolean)
        .join(" · "),
      reasons(match.evidence),
    ]
      .filter(Boolean)
      .join(". "),
    leagueWords(match, { name: match.targetName, number: match.targetNumber }),
  ],
  end: match.claim && "Claimed",
});

/** Many decisions behind one button: who it is for, and who it leaves out. */
export function ReviewPane({
  batch,
  latest,
  players,
  conflicts,
  teams,
  restoring,
  busy,
  error,
  refresh,
  submit,
  onClose,
}: {
  batch: Batch;
  latest?: MatchReview;
  /** The rows the list has now. */
  players: readonly PlayerRow[];
  /** Everybody in the club whose match two people could claim. */
  conflicts: PlayerRow[];
  teams: Map<string, { name: string }>;
  restoring: boolean;
  busy: boolean;
  error: Error | null;
  refresh(): void;
  submit(payload: object): void;
  onClose(): void;
}) {
  const [showing, setShowing] = useState(false);
  const { count, rows, out, over, payload } = batchOf(batch, restoring);
  const left = batch.kind === "all" ? conflicts : out;
  const ignore = batch.kind === "player-ignore";
  const verb = ignore
    ? restoring
      ? "Unignore"
      : "Ignore"
    : batch.kind === "player-dismiss"
      ? "Dismiss"
      : matchVerb(
          batch.kind === "all"
            ? batch.review.matches.map((match) => !!match.claim)
            : rows.map((row) => row.suggestions.some((s) => s.claim)),
        );
  const changed =
    (error instanceof ApiError && error.field === "matches") ||
    batchChanged(batch, latest, players);
  const teamsOf = (row: PlayerRow) =>
    teamIds(row)
      .map((id) => teams.get(id)?.name)
      .filter(Boolean)
      .join(", ");
  const toRow = (row: PlayerRow): PaneRow => ({
    key: row.key,
    number: row.number,
    name: playerName(row),
    under: ignore
      ? []
      : row.suggestions.length === 1
        ? row.suggestions.flatMap((s) => [
            [teamsOf(row), reasons(s.evidence)].filter(Boolean).join(". "),
            leagueWords(row, s),
          ])
        : row.suggestions.map(chipText),
    end: ignore
      ? teamsOf(row)
      : row.suggestions.some((s) => s.claim) && "Claimed",
  });
  return (
    <OfficePane
      title={`${verb} ${ignore ? counted(count, "player") : counted(count, "match", "matches")}?`}
      fact={batch.kind === "all" && teams.size > 1 ? "All teams" : undefined}
      busy={busy}
      onClose={onClose}
      refusal={
        changed
          ? ignore
            ? "These players changed. Review them again."
            : "These matches changed. Review them again."
          : over
            ? `Choose up to ${BATCH_LIMIT} players.`
            : error?.message
      }
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Back
          </Button>
          {changed ? (
            <Button variant="primary" disabled={busy} onClick={refresh}>
              Refresh
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={busy || over || !count}
              onClick={() => submit(payload)}
            >
              {verb} {count}
            </Button>
          )}
        </>
      }
    >
      {left.length > 0 && (
        <div className="office-players__batch-left">
          <span>{counted(left.length, "conflict")} left out</span>
          <Button aria-expanded={showing} onClick={() => setShowing(!showing)}>
            {showing ? "Hide them" : "Show them"}
          </Button>
        </div>
      )}
      {showing && left.length > 0 && (
        <div className="office-players__batch-out">
          <PaneRows label="Left out" rows={left.map(toRow)} />
        </div>
      )}
      <PaneRows
        label={ignore ? "Players" : "Matches"}
        rows={
          batch.kind === "all"
            ? batch.review.matches.map(matchRow)
            : rows.map(toRow)
        }
      />
    </OfficePane>
  );
}
