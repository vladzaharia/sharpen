import { PanelLeft } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./buttons.js";
import { Sheet } from "./layers.js";

/** Share a single set of controls between an inline side panel and a
 * compact drawer. Keep selections with the caller across width changes. */
export function Sidebar({
  title,
  panel,
  children,
  className = "",
}: {
  title: string;
  panel: ReactNode | ((close: () => void) => ReactNode);
  children: ReactNode;
  className?: string;
}) {
  const layout = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);
  const restore = useRef(false);

  useLayoutEffect(() => {
    const root = layout.current;
    if (!root) return;
    function measure() {
      if (!root) return;
      const next =
        getComputedStyle(root).getPropertyValue("--ui-drawer").trim() === "1";
      if (next === compact) return;
      restore.current =
        open || !!side.current?.contains(document.activeElement);
      setOpen(false);
      setCompact(next);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    measure();
    return () => observer.disconnect();
  }, [open, compact]);

  useLayoutEffect(() => {
    if (!restore.current) return;
    restore.current = false;
    // Wait for the drawer's focus guards to release the page. Its original
    // trigger is gone when the inline panel replaces an open drawer.
    const target = side.current?.querySelector<HTMLElement>(
      compact ? "button" : "h3",
    );
    queueMicrotask(() => {
      if (target?.isConnected) target.focus();
    });
  }, [compact]);

  const close = () => setOpen(false);
  const controls = typeof panel === "function" ? panel(close) : panel;
  return (
    <div className={`ui-sidebar ${className}`}>
      <div className="ui-sidebar-layout" ref={layout}>
        <div ref={side}>
          {compact ? (
            <>
              <Button
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => setOpen(true)}
              >
                <PanelLeft size={18} aria-hidden />
                {title}
              </Button>
              {open && (
                <Sheet
                  title={title}
                  onClose={close}
                  className="ui-sidebar-sheet"
                >
                  {controls}
                </Sheet>
              )}
            </>
          ) : (
            <aside className="stack" aria-label={title}>
              <h3 tabIndex={-1}>{title}</h3>
              {controls}
            </aside>
          )}
        </div>
        <div className="ui-sidebar-main">{children}</div>
      </div>
    </div>
  );
}
