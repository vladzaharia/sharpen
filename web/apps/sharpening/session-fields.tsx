import { useState } from "react";
import { DateField } from "../../../packages/ui/src";
import { PickField } from "../../shell/pick-field";
import { ServerPick } from "../../shell/pick-server";
import { fieldZone } from "../../team/format";
import { Field } from "../../ui";

/** The day and the hour of a session. One that is not set yet looks empty. */
export function WhenFields({
  date,
  time,
  zone,
  onDate,
  onTime,
  errors = {},
  disabled,
  required,
  labels = ["Date", "Time"],
  names = ["date", "time"],
}: {
  /** Another day and hour of the same form, under its own words. */
  labels?: [string, string];
  names?: [string, string];
  date: string;
  time: string;
  zone: string;
  onDate: (date: string) => void;
  onTime: (time: string) => void;
  errors?: { date?: string; time?: string };
  disabled?: boolean;
  required?: boolean;
}) {
  return (
    <>
      <div className="grind-sessions__field" data-blank={!date || undefined}>
        <DateField
          label={labels[0]}
          name={names[0]}
          value={date}
          onValueChange={onDate}
          error={errors.date}
          disabled={disabled}
          required={required}
        />
      </div>
      <div className="grind-sessions__field" data-blank={!time || undefined}>
        <DateField
          label={labels[1]}
          suffix={fieldZone(zone, date)}
          name={names[1]}
          type="time"
          value={time}
          onValueChange={onTime}
          date={date}
          timeZone={zone}
          error={errors.time}
          disabled={disabled}
          required={required}
        />
      </div>
    </>
  );
}

/** The channel a session is posted in. `gone` is one that is no longer in the list. */
export function ChannelField({
  value,
  channels,
  gone,
  onChange,
  error,
  disabled,
}: {
  value: string;
  channels: { id: string; name: string }[];
  gone?: string;
  onChange: (channelId: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rows = [
    ...(gone ? [{ id: gone, name: "Current channel", closed: true }] : []),
    ...channels.map((item) => ({ id: item.id, name: `#${item.name}` })),
  ];
  return (
    <>
      <PickField
        label="Channel"
        name="channelId"
        value={rows.find((row) => row.id === value)?.name ?? "Choose a channel"}
        error={error}
        disabled={disabled}
        onClick={() => setOpen(true)}
      />
      {open && (
        <ServerPick
          what="channel"
          title="Channel"
          rows={rows}
          opened={value ? [value] : []}
          onClose={() => setOpen(false)}
          onDone={([id]) => {
            if (id) onChange(id);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The role that books before everyone else. */
export function RoleField({
  value,
  roles,
  onChange,
  error,
  disabled,
}: {
  value: string;
  roles: { id: string; name: string }[];
  onChange: (roleId: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rows = roles.map((item) => ({ id: item.id, name: `@${item.name}` }));
  return (
    <>
      <PickField
        label="Books first"
        name="priorityRoleId"
        value={rows.find((row) => row.id === value)?.name ?? "Nobody"}
        error={error}
        disabled={disabled}
        onClick={() => setOpen(true)}
      />
      {open && (
        <ServerPick
          what="role"
          title="Books first"
          none="Nobody"
          rows={rows}
          opened={value ? [value] : []}
          onClose={() => setOpen(false)}
          onDone={([id = ""]) => {
            onChange(id);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
