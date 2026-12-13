import { ScrollArea as BaseScroll } from "@base-ui/react/scroll-area";
import {
  type ComponentProps,
  type ReactNode,
  useSyncExternalStore,
} from "react";

/** Keep commands outside the native scrollport so wrapping controls and
 * the scroll edge indicators never obscure destinations or focus rings. */
export function ScrollArea({
  label,
  header,
  footer,
  className = "",
  children,
  ...viewport
}: Omit<ComponentProps<"div">, "role" | "aria-label" | "tabIndex"> & {
  label: string;
  header?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className={`ui-scroll-area ${className}`}>
      {header}
      <BaseScroll.Root className="ui-scroll-frame">
        <BaseScroll.Viewport
          {...viewport}
          role="region"
          aria-label={label}
          onFocus={(event) => {
            viewport.onFocus?.(event);
            const target = event.target;
            if (!header || !target.id || target === event.currentTarget) return;
            // Native links focus the destination after scrolling both the
            // region and its page. Reveal any controls displaced by the jump.
            requestAnimationFrame(() => {
              if (
                document.activeElement === target &&
                target.matches(":target")
              ) {
                target.closest(".ui-scroll-area")?.scrollIntoView({
                  block: "nearest",
                  inline: "nearest",
                  behavior: "instant",
                });
              }
            });
          }}
          onKeyDown={(event) => {
            viewport.onKeyDown?.(event);
            const el = event.currentTarget;
            if (
              event.defaultPrevented ||
              event.target !== el ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey ||
              el.scrollHeight <= el.clientHeight ||
              (event.key !== "Home" && event.key !== "End")
            )
              return;
            // A scrollport at an edge can otherwise scroll its page as well.
            event.preventDefault();
            el.scrollTop = event.key === "Home" ? 0 : el.scrollHeight;
          }}
          className="ui-scroll-viewport"
          style={{ overflow: "auto", ...viewport.style }}
        >
          <BaseScroll.Content
            className="ui-scroll-content"
            style={{ minWidth: 0 }}
          >
            {children}
          </BaseScroll.Content>
        </BaseScroll.Viewport>
      </BaseScroll.Root>
      {footer}
    </div>
  );
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

const fragment = (id: string) => `#${encodeURIComponent(id)}`;
const currentFragment = () => window.location.hash;
const initialFragment = () => "";

export function JumpList({
  label,
  items,
  current,
  className = "",
}: {
  label: string;
  items: readonly { id: string; label: string }[];
  current?: string;
  className?: string;
}) {
  const hash = useSyncExternalStore(
    subscribe,
    currentFragment,
    initialFragment,
  );
  const selected = current === undefined ? hash : fragment(current);
  return (
    <nav aria-label={label} className={`ui-jump-list ${className}`}>
      {items.map((item) => {
        const href = fragment(item.id);
        return (
          <a
            className="button button--quiet"
            href={href}
            key={item.id}
            aria-current={selected === href ? "location" : undefined}
          >
            {item.label}
          </a>
        );
      })}
    </nav>
  );
}

/** Give a noninteractive destination tabIndex={-1} for native focus transfer. */
export function SkipLink({
  to,
  children = "Skip to content",
  className = "",
  ...link
}: Omit<ComponentProps<"a">, "href"> & { to: string }) {
  return (
    <a {...link} className={`skip-link ${className}`} href={fragment(to)}>
      {children}
    </a>
  );
}
