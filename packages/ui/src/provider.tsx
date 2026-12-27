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

/** Fields that bring up keys. A date or time opens a wheel instead. */
const KEYS =
  'textarea,[contenteditable]:not([contenteditable="false"]),input:not([type="button"],[type="checkbox"],[type="color"],[type="date"],[type="datetime-local"],[type="file"],[type="hidden"],[type="month"],[type="radio"],[type="range"],[type="reset"],[type="submit"],[type="time"],[type="week"])';

/** Less than this is a browser's own bar coming or going, not a keyboard. */
const KEYBOARD = 150;

/** `data-keyboard` on the root while a phone's keyboard is up: feet with an act
 * leave, and the field one types in stands in what is left of its layer. */
function useKeyboard() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const page = document.documentElement;
    // The most this width has shown: some web views shrink the page itself.
    let width = 0;
    let most = 0;
    let frame = 0;
    let again = 0;
    const update = () => {
      const height = viewport.height * viewport.scale;
      if (innerWidth !== width) {
        width = innerWidth;
        most = 0;
      }
      most = Math.max(most, height);
      const field = document.activeElement;
      const up =
        !!field?.matches(KEYS) &&
        matchMedia("(pointer: coarse)").matches &&
        Math.max(most, page.clientHeight) - height > KEYBOARD;
      page.toggleAttribute("data-keyboard", up);
      cancelAnimationFrame(frame);
      clearTimeout(again);
      // A page is scrolled by the browser. A layer has only just changed size.
      if (!up || !field?.closest(".sheet, .modal")) return;
      const show = () => {
        const near = { block: "nearest", inline: "nearest" } as const;
        field.closest(".field")?.scrollIntoView(near);
        // Turned, the strip is hardly the field's own height.
        field.scrollIntoView(height < 150 ? { ...near, block: "start" } : near);
      };
      frame = requestAnimationFrame(show);
      // Safari says the new size before the layer has taken it.
      again = window.setTimeout(show, 350);
    };
    // Between two fields nothing changes.
    let left = 0;
    const leave = () => {
      left = requestAnimationFrame(update);
    };
    update();
    viewport.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", leave);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(again);
      cancelAnimationFrame(left);
      viewport.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", leave);
      page.removeAttribute("data-keyboard");
    };
  }, []);
}

/** Closes a layer. `false` says that it stays. */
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
  useKeyboard();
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
