import { Check, Copy, Download } from "lucide-react";
import { type ComponentProps, useLayoutEffect, useRef, useState } from "react";
import { ActionLink } from "./action-buttons.js";
import { Button } from "./buttons.js";
import { InFlight } from "./feedback.js";
import { Field } from "./forms.js";
import { Popover } from "./popups.js";

export function CopyButton({
  text,
  children = "Copy",
  disabled,
  onCopied,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick" | "type"> & {
  text: string;
  onCopied?: (text: string) => void;
}) {
  const [state, setState] = useState<
    "idle" | "pending" | "manual" | "unfocused" | "copied"
  >("idle");
  const anchor = useRef<HTMLButtonElement>(null);
  const manual = useRef<HTMLTextAreaElement>(null);
  const request = useRef<{ text: string } | null>(null);

  // A caller can replace the selection while a permission prompt is open.
  useLayoutEffect(() => {
    if (request.current?.text !== text || disabled) {
      request.current = null;
      setState("idle");
    }
  }, [text, disabled]);
  useLayoutEffect(
    () => () => {
      request.current = null;
    },
    [],
  );
  const pending = state === "pending";
  return (
    <div className="ui-copy">
      <Button
        {...props}
        disabled={disabled}
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        onClick={async (event) => {
          if (pending) return;
          anchor.current = event.currentTarget;
          const operation = { text };
          request.current = operation;
          setState("pending");
          try {
            await navigator.clipboard.writeText(text);
          } catch {
            if (request.current === operation) {
              // A late denial must not take focus from another action.
              const focused = document.activeElement;
              setState(
                focused === anchor.current || focused === document.body
                  ? "manual"
                  : "unfocused",
              );
            }
            return;
          }
          if (request.current !== operation) return;
          setState("copied");
          onCopied?.(text);
        }}
      >
        {pending ? (
          <InFlight>{null}</InFlight>
        ) : state === "copied" ? (
          <Check size={17} aria-hidden />
        ) : (
          <Copy size={17} aria-hidden />
        )}
        {children}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" && "Copied."}
      </span>
      {(state === "manual" || state === "unfocused") && (
        <Popover
          label="Clipboard"
          anchor={anchor}
          open
          onOpenChange={(open) => {
            if (!open) setState("idle");
          }}
          initialFocus={state === "manual" ? manual : false}
          finalFocus={state === "manual" ? anchor : false}
          align="start"
        >
          <Field label="Copy manually">
            <textarea
              ref={manual}
              value={text}
              readOnly
              rows={3}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
        </Popover>
      )}
    </div>
  );
}

/** Small text exports stay native links, including in server-rendered pages.
 * For a large or remote file, pass its URL and download to ActionLink. */
export function DownloadLink({
  text,
  filename,
  format = "text/plain",
  variant = "secondary",
  children = "Download",
  ...props
}: Omit<ComponentProps<typeof ActionLink>, "href" | "download"> & {
  filename: string;
  text: string;
  format?: "text/plain" | "text/csv" | "application/json" | "text/calendar";
}) {
  return (
    <ActionLink
      {...props}
      variant={variant}
      download={filename}
      href={`data:${format};charset=utf-8,${encodeURIComponent(text)}`}
    >
      <Download size={17} aria-hidden />
      {children}
    </ActionLink>
  );
}
