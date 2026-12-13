import { Paperclip } from "lucide-react";
import { type Ref, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./buttons.js";
import { InFlight } from "./feedback.js";
import { Form } from "./forms.js";
import { TextArea } from "./input-fields.js";
import { useControlRef } from "./input-state.js";
import { Attachments } from "./message-sources.js";

type Props = {
  label: string;
  value: string;
  onValueChange: (draft: string) => void;
  onSend: (text: string, files: readonly File[]) => void;
  suggestions?: readonly string[];
  reply?: { quote: string; onCancel: () => void };
  uploads?: {
    accept?: string;
    error?: string | null;
    files: readonly File[];
    onFilesChange: (files: File[]) => void;
  };
  disabled?: boolean;
  pending?: boolean;
  onCancel?: () => void;
  error?: string | null;
  ref?: Ref<HTMLTextAreaElement>;
};
function identity(file: File) {
  return JSON.stringify([file.name, file.type, file.size, file.lastModified]);
}

/** The caller owns the draft and attachments, including when a send fails.
 * Enter stays a newline. Explicit send shortcuts also validate the form. */
export function MessageComposer({
  label,
  value,
  onValueChange,
  onSend,
  suggestions,
  reply,
  uploads,
  disabled,
  pending,
  error,
  onCancel,
  ref,
}: Props) {
  const input = useControlRef(ref);
  const picker = useRef<HTMLInputElement>(null);
  const attach = useRef<HTMLButtonElement>(null);
  const [empty, invalid] = useState(false);
  const files = uploads?.files ?? [];
  const locked = disabled || pending;
  const issue = useId();
  const failed = uploads?.error;
  useLayoutEffect(() => {
    if (failed && !locked && document.activeElement === input.current)
      attach.current?.focus();
  }, [failed, input, locked]);

  function edit(text: string) {
    invalid(false);
    onValueChange(text);
  }
  function stopReply() {
    if (!reply || locked) return;
    reply.onCancel();
    input.current?.focus();
  }
  return (
    <Form
      className="ui-composer"
      aria-label={label}
      aria-busy={pending || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (locked) return;
        const text = value.trim();
        input.current?.focus();
        if (!text && !files.length) {
          invalid(true);
          return;
        }
        onSend(text, files);
      }}
    >
      {reply && (
        <div className="ui-composer-reply">
          <blockquote>{reply.quote}</blockquote>
          <Button variant="quiet" disabled={locked} onClick={stopReply}>
            Cancel reply
          </Button>
        </div>
      )}
      <TextArea
        grow
        rows={2}
        label={label}
        ref={input}
        value={value}
        disabled={disabled}
        readOnly={pending}
        required={!files.length}
        error={
          error ||
          (empty && !value.trim() && !files.length
            ? "Enter a message."
            : undefined)
        }
        onChange={(event) => edit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.defaultPrevented || locked)
            return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            if (!event.repeat) event.currentTarget.form?.requestSubmit();
          } else if (event.key === "Escape" && reply) {
            event.preventDefault();
            event.stopPropagation();
            stopReply();
          }
        }}
      />
      {uploads && (
        <Attachments
          items={files.map((file) => ({
            id: identity(file),
            name: file.name,
            size: file.size,
          }))}
          disabled={locked}
          onRemove={(index) => {
            uploads.onFilesChange(files.filter((_, i) => i !== index));
            attach.current?.focus();
          }}
        />
      )}
      {failed && (
        <p role="alert" className="field-error" id={issue}>
          {failed}
        </p>
      )}
      <div className="actions">
        {suggestions?.map((text) => (
          <Button
            key={text}
            disabled={locked}
            onClick={() => {
              edit(
                value && !/\s$/.test(value) ? `${value} ${text}` : value + text,
              );
              input.current?.focus();
            }}
          >
            {text}
          </Button>
        ))}
        {uploads && (
          <>
            <input
              hidden
              aria-label="Attachments"
              type="file"
              multiple
              ref={picker}
              accept={uploads.accept}
              disabled={locked}
              onChange={(event) => {
                const selected = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                if (!selected.length || locked) return;
                const unique = new Map(
                  [...files, ...selected].map((file) => [identity(file), file]),
                );
                invalid(false);
                uploads.onFilesChange([...unique.values()]);
              }}
            />
            <Button
              ref={attach}
              aria-invalid={failed ? true : undefined}
              aria-describedby={failed ? issue : undefined}
              disabled={locked}
              onClick={() => picker.current?.click()}
            >
              <Paperclip size={16} aria-hidden /> Attach files
            </Button>
          </>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={disabled}
          aria-disabled={pending || undefined}
        >
          Send
        </Button>
        {pending && <InFlight>Sending…</InFlight>}
        {pending && onCancel && (
          <Button
            disabled={disabled}
            onClick={() => {
              onCancel();
              input.current?.focus();
            }}
          >
            Cancel
          </Button>
        )}
      </div>
    </Form>
  );
}
