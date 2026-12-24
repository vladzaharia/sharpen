import { SlidersHorizontal } from "lucide-react";
import { Choice } from "../../../packages/ui/src";
import {
  ALLOW_HONE,
  DEFENSE_PAIRS,
  FORWARD_LINES,
  LINEUP_METHOD_LABEL,
  LINEUP_METHODS,
  MESSAGE_CHOICE,
  SKATER_LINES,
} from "../../../src/copy";
import { LineupOptions } from "../../team/lineup-options";
import { describe } from "../../team/messages";
import { Switch } from "../../ui";
import type { Act, TeamData } from "./team-data";

/** How the team's lines are made. */
export function TeamLineups({
  data,
  manager,
  editable,
  busy,
  act,
  sources,
}: {
  data: TeamData;
  manager: boolean;
  editable: boolean;
  busy: boolean;
  act: Act;
  /** Opens the ranking sources. Without it the team has none. */
  sources?: () => void;
}) {
  const on = data.lineupEnabled !== false;
  const settings = data.messages?.settings;
  const facts: [string, string][] = settings
    ? [
        ...(on
          ? [
              [
                data.matchPositions === false ? SKATER_LINES : FORWARD_LINES,
                describe.max_lines(settings),
              ] as [string, string],
            ]
          : []),
        ...(on && data.matchPositions !== false
          ? [[DEFENSE_PAIRS, describe.max_pairs(settings)] as [string, string]]
          : []),
        [MESSAGE_CHOICE.minimum, describe.min_dressed(settings)],
      ]
    : [];
  return (
    <div className="office-team__lineups">
      {manager && (
        <LineupOptions
          lineupEnabled={data.lineupEnabled}
          matchPositions={data.matchPositions}
          disabled={busy}
          onChange={(patch) => void act({ action: "lineup-method", ...patch })}
        />
      )}
      {editable && (
        <Switch
          label={ALLOW_HONE}
          checked={data.honeEnabled}
          disabled={busy || !data.serverHoneEnabled}
          onCheckedChange={(enabled) => void act({ action: "hone", enabled })}
        />
      )}
      {manager && on && data.honeEnabled !== false && (
        <div className="office-team__method">
          <b aria-hidden>{LINEUP_METHOD_LABEL}</b>
          <Choice
            label={LINEUP_METHOD_LABEL}
            options={[...LINEUP_METHODS]}
            value={data.method}
            onChange={(method) => {
              if (method !== data.method)
                void act({ action: "lineup-method", method });
            }}
          />
        </div>
      )}
      <ul className="office-team__rows" aria-label="Lineups">
        {sources && (
          <li>
            <button type="button" disabled={busy} onClick={sources}>
              <SlidersHorizontal aria-hidden />
              <span className="office-team__name">
                <b>Ranking sources</b>
              </span>
            </button>
          </li>
        )}
        {facts.map(([label, value]) => (
          <li key={label} className="office-team__fact">
            <span className="office-team__name">{label}</span>
            <span className="office-team__end">{value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
