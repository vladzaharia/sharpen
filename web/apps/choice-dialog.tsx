import { X } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { move } from "../../packages/ui/src";
import { leave } from "../../packages/ui/src/layer-stack";
import { type Paint, paintProps } from "../../packages/ui/src/paint";
import { useBackCloses } from "../shell/layers";
import { focusAfterDialog, IconButton } from "../ui";

/** App and server choices share a native sheet and an anchored position on wide screens. */
export function ChoiceDialog({
  title,
  heading,
  paint,
  anchor,
  end,
  hung,
  onClose,
  children,
  focusKey,
}: {
  title: string;
  heading?: ReactNode;
  /** The head is the strip that every sheet has. */
  paint?: Paint;
  anchor: RefObject<HTMLElement | null>;
  end?: boolean;
  /** Under its button, which has more beside it, and not at the edge of the window. */
  hung?: boolean;
  /** `false` says that the dialog is busy and stays. */
  onClose: () => unknown;
  children: ReactNode;
  focusKey?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useEffectEvent(onClose);
  useBackCloses(true, onClose);
  useLayoutEffect(() => {
    const panel = dialog.current;
    const trigger = anchor.current;
    if (!panel || !trigger) return;
    const place = () => {
      const bounds = trigger.getBoundingClientRect();
      panel.style.setProperty("--trigger-start", `${bounds.left}px`);
      panel.style.setProperty("--trigger-end", `${bounds.right}px`);
      panel.style.setProperty("--trigger-bottom", `${bounds.bottom}px`);
    };
    place();
    window.addEventListener("resize", place);
    const size = new ResizeObserver(place);
    size.observe(trigger);
    // Safari does not focus a button on pointer activation. Set the native return target.
    trigger.focus({ preventScroll: true });
    panel.showModal();
    // It comes from the edge it hangs on, and goes back there.
    const away = () =>
      !matchMedia("(min-width: 44rem) and (height > 29rem)").matches
        ? "0 100%"
        : panel.dataset.hung === ""
          ? "0 -100%"
          : panel.dataset.align === "end"
            ? "100% 0"
            : "-100% 0";
    move(panel, { translate: "0 0" }, { from: { translate: away() }, ms: 280 });
    // Older WebKit lacks closedby. Neither the panel padding nor a drag ending outside dismisses.
    const outside = (event: PointerEvent) => {
      const box = panel.getBoundingClientRect();
      return (
        event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom
      );
    };
    let pressed = false;
    const start = (event: PointerEvent) => {
      pressed = outside(event);
    };
    const finish = (event: PointerEvent) => {
      if (pressed && outside(event)) dismiss();
    };
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      panel.addEventListener("pointerdown", start);
      panel.addEventListener("pointerup", finish);
    }
    return () => {
      size.disconnect();
      window.removeEventListener("resize", place);
      panel.removeEventListener("pointerdown", start);
      panel.removeEventListener("pointerup", finish);
      panel.close();
      leave([panel], () => {
        panel.setAttribute("open", "");
        return [move(panel, { translate: away() }, { ms: 200 })];
      });
    };
  }, [anchor]);
  // Loading owns initial focus. A later response must not take it from
  // someone already using the heading controls or the footer.
  const loading = useRef(false);
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    const wasLoading = loading.current;
    loading.current = focusKey === "pending";
    if (loading.current) {
      const status = panel.querySelector<HTMLElement>('[role="status"]');
      if (status) {
        status.tabIndex = -1;
        status.focus({ preventScroll: true });
      }
      return;
    }
    if (
      panel.querySelector(".choice-utilities :focus") ||
      (wasLoading && panel.querySelector(".choice-heading :focus"))
    )
      return;
    return focusAfterDialog(
      () =>
        panel.querySelector<HTMLElement>("[data-return-focus]") ??
        panel.querySelector<HTMLElement>(
          '.theme-form input[type="radio"]:checked',
        ) ??
        panel.querySelector<HTMLElement>(
          '[aria-current], [aria-pressed="true"], input[type="radio"]:checked',
        ) ??
        panel.querySelector<HTMLElement>(
          'li a, li button, input[type="radio"]:enabled, .failure button, .empty button',
        ) ??
        panel.querySelector<HTMLElement>(
          ".account-controls :is(button:enabled, a[href], select:enabled, input:enabled)",
        ) ??
        panel.querySelector<HTMLElement>(".choice-heading button"),
    );
  }, [focusKey]);
  return createPortal(
    <dialog
      ref={dialog}
      className="choice-dialog"
      data-align={end ? "end" : "start"}
      data-hung={hung ? "" : undefined}
      aria-label={title}
      closedby="any"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        // Escape closes this alone, not the sheet it was opened from.
        if (event.key === "Escape") event.stopPropagation();
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
          return;
        const rows = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>("li a, li button"),
        );
        const index = rows.indexOf(event.target as HTMLElement);
        if (index < 0) return;
        const count = rows.length;
        const next = {
          Home: 0,
          End: count - 1,
          ArrowUp: (index + count - 1) % count,
          ArrowDown: (index + 1) % count,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        rows[next]?.focus();
      }}
    >
      <header
        className={`choice-heading${paint ? " layer-heading" : ""}`}
        {...(paint && paintProps(paint))}
      >
        {heading ?? <h1>{title}</h1>}
        <IconButton
          type="button"
          label="Close"
          variant="quiet"
          onClick={onClose}
        >
          <X size={paint ? 21 : 19} aria-hidden />
        </IconButton>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}
