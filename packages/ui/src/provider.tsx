import { CSPProvider } from "@base-ui/react/csp-provider";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";
import { type FeelKind, feelThrough } from "./feel.js";
import { trackLayerOpener } from "./focus-guards.js";
import { ToastProvider } from "./toast.js";

/** Keep dialogs, sheets and receipts in the same visible area above an on-screen keyboard. */
function useLayerViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement.style;
    const update = () => {
      root.setProperty("--layer-top", `${viewport.offsetTop}px`);
      root.setProperty("--layer-height", `${viewport.height}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      root.removeProperty("--layer-top");
      root.removeProperty("--layer-height");
    };
  }, []);
}

/** Closes a layer. `false` says that it is busy and stays. */
export type CloseLayer = () => unknown;
type OnLayer = (close: CloseLayer) => () => void;
const Layers = createContext<OnLayer | undefined>(undefined);

/** For every sheet, dialog and menu: tells the provider while it is open.
 * `open` turns false when closing starts, not when the layer has left. */
export function useOpenLayer(open: boolean, close: CloseLayer) {
  const onLayer = useContext(Layers);
  const latest = useRef({ close, onLayer });
  useLayoutEffect(() => {
    latest.current = { close, onLayer };
  });
  useLayoutEffect(() => {
    if (open) return latest.current.onLayer?.(() => latest.current.close());
  }, [open]);
}

export function ComponentProvider({
  children,
  onFeel,
  onLayer,
}: {
  children: ReactNode;
  onFeel?: (kind: FeelKind) => void;
  onLayer?: OnLayer;
}) {
  useLayerViewport();
  useLayoutEffect(trackLayerOpener, []);
  useLayoutEffect(() => feelThrough(onFeel), [onFeel]);
  return (
    <CSPProvider disableStyleElements>
      <Layers value={onLayer}>
        <ToastProvider>{children}</ToastProvider>
      </Layers>
    </CSPProvider>
  );
}
