import type { ReactNode } from "react";
import { SCENES } from "../../src/copy";
import { ApiError } from "../client";
import { useSignal } from "../offline/signal";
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

/** Signed out, in every app: the locker is shut. The scene paints its paths. */
const LOCKER = (
  <svg viewBox="50 -286 226 296" aria-hidden="true">
    <path d="M64 -272H262V0H64z" />
    <path d="M163 -262V-10M88 -236h48M88 -218h48M88 -200h48M190 -236h48M190 -218h48M190 -200h48" />
    <path d="M147 -118v-16q0 -18 18 -18t18 18v16" />
    <path
      className="er__flange"
      d="M141 -120h48q7 0 7 7v36q0 7 -7 7h-48q-7 0 -7 -7v-36q0 -7 7 -7z"
    />
  </svg>
);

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
  const said = refusal(error);
  // One sentence stands as a line, without a full stop.
  const line = /[.!?]\s/.test(said) ? said : said.replace(/\.$/, "");
  return (
    <Scene
      key={shown}
      scene={shown}
      under={under}
      drawing={online ? (out ? LOCKER : drawing) : undefined}
      words={
        online
          ? {
              ...SCENES[scene],
              title: out ? ["Signed", "out"] : ["Couldn’t load", what],
              line: out ? "" : line,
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
      ) : (
        <button type="button" className="er__btn" onClick={retry}>
          Try again
        </button>
      )}
    </Scene>
  );
}
