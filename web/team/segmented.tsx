import { type ReactNode, useId } from "react";

/** A row of toggle buttons under one label; each child is a Button with aria-pressed. */
export function Segmented({
  label,
  hideLabel = false,
  children,
}: {
  label: string;
  /** The buttons name themselves; the label is kept for assistive technology. */
  hideLabel?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  if (hideLabel)
    return (
      // biome-ignore lint/a11y/useSemanticElements: a fieldset legend cannot share the Field label gap.
      <div className="field" role="group" aria-label={label}>
        <div className="segmented">{children}</div>
      </div>
    );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset legend cannot share the Field label gap.
    <div className="field" role="group" aria-labelledby={id}>
      <span className="field-label" id={id}>
        {label}
      </span>
      <div className="segmented">{children}</div>
    </div>
  );
}
