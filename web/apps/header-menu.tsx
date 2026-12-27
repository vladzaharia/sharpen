import { useLocation, useRouter } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";

export function useHeaderMenu() {
  const router = useRouter();
  // A fresh mount follows a grant change, server switch or reload. A menu
  // left in history must never reopen in a different workspace.
  const [owner] = useState(() => crypto.randomUUID());
  const { state } = useLocation();
  const dismissed = useRef<typeof state>(null);
  const active =
    state.headerMenu?.owner === owner ? state.headerMenu.label : undefined;

  const [wide, setWide] = useState(false);
  // Use the shared header's real container breakpoint, including text zoom.
  const observe = useCallback((node: HTMLElement | null) => {
    const bar = node?.closest(".app-header")?.querySelector(".app-nav");
    if (!bar) return;
    const measure = () => setWide(getComputedStyle(bar).position === "static");
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    // A single active destination hides the bar. Staff actions still adapt.
    if (bar.parentElement) observer.observe(bar.parentElement);
    measure();
    return () => observer.disconnect();
  }, []);

  return {
    wide,
    active,
    observe,
    show: (label: string) => {
      if (label === active) return;
      void router.navigate({
        to: ".",
        search: true,
        hash: true,
        state: (previous) => ({ ...previous, headerMenu: { label, owner } }),
        replace: !!router.history.location.state.headerMenu,
        resetScroll: false,
        hashScrollIntoView: false,
      });
    },
    close: () => {
      const entry = router.history.location.state;
      const visible = entry.headerMenu;
      if (
        !active ||
        visible?.owner !== owner ||
        visible.label !== active ||
        dismissed.current === entry
      )
        return;
      // A simultaneous Escape and outside click dismiss just this entry.
      dismissed.current = entry;
      // What was chosen in the menu rewrote its entry's address, not the page's below.
      const { href, pathname } = router.history.location;
      const landed = router.history.subscribe(() => {
        landed();
        const at = router.history.location;
        if (at.pathname === pathname && at.href !== href)
          queueMicrotask(() => router.history.replace(href, at.state));
      });
      router.history.back();
    },
  };
}
