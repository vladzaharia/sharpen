import { useState } from "react";
import { DEFENSE_PAIRS, FORWARD_LINES, OPEN_IN_DISCORD } from "../../src/copy";
import type { GameSettings } from "../../src/team/settings";
import type { Choice } from "../client";
import {
  Button,
  Field,
  Form,
  Modal,
  Options,
  Panel,
  SelectField,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import { dayLabel, plural, stamp } from "./format";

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

const GAMEDAY = { noon: "At noon", "3h": "3 hours before", off: "Off" };

/** One word list for a setting, shared by the team panel and the defaults. */
export const describe = {
  open_days: (s: GameSettings) => `${plural(s.open_days, "day")} before`,
  ping_role: (s: GameSettings) => (s.ping_role ? "Yes" : "No"),
  nudge: (s: GameSettings) =>
    s.nudge ? `${span(s.nudge_minutes)} before` : "Off",
  gameday: (s: GameSettings) => GAMEDAY[s.gameday],
  roster_publish_minutes: (s: GameSettings) =>
    s.roster_publish_minutes === null
      ? "Captain or Alternate"
      : `${span(s.roster_publish_minutes)} before`,
  max_lines: (s: GameSettings) => String(s.max_lines),
  max_pairs: (s: GameSettings) => String(s.max_pairs),
  min_dressed: (s: GameSettings) => plural(s.min_dressed, "player"),
  max_dressed: (s: GameSettings) =>
    s.max_dressed === null ? "No limit" : plural(s.max_dressed, "player"),
};

type Row = {
  key: string;
  label: string;
  /** Columns that make up this row. */
  columns: (keyof GameSettings)[];
  text: (s: GameSettings) => string;
};
const ROWS: Row[] = [
  {
    key: "open_days",
    label: "Who's in",
    columns: ["open_days"],
    text: describe.open_days,
  },
  {
    key: "ping_role",
    label: "Mention team roles",
    columns: ["ping_role"],
    text: describe.ping_role,
  },
  {
    key: "nudge",
    label: "Nudge players who haven't answered",
    columns: ["nudge", "nudge_minutes"],
    text: describe.nudge,
  },
  {
    key: "gameday",
    label: "Game-day reminder",
    columns: ["gameday"],
    text: describe.gameday,
  },
  {
    key: "roster_publish_minutes",
    label: "Lineup publish",
    columns: ["roster_publish_minutes"],
    text: describe.roster_publish_minutes,
  },
  {
    key: "max_lines",
    label: FORWARD_LINES,
    columns: ["max_lines"],
    text: describe.max_lines,
  },
  {
    key: "max_pairs",
    label: DEFENSE_PAIRS,
    columns: ["max_pairs"],
    text: describe.max_pairs,
  },
  {
    key: "min_dressed",
    label: "Minimum",
    columns: ["min_dressed"],
    text: describe.min_dressed,
  },
  {
    key: "max_dressed",
    label: "Maximum",
    columns: ["max_dressed"],
    text: describe.max_dressed,
  },
];

/** The text fields of a form, one string per control. */
type Values = {
  open_days: string;
  ping_role: string;
  nudge: string;
  gameday: string;
  roster: string;
  max_lines: string;
  max_pairs: string;
  min_dressed: string;
  max_dressed: string;
};

const toValues = (s: GameSettings): Values => ({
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
  max_dressed: s.max_dressed === null ? "" : String(s.max_dressed),
});

/** Only what changed, in the shape of the settings columns. */
function patchOf(from: GameSettings, values: Values) {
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
  if (values.max_dressed !== next.max_dressed)
    patch.max_dressed =
      values.max_dressed === "" ? null : Number(values.max_dressed);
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

function MessageFields({
  values,
  onChange,
  error,
}: {
  values: Values;
  onChange: (values: Values) => void;
  error?: { message: string; field?: string };
}) {
  const set = (key: keyof Values) => (value: string) =>
    onChange({ ...values, [key]: value });
  const minutes = (value: string) => span(Number(value));
  const problem = (...fields: string[]) =>
    error?.field && fields.includes(error.field) ? error.message : null;
  return (
    <div className="form-grid form-grid--two">
      <SelectField
        label="Who's in"
        value={values.open_days}
        onValueChange={set("open_days")}
        options={[3, 5, 6, 7].map((days) => ({
          value: String(days),
          label: `${plural(days, "day")} before`,
        }))}
      />
      <SelectField
        label="Mention team roles"
        value={values.ping_role}
        onValueChange={set("ping_role")}
        options={[
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ]}
      />
      <SelectField
        label="Nudge players who haven't answered"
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
        label="Game-day reminder"
        value={values.gameday}
        onValueChange={set("gameday")}
        options={Object.entries(GAMEDAY).map(([value, label]) => ({
          value,
          label,
        }))}
      />
      <SelectField
        label="Lineup publish"
        value={values.roster}
        onValueChange={set("roster")}
        options={[
          { value: "hand", label: "Captain or Alternate" },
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
      <SelectField
        label={FORWARD_LINES}
        value={values.max_lines}
        onValueChange={set("max_lines")}
        options={[1, 2, 3, 4].map((lines) => ({
          value: String(lines),
          label: String(lines),
        }))}
      />
      <SelectField
        label={DEFENSE_PAIRS}
        value={values.max_pairs}
        onValueChange={set("max_pairs")}
        options={[2, 3].map((pairs) => ({
          value: String(pairs),
          label: String(pairs),
        }))}
      />
      <Field label="Minimum" suffix="players" error={problem("min_dressed")}>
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
      <Field label="Maximum" suffix="players" error={problem("max_dressed")}>
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={40}
          placeholder="No limit"
          value={values.max_dressed}
          onChange={(event) => set("max_dressed")(event.target.value)}
        />
      </Field>
    </div>
  );
}

/** The team page's Messages panel and its edit form (design 11.4). */
export function MessagesPanel({
  teamId,
  teamName,
  messages,
  csrf,
  timeZone,
  guildId,
  editable,
}: {
  guildId?: string;
  teamId: string;
  teamName: string;
  messages: MessagesData;
  csrf: string;
  timeZone?: string;
  editable: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, csrf, "team");
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(() => toValues(messages.settings));
  const { settings, defaults, overrides, next } = messages;
  const patch = patchOf(settings, values);
  const save = () =>
    write.mutate(
      { action: "settings-team", teamId, patch },
      {
        onSuccess: () => {
          setEditing(false);
          toast("Messages saved.");
        },
      },
    );
  return (
    <Panel
      title="Messages"
      actions={
        editable && (
          <div className="actions">
            {overrides.length > 0 && (
              <Button
                variant="quiet"
                disabled={write.isPending}
                onClick={() =>
                  write.mutate(
                    { action: "settings-team", teamId, useDefaults: true },
                    {
                      onSuccess: () => toast("Using defaults."),
                      onError: (error) => toast(error.message, "error"),
                    },
                  )
                }
              >
                Use defaults
              </Button>
            )}
            <Button
              onClick={() => {
                write.reset();
                setValues(toValues(settings));
                setEditing(true);
              }}
            >
              Edit
            </Button>
          </div>
        )
      }
    >
      <div className="record-list">
        {ROWS.map((row) => {
          const own = row.columns.some((column) => overrides.includes(column));
          const changed = own && row.text(defaults) !== row.text(settings);
          return (
            <div className="record" key={row.key}>
              <span className="record-label">
                <strong>{row.label}</strong>
              </span>
              <span className="record-value">
                {row.text(settings)}
                {changed && (
                  <span className="muted">Default {row.text(defaults)}</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {next && (
        <div className="record-list">
          <div className="record">
            <span className="record-label">
              <strong>
                {dayLabel(next.starts_at, timeZone)} vs {next.opponent}
              </strong>
            </span>
          </div>
          {next.times.map((time) => (
            <div className="record" key={time.key}>
              <span className="record-label">{time.label}</span>
              <span className="record-value">
                {time.at === null ? "After the game" : stamp(time.at, timeZone)}
              </span>
              {guildId && time.channelId && time.messageId && (
                <a
                  className="button"
                  href={`https://discord.com/channels/${guildId}/${time.channelId}/${time.messageId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {OPEN_IN_DISCORD}
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      {editing && (
        <Modal
          title={`Messages · ${teamName}`}
          onClose={() => setEditing(false)}
          busy={write.isPending}
          footer={
            <Button
              type="submit"
              form="messages-form"
              variant="primary"
              disabled={write.isPending}
            >
              Save
            </Button>
          }
        >
          <Form
            id="messages-form"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <MessageFields
              values={values}
              onChange={setValues}
              error={
                write.error
                  ? {
                      message: write.error.message,
                      field: (write.error as { field?: string }).field,
                    }
                  : undefined
              }
            />
            {write.error && !(write.error as { field?: string }).field && (
              <p className="field-error">{write.error.message}</p>
            )}
          </Form>
        </Modal>
      )}
    </Panel>
  );
}

/** Settings: Quiet hours (design 8.4). */
export function QuietHoursPanel({
  csrf,
  start,
  end,
  channel,
  channels,
  editable,
}: {
  csrf: string;
  start: string;
  end: string;
  channel: string | null;
  channels: Choice[];
  editable: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, csrf, "settings");
  const alerts = useWrite(guild, csrf, "settings");
  const [from, setFrom] = useState(start);
  const [until, setUntil] = useState(end);
  const [alertsTo, setAlertsTo] = useState(channel ?? "");
  const quietChanged = from !== start || until !== end;
  const channelChanged = alertsTo !== (channel ?? "");
  const failed = write.error as (Error & { field?: string }) | null;
  const problem = (field: string) =>
    failed?.field === field ? failed.message : null;
  return (
    <Panel title="Time and alerts">
      <Form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          if (quietChanged)
            write.mutate(
              {
                action: "settings-section",
                section: "time",
                values: { quietStart: from, quietEnd: until },
                base: { quietStart: start, quietEnd: end },
              },
              { onSuccess: () => toast("Quiet hours saved.") },
            );
          if (channelChanged)
            alerts.mutate(
              {
                action: "settings-section",
                section: "channels",
                values: { alertsChannelId: alertsTo },
                base: { alertsChannelId: channel ?? "" },
              },
              {
                onSuccess: () => toast("Alerts channel saved."),
                onError: (error) => toast(error.message, "error"),
              },
            );
        }}
      >
        <Field label="Quiet from" error={problem("quietStart")}>
          <input
            name="quietStart"
            type="time"
            required
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            disabled={!editable}
          />
        </Field>
        <Field label="Quiet until" error={problem("quietEnd")}>
          <input
            name="quietEnd"
            type="time"
            required
            value={until}
            onChange={(event) => setUntil(event.target.value)}
            disabled={!editable}
          />
        </Field>
        <Field label="Alerts channel">
          <Options
            name="alertsChannelId"
            options={channels}
            empty="None"
            value={alertsTo}
            onChange={(event) => setAlertsTo(event.target.value)}
            disabled={!editable}
          />
        </Field>
        <Button
          type="submit"
          variant="primary"
          disabled={
            !editable ||
            write.isPending ||
            alerts.isPending ||
            !(quietChanged || channelChanged)
          }
        >
          Save
        </Button>
        {failed && !failed.field && (
          <p className="field-error">{failed.message}</p>
        )}
      </Form>
    </Panel>
  );
}

/** Settings: Message defaults (design 11.5). */
export function MessageDefaultsPanel({
  csrf,
  defaults,
  editable,
}: {
  csrf: string;
  defaults: GameSettings;
  editable: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, csrf, "settings");
  const [values, setValues] = useState(() => toValues(defaults));
  const patch = patchOf(defaults, values);
  return (
    <Panel title="Message defaults">
      <Form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          write.mutate(
            {
              action: "settings-section",
              section: "teams",
              values: { messages: patch },
            },
            {
              onSuccess: () => toast("Defaults saved."),
              onError: (error) => toast(error.message, "error"),
            },
          );
        }}
      >
        <fieldset disabled={!editable} className="fieldset-plain">
          <MessageFields values={values} onChange={setValues} />
        </fieldset>
        <div className="actions">
          <Button
            type="submit"
            variant="primary"
            disabled={
              !editable || write.isPending || Object.keys(patch).length === 0
            }
          >
            Save
          </Button>
        </div>
      </Form>
    </Panel>
  );
}
