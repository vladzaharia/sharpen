import { type ReactNode, Suspense } from "react";
import { useFrame } from "../../../shell/frame";
import { Touches } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import css from "./beside.css?url";

/** A picture drawn from what a form holds. It has no control. */
export type Picture = {
  title: string;
  body: ReactNode;
  /** In the page it follows the rows; otherwise it comes before them. */
  last?: boolean;
};

/** The one way a picture stands with a form: in the third pane when there is one, else in the page. */
export function Beside({ title, body }: Picture) {
  const { pane } = useFrame();
  // The picture alone waits for its styles; without this the whole page would be taken away.
  const picture = (
    <Suspense>
      <section className="office-beside">
        <Styles href={css} />
        <h2>{title}</h2>
        {body}
      </section>
    </Suspense>
  );
  return pane ? (
    <Touches of={title} title={title}>
      {picture}
    </Touches>
  ) : (
    picture
  );
}
