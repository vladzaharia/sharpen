import {
  type AnyRouter,
  CatchBoundary,
  Link,
  useLocation,
} from "@tanstack/react-router";
import {
  type ComponentProps,
  type ComponentType,
  type MouseEvent,
  Suspense,
  useEffect,
  useLayoutEffect,
} from "react";
import { Failure } from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import type { Search } from "../router";
import { openedDetail, usePageChange, usePageDetail } from "../use-page-search";
import { useFrame } from "./frame";
import { Addressed, Task } from "./side";

/** What a person opened has one field in the address, written like a path: `settings/duties`.
 * Nothing of the side stands in another field, and nothing of the page stands in this one. */
export const SIDE = "side";

export type SideProps = { name: string; rest: string; onClose: () => void };
export type SideDef = {
  title: string;
  paint?: Paint;
  /** Its own `Task`. Names that share one component share one mounted task. */
  Side: ComponentType<SideProps>;
  /** The path of the place it belongs to, which then draws it. Without it, the frame draws it
   * and it stays wherever the person goes. */
  with?: string;
};
/** The sides of one app. A name that is not here is dropped from the address. */
export type Sides = Record<string, SideDef>;

export function useSide() {
  const detail = usePageDetail(SIDE);
  const change = usePageChange();
  const [name = "", ...rest] = (detail.value ?? "").split("/");
  return {
    value: detail.value,
    name,
    rest: rest.join("/"),
    open: detail.open,
    /** Another part of what is open. Close still leads back in one step. */
    replace: (value: string) => change({ [SIDE]: value }, true),
    close: detail.close,
  };
}

/** A menu's side address, `?side=…`: it opens over the page the person is on. */
export function sideAt(router: AnyRouter, value: string) {
  const { search, state } = router.state.location;
  return {
    to: ".",
    search: { ...(search as Search), [SIDE]: value },
    state: openedDetail(SIDE, (search as Search)[SIDE], state),
    resetScroll: false,
  };
}

/** A link that changes only the side. */
export function SideLink({
  side,
  replace = false,
  onClick,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { side: string; replace?: boolean }) {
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
        if (replace) own.replace(side);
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
  const change = usePageChange();
  const pathname = useLocation({ select: (location) => location.pathname });
  const wide = useFrame().pane !== null;
  const found = Object.hasOwn(sides, side.name) ? sides[side.name] : undefined;
  const shown = found && found.with === place ? found : undefined;
  // Only the frame drops what nobody draws here.
  const stray =
    !place &&
    !!side.value &&
    (!found || (!!found.with && found.with !== pathname));
  useEffect(() => {
    if (stray) change({ [SIDE]: undefined }, true);
  }, [stray, change]);
  useLayoutEffect(() => {
    if (!shown || wide) return;
    covering = true;
    return () => {
      covering = false;
    };
  }, [shown, wide]);
  if (!shown) return null;
  const { Side, title, paint } = shown;
  return (
    <Addressed value>
      <CatchBoundary
        getResetKey={() => side.name}
        errorComponent={({ error, reset }) => (
          <Task title={title} paint={paint} onClose={side.close}>
            <Failure error={error as Error} retry={reset} />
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
