import { X } from "lucide-react";
import {
  Children,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./buttons.js";
import { Popover } from "./popups.js";
import { Disclosure } from "./sections.js";

/** A null destination waits for a callback ref. Omitting it places the
 * content in the document body, inside the existing React tree. */
export function Portal({
  container,
  children,
}: {
  container?: Element | DocumentFragment | null;
  children: ReactNode;
}) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (container === undefined) setBody(document.body);
  }, [container]);
  const target = container === undefined ? body : container;
  return target ? createPortal(children, target) : null;
}

/** Float the opener within its section. Position the panel against it, even
 * if the panel itself has to escape a scrolling or clipped container. */
export function FloatingPanel({
  trigger,
  title,
  children,
  open,
  defaultOpen = false,
  onOpenChange,
  side = "top",
  align = "end",
  className = "",
}: Pick<
  ComponentProps<typeof Popover>,
  "side" | "align" | "open" | "defaultOpen" | "onOpenChange" | "className"
> & {
  title: string;
  trigger: ReactElement;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(defaultOpen);
  function change(next: boolean) {
    if (open === undefined) setVisible(next);
    onOpenChange?.(next);
  }
  return (
    <div className={`ui-floating-panel ${className}`}>
      <Popover
        label={title}
        open={open ?? visible}
        onOpenChange={change}
        trigger={trigger}
        side={side}
        align={align}
      >
        <div className="ui-panel-heading">
          <strong>{title}</strong>
          <IconButton
            label="Close"
            variant="quiet"
            onClick={() => change(false)}
          >
            <X aria-hidden size={18} />
          </IconButton>
        </div>
        {children}
      </Popover>
    </div>
  );
}

export function ShowMore({
  initial = 3,
  more,
  less = "Show less",
  children,
  className = "",
  ...props
}: ComponentProps<"details"> & {
  initial?: number;
  more?: ReactNode;
  less?: ReactNode;
}) {
  const rows = Children.toArray(children);
  const count = Math.max(0, Math.floor(initial) || 0);
  const hidden = rows.slice(count);
  return (
    <>
      {rows.slice(0, count)}
      {hidden.length > 0 && (
        <Disclosure
          {...props}
          className={`ui-show-more ${className}`}
          summary={
            <>
              <span className="ui-more-label">
                {more ?? `Show ${hidden.length} more`}
              </span>
              <span className="ui-less-label">{less}</span>
            </>
          }
        >
          <div className="stack">{hidden}</div>
        </Disclosure>
      )}
    </>
  );
}
