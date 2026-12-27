import type { ReactNode } from "react";
import { Poster, Sweater } from "../../../../packages/ui/src";
import { type Paint, paintProps } from "../../../../packages/ui/src/paint";
import { lookOf } from "../../../parts/season/look";
import { Styles } from "../../../shell/styles";
import { EmptyArt, type EmptyArtName } from "./empty-art";
import styles from "./team-field.css?url";

export type Dress = Parameters<typeof lookOf>[0];
/** The one color of a page or a side that stands on the team's field. */
export const fieldPaint = (team: Dress): Paint => lookOf(team, true).hero;

/** One field in the team's color: a line, its picture, and on a page the one thing to press. */
export function TeamField({
  team,
  line,
  as,
  who,
  art,
  page,
  children,
}: {
  team: Dress;
  line: string;
  as?: "h2" | "p";
  /** Whose sweater it is. Without anybody it hangs there empty. */
  who?: { name: string; number?: string | null };
  /** What is drawn for this page instead of the sweater. */
  art?: EmptyArtName;
  /** The whole page: it reaches from under the header to the menu. */
  page?: boolean;
  children?: ReactNode;
}) {
  const look = lookOf(team, true);
  return (
    <div className="rally-team-field" data-page={page || undefined}>
      <Styles href={styles} />
      <div
        className="rally-team-field__ground"
        {...paintProps(look.hero)}
        data-dress=""
      >
        <Poster as={as} lines={[line]} cap={page ? 0.2 : 0.13} />
        {art ? (
          <EmptyArt of={art} />
        ) : (
          <Sweater
            side={who ? "back" : undefined}
            number={who?.number}
            name={who?.name}
            colors={look.dark}
          />
        )}
        {children && <div className="rally-team-field__stand">{children}</div>}
      </div>
    </div>
  );
}
