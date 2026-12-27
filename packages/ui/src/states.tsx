import { CircleAlert, RotateCw, TriangleAlert, WifiOff } from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import type { Tone } from "./badge.js";
import { Button } from "./buttons.js";
import { Climb } from "./climb.js";
import { Poster } from "./poster.js";
import { runStep } from "./poster-shape.js";
import { useInlineFailure } from "./toast.js";
import { joinWait } from "./wait.js";

export function Notice({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: Tone;
}) {
  useInlineFailure(tone === "error" ? children : null);
  return (
    <p
      className={`notice notice--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

/** A refused save: over the button that was pressed, on the foot's own ground.
 * The same words are then not said again in a banner. */
export function Refusal({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: Ref<HTMLParagraphElement>;
}) {
  useInlineFailure(children);
  return (
    <p ref={ref} className="refusal" role="alert">
      <CircleAlert aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** The first load only: with content on the screen, keep it. A blade's cut runs where the content
 * will be. `page` is the banner of a page of which nothing stands yet: `name` is the place that
 * comes, in the words of its menu, and its slab stands where the page's own will. */
export function Pending({
  page,
  name,
}: { page?: false; name?: undefined } | { page: true; name: string }) {
  const banner = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a banner that gets a new name joins again, so that the name is said.
  useLayoutEffect(() => {
    if (page && banner.current) return joinWait(banner.current);
  }, [page, name]);
  return (
    <div
      ref={banner}
      className={page ? "pending pending--page" : "pending"}
      role="status"
      aria-busy="true"
    >
      <span className="sr-only">{name ? `Loading ${name}` : "Loading…"}</span>
      {page && name && (
        <span
          className="pending__slab"
          data-paint="accent"
          data-dress="flush"
          aria-hidden="true"
        >
          <span className="pending__name" data-run={runStep(name)}>
            {name}
          </span>
        </span>
      )}
      <span className="pending__cut" aria-hidden="true">
        <i />
      </span>
    </div>
  );
}

/** An in-flight process: it turns while work is under way and holds still for reduced motion. */
export function InFlight({ children }: { children: ReactNode }) {
  return (
    <span className="in-flight" role="status">
      <RotateCw size={14} aria-hidden /> {children}
    </span>
  );
}

function onSignal(change: () => void) {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
}

/** A sentence written for a person: a fixed one, or what the server says of
 * what it refuses. What the browser or a broken server says is not. */
function wordsOf(error: unknown): string | undefined {
  if (typeof error === "string") return error;
  if (!(error instanceof Error)) return;
  const { status, foreign, written } = error as {
    status?: number;
    foreign?: boolean;
    written?: boolean;
  };
  if (status !== undefined)
    return status > 0 && status < 500 && !foreign ? error.message : undefined;
  // The app's own sentences are plain errors, or of a kind that says it was written for a
  // person. The browser's and a library's have kinds of their own.
  if (written || error.constructor === Error) return error.message;
}

/** One line above what is there, never in its place. Without a signal it says
 * that instead of the error. `poster` is for a page of which nothing could be
 * read: the words climb, with `art` beside them and one large way on. */
export function Failure({
  error,
  what,
  fallback = "Couldn’t load",
  retry,
  action,
  since,
  poster,
  art,
}: {
  /** What was thrown, or a fixed sentence. */
  error?: Error | string;
  /** The thing a read was for, such as "settings". It says "Couldn’t load
   * settings" in place of `error`. */
  what?: string;
  /** What it says when the error has no words for a person: "Couldn’t save" for a write. */
  fallback?: string;
  retry?: () => void;
  action?: ReactNode;
  /** When what is on the screen was last read, such as "5:20 PM". */
  since?: string;
  poster?: boolean;
  /** One drawing for the poster. */
  art?: ReactNode;
}) {
  const online = useSyncExternalStore(
    onSignal,
    () => navigator.onLine,
    () => true,
  );
  const said = what ? `Couldn’t load ${what}` : (wordsOf(error) ?? fallback);
  const message = online ? said : "No signal";
  useInlineFailure(said);
  const Sign = online ? TriangleAlert : WifiOff;
  if (poster)
    return (
      <div className="failure-poster" role="alert">
        <Poster as="p" lines={[message]} cap={0.17} />
        {art}
        <div className="failure-poster__way">
          {action ??
            (retry && (
              <Button variant="primary" size="big" wide onClick={retry}>
                Try again
              </Button>
            ))}
        </div>
      </div>
    );
  return (
    <div className="failure" role="alert" data-offline={!online || undefined}>
      <div className="failure__line">
        <Sign size={20} aria-hidden />
        <p>
          {message}
          {since && (
            <span className="failure__since">Last updated {since}</span>
          )}
        </p>
        {action ?? (retry && <Button onClick={retry}>Try again</Button>)}
      </div>
    </div>
  );
}

/** A sentence on two lines of about the same length, when it is long. */
function halves(text: string): string[] {
  const spaces = [...text.matchAll(/ /g)].map(({ index }) => index);
  if (text.length < 12 || !spaces.length) return [text];
  const middle = text.length / 2;
  const at = spaces.reduce((best, space) =>
    Math.abs(space - middle) < Math.abs(best - middle) ? space : best,
  );
  return [text.slice(0, at), text.slice(at + 1)];
}

/** One line that states the fact, with what the reader can do about it.
 * `poster` is for a whole page with nothing on it. */
export function Empty({
  children,
  action,
  heading,
  poster,
}: {
  children: ReactNode;
  action?: ReactNode;
  /** Names the content when the fact alone does not. */
  heading?: ReactNode;
  poster?: boolean;
}) {
  const large = poster && typeof children === "string";
  return (
    <div
      className={large ? "empty empty--poster" : "empty"}
      data-page={action && !large ? "" : undefined}
    >
      {heading && <h3>{heading}</h3>}
      {large ? (
        <Poster lines={halves(children)} cap={0.27} />
      ) : (
        <Climb>
          <span>{children}</span>
        </Climb>
      )}
      {action && <div className="actions">{action}</div>}
    </div>
  );
}
