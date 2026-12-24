import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import type { Close, ShellHistory, Stays } from "./history";

type Router = {
  subscribe(
    event: "onResolved",
    then: (event: { toLocation: { state: { __TSR_key?: string } } }) => void,
  ): () => void;
};

let history: ShellHistory | undefined;
/** Layers opened by name, with the visit they were opened in. */
const named = new Map<string, number>();
const watchers = new Map<string, Set<() => void>>();

function set(name: string, visit: number | undefined) {
  if (visit === undefined ? !named.delete(name) : named.has(name)) return;
  if (visit !== undefined) named.set(name, visit);
  for (const watcher of [...(watchers.get(name) ?? [])]) watcher();
}

/** Once, right after the router is made. */
export function connectLayers(own: ShellHistory, router: Router): () => void {
  history = own;
  const { arrived, visit } = own;
  return router.subscribe("onResolved", ({ toLocation }) => {
    // A layer stays until the next page is drawn, so the old page never shows in between.
    for (const [name, opened] of [...named])
      if (opened < visit()) set(name, undefined);
    arrived(toLocation.state.__TSR_key);
  });
}

/** For `ComponentProvider`: every sheet, dialog and menu says that it opened, and calls the
 * answer as soon as it closes. Back calls `close`. */
export const onLayer = (close: Close): (() => void) =>
  history?.openLayer(close) ?? (() => {});

/** Back closes a part of the shell that is not a sheet, dialog or menu. */
export function useBackCloses(open: boolean, close: Close) {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useLayoutEffect(() => {
    if (open) return onLayer(() => latest.current());
  }, [open]);
}

/** Close of a side with an address: back where it was opened on this page, otherwise in place. */
export const closeSide = () => history?.closeSide();
export const leavePage = () => history?.leavePage();

/** The question of the open side with an address, before a step takes it away or puts another in
 * its place. `true` keeps it, and a promise is an answer somebody still has to give. */
export function useSideQuestion(open: boolean, stays: Stays) {
  const latest = useRef(stays);
  useLayoutEffect(() => {
    latest.current = stays;
  });
  useLayoutEffect(() => {
    if (open) return history?.guardSide((to) => latest.current(to));
  }, [open]);
}

/** One layer by its name, wherever it is opened from. It closes with its page, and when nothing
 * that uses it is on the screen any more. The part that draws it gives it its place in history. */
export function useLayer(name: string) {
  const open = useSyncExternalStore(
    useCallback(
      (watcher) => {
        const own = watchers.get(name) ?? new Set();
        watchers.set(name, own.add(watcher));
        return () => {
          own.delete(watcher);
          if (!own.size) set(name, undefined);
        };
      },
      [name],
    ),
    () => named.has(name),
    () => false,
  );
  return {
    open,
    show: useCallback(() => set(name, history?.visit() ?? 0), [name]),
    close: useCallback(() => set(name, undefined), [name]),
  };
}
