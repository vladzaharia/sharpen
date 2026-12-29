import type { ReactNode } from "react";
import { SCENES } from "../../src/copy";
import { ApiError } from "../client";
import { useSignal } from "../offline/signal";
import { Onward } from "../onward";
import { isStale } from "../refusals";
import { signInUrl } from "../workspace";
import { useOnline } from "./online";
import { Scene } from "./scene";

/** No signal, as the strip has it: the device says so, or a read had no answer. What stands
 * under the strip then leaves the saying, and the way to ask again, to it. */
export function useNoSignal() {
  const { on } = useSignal();
  return !useOnline() || !on;
}

/** The field that a page's own top takes on over `Failed`, so that both are one. */
export const useFailedPaint = () => (useNoSignal() ? "black" : "accent");

/** What the server says of a read that it refuses. When it breaks, there is only the fact. */
export const refusal = (error: unknown) =>
  error instanceof ApiError &&
  error.status > 0 &&
  error.status < 500 &&
  // The client's own word for no answer. Nobody refused anything.
  error.status !== 408 &&
  !error.foreign
    ? error.message
    : "";

/** A short sentence in the two lines of a headline, as even as its words allow. */
function headline(said: string): readonly [string, string] | undefined {
  if (said.length > 40 || !said.includes(" ")) return;
  const gaps = [...said.matchAll(/ /g)].map(({ index }) => index);
  const middle = (said.length - 1) / 2;
  const at = gaps.reduce((best, gap) =>
    Math.abs(gap - middle) < Math.abs(best - middle) ? gap : best,
  );
  return [said.slice(0, at), said.slice(at + 1)];
}

/** A page of which nothing could be read: the app's own picture, what is missing, and the way
 * to ask again. Without a signal nothing was asked, so nothing failed. */
export function Failed({
  scene,
  what,
  error,
  retry,
  under,
  online: known,
  drawing,
}: {
  /** The app's own drawing of what broke. */
  drawing?: ReactNode;
  /** The app's own thing that broke. */
  scene: "broke" | "unread";
  /** What could not be read, such as "your season". */
  what: string;
  error: unknown;
  retry: () => void;
  /** Under the page's title or its views, which stay. */
  under?: boolean;
  /** Where the page follows the signal itself. */
  online?: boolean;
}) {
  const lost = useNoSignal();
  const online = known ?? !lost;
  const shown = online ? scene : "offline";
  // Asking again cannot help whoever has been signed out.
  const out = error instanceof ApiError && error.status === 401;
  // Nor whoever may not see the page. One that is only out of date is asked for again.
  const barred =
    error instanceof ApiError && error.status === 403 && !isStale(error);
  const said = refusal(error);
  // One sentence stands as a line, without a full stop.
  const whole = /[.!?]\s/.test(said);
  const line = whole ? said : said.replace(/\.$/, "");
  const head = barred && !whole ? headline(line) : undefined;
  return (
    <Scene
      key={shown}
      scene={shown}
      under={under}
      drawing={online ? drawing : undefined}
      words={
        online
          ? {
              ...SCENES[scene],
              title: out
                ? ["Signed", "out"]
                : (head ?? ["Couldn’t load", what]),
              line: out || head ? "" : line,
            }
          : SCENES.offline
      }
    >
      {online && out ? (
        <a
          className="er__btn"
          href={signInUrl(location.pathname + location.search)}
        >
          Sign in
        </a>
      ) : online && barred ? (
        <Onward className="er__btn" />
      ) : (
        <button type="button" className="er__btn" onClick={retry}>
          Try again
        </button>
      )}
    </Scene>
  );
}
