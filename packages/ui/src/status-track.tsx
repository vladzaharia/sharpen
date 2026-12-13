import type { ComponentProps } from "react";
import { Segmented } from "./choices.js";
import type { Tone } from "./feedback.js";

export function StatusIndicator({
  children,
  tone = "neutral",
  announce = false,
}: {
  children: string;
  tone?: Tone;
  announce?: boolean;
}) {
  return (
    <span
      className="ui-status-indicator"
      data-status-tone={tone}
      role={announce ? "status" : undefined}
    >
      {children}
    </span>
  );
}

const states = {
  waiting: ["Waiting", "neutral"],
  active: ["Active", "neutral"],
  complete: ["Done", "success"],
  failed: ["Failed", "error"],
  skipped: ["Skipped", "neutral"],
} as const;

export type ProgressStep = {
  label: string;
  state: keyof typeof states;
  /** Replace the state text with a more specific outcome. */
  status?: string;
};

/** Work may fail or skip one item without undoing earlier results. */
export function ProgressSteps({
  label,
  steps,
}: {
  label: string;
  steps: readonly ProgressStep[];
}) {
  const current = steps.findIndex((step) => step.state === "active");
  return (
    <ol
      className="ui-progress-steps"
      // biome-ignore lint/a11y/noRedundantRoles: Keep list semantics in WebKit when markers are hidden.
      role="list"
      aria-label={label}
    >
      {steps.map(({ label, state, status }, index) => {
        const [text, tone] = states[state];
        return (
          <li
            key={label}
            aria-current={index === current ? "step" : undefined}
            data-status-tone={tone}
          >
            <span>{label}</span>
            <span>{status ?? text}</span>
          </li>
        );
      })}
    </ol>
  );
}

export type TrackerItem = {
  value: string;
  label: string;
  status: string;
  tone?: Tone;
  disabled?: boolean;
};

/** Each interval keeps its own short status visible, including on touch.
 * The checked interval drives the caller's detail view. */
export function Tracker({
  items,
  ...props
}: Pick<
  ComponentProps<typeof Segmented>,
  | "label"
  | "name"
  | "value"
  | "defaultValue"
  | "onValueChange"
  | "disabled"
  | "aria-describedby"
> & { items: readonly TrackerItem[] }) {
  return (
    <Segmented
      {...props}
      className="ui-tracker"
      options={items.map(
        ({ label, value, status, tone = "neutral", disabled }) => ({
          value,
          disabled,
          label: `${label}, ${status}`,
          content: (
            <span
              className="ui-tracker-item"
              data-status-tone={tone}
              aria-hidden
            >
              <span>{label}</span>
              <span>{status}</span>
            </span>
          ),
        }),
      )}
    />
  );
}
