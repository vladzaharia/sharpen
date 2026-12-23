import { type ReactNode, useState } from "react";
import { Button, Climb, Pending, Poster } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { ApiError } from "../../../client";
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

export function Reading() {
  useTop("black", false);
  return (
    <div className="hone-home hone-home--state">
      <Styles href={css} />
      <div
        {...paintProps("black")}
        className="hone-home__state hone-home__state--reading"
        // The field under the waiting rows is part of the wait, not a first drawing of the page.
        aria-busy="true"
      >
        <Pending page />
      </div>
    </div>
  );
}

/** The read failed: what, when, and the way to ask again. A refusal keeps the
 * server's own words. */
export function Unread({
  error,
  name,
  retry,
}: {
  error: Error;
  name: string;
  retry(): void;
}) {
  useTop("black", false);
  const [at] = useState(() =>
    new Date().toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    }),
  );
  const refused =
    error instanceof ApiError && error.status >= 400 && error.status < 500;
  return (
    <div className="hone-home hone-home--state">
      <Styles href={css} />
      <section
        {...paintProps("black")}
        className="hone-home__state"
        role="alert"
      >
        <Climb>
          {!navigator.onLine
            ? "No signal"
            : refused
              ? error.message
              : `Couldn’t load ${name} at ${at}`}
        </Climb>
        <Button variant="primary" size="big" onClick={retry}>
          Try again
        </Button>
      </section>
    </div>
  );
}
