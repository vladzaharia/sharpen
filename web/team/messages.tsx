import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import {
  DEFENSE_PAIRS,
  FORWARD_LINES,
  MESSAGE_CHOICE,
  OPEN_IN_DISCORD,
  SKATER_LINES,
} from "../../src/copy";
import type { GameSettings } from "../../src/team/settings";
import {
  Button,
  ConfirmDialog,
  Field,
  Form,
  Modal,
  Panel,
  SelectField,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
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
      ? MESSAGE_CHOICE.lineupByHand
      : `${span(s.roster_publish_minutes)} before`,
  max_lines: (s: GameSettings) => String(s.max_lines),
  max_pairs: (s: GameSettings) => String(s.max_pairs),
  min_dressed: (s: GameSettings) => plural(s.min_dressed, "player"),
};

type Row = {
  key: string;
  label: string;
  /** Columns that make up this row. */
  columns: (keyof GameSettings)[];
  text: (s: GameSettings) => string;
};
const LINEUP_ROWS = ["max_lines", "max_pairs", "min_dressed"];
const ROWS: Row[] = [
  {
    key: "open_days",
    label: MESSAGE_CHOICE.openDays,
    columns: ["open_days"],
    text: describe.open_days,
  },
  {
    key: "ping_role",
    label: MESSAGE_CHOICE.pingRole,
    columns: ["ping_role"],
    text: describe.ping_role,
  },
  {
    key: "nudge",
    label: MESSAGE_CHOICE.nudge,
    columns: ["nudge", "nudge_minutes"],
    text: describe.nudge,
  },
  {
    key: "gameday",
    label: MESSAGE_CHOICE.gameday,
    columns: ["gameday"],
    text: describe.gameday,
  },
  {
    key: "roster_publish_minutes",
    label: MESSAGE_CHOICE.lineup,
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
    label: MESSAGE_CHOICE.minimum,
    columns: ["min_dressed"],
    text: describe.min_dressed,
  },
];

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
          options={Object.entries(GAMEDAY).map(([value, label]) => ({
            value,
            label,
          }))}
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
export function MessagesPanel({
  lineupEnabled = true,
  matchPositions = true,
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
  lineupEnabled?: boolean;
  matchPositions?: boolean;
  messages: MessagesData;
  csrf: string;
  timeZone?: string;
  editable: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, csrf, "team");
  const [editing, setEditing] = useState<GameSettings>();
  const [resetting, setResetting] = useState(false);
  const [values, setValues] = useState(() => toValues(messages.settings));
  const { settings, defaults, overrides, next } = messages;
  const patch = patchOf(editing ?? settings, values);
  const save = () =>
    write.mutate(
      { action: "settings-team", teamId, patch },
      {
        onSuccess: () => {
          setEditing(undefined);
          toast("Messages saved.");
        },
      },
    );
  const rowView = (row: Row) => {
    if (
      (!lineupEnabled &&
        ["roster_publish_minutes", "max_lines", "max_pairs"].includes(
          row.key,
        )) ||
      (!matchPositions && row.key === "max_pairs")
    )
      return null;
    const own = row.columns.some((column) => overrides.includes(column));
    const changed = own && row.text(defaults) !== row.text(settings);
    return (
      <div className="record" key={row.key}>
        <span className="record-label">
          <strong>
            {!matchPositions && row.key === "max_lines"
              ? SKATER_LINES
              : row.label}
          </strong>
        </span>
        <span className="record-value">
          {row.text(settings)}
          {changed && (
            <span className="muted">Default {row.text(defaults)}</span>
          )}
        </span>
      </div>
    );
  };
  return (
    <Panel
      className="team-messages"
      title="Messages"
      actions={
        editable && (
          <div className="actions">
            {overrides.length > 0 && (
              <Button
                variant="quiet"
                disabled={write.isPending}
                onClick={() => {
                  write.reset();
                  setResetting(true);
                }}
              >
                Use defaults
              </Button>
            )}
            <Button
              disabled={write.isPending}
              onClick={() => {
                write.reset();
                setValues(toValues(settings));
                setEditing(settings);
              }}
            >
              Edit
            </Button>
          </div>
        )
      }
    >
      <div className="record-list">
        {ROWS.filter((row) => !LINEUP_ROWS.includes(row.key)).map(rowView)}
      </div>
      {next && (
        <div className="record-list">
          <h3 className="message-group-heading">
            <Link
              to="/games/$gameId"
              params={{ gameId: next.id }}
              search={scopedSearch({}, guild)}
            >
              {dayLabel(next.starts_at, timeZone)}
              {next.opponent ? ` vs ${next.opponent}` : ""}
            </Link>
          </h3>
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
      <h3 className="message-group-heading">
        {lineupEnabled ? MESSAGE_CHOICE.lineupGroup : "Attendance"}
      </h3>
      <div className="record-list">
        {ROWS.filter((row) => LINEUP_ROWS.includes(row.key)).map(rowView)}
      </div>
      {editable && resetting && (
        <ConfirmDialog
          title={`Use defaults for ${teamName}?`}
          confirm="Use defaults"
          cancel="Keep settings"
          busy={write.isPending}
          error={write.error}
          onClose={() => setResetting(false)}
          onConfirm={() =>
            write.mutate(
              { action: "settings-team", teamId, useDefaults: true },
              {
                onSuccess: () => {
                  setResetting(false);
                  toast("Using defaults.");
                },
              },
            )
          }
        >
          <p>Replaces this team’s message and lineup settings.</p>
        </ConfirmDialog>
      )}
      {editable && editing && (
        <Modal
          title={`Messages · ${teamName}`}
          onClose={() => setEditing(undefined)}
          busy={write.isPending}
          footer={
            <Button
              type="submit"
              form="messages-form"
              variant="primary"
              disabled={write.isPending || Object.keys(patch).length === 0}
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
              lineupEnabled={lineupEnabled}
              matchPositions={matchPositions}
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
