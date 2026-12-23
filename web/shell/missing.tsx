import type { ReactNode } from "react";
import { Net, Poster } from "../../packages/ui/src";
import { paintProps } from "../../packages/ui/src/paint";
import { Onward } from "../onward";
import { PageHeading } from "../ui";
import css from "./missing.css?url";
import { Place } from "./place";
import { Styles } from "./styles";

/** It went past the post. */
const Wide = () => (
  <svg className="shell-missing__puck" viewBox="0 0 64 30" aria-hidden="true">
    <path d="M2 11v8c0 5 13 9 30 9s30-4 30-9v-8z" />
    <ellipse cx="32" cy="11" rx="30" ry="9" />
  </svg>
);

/** What an address shows that leads nowhere: a page, a team or a game that is
 * not there, or not this person's to open. It stands in the frame of its app. */
export function Missing({
  what = "Page",
  action = <Onward big />,
  calm = false,
}: {
  what?: "Page" | "Team" | "Game";
  /** The one way on. */
  action?: ReactNode;
  /** For the Front Office: a level title and a small drawing. */
  calm?: boolean;
}) {
  const title = `${what} not found`;
  const drawing = <Net ice={<Wide />}>{null}</Net>;
  if (calm)
    return (
      <>
        <PageHeading title={title} />
        <Styles href={css} />
        <div className="shell-missing shell-missing--calm">
          {drawing}
          {action}
        </div>
      </>
    );
  return (
    <Place id="missing" title={title} paint="accent" bare>
      <Styles href={css} />
      <div {...paintProps("accent")} className="shell-missing">
        <div aria-hidden="true">
          <Poster lines={[what, "not found"]} cap={0.27} />
        </div>
        {drawing}
        {action}
      </div>
    </Place>
  );
}

export const MissingPage = () => <Missing />;
