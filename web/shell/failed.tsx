import { useSyncExternalStore } from "react";
import { SCENES } from "../../src/copy";
import { ApiError } from "../client";
import { Scene } from "./scene";

function onSignal(change: () => void) {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
}
const useOnline = () =>
  useSyncExternalStore(
    onSignal,
    () => navigator.onLine,
    () => true,
  );

/** The field that a page's own top takes on over `Failed`, so that both are one. */
export const useFailedPaint = () => (useOnline() ? "accent" : "black");

/** What the server says of a read that it refuses. When it breaks, there is only the fact. */
const refusal = (error: unknown) =>
  error instanceof ApiError &&
  error.status > 0 &&
  error.status < 500 &&
  !error.foreign
    ? error.message
    : "";

/** A page of which nothing could be read: the app's own picture, what is missing, and the way
 * to ask again. Without a signal nothing was asked, so nothing failed. */
export function Failed({
  scene,
  what,
  error,
  retry,
  under,
  online: known,
}: {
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
  const signal = useOnline();
  const online = known ?? signal;
  const shown = online ? scene : "offline";
  return (
    <Scene
      key={shown}
      scene={shown}
      under={under}
      words={
        online
          ? {
              ...SCENES[scene],
              title: ["Couldn’t load", what],
              line: refusal(error),
            }
          : SCENES.offline
      }
    >
      <button type="button" className="er__btn" onClick={retry}>
        Try again
      </button>
    </Scene>
  );
}
