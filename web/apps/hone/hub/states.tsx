import type { ReactNode } from "react";
import { Poster } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { useTop } from "../../../shell/stage";
import { Styles } from "../../../shell/styles";
import css from "./home.css?url";

/** A page of coaching that has one thing to say and one thing to press. */
export function Standing({
  lines,
  children,
}: {
  lines: string[];
  children?: ReactNode;
}) {
  useTop("black", false);
  return (
    <div className="hone-home hone-home--state">
      <Styles href={css} />
      <section {...paintProps("black")} className="hone-home__state">
        <Poster lines={lines} cap={0.115} as="h1" />
        {children}
      </section>
    </div>
  );
}
