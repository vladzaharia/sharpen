import { useState } from "react";
import { MATCH_POSITIONS, TEAM_LINEUPS } from "../../src/copy";
import { ConfirmDialog, Switch } from "../ui";

export type LineupChange =
  { lineupEnabled: boolean } | { matchPositions: boolean };

/** Shared by the team page and Rally. Turning off lineups withdraws upcoming publications. */
export function LineupOptions({
  lineupEnabled = true,
  matchPositions = true,
  disabled,
  onChange,
}: {
  lineupEnabled?: boolean;
  matchPositions?: boolean;
  disabled: boolean;
  onChange: (change: LineupChange) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Switch
        label={TEAM_LINEUPS}
        checked={lineupEnabled}
        disabled={disabled}
        onCheckedChange={(enabled) => {
          if (!enabled) setConfirm(true);
          else onChange({ lineupEnabled: true });
        }}
      />
      {lineupEnabled && (
        <Switch
          label={MATCH_POSITIONS}
          checked={matchPositions}
          disabled={disabled}
          onCheckedChange={(checked) => onChange({ matchPositions: checked })}
        />
      )}
      {confirm && lineupEnabled && (
        <ConfirmDialog
          title="Turn off lineups for all upcoming games?"
          confirm="Turn off lineups"
          tone="danger"
          cancel="Keep lineups"
          busy={disabled}
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            onChange({ lineupEnabled: false });
          }}
        >
          <p>
            Players will see replies only. Published lines will be withdrawn.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
