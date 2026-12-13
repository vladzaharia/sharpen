import { Check, X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "./buttons.js";
import { InFlight } from "./feedback.js";
import { Form } from "./forms.js";

type Props = {
  children: ReactNode;
  label: string;
  stale: boolean;
  validate: (fields: FormData) => string | undefined;
  commit: (fields: FormData) => void | Promise<void>;
  close: () => void;
};

export function GridEdit({
  label,
  children,
  stale,
  validate,
  commit,
  close,
}: Props) {
  const editor = useRef<HTMLFormElement>(null);
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState("");
  useLayoutEffect(() => {
    if (pending || (!issue && editor.current?.contains(document.activeElement)))
      return;
    const control = editor.current?.querySelector<HTMLElement>(
      'input:enabled:not([type="hidden"]),select:enabled,textarea:enabled,button:enabled:not([aria-disabled="true"])',
    );
    control?.focus({ preventScroll: true });
  }, [pending, issue]);
  async function save(fields: FormData) {
    if (saving.current || stale) return;
    const message = validate(fields);
    if (message) {
      setIssue(message);
      return;
    }
    saving.current = true;
    setPending(true);
    setIssue("");
    try {
      await commit(fields);
      if (editor.current) close();
    } catch {
      setIssue("Couldn’t save. Try again.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return (
    <Form
      ref={editor}
      aria-label={`Edit ${label}`}
      className="ui-data-editor"
      onChange={() => setIssue("")}
      onSubmit={(event) => {
        event.preventDefault();
        void save(new FormData(event.currentTarget));
      }}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving.current) close();
      }}
    >
      <fieldset disabled={pending || stale}>{children}</fieldset>
      {(stale || issue) && (
        <p role="alert" className="field-error">
          {stale ? "Value changed. Close and reopen." : issue}
        </p>
      )}
      <div className="actions">
        <IconButton
          type="submit"
          label={`Save ${label}`}
          aria-disabled={pending || stale}
          variant="primary"
        >
          {pending ? (
            <InFlight>{null}</InFlight>
          ) : (
            <Check size={18} aria-hidden />
          )}
        </IconButton>
        <IconButton
          label={`Cancel editing ${label}`}
          disabled={pending}
          onClick={close}
        >
          <X size={18} aria-hidden />
        </IconButton>
      </div>
    </Form>
  );
}
