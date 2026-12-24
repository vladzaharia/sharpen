import type { ReactNode } from "react";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Styles } from "../../shell/styles";
import sheetCss from "./profile-sheet.css?url";
import seasonCss from "./season.css?url";

/** The field My profile stands on, in the frame of My season: its name on the line over it. */
export function MeField({
  paint,
  head,
  action,
  children,
}: {
  /** None while it waits: the page stands on the ground colour. */
  paint?: Paint;
  head: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <Styles href={seasonCss} />
      <Styles href={sheetCss} />
      <div className="stride-season stride-me">
        <div
          className="stride-season__over stride-me__line"
          {...(paint && paintProps(paint))}
        >
          {head}
          {action}
        </div>
        {children}
      </div>
    </>
  );
}
