import {
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { Field, Options } from "./forms.js";

export function InlineEdit({
  label,
  value,
  options,
  disabled,
  required,
  onCommit,
  validate,
  className = "",
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  label: string;
  value: string;
  options?: readonly { id: string; name: string }[];
  disabled?: boolean;
  required?: boolean;
  validate?: (draft: string) => string | undefined;
  onCommit: (draft: string) => void | Promise<void>;
}) {
  const [edit, setEdit] = useState<{ original: string; draft: string }>();
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const control = useRef<HTMLInputElement | HTMLSelectElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const editing = !!edit;
  const stale = edit && edit.original !== value;
  const unavailable =
    edit && options && !options.some((item) => item.id === edit.draft);
  const blocked = pending || disabled || stale || unavailable;

  useLayoutEffect(() => {
    if (editing && !pending) control.current?.focus();
    else if (restore.current) {
      restore.current = false;
      opener.current?.focus();
    }
  }, [editing, pending]);

  function close() {
    restore.current = true;
    setEdit(undefined);
    setFailure("");
  }
  async function commit() {
    if (!edit || blocked) return;
    const error = validate?.(edit.draft);
    if (!control.current?.checkValidity() || error) {
      setFailure(error ?? "");
      control.current?.focus();
      return;
    }
    setPending(true);
    setFailure("");
    try {
      await onCommit(edit.draft);
      close();
    } catch {
      setFailure("Couldn’t save. Try again.");
    } finally {
      setPending(false);
    }
  }
  function onKeyDown(
    event: KeyboardEvent<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >,
  ) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!pending) close();
    } else if (
      event.key === "Enter" &&
      event.target instanceof HTMLInputElement
    ) {
      event.preventDefault();
      void commit();
    }
  }

  const inputProps = {
    ref: (node: HTMLInputElement | HTMLSelectElement | null) => {
      control.current = node;
    },
    onKeyDown,
    value: edit?.draft,
    required,
    disabled: disabled || pending,
    onChange(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
      if (!edit) return;
      setFailure("");
      setEdit({ ...edit, draft: event.currentTarget.value });
    },
  };
  const display =
    options?.find((item) => item.id === value)?.name ?? (options ? "" : value);
  return (
    <div className={`inline-edit ${className}`} {...props}>
      {edit ? (
        <div className="inline-edit__form" aria-busy={pending}>
          <Field
            label={label}
            error={
              stale
                ? "Changed elsewhere. Cancel to reload."
                : unavailable
                  ? "Choose another option."
                  : failure
            }
          >
            {options ? (
              <Options
                {...inputProps}
                options={options}
                empty={unavailable ? "Choose" : undefined}
              />
            ) : (
              <input {...inputProps} />
            )}
          </Field>
          <div className="actions">
            <Button
              variant="primary"
              aria-label={`Save ${label}`}
              onKeyDown={onKeyDown}
              aria-disabled={blocked || undefined}
              onClick={blocked ? undefined : commit}
            >
              Save
            </Button>
            <Button
              aria-label={`Cancel ${label}`}
              onKeyDown={onKeyDown}
              aria-disabled={pending || undefined}
              onClick={pending ? undefined : close}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="spread">
          <div className="inline-edit__value">
            <strong>{label}</strong>
            <span>{display || "None"}</span>
          </div>
          <Button
            ref={opener}
            aria-label={`Edit ${label}`}
            disabled={disabled}
            onClick={() => setEdit({ original: value, draft: value })}
          >
            Edit
          </Button>
        </div>
      )}
    </div>
  );
}
