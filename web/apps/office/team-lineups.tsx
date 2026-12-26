import { SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Choice } from "../../../packages/ui/src";
import {
  ALLOW_HONE,
  DEFENSE_PAIRS,
  FIELD_LABELS,
  FORWARD_LINES,
  LINEUP_METHOD_LABEL,
  LINEUP_METHODS,
  MESSAGE_CHOICE,
  SKATER_LINES,
} from "../../../src/copy";
import { LineupOptions } from "../../team/lineup-options";
import { describe } from "../../team/messages";
import { Button, NumberField, Switch } from "../../ui";
import type { Act, TeamData } from "./team-data";

/** The stepper Bookings uses, saved once the number has settled. */
function Count({
  label,
  value,
  min,
  max,
  disabled,
  onCount,
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  disabled: boolean;
  onCount: (next: number | null) => Promise<void> | undefined;
}) {
  const [draft, setDraft] = useState<string>();
  const saving = useRef(false);
  const commit = useRef<(typed?: string) => Promise<void>>(undefined);
  commit.current = async (typed = draft) => {
    // While another count is saved this one waits for its turn.
    if (typed === undefined || disabled || saving.current) return;
    const next = typed === "" ? null : Number(typed);
    const fits =
      next === null || (Number.isInteger(next) && next >= min && next <= max);
    saving.current = true;
    // The number stays the one typed until the saved one is back.
    if (fits && next !== value) await onCount(next);
    saving.current = false;
    setDraft(undefined);
  };
  useEffect(() => {
    if (draft === undefined || disabled) return;
    const settle = setTimeout(() => void commit.current?.(), 700);
    return () => clearTimeout(settle);
  }, [draft, disabled]);
  // A tab left before the number has settled saves it too.
  useEffect(() => () => void commit.current?.(), []);
  return (
    <span className="office-team__count">
      <NumberField
        label={label}
        hideLabel
        inputMode="numeric"
        min={min}
        max={max}
        placeholder="None"
        disabled={disabled}
        value={draft ?? (value === null ? "" : String(value))}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={(event) => void commit.current?.(event.currentTarget.value)}
      />
    </span>
  );
}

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
  const counted = data.matchPositions !== false;
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const facts = settings
    ? ([
        on && {
          key: "max_lines",
          label: counted ? FORWARD_LINES : SKATER_LINES,
          of: range(1, 4),
        },
        on && counted && { key: "max_pairs", label: DEFENSE_PAIRS, of: [2, 3] },
        { key: "min_dressed", label: MESSAGE_CHOICE.minimum, of: range(1, 20) },
      ].filter(Boolean) as {
        key: "max_lines" | "max_pairs" | "min_dressed";
        label: string;
        of: number[];
      }[])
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
        {settings &&
          facts.map(({ key, label, of }) => (
            <li key={key} className="office-team__fact">
              {editable ? (
                <>
                  <span className="office-team__name">{label}</span>
                  <Count
                    label={label}
                    value={Number(settings[key])}
                    min={Math.min(...of)}
                    max={Math.max(...of, Number(settings[key]))}
                    disabled={busy}
                    onCount={(next) =>
                      next === null
                        ? undefined
                        : act({
                            action: "settings-team",
                            patch: { [key]: next },
                            base: settings,
                          })
                    }
                  />
                </>
              ) : (
                <>
                  <span className="office-team__name">{label}</span>
                  <span className="office-team__end">
                    {describe[key](settings)}
                  </span>
                </>
              )}
            </li>
          ))}
        {settings &&
          (
            [
              ["max_skaters", FIELD_LABELS.maxSkaters, 40],
              ["max_goalies", FIELD_LABELS.maxGoalies, 4],
            ] as const
          ).map(([key, label, limit]) => {
            const most = settings[key];
            const own = data.messages?.overrides.includes(key);
            const save = (next: number | null) =>
              act({
                action: "settings-team",
                patch: { [key]: next },
                base: settings,
              });
            return (
              <li key={key} className="office-team__fact">
                <span className="office-team__name office-team__most">
                  {label}
                  {/* Its own number goes back to the team default here or by emptying it. */}
                  {editable &&
                    (own ? (
                      <Button
                        variant="quiet"
                        disabled={busy}
                        onClick={() => void save(null)}
                      >
                        Use team default
                      </Button>
                    ) : (
                      <small>Team default</small>
                    ))}
                </span>
                {editable ? (
                  <>
                    <Count
                      label={label}
                      value={most}
                      min={1}
                      max={limit}
                      disabled={busy}
                      onCount={save}
                    />
                  </>
                ) : (
                  <span className="office-team__end">{most ?? "None"}</span>
                )}
              </li>
            );
          })}
      </ul>
    </div>
  );
}
