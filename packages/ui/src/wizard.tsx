import {
  type ComponentProps,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { focusInvalidControl } from "./form-focus.js";
import { Form } from "./forms.js";
import { Stepper } from "./sections.js";

export type WizardStep = {
  /** Stable across visits and independent of the translated label. */
  id: string;
  label: string;
  children: ReactNode;
  /** Block progression while an asynchronous check is unresolved. */
  disabled?: boolean;
};

type Props = Omit<
  ComponentProps<"form">,
  "action" | "onSubmit" | "noValidate" | "children" | "onInvalidCapture"
> & {
  label: string;
  steps: readonly WizardStep[];
  onComplete: (data: FormData) => void;
  finish: string;
  back?: string;
  next?: string;
  busy?: boolean;
  onStepChange?: (current: number) => void;
};
/** A single form. Later steps are disabled until reached. Prior steps stay
 * mounted, so Back preserves edits and a final FormData includes all fields. */
export function Wizard({
  label,
  steps,
  onComplete,
  onStepChange,
  finish,
  back = "Back",
  next = "Next",
  busy = false,
  className = "",
  onReset,
  ...props
}: Props) {
  const [step, setStep] = useState(1);
  // Later steps might mount data loaders or camera inputs. Start only
  // the steps the user visits, then preserve their controls for Back.
  const [visited, setVisited] = useState(1);
  const current = Math.min(step, steps.length);
  const active = steps[current - 1];
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const invalid = useRef<HTMLElement | null>(null);
  const prior = useRef(current);
  useLayoutEffect(() => {
    if (prior.current === current) return;
    prior.current = current;
    const error = invalid.current;
    invalid.current = null;
    if (!error || !focusInvalidControl(error)) heading.current?.focus();
  }, [current]);

  if (!active) return null;
  const visit = (position: number) => {
    if (busy || position === current) return;
    setStep(position);
    setVisited((last) => Math.max(last, position));
    onStepChange?.(position);
  };
  return (
    <Form
      {...props}
      aria-label={label}
      className={`ui-wizard stack ${className}`}
      aria-busy={busy || undefined}
      onReset={(event) => {
        onReset?.(event);
        if (!event.defaultPrevented) visit(1);
      }}
      onInvalidCapture={(event) => {
        // A rule on a completed step may depend on a later answer.
        // Reveal its field before trying to move focus into it.
        const input = event.target;
        if (!(input instanceof HTMLElement) || invalid.current || busy) return;
        const owner = input.closest<HTMLElement>("[data-wizard-step]");
        const index = Number(owner?.dataset.wizardStep);
        if (owner?.hidden && index >= 1 && index < current) {
          invalid.current = input;
          visit(index);
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || active.disabled) return;
        if (current < steps.length) visit(current + 1);
        else onComplete(new FormData(event.currentTarget));
      }}
    >
      <Stepper
        label={label}
        steps={steps.map((s) => s.label)}
        current={current}
        currentLabel={
          <h3 tabIndex={-1} ref={heading} id={title}>
            <span className="sr-only">
              {label}, {current} of {steps.length}.{" "}
            </span>
            {active.label}
          </h3>
        }
      />
      {steps.slice(0, visited).map(({ id, children }, index) => (
        <fieldset
          key={id}
          className="ui-wizard-fields"
          aria-labelledby={current === index + 1 ? title : undefined}
          data-wizard-step={index + 1}
          hidden={current !== index + 1}
          disabled={current < index + 1}
        >
          {children}
        </fieldset>
      ))}
      <div className="actions">
        {current > 1 && (
          <Button disabled={busy} onClick={() => visit(current - 1)}>
            {back}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={busy || active.disabled}
        >
          {current === steps.length ? finish : next}
        </Button>
      </div>
    </Form>
  );
}
