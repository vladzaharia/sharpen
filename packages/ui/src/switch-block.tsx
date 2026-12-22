import { Check, CircleAlert, WifiOff } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useRef } from "react";
import { type Paint, paintProps } from "./paint.js";
import { Reveal } from "./reveal.js";
import { toast } from "./toast.js";

export type SwitchMessage = {
  tone: "waits" | "failed";
  text: string;
  action: string;
  onAction: () => void;
};

/**
 * A switch with what belongs to it. Off it is one line; on, waiting for a
 * signal or not saved, it is open.
 */
export function SwitchBlock({
  name,
  sign,
  paint = "accent",
  value,
  onChange,
  pending,
  message,
  fact,
  blocked,
  children,
}: {
  name: string;
  sign?: ReactElement;
  paint?: Paint;
  value: boolean;
  onChange: (value: boolean) => void;
  pending?: boolean;
  message?: SwitchMessage | null;
  /** One word on the closed line, only when somebody needs it to decide. */
  fact?: string;
  blocked?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const lever = useRef<HTMLButtonElement>(null);
  const waits = message?.tone === "waits";
  const open = value || !!pending || !!message;
  return (
    <section
      className="ui-switch-block"
      {...paintProps(paint)}
      data-on={value || undefined}
      data-waits={waits || pending || undefined}
    >
      <button
        ref={lever}
        type="button"
        role="switch"
        className="ui-switch-block__line"
        aria-checked={value}
        aria-busy={pending || undefined}
        aria-disabled={pending || waits || blocked ? true : undefined}
        aria-describedby={blocked ? `${id}-blocked` : undefined}
        onClick={() => {
          if (blocked) toast(blocked, "neutral", "blocked");
          else if (!pending && !waits) onChange(!value);
        }}
      >
        {sign && (
          <span className="ui-switch-block__sign" aria-hidden>
            {sign}
          </span>
        )}
        <span className="ui-switch-block__name">
          {name}
          {fact && !open && <small>{fact}</small>}
        </span>
        <span className="ui-switch-block__lever" aria-hidden>
          <span>
            <Check size={18} strokeWidth={3.6} />
          </span>
        </span>
      </button>
      {blocked && (
        <span id={`${id}-blocked`} className="sr-only">
          {blocked}
        </span>
      )}
      <Reveal when={open && !!(children || message)}>
        <div className="ui-switch-block__body">
          {children}
          {message && (
            <p className="ui-switch-block__message">
              <span role={waits ? "status" : "alert"}>
                {waits ? (
                  <WifiOff size={17} aria-hidden />
                ) : (
                  <CircleAlert size={17} aria-hidden />
                )}
                {message.text}
              </span>
              <button
                type="button"
                onClick={() => {
                  lever.current?.focus({ preventScroll: true });
                  message.onAction();
                }}
              >
                {message.action}
              </button>
            </p>
          )}
        </div>
      </Reveal>
    </section>
  );
}
