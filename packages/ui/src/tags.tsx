import { X } from "lucide-react";
import {
  Children,
  type ComponentProps,
  isValidElement,
  type KeyboardEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
} from "react";

type Static = ComponentProps<"span"> & {
  onRemove?: never;
  removeLabel?: never;
};
type Removable = Omit<ComponentProps<"button">, "onClick" | "type"> & {
  removeLabel: string;
  onRemove: () => void;
};

export function Tag(props: Static | Removable) {
  if (!props.onRemove) {
    const { className = "", ...rest } = props;
    return <span {...rest} className={`ui-tag ${className}`} />;
  }
  const {
    className = "",
    onKeyDown,
    onRemove,
    removeLabel,
    children,
    ...rest
  } = props;
  const disabled =
    rest["aria-disabled"] === true || rest["aria-disabled"] === "true";
  return (
    <button
      {...rest}
      type="button"
      className={`ui-tag ${className}`}
      aria-label={removeLabel}
      onClick={disabled ? undefined : () => onRemove()}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (disabled || event.defaultPrevented || event.nativeEvent.isComposing)
          return;
        if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          if (!event.repeat) event.currentTarget.click();
        }
      }}
    >
      <span>{children}</span>
      <X size={16} aria-hidden />
    </button>
  );
}

function buttons(list: HTMLUListElement) {
  return Array.from(
    list.querySelectorAll<HTMLButtonElement>(
      ':scope > li > button.ui-tag:enabled:not([aria-disabled="true"])',
    ),
  );
}

function move(event: KeyboardEvent<HTMLUListElement>) {
  const { key, currentTarget: list, target } = event;
  if (
    !(target instanceof HTMLButtonElement) ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  if (!["Home", "End", "ArrowLeft", "ArrowRight"].includes(key)) return;
  const controls = buttons(list);
  const index = controls.indexOf(target);
  if (index < 0) return;
  const rtl = getComputedStyle(list).direction === "rtl";
  const step = (key === "ArrowRight") !== rtl ? 1 : -1;
  const next =
    key === "Home"
      ? controls[0]
      : key === "End"
        ? controls.at(-1)
        : controls[index + step];
  event.preventDefault();
  next?.focus();
}

export function TagGroup({
  label,
  fallbackFocus,
  className = "",
  children,
  onKeyDown,
  onClickCapture,
  ...props
}: ComponentProps<"ul"> & {
  label: string;
  fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const removal = useRef<{
    list: HTMLUListElement;
    button: HTMLButtonElement;
    index: number;
  } | null>(null);
  // The caller owns the collection. Transfer focus only once the item actually
  // leaves it, and never pull it out of another control during a delayed change.
  useLayoutEffect(() => {
    const target = removal.current;
    if (!target || target.button.isConnected) return;
    removal.current = null;
    const doc = target.list.ownerDocument;
    // WebKit focuses the list itself on a pointer press on a button.
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== target.list) return;
    const remaining = buttons(target.list);
    const next = remaining[target.index] ?? remaining.at(-1);
    (next ?? fallbackFocus?.current ?? target.list).focus();
  });

  return (
    <ul
      {...props}
      className={`ui-tags ${className}`}
      // biome-ignore lint/a11y/noRedundantRoles: Safari drops lists without visible markers.
      role="list"
      tabIndex={-1}
      aria-label={label}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        move(event);
      }}
      onClickCapture={(event) => {
        onClickCapture?.(event);
        if (event.defaultPrevented || !(event.target instanceof Element))
          return;
        const button = event.target.closest("button");
        if (!button) return;
        const list = event.currentTarget;
        const index = buttons(list).indexOf(button);
        if (index >= 0) removal.current = { list, button, index };
      }}
    >
      {Children.toArray(children).map(
        (child) => isValidElement(child) && <li key={child.key}>{child}</li>,
      )}
    </ul>
  );
}
