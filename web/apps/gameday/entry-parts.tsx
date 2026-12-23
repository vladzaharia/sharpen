import { CircleAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button, Field } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { Task } from "../../shell/side";
import { zoneLabel } from "../../team/format";

/** The one task of the calendar's entries: its form, what was refused above
 * the button, and the button across the whole width. */
export function EntrySheet({
  title,
  form,
  action,
  onForce,
  refusal,
  busy,
  disabled,
  fact,
  unsaved,
  onClose,
  children,
}: {
  title: string;
  form: string;
  action: string;
  /** The button then no longer submits: Enter in a field never says yes twice. */
  onForce?: () => void;
  refusal?: string | null;
  busy: boolean;
  disabled?: boolean;
  fact?: string;
  /** Whether closing would lose something: not every control is a typed field. */
  unsaved: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Task
      title={title}
      fact={fact}
      busy={busy}
      unsaved={unsaved}
      onClose={onClose}
      className={`rally-entry${refusal ? " rally-entry--refused" : ""}`}
      footer={
        <>
          {refusal && (
            <p className="rally-entry__refused" role="alert">
              <CircleAlert size={20} strokeWidth={2.6} aria-hidden />
              <span>{refusal}</span>
            </p>
          )}
          <Button
            key={onForce ? "force" : "send"}
            type={onForce ? "button" : "submit"}
            form={onForce ? undefined : form}
            onClick={onForce}
            variant="primary"
            size="big"
            disabled={busy || disabled}
          >
            {action}
          </Button>
        </>
      }
    >
      {children}
    </Task>
  );
}

export const GAME_KINDS = [
  { value: "game", label: "Game" },
  { value: "scrimmage", label: "Scrimmage" },
  { value: "practice", label: "Practice" },
] as const;

export function KindSlab<K extends string>({
  label,
  options,
  value,
  onChange,
}: Pick<
  ComponentProps<typeof Slab<K>>,
  "label" | "options" | "value" | "onChange"
>) {
  return (
    <Slab
      className="rally-entry__kinds"
      label={label}
      options={options}
      value={value}
      onChange={onChange}
    />
  );
}

export const Pair = ({ children }: { children: ReactNode }) => (
  <div className="rally-entry__pair">{children}</div>
);

/** Whoever is elsewhere reads the zone; at home the hour alone is enough. */
export function timeLabel(word: string, zone: string, date?: string) {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return here === zone ? word : `${word}, ${zoneLabel(zone, date)}`;
}

/** The clocks go back: which of the two hours is meant. */
export function FoldSlab({
  twice,
  value,
  onChange,
}: {
  twice: { label: string; choices: { value: string; label: string }[] };
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="rally-entry__fold">
      <b aria-hidden>{twice.label}</b>
      <Slab
        label={twice.label}
        options={twice.choices}
        value={value || null}
        onChange={onChange}
      />
    </div>
  );
}

export function MinutesField({
  label,
  error,
  ...input
}: { label: string; error?: string | null } & Pick<
  ComponentProps<"input">,
  "min" | "max" | "placeholder" | "value" | "onChange"
>) {
  return (
    <Field label={label} suffix="min" error={error}>
      <input type="number" inputMode="numeric" {...input} />
    </Field>
  );
}
