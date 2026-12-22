import { CSPProvider } from "@base-ui/react/csp-provider";
import { type ReactNode, useLayoutEffect } from "react";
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

export function ComponentProvider({ children }: { children: ReactNode }) {
  useLayerViewport();
  useLayoutEffect(trackLayerOpener, []);
  return (
    <CSPProvider disableStyleElements>
      <ToastProvider>{children}</ToastProvider>
    </CSPProvider>
  );
}
