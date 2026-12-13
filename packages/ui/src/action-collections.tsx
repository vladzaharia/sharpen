import { Toolbar as BaseToolbar } from "@base-ui/react/toolbar";
import { Ellipsis, Plus } from "lucide-react";
import {
  type ComponentProps,
  type ReactElement,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ActionLink } from "./action-buttons.js";
import { Button, IconButton } from "./buttons.js";
import { Menu, MenuItem, MenuLink } from "./popups.js";

export type ActionItem = { id: string; label: string; icon?: ReactElement } & (
  | { href: string; onSelect?: never; disabled?: never }
  | { href?: never; onSelect: () => void; disabled?: boolean }
);

type Collection = {
  label: string;
  items: readonly ActionItem[];
  className?: string;
};

function content({ icon, label }: ActionItem) {
  return (
    <>
      {icon && (
        <span className="ui-action-icon" aria-hidden>
          {icon}
        </span>
      )}
      <span>{label}</span>
    </>
  );
}

function action(
  item: ActionItem,
  index: number,
  variant: "quiet" | "secondary",
) {
  return item.href !== undefined ? (
    <ActionLink href={item.href} variant={variant} data-index={index}>
      {content(item)}
    </ActionLink>
  ) : (
    <Button
      data-index={index}
      disabled={item.disabled}
      onClick={item.onSelect}
      variant={variant}
    >
      {content(item)}
    </Button>
  );
}

function menu(items: readonly ActionItem[]) {
  return items.map((item) =>
    item.href !== undefined ? (
      <MenuLink key={item.id} href={item.href} className="ui-action-item">
        {content(item)}
      </MenuLink>
    ) : (
      <MenuItem
        key={item.id}
        onClick={item.onSelect}
        disabled={item.disabled}
        className="ui-action-item"
      >
        {content(item)}
      </MenuItem>
    ),
  );
}

export function ActionList({ label, items, className = "" }: Collection) {
  return (
    <ul aria-label={label} className={`ui-action-list ${className}`}>
      {items.map((item, index) => (
        <li key={item.id}>{action(item, index, "quiet")}</li>
      ))}
    </ul>
  );
}

export function Toolbar({
  label,
  items,
  className = "",
  orientation = "horizontal",
  loopFocus = true,
}: Omit<Collection, "items"> & {
  items: readonly (ActionItem & { pressed?: boolean })[];
  orientation?: "horizontal" | "vertical";
  loopFocus?: boolean;
}) {
  // When an action disables itself keep its focus until the user moves on.
  // Inactive disabled tools stay out of the arrow-key order.
  const [focused, setFocused] = useState<string>();
  return (
    <BaseToolbar.Root
      aria-label={label}
      orientation={orientation}
      loopFocus={loopFocus}
      onKeyDown={(event) => {
        if (event.key !== "Home" && event.key !== "End") return;
        event.preventDefault();
        const enabled = event.currentTarget.querySelectorAll<HTMLElement>(
          'button:enabled:not([aria-disabled="true"]), a[href]',
        );
        enabled[event.key === "Home" ? 0 : enabled.length - 1]?.focus();
      }}
      className={`ui-toolbar ${className}`}
    >
      {items.map((item) => {
        const icon = item.icon && (
          <span className="ui-action-icon" aria-hidden>
            {item.icon}
          </span>
        );
        const tool = {
          "aria-label": icon ? item.label : undefined,
          title: icon ? item.label : undefined,
          className: `button button--quiet ${icon ? "icon-button" : ""}`,
        };
        return item.href !== undefined ? (
          <BaseToolbar.Link key={item.id} href={item.href} {...tool}>
            {icon || item.label}
          </BaseToolbar.Link>
        ) : (
          <BaseToolbar.Button
            key={item.id}
            {...tool}
            type="button"
            disabled={item.disabled}
            focusableWhenDisabled={focused === item.id}
            onFocus={() => setFocused(item.id)}
            onBlur={() => setFocused(undefined)}
            aria-pressed={item.pressed}
            onClick={item.onSelect}
          >
            {icon || item.label}
          </BaseToolbar.Button>
        );
      })}
    </BaseToolbar.Root>
  );
}

export function FloatingActions({
  label,
  items,
  icon = <Plus aria-hidden />,
  className = "",
  ...popup
}: Collection & {
  icon?: ReactElement;
} & Pick<
    ComponentProps<typeof Menu>,
    "open" | "onOpenChange" | "defaultOpen"
  >) {
  return (
    <Menu
      {...popup}
      side="top"
      align="end"
      label={label}
      disabled={!items.length}
      trigger={
        <IconButton
          variant="primary"
          label={label}
          className={`ui-floating-action ${className}`}
        >
          {icon}
        </IconButton>
      }
    >
      {menu(items)}
    </Menu>
  );
}

/** Measure the same text, icon and padding as the visible controls. The
 * measuring strip contains no links or tab stops. */
export function ActionBar({
  label,
  items,
  overflowLabel = "More actions",
  maxVisible = items.length,
  className = "",
}: Collection & { overflowLabel?: string; maxVisible?: number }) {
  const root = useRef<HTMLFieldSetElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const restore = useRef<{ count: number; selector: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(items.length);
  const limit = Math.max(1, Math.floor(maxVisible) || 1);
  const visible = Math.min(limit, count, items.length);
  useLayoutEffect(() => {
    const bar = root.current;
    const samples = strip.current;
    if (!bar || !samples) return;
    if (open) {
      if (visible >= items.length) setOpen(false);
      return;
    }
    const measure = () => {
      const space = samples.clientWidth;
      if (!space) return;
      const gap = Number.parseFloat(getComputedStyle(samples).columnGap);
      const widths = Array.from(
        samples.children,
        (node) => node.getBoundingClientRect().width,
      );
      const more = widths.pop() ?? 0;
      const all = widths.reduce((total, width) => total + width + gap, -gap);
      let next = widths.length;
      if (next > limit || all > space) {
        let used = more;
        next = 0;
        for (const width of widths) {
          used += gap + width;
          if (next && (next >= limit || used > space)) break;
          next++;
        }
      }
      if (next === visible) return;
      const focused = bar.querySelector<HTMLElement>(":focus");
      if (focused) {
        if (Number(focused.dataset.index) >= next)
          restore.current = { count: next, selector: '[aria-haspopup="menu"]' };
        else if (
          focused.hasAttribute("aria-haspopup") &&
          next === widths.length
        )
          restore.current = {
            count: next,
            selector: `[data-index="${visible}"]`,
          };
      }
      setCount(next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(samples);
    for (const node of samples.children) observer.observe(node);
    measure();
    return () => observer.disconnect();
  });

  useLayoutEffect(() => {
    const target = restore.current;
    if (!target || target.count !== visible) return;
    restore.current = null;
    if (document.activeElement === document.body) {
      root.current?.querySelector<HTMLElement>(target.selector)?.focus();
    }
  }, [visible]);

  return (
    <fieldset
      ref={root}
      aria-label={label}
      className={`ui-action-bar ${className}`}
    >
      {items.slice(0, visible).map((item, i) => (
        <span key={item.id} className="ui-bar-action">
          {action(item, i, "secondary")}
        </span>
      ))}
      {visible < items.length && (
        <Menu
          open={open}
          onOpenChange={setOpen}
          label={overflowLabel}
          trigger={
            <IconButton label={overflowLabel}>
              <Ellipsis aria-hidden size={20} />
            </IconButton>
          }
        >
          {menu(items.slice(visible))}
        </Menu>
      )}
      <div ref={strip} className="ui-action-measure" aria-hidden>
        {items.map((item) => (
          <span key={item.id} className="button">
            {content(item)}
          </span>
        ))}
        <span className="button icon-button" />
      </div>
    </fieldset>
  );
}
