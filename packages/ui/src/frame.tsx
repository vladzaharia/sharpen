import {
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { Band } from "./band.js";
import { useActiveRule } from "./motion.js";

// A header can also have navigation while a screen has its own action dock.
// One hidden bar or side rail must never reset the other bar's clearance.
const bottomBars = new Set<HTMLElement>();
function measureBottomBars() {
  let height = 0;
  for (const bar of bottomBars) {
    const style = getComputedStyle(bar);
    if (
      (style.position === "fixed" || style.position === "absolute") &&
      style.bottom === "0px" &&
      style.visibility === "visible" &&
      !style.flexDirection.startsWith("column")
    )
      height = Math.max(height, bar.offsetHeight);
  }
  const root = document.documentElement.style;
  if (height) root.setProperty("--app-nav-clearance", `${height}px`);
  else root.removeProperty("--app-nav-clearance");
}

function observeBottomBar(bar: HTMLElement | null) {
  if (!bar) return;
  bottomBars.add(bar);
  const observer = new ResizeObserver(measureBottomBars);
  observer.observe(bar, { box: "border-box" });
  measureBottomBars();
  return () => {
    observer.disconnect();
    bottomBars.delete(bar);
    measureBottomBars();
  };
}

/** One set of links, in the header when it fits and at the foot on smaller screens. */
export function AppNav({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => observeBottomBar(nav.current), []);
  useActiveRule(nav, "page");
  return (
    <nav className="app-nav" aria-label={label} ref={nav}>
      {children}
    </nav>
  );
}

export function FrameHeader({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      {...props}
      className={className ? `app-header ${className}` : "app-header"}
    />
  );
}

/** The page scrolls between the header and navigation. Use .app-content inside for inset sections. */
export function FramePage({ className = "", ...props }: ComponentProps<"div">) {
  return (
    <div
      id="app-content"
      tabIndex={-1}
      {...props}
      className={`app-page app-page--flow ${className}`}
    />
  );
}

/** Use one frame per page. Set skipTo to the id of its content, or null
 * when there is no repeated navigation to skip. */
export function Frame({
  header,
  label,
  dock,
  children,
  className,
  skipTo = "app-content",
  ...props
}: Omit<ComponentProps<"main">, "aria-label"> & {
  label: string;
  header?: ReactNode;
  dock?: ReactNode;
  skipTo?: string | null;
}) {
  return (
    <main
      {...props}
      className={className ? `app ${className}` : "app"}
      aria-label={label}
    >
      {skipTo && (
        <a className="skip-link" href={`#${skipTo}`}>
          Skip to content
        </a>
      )}
      {header}
      {children}
      {dock && (
        <div className="app-dock" ref={observeBottomBar}>
          {dock}
        </div>
      )}
    </main>
  );
}

export function PageHeading({
  title,
  leading,
  children,
}: {
  title: string;
  /** A logo or picture that names the page's subject. */
  leading?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Band
      low
      paint="accent"
      className="page-heading"
      name={
        leading ? (
          <span className="logo-name">
            {leading}
            {title}
          </span>
        ) : (
          title
        )
      }
      action={children && <div className="actions">{children}</div>}
    />
  );
}

/** The inside of a place, under its band. `wide` gives tables the whole width. */
export function Page({
  wide,
  className,
  ...props
}: ComponentProps<"div"> & { wide?: boolean }) {
  return (
    <div
      {...props}
      className={className ? `ui-frame__page ${className}` : "ui-frame__page"}
      data-wide={wide || undefined}
    />
  );
}
