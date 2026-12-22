import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Climb } from "./climb.js";
import { type Paint, paintProps } from "./paint.js";

export type BandProps = Omit<ComponentProps<"section">, "children"> & {
  paint: Paint;
  quiet?: boolean;
  /** A list, a table or settings: the name on a tab, and the page starts at once. */
  low?: boolean;
  /** Decorative: the words beside it speak. */
  sign?: ReactElement;
  name?: ReactNode;
  fact?: ReactNode;
  /** Stands at the far end of the name's line. */
  action?: ReactNode;
  /** A low band names its page with `h1`. A full band leaves that to its poster. */
  heading?: "h1" | "h2" | "h3" | "p";
  headingId?: string;
  children?: ReactNode;
};

/** The head of a place: a painted field that ends in the cut, or a low line. */
export function Band({
  paint,
  quiet,
  low,
  sign,
  name,
  fact,
  action,
  heading,
  headingId,
  children,
  className,
  style,
  ...props
}: BandProps) {
  const Name = heading ?? (low ? "h1" : "p");
  const painted = paintProps(paint, quiet);
  const line = (name || fact || action) && (
    <>
      {/* A low band's paint is its tab: what stands beside it keeps the page's ink. */}
      {sign && (
        <span
          {...(low && painted)}
          className="ui-band__sign"
          aria-hidden="true"
        >
          {sign}
        </span>
      )}
      {(name || fact) && (
        <Climb as="div">
          {name && (
            <Name
              className="ui-band__name"
              id={headingId}
              tabIndex={headingId ? -1 : undefined}
            >
              {name}
            </Name>
          )}
          {fact && <span className="ui-band__fact">{fact}</span>}
        </Climb>
      )}
      {action && <div className="ui-band__action">{action}</div>}
    </>
  );
  return (
    <section
      {...props}
      {...(!low && painted)}
      className={`ui-band${low ? " ui-band--low" : ""}${className ? ` ${className}` : ""}`}
      style={low ? style : { ...painted.style, ...style }}
    >
      <div className="ui-band__field">
        {low ? line : line && <div className="ui-band__line">{line}</div>}
        {children}
      </div>
    </section>
  );
}
