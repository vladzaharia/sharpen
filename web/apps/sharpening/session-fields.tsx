import { DateField } from "../../../packages/ui/src";
import { fieldZone } from "../../team/format";
import { Field, Options } from "../../ui";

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
}: {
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
          label="Date"
          name="date"
          value={date}
          onValueChange={onDate}
          error={errors.date}
          disabled={disabled}
          required={required}
        />
      </div>
      <div className="grind-sessions__field" data-blank={!time || undefined}>
        <DateField
          label="Time"
          suffix={fieldZone(zone, date)}
          name="time"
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
  return (
    <Field label="Channel" error={error}>
      <Options
        name="channelId"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        options={[
          ...(gone
            ? [{ id: gone, name: "Current channel" }]
            : value
              ? []
              : [{ id: "", name: "Choose a channel" }]),
          ...channels.map((item) => ({ ...item, name: `#${item.name}` })),
        ]}
        disabled={disabled}
      />
    </Field>
  );
}
