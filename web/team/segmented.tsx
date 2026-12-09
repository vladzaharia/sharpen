import type { ReactNode } from "react";

/** A row of toggle buttons under one label; each child is a Button with aria-pressed. */
export function Segmented({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="field fieldset-plain">
      <legend className="field-label">{label}</legend>
      <div className="segmented">{children}</div>
    </fieldset>
  );
}
