import { ChevronRight, CircleAlert, Lock } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  Button,
  Checkbox,
  Field,
  Fieldset,
  NumberField,
  Options,
  Segmented,
  SelectField,
  Switch,
  TextField,
} from "../../../packages/ui/src";
import { hourName, WEEKDAY_NAMES } from "../../../src/copy";
import type { SectionField } from "../../../src/core/sections";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { DiscordPicker, discordValue } from "../../settings/controls";
import {
  CHOICES,
  type ControlProps,
  fieldSummary,
  type Renderer,
  ZONES,
} from "../../settings/fields";
import { sectionControl } from "./settings-sections/controls";

const text = (value: unknown) => String(value ?? "");
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
const isTime = (field: SectionField) =>
  field.id === "quietStart" || field.id === "quietEnd";
const isNumber = (field: SectionField) =>
  field.kind === "integer" && field.id !== "postHour";

/** How a row lies: a number with its steppers, a choice, a switch at the end, or the whole width. */
export type Shape = "number" | "pick" | "switch" | "checks" | "text" | "wide";
export const shapeOf = (field: SectionField): Shape =>
  field.kind === "messages"
    ? "wide"
    : field.kind === "boolean"
      ? "switch"
      : field.kind === "choices"
        ? "checks"
        : isNumber(field)
          ? "number"
          : field.kind === "text" && field.id !== "timeZone" && !isTime(field)
            ? "text"
            : "pick";

/** Why a typed value cannot be saved, in words; nothing when it can. */
export function problemOf(field: SectionField, draft: unknown) {
  const value = text(draft).trim();
  if (isNumber(field)) {
    if (!value && field.optional) return;
    const { min, max } = field;
    const number = Number(value);
    if (
      value &&
      Number.isInteger(number) &&
      number >= (min ?? number) &&
      number <= (max ?? number)
    )
      return;
    return min !== undefined && max !== undefined
      ? `From ${min} to ${max}`
      : min !== undefined
        ? `${min} or more`
        : max !== undefined
          ? `${max} or less`
          : "A whole number";
  }
  if (isTime(field) && !value) return "Choose a time";
}

function Chooser(props: ControlProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className="office-form__choose"
        aria-haspopup="dialog"
        aria-label={props.label}
        aria-describedby={`${id}-value${props.error ? ` ${id}-error` : ""}`}
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        <span id={`${id}-value`}>{discordValue(props)}</span>
        <ChevronRight aria-hidden />
      </button>
      {props.error && (
        <p className="field-error" id={`${id}-error`}>
          {props.error}
        </p>
      )}
      {open && !props.disabled && (
        <DiscordPicker
          {...props}
          close={close}
          error={undefined}
          commit={(value) => {
            props.onChange(value);
            close();
          }}
        />
      )}
    </>
  );
}

/** Several of a list, each named in words; a choice under a ticked parent goes with it. */
function Checks({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
  options,
}: ControlProps) {
  const chosen = list(draft);
  const names = CHOICES[field.id] ?? {};
  const choices: NonNullable<ControlProps["options"]> =
    options ??
    (field.choices ?? []).map((value) => ({
      value,
      label: names[value] ?? "Unknown",
    }));
  return (
    <Fieldset label={label} hideLabel error={error} disabled={disabled}>
      <div className="office-form__checks">
        {choices.map(({ value, label: words, parent }) => {
          const under = !!parent && chosen.includes(parent);
          return (
            <Checkbox
              key={value}
              className={parent ? "office-form__checks-under" : undefined}
              name={field.id}
              value={value}
              label={words}
              checked={under || chosen.includes(value)}
              disabled={disabled || under}
              onCheckedChange={(checked) =>
                onChange(
                  choices
                    .map((choice) => choice.value)
                    .filter((item) =>
                      item === value ? checked : chosen.includes(item),
                    ),
                )
              }
            />
          );
        })}
      </div>
    </Fieldset>
  );
}

function Pick({
  props,
  options,
}: {
  props: ControlProps;
  options: { value: string; label: string }[];
}) {
  const { field, label, draft, onChange, disabled, error } = props;
  return (
    <>
      <SelectField
        label={label}
        hideLabel
        name={field.id}
        value={text(draft)}
        onValueChange={onChange}
        options={options}
        required={field.id === "postHour" || !field.optional}
        empty="None"
        disabled={disabled}
      />
      {error && <p className="field-error">{error}</p>}
    </>
  );
}

/** The control of one row. The row says its name, so the control only speaks it. */
function Control({
  props,
  renderer,
}: {
  props: ControlProps;
  renderer: Renderer;
}) {
  const { field, label, draft, onChange, disabled, error } = props;
  const native = { label, hideLabel: true, name: field.id, disabled, error };
  if (field.slot) return <Chooser {...props} />;
  const own = sectionControl(props);
  if (own) return own;
  if (isNumber(field))
    return (
      <NumberField
        {...native}
        inputMode="numeric"
        min={field.min}
        max={field.max}
        required={!field.optional}
        value={text(draft)}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  if (field.id === "postHour") {
    const { min = 0, max = 23 } = field;
    return (
      <Pick
        props={props}
        options={Array.from({ length: max - min + 1 }, (_, at) => ({
          value: String(min + at),
          label: hourName(min + at),
        }))}
      />
    );
  }
  if (field.id === "timeZone") {
    const value = text(draft) || DEFAULT_TIMEZONE;
    return (
      <Field label={label} className="ui-label-hidden" error={error}>
        <Options
          name={field.id}
          required
          value={value}
          options={
            ZONES.some((zone) => zone.id === value)
              ? ZONES
              : [{ id: value, name: value }, ...ZONES]
          }
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
    );
  }
  switch (field.kind) {
    case "text":
      return (
        <TextField
          {...native}
          type={isTime(field) ? "time" : "text"}
          required={isTime(field)}
          value={text(draft)}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      );
    case "choice": {
      const options = (field.choices ?? []).map((value) => ({
        value,
        label: CHOICES[field.id]?.[value] ?? value,
      }));
      // Three short levels stand side by side, each in view.
      return field.id === "fetchScope" ? (
        <Segmented
          {...native}
          value={text(draft)}
          onValueChange={onChange}
          options={options}
        />
      ) : (
        <Pick props={props} options={options} />
      );
    }
    case "weekday":
      return (
        <Pick
          props={props}
          options={(field.days ?? []).map((day) => ({
            value: String(day),
            label: WEEKDAY_NAMES[day] ?? String(day),
          }))}
        />
      );
    case "choices":
      return <Checks {...props} />;
    default:
      return <renderer.Control {...props} />;
  }
}

/** What somebody else saved in the meantime, and what was typed here. */
export type Conflict = { label: string; saved: string; mine: string };

const short = (value: string) => value.length <= 18;

function Stale({
  conflict,
  named,
  onUse,
  onKeep,
}: {
  conflict: Conflict;
  /** The row holds several settings: say which one. */
  named: boolean;
  onUse: () => void;
  onKeep: () => void;
}) {
  return (
    <div className="office-form__stale" data-night="" role="alert">
      <CircleAlert aria-hidden />
      <strong>
        {named
          ? `${conflict.label}: somebody else just set ${conflict.saved}`
          : `Somebody else just set ${conflict.saved}`}
      </strong>
      <span className="office-form__stale-do">
        <Button onClick={onUse}>
          {short(conflict.saved) ? `Use ${conflict.saved}` : "Use saved"}
        </Button>
        <Button onClick={onKeep}>
          {short(conflict.mine) ? `Keep ${conflict.mine}` : "Keep mine"}
        </Button>
      </span>
    </div>
  );
}

export type RowView = {
  field: SectionField;
  renderer: Renderer;
  props: ControlProps;
  saved: unknown;
  altered: boolean;
  editable: boolean;
  conflict?: Conflict;
};

export function SettingRow({
  row,
  error,
  onBlur,
  onUse,
  onKeep,
}: {
  row: RowView;
  error?: string;
  onBlur: () => void;
  onUse: () => void;
  onKeep: () => void;
}) {
  const { field, renderer, props, altered, editable, conflict, saved } = row;
  const shape = shapeOf(field);
  const unit = shape === "number" ? field.unit : undefined;
  const before = { ...props, draft: saved };
  const was =
    altered && (shape === "number" || shape === "pick" || shape === "text")
      ? shape === "number"
        ? text(saved) || "none"
        : fieldSummary(before)
      : undefined;
  const stale = conflict && (
    <Stale
      conflict={conflict}
      named={shape === "wide"}
      onUse={onUse}
      onKeep={onKeep}
    />
  );
  const state = {
    className: "office-form__row",
    "data-shape": editable ? shape : shape === "wide" ? shape : "locked",
    "data-changed": altered || undefined,
    "data-row": field.id,
  };
  const control: ReactNode = (
    <Control props={{ ...props, error }} renderer={renderer} />
  );
  if (shape === "wide")
    return (
      <div {...state}>
        {control}
        {stale}
      </div>
    );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: leaving any control of the row checks what was typed
    <div {...state} onBlur={onBlur}>
      <span
        className="office-form__row-name"
        aria-hidden={editable && shape !== "switch" ? true : undefined}
      >
        <strong>{props.label}</strong>
        {(was || unit) && (
          <small>
            {unit && <span className="office-form__row-unit">{unit}</span>}
            {was && <span>Was {was}</span>}
          </small>
        )}
      </span>
      <div className="office-form__row-control">
        {editable ? (
          shape === "switch" ? (
            <Switch
              name={field.id}
              label={props.label}
              hideLabel
              checked={props.draft === true}
              disabled={props.disabled}
              error={error}
              onCheckedChange={props.onChange}
            />
          ) : (
            control
          )
        ) : (
          <span className="office-settings__locked">
            <Lock aria-hidden />
            {fieldSummary(props)}
          </span>
        )}
        {editable && unit && (
          <span className="office-form__row-suffix">{unit}</span>
        )}
      </div>
      {stale}
    </div>
  );
}
