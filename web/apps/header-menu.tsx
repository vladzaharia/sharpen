import { useLocation, useRouter } from "@tanstack/react-router";
import { X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useRef,
  useState,
} from "react";
import { Popover } from "../../packages/ui/src";
import { IconButton, Sheet } from "../ui";
export function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey
  )
    return;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      "a[href],button:not(:disabled)",
    ),
  );
  const i = links.indexOf(event.target as HTMLElement);
  if (i < 0) return;
  event.preventDefault();
  const last = links.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : (i + (event.key === "ArrowUp" ? last : 1)) % links.length;
  links[next]?.focus();
}

type HeaderMenuState = {
  wide: boolean;
  active?: string;
  show: (label: string) => void;
  close: () => void;
};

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
export function HeaderMenuPanel({
  menu,
  button,
  title,
  first,
  align = "start",
  children,
}: {
  menu: HeaderMenuState;
  button: RefObject<HTMLButtonElement | null>;
  title: string;
  first: RefObject<HTMLAnchorElement | null>;
  align?: "start" | "end";
  children: ReactNode;
}) {
  const open = menu.active === title;
  return menu.wide ? (
    <Popover
      anchor={button}
      finalFocus={button}
      label={title}
      open={open}
      onOpenChange={(next) => {
        if (next) menu.show(title);
        // Base UI dismisses the previous popover on the same click that
        // opens the next one. Let that click replace its history entry first.
        else requestAnimationFrame(menu.close);
      }}
      initialFocus={first}
      align={align}
      className="office-popup"
    >
      <header>
        <h2>{title}</h2>
        <IconButton variant="quiet" label="Close" onClick={menu.close}>
          <X size={18} aria-hidden />
        </IconButton>
      </header>
      {children}
    </Popover>
  ) : (
    open && (
      <Sheet
        title={title}
        onClose={menu.close}
        initialFocus={first}
        className="office-menu"
      >
        {children}
      </Sheet>
    )
  );
}
