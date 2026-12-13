import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Popover as BasePopover } from "@base-ui/react/popover";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
  useId,
  useRef,
  useState,
} from "react";
import { nameFocusGuards } from "./focus-guards.js";

type Anchor = RefObject<HTMLElement | null>;
type Placement = {
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  className?: string;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
};
type Popup = Placement & {
  label: string;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};
const position = {
  positionMethod: "fixed",
  collisionPadding: 8,
  sideOffset: 6,
} as const;

// Menus and popovers add a second pair of VoiceOver guards around the
// button itself, in addition to the ones on either side of the portal.
function namePopupGuards(
  popup: HTMLElement | null,
  label: string,
  anchor: Anchor,
) {
  if (!popup) return;
  const name = `Return to ${label}`;
  nameFocusGuards(popup, name, anchor.current);
  nameFocusGuards(anchor.current, name);
}

function MenuPopup({
  label,
  anchor,
  className = "",
  side,
  align,
  ref,
  children,
}: Placement & { label: string; anchor: Anchor }) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner
        {...position}
        className="row-menu-positioner"
        sticky
        side={side}
        align={align}
      >
        <BaseMenu.Popup
          className={`row-menu-popup ${className}`}
          aria-label={label}
          render={<div ref={ref} />}
          ref={(popup) => namePopupGuards(popup, label, anchor)}
        >
          {children}
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}

/** Compose a button that forwards its ref and attributes. Mount any dialog
 * beside the menu so it keeps focus when the menu closes. */
export function Menu({
  trigger,
  disabled,
  open,
  defaultOpen,
  onOpenChange,
  side = "bottom",
  align = "end",
  ...popup
}: Popup & { trigger: ReactElement; disabled?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <BaseMenu.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      disabled={disabled}
    >
      <BaseMenu.Trigger render={trigger} ref={anchor} />
      <MenuPopup {...popup} anchor={anchor} side={side} align={align} />
    </BaseMenu.Root>
  );
}

export function MenuItem({
  destructive,
  className = "",
  ...props
}: ComponentProps<"div"> & {
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <BaseMenu.Item
      {...props}
      className={`row-menu-item ${className}`}
      data-destructive={destructive || undefined}
    />
  );
}

/** Use render for a router link that forwards native anchor props and its ref. */
export function MenuLink({
  className = "",
  ...props
}: Omit<ComponentProps<"a">, "href"> &
  ({ href: string; render?: never } | { render: ReactElement; href?: never })) {
  return (
    <BaseMenu.LinkItem
      {...props}
      closeOnClick
      className={`row-menu-item ${className}`}
    />
  );
}

export function MenuGroup({
  label,
  children,
  ...props
}: ComponentProps<"div"> & { label: string }) {
  return (
    <BaseMenu.Group {...props}>
      <BaseMenu.GroupLabel className="row-menu-heading">
        {label}
      </BaseMenu.GroupLabel>
      {children}
    </BaseMenu.Group>
  );
}

export function Submenu({
  label,
  disabled,
  ...popup
}: Placement & { label: string; disabled?: boolean }) {
  const anchor = useRef<HTMLElement>(null);
  return (
    <BaseMenu.SubmenuRoot>
      <BaseMenu.SubmenuTrigger
        className="row-menu-item"
        ref={anchor}
        disabled={disabled}
      >
        {label}
        <ChevronRight size={16} aria-hidden />
      </BaseMenu.SubmenuTrigger>
      <MenuPopup {...popup} anchor={anchor} label={label} />
    </BaseMenu.SubmenuRoot>
  );
}

/** Use an external anchor for an invitation beside an existing action. No
 * second trigger is attached, so the action still owns its keyboard events. */
export function Popover({
  label,
  trigger,
  anchor,
  openOnHover,
  delay,
  closeDelay,
  open,
  defaultOpen,
  onOpenChange,
  initialFocus,
  finalFocus,
  side = "bottom",
  align = "end",
  className = "",
  ref,
  children,
}: Popup & {
  initialFocus?: boolean | Anchor;
  finalFocus?: boolean | Anchor;
} & (
    | {
        trigger: ReactElement;
        anchor?: never;
        openOnHover?: boolean;
        delay?: number;
        closeDelay?: number;
      }
    | {
        trigger?: never;
        openOnHover?: never;
        delay?: never;
        closeDelay?: never;
        anchor: Anchor;
        open: boolean;
        onOpenChange: (open: boolean) => void;
      }
  )) {
  const button = useRef<HTMLButtonElement>(null);
  return (
    <BasePopover.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      modal={false}
    >
      {trigger && (
        <BasePopover.Trigger
          render={trigger}
          ref={button}
          openOnHover={openOnHover}
          delay={delay}
          closeDelay={closeDelay}
        />
      )}
      <BasePopover.Portal>
        <BasePopover.Positioner
          {...position}
          className="popup-positioner"
          anchor={anchor}
          side={side}
          align={align}
          // When focus stays on a neighboring control, flipping sideways
          // can put the invitation over the keyboard focus ring.
          collisionAvoidance={
            initialFocus === false ? { fallbackAxisSide: "none" } : undefined
          }
        >
          <BasePopover.Popup
            className={`popover stack ${className}`}
            aria-label={label}
            initialFocus={initialFocus}
            finalFocus={finalFocus}
            render={<div ref={ref} />}
            ref={(popup) => namePopupGuards(popup, label, anchor ?? button)}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

export function Tooltip({
  trigger,
  side = "top",
  align,
  className = "",
  ref,
  children,
}: Placement & { trigger: ReactElement<{ "aria-describedby"?: string }> }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const describedBy = trigger.props["aria-describedby"];
  return (
    <BaseTooltip.Root onOpenChange={setOpen}>
      <BaseTooltip.Trigger
        render={cloneElement(trigger, {
          "aria-describedby": open
            ? [describedBy, id].filter(Boolean).join(" ")
            : describedBy,
        })}
      />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          {...position}
          className="popup-positioner"
          side={side}
          align={align}
        >
          <BaseTooltip.Popup
            role="tooltip"
            id={id}
            className={`tooltip ${className}`}
            ref={ref}
          >
            {children}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
