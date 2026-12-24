import type { ReactNode } from "react";
import { Poster } from "../../../packages/ui/src";
import { Styles } from "../../shell/styles";
import styles from "./season-none.css?url";

/** A view of the season with nothing in it yet: whose it is, what is missing and the way on. Every
 * view says it in the same place and size. */
export const SeasonNone = ({
  team,
  lines,
  art,
  children,
}: {
  team?: string;
  lines: string[];
  /** Stands beside the words on a wide screen, and under them on a phone. */
  art?: ReactNode;
  /** What to do about it. */
  children?: ReactNode;
}) => (
  <div className="parts-season-none" data-art={art ? "" : undefined}>
    <Styles href={styles} />
    <Poster as="h2" lede={team} lines={lines} cap={0.2} />
    {children && <div className="parts-season-none__on">{children}</div>}
    {art}
  </div>
);
