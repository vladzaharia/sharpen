import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
} from "react";
import { Band, Page } from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import { useStage, useTop } from "./stage";

type PlaceProps = {
  /** Another id is another place: it is named and takes the focus. */
  id: string;
  /** The heading of the page, and its name in the browser. */
  title: string;
  paint: Paint;
  quiet?: boolean;
  /** A list, a table or settings: the name on a tab, and the page starts at once. */
  low?: boolean;
  /** An arrow before the name, where the page is one record of a list. */
  way?: ReactNode;
  sign?: ReactElement;
  fact?: ReactNode;
  action?: ReactNode;
  /** The poster of the band. */
  poster?: ReactNode;
  /** The page paints its own stage up to the edges, such as a stack or a map. The title is only spoken. */
  bare?: boolean;
  /** The page has panes of its own and takes all the room. */
  wide?: boolean;
  children: ReactNode;
};

/** A page that is not Next: its name on its paint, and what it holds. */
export function Place({
  id,
  title,
  paint,
  quiet,
  low = false,
  way,
  sign,
  fact,
  action,
  poster,
  bare = false,
  wide,
  children,
}: PlaceProps) {
  const heading = useArrival(id, title);
  useTop(low ? null : paint, quiet, undefined, true);
  if (bare)
    return (
      <>
        <h1 className="sr-only" tabIndex={-1} id={HEADING} ref={heading}>
          {title}
        </h1>
        <div className="shell-place__bare">{children}</div>
      </>
    );
  return (
    <>
      <div className="shell-place" data-low={low || undefined} ref={heading}>
        <Band
          low={low}
          paint={paint}
          quiet={quiet}
          way={way}
          sign={sign}
          name={title}
          fact={fact === 0 || fact === "0" ? undefined : fact}
          action={action}
          heading="h1"
          headingId={HEADING}
        >
          {poster}
        </Band>
      </div>
      <Page wide={wide}>{children}</Page>
    </>
  );
}

const HEADING = "shell-heading";

/** Says that a page stands. The heading is in the answer's element, or that element itself. */
export function useArrival(id: string, title: string) {
  const { arrive, name } = useStage();
  const root = useRef<HTMLElement>(null);
  const said = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (said.current !== id)
      arrive(
        title,
        root.current?.matches("h1")
          ? root.current
          : (root.current?.querySelector<HTMLElement>("h1") ?? null),
      );
    // The same page under a name that came later: nothing to say or to focus.
    else name(title);
    said.current = id;
  }, [id, title, arrive, name]);
  return root as RefObject<never>;
}

/** Stands among the quiet actions of a page: "Details" comes here below 1100 px. */
export function DetailsPlace() {
  const { setQuiet } = useStage();
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      setQuiet(() => element);
      return () => setQuiet((now) => (now === element ? null : now));
    },
    [setQuiet],
  );
  return <span className="shell-place__details" ref={ref} />;
}
