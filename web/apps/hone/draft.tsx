import { useState } from "react";
import { Button, ConfirmDialog } from "../../../packages/ui/src";
import { plural } from "../../team/format";
import type { Game } from "../gameday/ops";
import { HoneLink } from "./entry";
import styles from "./entry.css?url";

export function DraftCheck({
  game,
  onSwap,
  disabled,
}: {
  game: Game;
  onSwap: (a: string, b: string, version: number) => void;
  disabled: boolean;
}) {
  const [confirm, ask] = useState<string | null>(null);
  const d = game.draftInsights;
  if (!d || game.roster?.revision !== d.revision) return null;
  const pair = d.alternative;
  const key = JSON.stringify([game.id, d.revision, d.evidenceVersion, pair]);
  const name = (slot: string) =>
    game.people.find(
      (p) => p.id === game.roster?.slots.find((s) => s.slot === slot)?.personId,
    )?.name;
  const from = pair && name(pair.from),
    to = pair && name(pair.to);
  return (
    <details className="hone-draft-check">
      <link rel="stylesheet" href={styles} precedence="hone-entry" />
      <summary>
        Draft check · {plural(d.skaters, "skater")} ·{" "}
        {plural(d.goalies, "goalie")}
      </summary>
      <p>
        {d.locked} locked · {d.open} open
      </p>
      {d.highlights.map((s) => (
        <p key={s}>{s}</p>
      ))}
      {d.matchup && (
        <HoneLink staff team={game.teamId} section="matchups">
          {d.matchup.pressure === "one"
            ? "One forechecker"
            : "Two forecheckers"}{" "}
          · {plural(d.matchup.attempts, "exit")} over{" "}
          {plural(d.matchup.games, "game")}
          {d.matchup.reviewedOnly ? " · Reviewed exits only" : ""}
        </HoneLink>
      )}
      {d.tradeoffs.map((s) => (
        <p key={s}>{s}</p>
      ))}
      {pair && from && to && (
        <>
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => ask(key)}
          >
            Swap {from} and {to}
          </Button>
          {confirm === key && !disabled && (
            <ConfirmDialog
              title={`Swap ${from} and ${to}?`}
              confirm="Swap"
              onClose={() => ask(null)}
              onConfirm={() => {
                ask(null);
                onSwap(pair.from, pair.to, d.evidenceVersion);
              }}
            />
          )}
        </>
      )}
    </details>
  );
}
