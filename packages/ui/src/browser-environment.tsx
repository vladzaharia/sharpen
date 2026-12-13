import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

type Root = Document | ShadowRoot | Element;
export type BrowserEnvironment = {
  root: Root;
  document: Document;
  window: Window & typeof globalThis;
};

const scope = createContext<Root | null | undefined>(undefined);
const subscribe = () => () => {};
const browser = () => true;
const server = () => false;

export function useHydrated() {
  return useSyncExternalStore(subscribe, browser, server);
}

export function EnvironmentProvider({
  root,
  children,
}: {
  root: Root | null;
  children: ReactNode;
}) {
  return <scope.Provider value={root}>{children}</scope.Provider>;
}

/** The server and the first hydration pass must agree, even if a client-only
 * view wraps its own providers or the host document differs from the global one. */
export function useEnvironment(): BrowserEnvironment | null {
  const host = useContext(scope);
  const mounted = useHydrated();
  return useMemo(() => {
    if (!mounted || host === null || typeof document === "undefined")
      return null;
    const root = host ?? document;
    const owner = root.ownerDocument ?? (root as Document);
    const view = owner.defaultView;
    return view ? { root, document: owner, window: view } : null;
  }, [host, mounted]);
}

export function ClientOnly({
  fallback = null,
  children,
}: {
  fallback?: ReactNode;
  children: (environment: BrowserEnvironment) => ReactNode;
}) {
  const environment = useEnvironment();
  return environment ? children(environment) : fallback;
}

export function useMediaQuery(query: string, fallback = false) {
  const environment = useEnvironment();
  const media = useMemo(
    () => environment?.window.matchMedia?.(query),
    [environment, query],
  );
  const watch = useCallback(
    (notify: () => void) => {
      media?.addEventListener("change", notify);
      return () => media?.removeEventListener("change", notify);
    },
    [media],
  );
  return useSyncExternalStore(
    watch,
    () => media?.matches ?? fallback,
    () => fallback,
  );
}

/** Observe a container, never the child whose markup changes at the threshold. */
export function useContainerQuery<T extends Element = HTMLDivElement>(
  minimum: number,
  fallback = false,
) {
  const [container, setContainer] = useState<T | null>(null);
  const [reading, record] = useState<{ element: T; width: number }>();
  const ref = useCallback((node: T | null) => {
    setContainer(node);
    if (!node) record(undefined);
  }, []);
  if (!Number.isFinite(minimum) || minimum < 0)
    throw new RangeError("Use a nonnegative width.");
  useLayoutEffect(() => {
    const Observer = container?.ownerDocument.defaultView?.ResizeObserver;
    if (!container || !Observer) return;
    const observer = new Observer((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width =
        entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
      record((old) =>
        old?.element === container && old.width === width
          ? old
          : { element: container, width },
      );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  return [
    ref,
    reading?.element === container ? reading.width >= minimum : fallback,
  ] as const;
}
