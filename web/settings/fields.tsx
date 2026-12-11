import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  DUTY_NAMES,
  FETCH_SCOPE_NAMES,
  FIELD_LABELS,
  hourName,
  ROLE_SLOT_COPY,
  ROLE_UNSET,
  SLOT_COPY,
  UNKNOWN_CHANNEL,
  UNKNOWN_ROLE,
  WEEKDAY_NAMES,
} from "../../src/copy";
import {
  ROLE_REGISTRY,
  type RoleSlotId,
  type SlotId,
} from "../../src/core/module-registry";
import {
  type FieldKind,
  type SectionField,
  valueAt,
} from "../../src/core/sections";
import { PACKS } from "../../src/stick-puck/packs/index";
import type { GameSettings } from "../../src/team/settings";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import type { Choice } from "../client";
import {
  MessageFields,
  patchOf,
  toValues,
  type Values,
} from "../team/messages";
import { Button, Field, Modal, Options, SelectField } from "../ui";

/** What a control needs besides its own value. */
export type FieldEnv = {
  channels: Choice[];
  roles: Choice[];
  /** The server's message defaults, while Teams is on. */
  messages: GameSettings | null;
};
export type ControlProps = {
  field: SectionField;
  label: string;
  draft: unknown;
  onChange: (draft: unknown) => void;
  disabled: boolean;
  error?: string | null;
  env: FieldEnv;
  /** The choices the store gives a `choices` field, in words; they replace the field's own list. */
  options?: { value: string; label: string; parent?: string }[];
};
/**
 * How one kind of field is edited: its control, how a stored value becomes a draft, and how a
 * draft becomes the value saved. A new kind is one entry in `RENDERERS`; a kind with no entry is
 * left out of its panel (`unrenderable` names it).
 */
export type Renderer = {
  Control: (props: ControlProps) => ReactNode;
  toDraft?: (stored: unknown, env: FieldEnv) => unknown;
  toValue?: (draft: unknown, env: FieldEnv) => unknown;
  /** A stored value other than the one at the field's path. */
  stored?: (stored: unknown) => unknown;
  wide?: boolean;
};

/** Unset reads the same whether it is "", null or absent (as `validateSection` compares). */
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

/** The words that name a field; none for a field the copy does not name, which is then left out. */
export const fieldLabel = (field: SectionField): string | undefined =>
  field.kind === "channel" && field.slot
    ? SLOT_COPY[field.slot as SlotId].label
    : (field.kind === "role" || field.kind === "roles") && field.slot
      ? ROLE_SLOT_COPY[field.slot as RoleSlotId].label
      : FIELD_LABELS[field.id as keyof typeof FIELD_LABELS];

/** Words for the values of a `choice` field, by field. */
const CHOICES: Record<string, Record<string, string>> = {
  dutiesOn: DUTY_NAMES,
  fetchScope: FETCH_SCOPE_NAMES,
  area: Object.fromEntries(
    Object.entries(PACKS).map(([id, pack]) => [id, pack.name]),
  ),
};

const UNKNOWN_CHOICE = "Unknown";
const asText = (value: unknown) => (typeof value === "string" ? value : "");
const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];

/** A channel or role select shows a stored value Discord no longer has as unknown, and the person can replace it. */
const unknownShown = (
  options: Choice[],
  value: string,
  unknown: string,
  empty: string,
) => (
  <span>
    {value
      ? (options.find((item) => item.id === value)?.name ?? unknown)
      : empty}
  </span>
);
const choiceOptions = (options: Choice[]) =>
  options.map(({ id, name }) => ({ value: id, label: name }));
const Problem = ({ error }: { error?: string | null }) =>
  error ? <p className="field-error">{error}</p> : null;

function ChannelControl({
  label,
  draft,
  onChange,
  disabled,
  error,
  env,
}: ControlProps) {
  const value = asText(draft);
  return (
    <div className="stack">
      <SelectField
        label={label}
        value={value}
        onValueChange={onChange}
        options={choiceOptions(env.channels)}
        renderValue={(next) =>
          unknownShown(env.channels, next, UNKNOWN_CHANNEL, "None")
        }
        empty="None"
        disabled={disabled}
      />
      <Problem error={error} />
    </div>
  );
}

function RoleControl({
  label,
  draft,
  onChange,
  disabled,
  error,
  env,
  field,
}: ControlProps) {
  const value = asText(draft);
  const slot = ROLE_REGISTRY[field.slot as RoleSlotId];
  return (
    <div className="stack">
      <SelectField
        label={label}
        name={field.id}
        value={value}
        onValueChange={onChange}
        options={choiceOptions(env.roles)}
        renderValue={(next) =>
          unknownShown(
            env.roles,
            next,
            UNKNOWN_ROLE,
            slot ? ROLE_UNSET[slot.unset] : "None",
          )
        }
        empty={slot ? ROLE_UNSET[slot.unset] : "None"}
        disabled={disabled}
      />
      <Problem error={error} />
    </div>
  );
}

function RolesControl({
  label,
  draft,
  onChange,
  disabled,
  error,
  env,
  field,
}: ControlProps) {
  const [open, setOpen] = useState(false);
  const value = asList(draft);
  const [chosen, setChosen] = useState(value);
  const limit = ROLE_REGISTRY[field.slot as RoleSlotId]?.many ?? 1;
  const name = (id: string) =>
    env.roles.find((role) => role.id === id)?.name ?? UNKNOWN_ROLE;
  const names = value.map(name);
  const shown = [
    ...env.roles,
    ...chosen
      .filter((id) => !env.roles.some((role) => role.id === id))
      .map((id) => ({ id, name: UNKNOWN_ROLE })),
  ];
  return (
    <div className="field">
      <span className="field-label" id={`${field.id}-label`}>
        {label}
      </span>
      <button
        type="button"
        className="select-trigger"
        aria-labelledby={`${field.id}-label`}
        disabled={disabled}
        onClick={() => {
          setChosen(value);
          setOpen(true);
        }}
      >
        <span>
          {names.length
            ? `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`
            : "None"}
        </span>
        <ChevronDown size={16} aria-hidden />
      </button>
      <Problem error={error} />
      {open && (
        <Modal
          title={label}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(chosen);
                  setOpen(false);
                }}
              >
                Done
              </Button>
            </>
          }
        >
          <div className="stack">
            {shown.map(({ id, name: text }) => (
              <label key={id} className="check-row">
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  disabled={!chosen.includes(id) && chosen.length >= limit}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, id]
                        : chosen.filter((item) => item !== id),
                    )
                  }
                />
                {text}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function IntegerControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  return (
    <Field label={label} suffix={field.unit} error={error}>
      <input
        name={field.id}
        type="number"
        inputMode="numeric"
        min={field.min}
        max={field.max}
        required
        value={String(draft ?? "")}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

/** An hour of the day, said as a time: the select lists the field's own range. */
function HourControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  const { min = 0, max = 23 } = field;
  return (
    <div className="stack">
      <SelectField
        label={label}
        name={field.id}
        value={String(draft ?? "")}
        onValueChange={onChange}
        options={Array.from({ length: max - min + 1 }, (_, i) => ({
          value: String(min + i),
          label: hourName(min + i),
        }))}
        required
        disabled={disabled}
      />
      <Problem error={error} />
    </div>
  );
}

/** An integer field edited by something other than a number input, by field. */
const INTEGER_CONTROLS: Record<string, (props: ControlProps) => ReactNode> = {
  postHour: HourControl,
};

function BooleanControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  return (
    <div className="stack">
      <label className="check-row">
        <input
          type="checkbox"
          name={field.id}
          checked={draft === true}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
      <Problem error={error} />
    </div>
  );
}

const zoneName = (id: string) => {
  const city = id.split("/").pop()?.replaceAll("_", " ") ?? id;
  if (id === "UTC") return "UTC";
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: id,
    timeZoneName: "longGeneric",
  })
    .formatToParts(0)
    .find((item) => item.type === "timeZoneName")?.value;
  return part ? `${city} · ${part}` : city;
};
export const ZONES = [
  ...new Set([DEFAULT_TIMEZONE, "UTC", ...Intl.supportedValuesOf("timeZone")]),
]
  .map((id) => ({ id, name: zoneName(id) }))
  .sort((a, b) => a.name.localeCompare(b.name));

function ZoneControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  const value = asText(draft) || DEFAULT_TIMEZONE;
  const options = ZONES.some((zone) => zone.id === value)
    ? ZONES
    : [{ id: value, name: value }, ...ZONES];
  return (
    <Field label={label} className="zone-field" error={error}>
      <Options
        name={field.id}
        required
        value={value}
        options={options}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function TimeControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  return (
    <Field label={label} error={error}>
      <input
        name={field.id}
        type="time"
        required
        value={asText(draft)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function TextControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  return (
    <Field label={label} error={error}>
      <input
        name={field.id}
        type="text"
        value={asText(draft)}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

/** A `text` field edited by something other than a plain input, by field. */
const TEXT_CONTROLS: Record<string, (props: ControlProps) => ReactNode> = {
  timeZone: ZoneControl,
  quietStart: TimeControl,
  quietEnd: TimeControl,
};

function ChoiceControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  const names = CHOICES[field.id] ?? {};
  return (
    <div className="stack">
      <SelectField
        label={label}
        name={field.id}
        value={asText(draft)}
        onValueChange={onChange}
        options={(field.choices ?? []).map((value) => ({
          value,
          label: names[value] ?? value,
        }))}
        required={!field.optional}
        empty="None"
        disabled={disabled}
      />
      <Problem error={error} />
    </div>
  );
}

/** Several of a list: a checkbox for each, in the field's order, named in words. */
function ChoicesControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
  options,
}: ControlProps) {
  const chosen = asList(draft);
  const names = CHOICES[field.id] ?? {};
  const choices: NonNullable<ControlProps["options"]> =
    options ??
    (field.choices ?? []).map((value) => ({
      value,
      label: names[value] ?? UNKNOWN_CHOICE,
    }));
  return (
    <fieldset disabled={disabled} className="fieldset-plain">
      <legend className="field-label">{label}</legend>
      <div>
        {choices.map(({ value, label: words, parent }) => (
          <label
            key={value}
            className={parent ? "check-row check-row-nested" : "check-row"}
          >
            <input
              type="checkbox"
              name={field.id}
              value={value}
              // A choice under a ticked parent is followed with it.
              checked={
                chosen.includes(value) || (!!parent && chosen.includes(parent))
              }
              disabled={!!parent && chosen.includes(parent)}
              onChange={(event) =>
                onChange(
                  choices
                    .map((choice) => choice.value)
                    .filter((item) =>
                      item === value
                        ? event.target.checked
                        : chosen.includes(item),
                    ),
                )
              }
            />
            {words}
          </label>
        ))}
      </div>
      <Problem error={error} />
    </fieldset>
  );
}

/** One of the days the field allows, by name, in its order. */
function WeekdayControl({
  field,
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  return (
    <div className="stack">
      <SelectField
        label={label}
        name={field.id}
        value={String(draft ?? "")}
        onValueChange={onChange}
        options={(field.days ?? []).map((day) => ({
          value: String(day),
          label: WEEKDAY_NAMES[day] ?? String(day),
        }))}
        required={!field.optional}
        empty="None"
        disabled={disabled}
      />
      <Problem error={error} />
    </div>
  );
}

function MessagesControl({
  label,
  draft,
  onChange,
  disabled,
  error,
}: ControlProps) {
  return (
    <fieldset disabled={disabled} className="fieldset-plain">
      <legend className="field-label">{label}</legend>
      <MessageFields
        values={draft as Values}
        onChange={onChange}
        error={error ? { message: error } : undefined}
      />
    </fieldset>
  );
}

/** Every kind of field the pages can edit, by kind. */
export const RENDERERS: Partial<Record<FieldKind, Renderer>> = {
  channel: { Control: ChannelControl, toDraft: asText },
  role: { Control: RoleControl, toDraft: asText },
  roles: { Control: RolesControl, toDraft: asList },
  integer: {
    Control: (props) =>
      (INTEGER_CONTROLS[props.field.id] ?? IntegerControl)(props),
    toDraft: (stored) => String(stored ?? ""),
    toValue: (draft) => (draft === "" ? Number.NaN : Number(draft)),
  },
  boolean: {
    Control: BooleanControl,
    toDraft: (stored) => stored === true,
    wide: true,
  },
  text: {
    Control: (props) => (TEXT_CONTROLS[props.field.id] ?? TextControl)(props),
    toDraft: asText,
  },
  choice: { Control: ChoiceControl, toDraft: asText, wide: true },
  choices: {
    Control: ChoicesControl,
    toDraft: asList,
    wide: true,
  },
  weekday: {
    Control: WeekdayControl,
    toDraft: (stored) => (typeof stored === "number" ? String(stored) : ""),
    toValue: (draft) => (draft === "" ? null : Number(draft)),
  },
  messages: {
    Control: MessagesControl,
    wide: true,
    stored: () => ({}),
    toDraft: (_, env) => (env.messages ? toValues(env.messages) : undefined),
    toValue: (draft, env) =>
      env.messages ? patchOf(env.messages, draft as Values) : {},
  },
};

/** The renderer of a field's kind; none for a kind the pages do not know. */
export const rendererOf = (field: Pick<SectionField, "kind">) =>
  Object.hasOwn(RENDERERS, field.kind) ? RENDERERS[field.kind] : undefined;

/** The fields the pages cannot draw (no renderer for the kind, or no label), by id and kind: they are left out of their panel, never a crash and never shown by field name. */
export const unrenderable = (fields: readonly SectionField[]) =>
  fields
    .filter((field) => !rendererOf(field) || !fieldLabel(field))
    .map(({ id, kind }) => ({ id, kind }));

/** The stored value of a field in the settings read. */
export function storedValue(
  field: SectionField,
  source: { settings: unknown; own?: Record<string, Record<string, unknown>> },
  sectionId: string,
  renderer: Renderer,
) {
  return renderer.stored
    ? renderer.stored(undefined)
    : field.path
      ? valueAt(source.settings, field.path)
      : source.own?.[sectionId]?.[field.id];
}
export const draftOf = (stored: unknown, renderer: Renderer, env: FieldEnv) =>
  renderer.toDraft ? renderer.toDraft(stored, env) : stored;
export const valueOfDraft = (
  draft: unknown,
  renderer: Renderer,
  env: FieldEnv,
) => (renderer.toValue ? renderer.toValue(draft, env) : draft);
/** Whether a draft differs from the stored value, compared the way a save compares. */
export const isChanged = (
  field: SectionField,
  draft: unknown,
  stored: unknown,
  renderer: Renderer,
  env: FieldEnv,
) => {
  if (draft === undefined) return false;
  const value = valueOfDraft(draft, renderer, env);
  if (field.kind === "messages") return Object.keys(value as object).length > 0;
  const canon = (item: unknown) =>
    field.kind === "choices" && Array.isArray(item) ? [...item].sort() : item;
  return !same(canon(value), canon(stored));
};
