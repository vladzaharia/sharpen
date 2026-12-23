import type { ComponentProps, ReactNode } from "react";
import { Climb } from "./climb.js";

export type GroupProps = Omit<ComponentProps<"section">, "children"> & {
  name?: ReactNode;
  /** One short current value, right after the name. */
  fact?: ReactNode;
  /** Stands at the far end of the heading's line. */
  action?: ReactNode;
  /** Takes the place of the content when there is none. */
  none?: ReactNode;
  heading?: "h2" | "h3";
  /** Classes for the heading's line. */
  headClassName?: string;
  children?: ReactNode;
};

/** A heading and what stands under it, without a box. */
export function Group({
  name,
  fact,
  action,
  none,
  heading: Heading = "h2",
  headClassName,
  children,
  className,
  ...props
}: GroupProps) {
  return (
    <section
      {...props}
      className={className ? `ui-group ${className}` : "ui-group"}
    >
      {(name || fact || action) && (
        <header
          className={
            headClassName ? `ui-group__head ${headClassName}` : "ui-group__head"
          }
        >
          {(name || fact) && (
            <Climb as="div">
              {name && <Heading className="ui-group__name">{name}</Heading>}
              {fact && <span className="ui-group__fact">{fact}</span>}
            </Climb>
          )}
          {action && <div className="ui-group__action">{action}</div>}
        </header>
      )}
      {none ? <div className="ui-group__none">{none}</div> : children}
    </section>
  );
}
