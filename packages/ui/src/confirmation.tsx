import {
  type ComponentProps,
  type ReactElement,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { Notice } from "./feedback.js";
import { Field, Form } from "./forms.js";
import { ConfirmDialog } from "./layers.js";
import { Popover } from "./popups.js";

/** A short, reversible action. Keep the outcome and the open state with
 * the caller so a rejected action can be retried in place. */
export function Popconfirm({
  title,
  trigger,
  open,
  onOpenChange,
  onConfirm,
  confirm,
  cancel = "Cancel",
  children,
  busy = false,
  disabled = false,
  error,
  tone = "primary",
}: Omit<ComponentProps<typeof ConfirmDialog>, "onClose"> & {
  trigger: ReactElement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const safe = useRef<HTMLButtonElement>(null);
  return (
    <Popover
      label={title}
      trigger={trigger}
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      initialFocus={safe}
      align="start"
    >
      <strong>{title}</strong>
      {children}
      {error && <Notice tone="error">{error.message}</Notice>}
      <div className="actions">
        <Button ref={safe} disabled={busy} onClick={() => onOpenChange(false)}>
          {cancel}
        </Button>
        <Button variant={tone} disabled={busy || disabled} onClick={onConfirm}>
          {confirm}
        </Button>
      </div>
    </Popover>
  );
}

type ExactConfirmation = Omit<
  ComponentProps<typeof ConfirmDialog>,
  "tone" | "onConfirm"
> & {
  name: string;
  onConfirm: (name: string) => void;
};

/** Require a fresh entry when the object changes while the dialog is open. */
export function NameConfirmation(props: ExactConfirmation) {
  return <NamePrompt key={props.name} {...props} />;
}

function NamePrompt({
  name,
  onConfirm,
  children,
  ...dialog
}: ExactConfirmation) {
  const [typed, setTyped] = useState("");
  const matches = name.trim().length > 0 && typed === name;
  function submit() {
    if (matches && !dialog.disabled && !dialog.busy) onConfirm(name);
  }
  return (
    <ConfirmDialog
      {...dialog}
      tone="danger"
      onConfirm={submit}
      disabled={!matches || dialog.disabled}
    >
      {children}
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label={`Type “${name}”`}>
          <input
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            name="confirmation"
            required
            disabled={dialog.busy}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
      </Form>
    </ConfirmDialog>
  );
}
