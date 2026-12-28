import type { MouseEvent, ReactElement, ReactNode } from "react";
import { type Paint, paintProps } from "./paint.js";
import type { Form } from "./stack-state.js";

/** The one icon, crest or plate that stands for a thing. The words beside it speak. */
export type Sign = ReactElement;
export type Line = {
  sign?: Sign;
  name: string;
  /** One short current value. A `small` in it stands under it. */
  fact?: ReactNode;
  /** A picture that runs to the edge, on a line that waits. */
  art?: ReactNode;
};

/** The line of an open thing. Its name may be the button that changes it. */
export type OpenLine = Omit<Line, "art" | "name"> & { name: ReactNode };

export type OpenLineProps = OpenLine & {
  /** A tour's name for the line, and which of its parts it lights. */
  mark?: { tour: string; frame: string };
};

/** The words of a strip on one baseline. Its button or link is the caller's. */
export function StripLine({ sign, name, fact, mark }: OpenLineProps) {
  return (
    <>
      {sign && <span className="ui-strip__tab" aria-hidden="true" />}
      <span
        className="ui-strip__line"
        data-tour={mark?.tour}
        data-tour-frame={mark?.frame}
      >
        {sign && (
          <span className="ui-strip__sign" aria-hidden="true">
            {sign}
          </span>
        )}
        <span className="ui-strip__words">
          <span className="ui-strip__name">{name}</span>{" "}
          {fact && <span className="ui-strip__fact">{fact}</span>}
        </span>
      </span>
    </>
  );
}

/** Beside the button, not on its slope, so the picture stays upright. */
export const StripArt = ({ art }: Pick<Line, "art">) =>
  art && (
    <span className="ui-strip__art" aria-hidden="true">
      {art}
    </span>
  );

/** `lit`: a paint that is only an edge on black, trouble or anything quiet. */
export const stripProps = (
  form: Form,
  {
    art,
    paint,
    quiet,
    last,
  }: Pick<Line, "art"> & { paint: Paint; quiet?: boolean; last?: boolean },
) => ({
  className: "ui-strip",
  "data-form": form,
  "data-art": art && form !== "open" ? "" : undefined,
  "data-last": last ? "" : undefined,
  "data-lit": quiet || paint === "trouble" ? "" : undefined,
});

type Press =
  | {
      href: string;
      onPress?: (event: MouseEvent<HTMLAnchorElement>) => void;
    }
  | { href?: never; onPress: () => void };
/** One line of paint that leads somewhere, cut along the slope. Several in a
 * row close up to one another. */
export function Strip({
  paint,
  quiet,
  href,
  onPress,
  art,
  ...line
}: Line & { paint: Paint; quiet?: boolean } & Press) {
  const words = <StripLine {...line} />;
  return (
    <div className="ui-strip__place">
      <div
        {...paintProps(paint, quiet)}
        {...stripProps("shut", { art, paint, quiet })}
        data-alone=""
      >
        {href === undefined ? (
          <button type="button" className="ui-strip__press" onClick={onPress}>
            {words}
          </button>
        ) : (
          <a className="ui-strip__press" href={href} onClick={onPress}>
            {words}
          </a>
        )}
        <StripArt art={art} />
      </div>
    </div>
  );
}
