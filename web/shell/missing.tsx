import type { ReactNode } from "react";
import { SCENES } from "../../src/copy";
import { Onward } from "../onward";
import { Scene } from "./scene";

/** What an address shows that leads nowhere: a page, a team or a game that is
 * not there, or not this person's to open. */
export function Missing({
  what = "Page",
  action = <Onward className="er__btn" />,
}: {
  what?: "Page" | "Team" | "Game" | "Player" | "Rink";
  /** The one way on, with the class "er__btn". */
  action?: ReactNode;
}) {
  const words =
    what === "Page"
      ? SCENES.missing
      : { ...SCENES.missing, title: [`${what} not`, "found"] as const };
  return (
    <Scene scene="missing" words={words}>
      {action}
    </Scene>
  );
}

export const MissingPage = () => <Missing />;
