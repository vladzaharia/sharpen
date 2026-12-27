import {
  CatchBoundary,
  Link,
  useLocation,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  type ComponentProps,
  type ComponentType,
  lazy,
  type MouseEvent,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { Failure } from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import type { Search } from "../router";
import { usePane } from "./frame";
import { SIDE } from "./history";
import { closeSide } from "./layers";
import { onSignalBack } from "./online";
import { Addressed, Task } from "./side";

// What a person opened has one field in the address, written like a path: `settings/duties`.
// Nothing of the side stands in another field, and nothing of the page stands in this one.
export { SIDE };

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A side that stands in the entry, where the address is a contract with something else. */
    side?: string;
  }
}

export type SideProps = { name: string; rest: string; onClose: () => void };
export type SideDef = {
  title: string;
  paint?: Paint;
  /** Its own `Task`. Names that share one component share one mounted task. */
  Side: ComponentType<SideProps> & { renew?(): void };
  /** The path of the place it belongs to, which then draws it. Without it, the frame draws it
   * and it stays wherever the person goes. */
  with?: string;
  /** Parts, the second step of its path, that are drawn in place of the rest: a step into or out
   * of one takes the rest's typed words away. Between the others everything stays. */
  apart?: string[];
};
/** The sides of one app. A name that is not here is dropped from the address. */
export type Sides = Record<string, SideDef>;

/** A side whose code comes when it opens. React's `lazy` keeps a load that failed, so "Try again"
 * asks for a new one. Not a route component's: that suspends by `use`, which fails when a side
 * is pushed. */
export function sidePart(load: () => Promise<ComponentType<SideProps>>) {
  const own = () => lazy(async () => ({ default: await load() }));
  const held = { Part: own() };
  return Object.assign((props: SideProps) => <held.Part {...props} />, {
    renew() {
      held.Part = own();
    },
  });
}

type Held = { current: (() => void) | null };

/** A side that could not be drawn. It leaves its retry with the area, which hears the signal. */
function SideLost({
  error,
  retry,
  held,
}: {
  error: Error;
  retry: () => void;
  held: Held;
}) {
  useEffect(() => {
    held.current = retry;
    return () => {
      held.current = null;
    };
  });
  return <Failure error={error} retry={retry} />;
}

type EntryState = (entry: object) => object;

export function useSide() {
  const router = useRouter();
  const named = (useSearch({ strict: false }) as Search)[SIDE];
  const held = useRouterState({ select: (s) => s.location.state.side });
  const value = named ?? held;
  const [name = "", ...rest] = (value ?? "").split("/");
  /** From the address as it is now: a search read earlier would bring a closed side back. */
  const show = useCallback(
    (side: string | undefined, replace: boolean, state?: EntryState) =>
      void router.navigate({
        to: ".",
        search: (now: Search) => ({ ...now, [SIDE]: side }),
        replace,
        state,
        resetScroll: false,
      }),
    [router],
  );
  // Stable, so an effect that drops a side asks once and not on every render of the drop.
  const replace = useCallback(
    (side: string | undefined, state?: EntryState) => show(side, true, state),
    [show],
  );
  return {
    value,
    name,
    rest: rest.join("/"),
    open: (side: string) => {
      if (side !== value) show(side, false);
    },
    /** Another part of what is open, or nothing: the entry is changed where it stands. */
    replace,
    close:
      named || !held
        ? closeSide
        : () => {
            if (router.history.canGoBack()) return router.history.back();
            void router.navigate({
              to: "..",
              search: (now: Search) => now,
              replace: true,
            });
          },
  };
}

/** A menu's side address, `?side=…`: it opens over the page the person is on. */
export function sideAt(value: string) {
  return {
    to: ".",
    search: (now: Search) => ({ ...now, [SIDE]: value }),
    resetScroll: false,
  };
}

/** A link that changes only the side. */
export function SideLink({
  side,
  replace = false,
  state,
  onClick,
  ...props
}: Omit<ComponentProps<"a">, "href"> & {
  side: string;
  replace?: boolean;
  /** What the entry holds once the side has taken its place. */
  state?: EntryState;
}) {
  const own = useSide();
  return (
    <Link
      {...props}
      to="."
      search={(search: Search) => ({ ...search, [SIDE]: side })}
      resetScroll={false}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        // Safari leaves a pressed link unfocused, and what opens gives the
        // focus back to what has it.
        event.currentTarget.focus({ preventScroll: true });
        if (replace) own.replace(side, state);
        else own.open(side);
      }}
    />
  );
}

/** The side is a sheet over the page: a link to a place leaves it. */
let covering = false;

/** For the root route: every link and navigation keeps the side unless it says otherwise. */
export function keepSide({
  search,
  next,
}: {
  search: Search;
  next: (search: Search) => Search;
}): Search {
  const to = next(search);
  return covering || !search[SIDE] || SIDE in to
    ? to
    : { ...to, [SIDE]: search[SIDE] };
}

/** Draws what is open beside, never the page under it. The frame draws the sides that go with
 * any place; a place draws its own with `place`, its path, from the same list. */
export function SideArea({ sides, place }: { sides: Sides; place?: string }) {
  const side = useSide();
  const { replace } = side;
  const pathname = useLocation({ select: (location) => location.pathname });
  const wide = usePane().pane !== null;
  const found = Object.hasOwn(sides, side.name) ? sides[side.name] : undefined;
  const shown = found && found.with === place ? found : undefined;
  // Only the frame drops what nobody draws here.
  const stray =
    !place &&
    !!side.value &&
    (!found || (!!found.with && found.with !== pathname));
  useEffect(() => {
    if (stray) replace(undefined);
  }, [stray, replace]);
  // Code lost with the signal is asked for again when the signal returns, as a paused read is.
  // The area listens, not the lost side: that one is drawn anew each time the area is, and one
  // drawn anew while the browser is saying "online" never hears it.
  const lost = useRef<(() => void) | null>(null);
  useEffect(() => onSignalBack(() => lost.current?.()), []);
  useLayoutEffect(() => {
    if (!shown || wide) return;
    covering = true;
    return () => {
      covering = false;
    };
  }, [shown, wide]);
  if (!shown) return null;
  const { Side, title, paint, apart } = shown;
  const leaves = (to: string) => {
    const [name, part = ""] = to.split("/");
    const [now = ""] = side.rest.split("/");
    return (
      name !== side.name ||
      (part !== now && !!apart?.some((own) => own === part || own === now))
    );
  };
  return (
    <Addressed value={leaves}>
      <CatchBoundary
        getResetKey={() => side.name}
        errorComponent={({ error, reset }) => (
          <Task title={title} paint={paint} onClose={side.close}>
            <SideLost
              held={lost}
              error={error as Error}
              retry={() => {
                Side.renew?.();
                reset();
              }}
            />
          </Task>
        )}
      >
        <Suspense fallback={null}>
          <Side name={side.name} rest={side.rest} onClose={side.close} />
        </Suspense>
      </CatchBoundary>
    </Addressed>
  );
}
