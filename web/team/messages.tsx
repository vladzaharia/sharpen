import { useId } from "react";
import {
  DEFENSE_PAIRS,
  FORWARD_LINES,
  MESSAGE_CHOICE,
  SKATER_LINES,
} from "../../src/copy";
import type { GameSettings } from "../../src/team/settings";
import { Field, SelectField } from "../ui";
import { plural } from "./format";
import "./messages.css";

export type MessageSettings = GameSettings;
export type MessagesData = {
  settings: GameSettings;
  defaults: GameSettings;
  overrides: string[];
  next: {
    id: string;
    opponent: string;
    starts_at: number;
    times: {
      key: string;
      label: string;
      at: number | null;
      channelId: string | null;
      messageId: string | null;
    }[];
  } | null;
};

/** "30 minutes", "1 hour", "2 hours", "1 day". */
function span(minutes: number) {
  if (minutes % 1440 === 0) return plural(minutes / 1440, "day");
  if (minutes % 60 === 0) return plural(minutes / 60, "hour");
  return plural(minutes, "minute");
}

/** "3h" is a choice saved before; it sends what "noon" does. */
const GAMEDAY = {
  noon: "90 minutes before",
  "3h": "90 minutes before",
  off: "Off",
};

/** One word list for a setting, shared by the team panel and the defaults. */
export const describe = {
  open_days: (s: GameSettings) => `${plural(s.open_days, "day")} before`,
  ping_role: (s: GameSettings) => (s.ping_role ? "Yes" : "No"),
  nudge: (s: GameSettings) =>
    s.nudge ? `${span(s.nudge_minutes)} before` : "Off",
  gameday: (s: GameSettings) => GAMEDAY[s.gameday],
  roster_publish_minutes: (s: GameSettings) =>
    s.roster_publish_minutes === null
      ? MESSAGE_CHOICE.lineupByHand
      : `${span(s.roster_publish_minutes)} before`,
  max_lines: (s: GameSettings) => String(s.max_lines),
  max_pairs: (s: GameSettings) => String(s.max_pairs),
  min_dressed: (s: GameSettings) => plural(s.min_dressed, "player"),
};

/** The text fields of a form, one string per control. */
export type Values = {
  open_days: string;
  ping_role: string;
  nudge: string;
  gameday: string;
  roster: string;
  max_lines: string;
  max_pairs: string;
  min_dressed: string;
};

export const toValues = (s: GameSettings): Values => ({
  open_days: String(s.open_days),
  ping_role: s.ping_role ? "yes" : "no",
  nudge: s.nudge ? String(s.nudge_minutes) : "off",
  gameday: s.gameday,
  roster:
    s.roster_publish_minutes === null
      ? "hand"
      : String(s.roster_publish_minutes),
  max_lines: String(s.max_lines),
  max_pairs: String(s.max_pairs),
  min_dressed: String(s.min_dressed),
});

/** Only what changed, in the shape of the settings columns. */
export function patchOf(from: GameSettings, values: Values) {
  const next = toValues(from);
  const patch: Record<string, unknown> = {};
  if (values.open_days !== next.open_days)
    patch.open_days = Number(values.open_days);
  if (values.ping_role !== next.ping_role)
    patch.ping_role = values.ping_role === "yes";
  if (values.nudge !== next.nudge) {
    patch.nudge = values.nudge !== "off";
    if (values.nudge !== "off") patch.nudge_minutes = Number(values.nudge);
  }
  if (values.gameday !== next.gameday) patch.gameday = values.gameday;
  if (values.roster !== next.roster)
    patch.roster_publish_minutes =
      values.roster === "hand" ? null : Number(values.roster);
  if (values.max_lines !== next.max_lines)
    patch.max_lines = Number(values.max_lines);
  if (values.max_pairs !== next.max_pairs)
    patch.max_pairs = Number(values.max_pairs);
  if (values.min_dressed !== next.min_dressed)
    patch.min_dressed = Number(values.min_dressed);
  return patch;
}

const withCurrent = (
  options: { value: string; label: string }[],
  value: string,
  label: (value: string) => string,
) =>
  options.some((item) => item.value === value)
    ? options
    : [...options, { value, label: label(value) }].sort(
        (a, b) => Number(a.value) - Number(b.value),
      );

export function MessageFields({
  lineupEnabled = true,
  matchPositions = true,
  values,
  onChange,
  error,
}: {
  lineupEnabled?: boolean;
  matchPositions?: boolean;
  values: Values;
  onChange: (values: Values) => void;
  error?: { message: string; field?: string };
}) {
  const set = (key: keyof Values) => (value: string) =>
    onChange({ ...values, [key]: value });
  const minutes = (value: string) => span(Number(value));
  const problem = (...fields: string[]) =>
    error?.field && fields.includes(error.field) ? error.message : null;
  const messagesId = useId();
  const lineupId = useId();
  return (
    <>
      <h3 className="message-group-heading" id={messagesId}>
        {MESSAGE_CHOICE.messagesGroup}
      </h3>
      <fieldset
        className="form-grid form-grid--two"
        aria-labelledby={messagesId}
      >
        <SelectField
          label={MESSAGE_CHOICE.openDays}
          value={values.open_days}
          onValueChange={set("open_days")}
          options={[3, 5, 6, 7].map((days) => ({
            value: String(days),
            label: `${plural(days, "day")} before`,
          }))}
        />
        <SelectField
          label={MESSAGE_CHOICE.pingRole}
          value={values.ping_role}
          onValueChange={set("ping_role")}
          options={[
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]}
        />
        <SelectField
          label={MESSAGE_CHOICE.nudge}
          value={values.nudge}
          onValueChange={set("nudge")}
          options={[
            { value: "off", label: "Off" },
            ...withCurrent(
              [1440, 2880, 4320].map((value) => ({
                value: String(value),
                label: `${span(value)} before`,
              })),
              values.nudge === "off" ? "2880" : values.nudge,
              (value) => `${minutes(value)} before`,
            ),
          ]}
        />
        <SelectField
          label={MESSAGE_CHOICE.gameday}
          value={values.gameday}
          onValueChange={set("gameday")}
          options={[values.gameday === "3h" ? "3h" : "noon", "off"].map(
            (value) => ({
              value,
              label: GAMEDAY[value as keyof typeof GAMEDAY],
            }),
          )}
        />
        {lineupEnabled && (
          <SelectField
            className="field--wide"
            label={MESSAGE_CHOICE.lineup}
            value={values.roster}
            onValueChange={set("roster")}
            options={[
              { value: "hand", label: MESSAGE_CHOICE.lineupByHand },
              ...withCurrent(
                [60, 120, 180, 1440].map((value) => ({
                  value: String(value),
                  label: `${span(value)} before`,
                })),
                values.roster === "hand" ? "60" : values.roster,
                (value) => `${minutes(value)} before`,
              ),
            ]}
          />
        )}
      </fieldset>
      <h3 className="message-group-heading" id={lineupId}>
        {lineupEnabled ? MESSAGE_CHOICE.lineupGroup : "Attendance"}
      </h3>
      <fieldset className="form-grid form-grid--two" aria-labelledby={lineupId}>
        {lineupEnabled && (
          <SelectField
            label={matchPositions ? FORWARD_LINES : SKATER_LINES}
            value={values.max_lines}
            onValueChange={set("max_lines")}
            options={[1, 2, 3, 4].map((lines) => ({
              value: String(lines),
              label: String(lines),
            }))}
          />
        )}
        {lineupEnabled && matchPositions && (
          <SelectField
            label={DEFENSE_PAIRS}
            value={values.max_pairs}
            onValueChange={set("max_pairs")}
            options={[2, 3].map((pairs) => ({
              value: String(pairs),
              label: String(pairs),
            }))}
          />
        )}
        <Field label={MESSAGE_CHOICE.minimum} error={problem("min_dressed")}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={40}
            required
            value={values.min_dressed}
            onChange={(event) => set("min_dressed")(event.target.value)}
          />
        </Field>
      </fieldset>
    </>
  );
}

/** The team page's Messages panel and its edit form (design 11.4). */

/** What takes a save back: the old values, against the settings as the save left them. */
export function reversal(before: GameSettings, patch: Record<string, unknown>) {
  const base = { ...before, ...patch } as GameSettings;
  return { patch: patchOf(base, toValues(before)), base };
}
