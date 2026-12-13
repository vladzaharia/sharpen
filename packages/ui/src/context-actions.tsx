import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menubar as BaseMenubar } from "@base-ui/react/menubar";
import { Ellipsis } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { Button, IconButton } from "./buttons.js";
import { nameFocusGuards } from "./focus-guards.js";
import { Menu } from "./popups.js";

/** The visible button and keyboard invocation share the very same menu
 * as the context click. Only pointer invocation uses cursor coordinates. */
export function ContextMenu({
  label,
  menu,
  children,
  className = "",
}: {
  label: string;
  menu: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement>(null);
  const [placement, place] = useState<"pointer" | "target" | null>(null);
  const open = placement !== null;
  const initial = useRef<"first" | "last" | undefined>(undefined);
  function show(target: HTMLElement, focus?: "first" | "last") {
    initial.current = focus;
    opener.current = target;
    place("target");
  }
  return (
    <BaseContextMenu.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next) return place(null);
        initial.current = undefined;
        const target = details.event.target;
        opener.current =
          (target instanceof Element
            ? target.closest<HTMLElement>("button:enabled,a[href],[tabindex]")
            : null) ?? button.current;
        place("pointer");
      }}
    >
      <div className={`ui-context-row ${className}`}>
        <BaseContextMenu.Trigger
          className="ui-context-target"
          onKeyDown={(event) => {
            if (
              event.key === "ContextMenu" ||
              (event.shiftKey && event.key === "F10")
            ) {
              event.preventDefault();
              show(event.target as HTMLElement, "first");
            }
          }}
        >
          {children}
        </BaseContextMenu.Trigger>
        <IconButton
          ref={button}
          label={label}
          variant="quiet"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            show(
              event.currentTarget,
              event.key === "ArrowDown" ? "first" : "last",
            );
          }}
          onClick={(event) =>
            show(event.currentTarget, event.detail ? undefined : "first")
          }
        >
          <Ellipsis aria-hidden size={20} />
        </IconButton>
      </div>
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner
          className="row-menu-positioner"
          anchor={placement === "target" ? opener : undefined}
          align={placement === "target" ? "end" : "start"}
          collisionPadding={8}
          sideOffset={placement === "target" ? 6 : undefined}
        >
          <BaseContextMenu.Popup
            id={id}
            aria-label={label}
            className="row-menu-popup"
            finalFocus={opener}
            onFocus={(event) => {
              if (!initial.current || event.target !== event.currentTarget)
                return;
              const choices = event.currentTarget.querySelectorAll<HTMLElement>(
                '[role^="menuitem"]:not([aria-disabled="true"],[data-disabled])',
              );
              const next =
                choices[initial.current === "first" ? 0 : choices.length - 1];
              initial.current = undefined;
              next?.focus();
            }}
            ref={(popup) =>
              nameFocusGuards(popup, `Return to ${label}`, button.current)
            }
          >
            {menu}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

export type MenubarItem = {
  id: string;
  label: string;
  menu: ReactNode;
  disabled?: boolean;
};

export function Menubar({
  label,
  items,
  orientation = "horizontal",
  loopFocus = true,
  className = "",
}: {
  label: string;
  items: readonly MenubarItem[];
  orientation?: "horizontal" | "vertical";
  loopFocus?: boolean;
  className?: string;
}) {
  return (
    <BaseMenubar
      aria-label={label}
      className={`ui-menubar ${className}`}
      orientation={orientation}
      loopFocus={loopFocus}
    >
      {items.map(({ id, label, menu, disabled }) => (
        <Menu
          key={id}
          label={label}
          disabled={disabled}
          side={orientation === "vertical" ? "right" : "bottom"}
          align="start"
          trigger={<Button variant="quiet">{label}</Button>}
        >
          {menu}
        </Menu>
      ))}
    </BaseMenubar>
  );
}
