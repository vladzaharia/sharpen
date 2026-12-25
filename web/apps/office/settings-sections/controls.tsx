import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  Button,
  Checkbox,
  Empty,
  Field,
  Fieldset,
  Segmented,
} from "../../../../packages/ui/src";
import { KIND_NAMES, WEEKDAY_NAMES } from "../../../../src/copy";
import { DEFAULT_TIMEZONE, zoneLabel } from "../../../../src/zones";
import { CHOICES, type ControlProps, ZONES } from "../../../settings/fields";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import css from "./extra.css?url";
import { rinkCount } from "./reads";

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];

/** The list in the order of its choices, with one of them put on or off. */
const toggled = (
  choices: NonNullable<ControlProps["options"]>,
  chosen: string[],
  value: string,
  on: boolean,
) =>
  choices
    .map((choice) => choice.value)
    .filter((item) => (item === value ? on : chosen.includes(item)));

/** The rinks to follow: how many, all of them at once, and each region under its own row. */
function Follow({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
  options = [],
}: ControlProps) {
  const chosen = list(draft);
  const tops = options.filter((choice) => !choice.parent);
  const every = tops.every((choice) => chosen.includes(choice.value));
  const rinks = rinkCount(options, chosen);
  const box = (choice: (typeof options)[number], under = false) => (
    <Checkbox
      key={choice.value}
      name={field.id}
      value={choice.value}
      label={choice.label}
      checked={under || chosen.includes(choice.value)}
      disabled={disabled || under}
      onCheckedChange={(on) =>
        onChange(toggled(options, chosen, choice.value, on))
      }
    />
  );
  return (
    <Fieldset label={label} hideLabel error={error} disabled={disabled}>
      <Styles href={css} />
      <div className="office-extra__rinks-head">
        <span>
          {rinks} {rinks === 1 ? "rink" : "rinks"}
        </span>
        <Button
          disabled={disabled || !tops.length}
          onClick={() =>
            onChange(every ? [] : tops.map((choice) => choice.value))
          }
        >
          {every ? "None" : "All"}
        </Button>
      </div>
      <div className="office-extra__rinks">
        {tops.map((top) => {
          const inside = options.filter((c) => c.parent === top.value);
          return inside.length ? (
            <Region
              key={top.value}
              name={top.label}
              field={field.id}
              value={top.value}
              whole={chosen.includes(top.value)}
              on={inside.filter((c) => chosen.includes(c.value)).length}
              total={inside.length}
              disabled={disabled}
              onWhole={(on) =>
                onChange(toggled(options, chosen, top.value, on))
              }
            >
              {inside.map((c) => box(c, chosen.includes(top.value)))}
            </Region>
          ) : (
            box(top)
          );
        })}
      </div>
    </Fieldset>
  );
}

function Region({
  name,
  field,
  value,
  whole,
  on,
  total,
  disabled,
  onWhole,
  children,
}: {
  name: string;
  field: string;
  value: string;
  whole: boolean;
  on: number;
  total: number;
  disabled?: boolean;
  onWhole: (on: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(!whole && on > 0);
  const id = useId();
  return (
    <div className="office-extra__rinks-region">
      <Checkbox
        name={field}
        value={value}
        label={name}
        checked={whole}
        indeterminate={!whole && on > 0}
        disabled={disabled}
        onCheckedChange={onWhole}
      />
      <button
        type="button"
        className="office-extra__rinks-unfold"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${name} rinks`}
        onClick={() => setOpen(!open)}
      >
        {whole ? total : on} of {total}
        <ChevronDown aria-hidden />
      </button>
      <div className="office-extra__rinks-under" id={id} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** The extra groups posted, each under its own kind of ice. */
function Groups({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
  options = [],
}: ControlProps) {
  const chosen = list(draft);
  return (
    <Fieldset label={label} hideLabel error={error} disabled={disabled}>
      <Styles href={css} />
      {(["stick-puck", "drop-in"] as const).map((kind) => {
        const own = options.filter((c) => c.value.startsWith(`${kind}:`));
        if (!own.length) return null;
        return (
          <div className="office-extra__groups" key={kind}>
            <strong>{KIND_NAMES[kind]}</strong>
            <div>
              {own.map((choice) => (
                <Checkbox
                  key={choice.value}
                  name={field.id}
                  value={choice.value}
                  label={choice.label.split(" · ").at(-1) ?? choice.label}
                  aria-label={choice.label}
                  checked={chosen.includes(choice.value)}
                  disabled={disabled}
                  onCheckedChange={(on) =>
                    onChange(toggled(options, chosen, choice.value, on))
                  }
                />
              ))}
            </div>
          </div>
        );
      })}
    </Fieldset>
  );
}

/** A short list of answers, all in view. */
function Answers({
  props,
  options,
  value,
  read,
}: {
  props: ControlProps;
  options: { value: string; label: string }[];
  value: string;
  read: (value: string) => string;
}) {
  const { field, label, onChange, disabled, error } = props;
  return (
    <>
      <Styles href={css} />
      <div className="office-extra__answers">
        <Segmented
          label={label}
          hideLabel
          name={field.id}
          options={options}
          value={value}
          onValueChange={(next) => onChange(read(next))}
          disabled={disabled}
          error={error}
        />
      </div>
    </>
  );
}

/** The controls of this page's own settings; nothing for every other one. */
/** The zone as a row that opens a searched list, as Setup asks it. */
function Zone({ label, draft, onChange, disabled, error }: ControlProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const id = useId();
  const value = String(draft ?? "") || DEFAULT_TIMEZONE;
  const wanted = query.trim().toLocaleLowerCase();
  const shown = ZONES.filter((zone) =>
    zone.name.toLocaleLowerCase().includes(wanted),
  );
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  return (
    <>
      <button
        type="button"
        className="office-form__choose"
        aria-haspopup="dialog"
        aria-label={label}
        aria-describedby={`${id}-value${error ? ` ${id}-error` : ""}`}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span id={`${id}-value`}>{zoneLabel(value)}</span>
        <ChevronRight aria-hidden />
      </button>
      {error && (
        <p className="field-error" id={`${id}-error`}>
          {error}
        </p>
      )}
      {open && !disabled && (
        <Task title={label} onClose={close}>
          <Field label="Find a time zone">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </Field>
          {shown.length ? (
            <div className="setting-choices">
              {shown.map((zone) => (
                <label className="check-row" key={zone.id}>
                  <input
                    type="radio"
                    name={id}
                    value={zone.id}
                    checked={zone.id === value}
                    onChange={() => onChange(zone.id)}
                    // Arrow keys also click a radio, with no detail; only a press closes.
                    onClick={(event) => event.detail && close()}
                    onKeyDown={(event) => event.key === "Enter" && close()}
                  />
                  <span>{zone.name}</span>
                </label>
              ))}
            </div>
          ) : (
            <Empty
              action={
                <Button onClick={() => setQuery("")}>Clear search</Button>
              }
            >
              No matches.
            </Empty>
          )}
        </Task>
      )}
    </>
  );
}

export function sectionControl(props: ControlProps) {
  const { field, draft } = props;
  switch (field.id) {
    case "timeZone":
      return <Zone {...props} />;
    case "follow":
      return <Follow {...props} />;
    case "groups":
      return <Groups {...props} />;
    case "area": {
      const areas = field.choices ?? [];
      if (areas.length > 4) return;
      return (
        <Answers
          props={props}
          value={String(draft ?? "") || "none"}
          read={(value) => (value === "none" ? "" : value)}
          options={[
            { value: "none", label: "None" },
            ...areas.map((value) => ({
              value,
              label: CHOICES[field.id]?.[value] ?? value,
            })),
          ]}
        />
      );
    }
    case "postDay": {
      const days = field.days ?? [];
      if (days.length > 5) return;
      return (
        <Answers
          props={props}
          value={String(draft ?? "")}
          read={(value) => value}
          options={days.map((day) => ({
            value: String(day),
            label: (WEEKDAY_NAMES[day] ?? String(day)).slice(0, 3),
          }))}
        />
      );
    }
  }
}
