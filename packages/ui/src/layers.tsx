import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import { X } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, IconButton } from "./buttons.js";
import { Notice } from "./feedback.js";
import { layerOpener, nameFocusGuards } from "./focus-guards.js";
import { focusInvalidControl, revealFieldError } from "./form-focus.js";

const FIELD =
  'input:not([type="hidden"]),select,textarea,[role="combobox"],[role="radio"],[role="checkbox"]';
const CHOICE =
  'input[type="checkbox"],input[type="radio"],[role="radio"],[role="checkbox"]';

function available(node: HTMLElement) {
  return (
    !node.matches(':disabled,[data-disabled],[aria-disabled="true"]') &&
    node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility !== "hidden"
  );
}

/** A choice group opens on its current answer. Keep the original field order
 * when a form also has text inputs or other, unrelated groups. */
function firstField(body: HTMLElement) {
  const fields = Array.from(body.querySelectorAll<HTMLElement>(FIELD));
  const first = fields.find(available);
  if (!first?.matches(CHOICE)) return first;
  const group = (node: HTMLElement) =>
    node.closest("fieldset,[role=radiogroup],[role=group]");
  return (
    fields.find(
      (field) =>
        field.matches(CHOICE) &&
        field.matches(':checked,[aria-checked="true"]') &&
        field.getAttribute("name") === first.getAttribute("name") &&
        group(field) === group(first) &&
        available(field),
    ) ?? first
  );
}

/** Resolve once, after portal placement. A footer can be sticky and still
 * scroll its dialog past the title when the browser focuses it. */
function firstTarget(
  body: HTMLElement | null,
  type: string,
  requested?: RefObject<HTMLElement | null>,
): HTMLElement | true {
  const layer = body?.parentElement;
  if (!body || !layer) return true;
  const heading = layer.querySelector<HTMLElement>(".layer-heading");
  const title =
    heading?.querySelector<HTMLElement>("h2:not(.sr-only), h3") ?? heading;
  const target =
    requested?.current && available(requested.current)
      ? requested.current
      : (firstField(body) ??
        Array.from(body.querySelectorAll<HTMLElement>("button, a[href]")).find(
          available,
        ) ??
        Array.from(
          layer.querySelectorAll<HTMLElement>(".button--primary, .button--ink"),
        ).find(available));
  const touch =
    type === "touch" ||
    (!type &&
      window.matchMedia("(pointer: coarse)").matches &&
      !document.activeElement?.matches(":focus-visible"));
  const keyboard =
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !target.matches(CHOICE));
  const scrolls = layer.scrollHeight > layer.clientHeight + 1;
  const footer = layer.querySelector<HTMLElement>(".layer-footer");
  const bottom = Math.min(
    layer.getBoundingClientRect().bottom,
    footer?.getBoundingClientRect().top ?? Infinity,
  );
  const below = target && target.getBoundingClientRect().bottom > bottom - 8;
  if (
    title &&
    ((touch && keyboard && !requested) ||
      (scrolls && (!target || footer?.contains(target) || below)))
  ) {
    if (title.getBoundingClientRect().height > layer.clientHeight - 16)
      return layer;
    title.tabIndex = -1;
    return title;
  }
  return target ?? true;
}

export type LayerProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  titleContent?: ReactNode;
  footer?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
};

function CloseButton({
  busy,
  ...props
}: ComponentProps<"button"> & { busy: boolean }) {
  return (
    <IconButton {...props} label="Close" variant="quiet" disabled={busy}>
      <X size={21} aria-hidden />
    </IconButton>
  );
}

/** Scroll only the active layer. Sticky controls may wrap, or stop sticking on short screens. */
function revealLayerFailure(layer: HTMLElement, alert: HTMLElement) {
  const bounds = layer.getBoundingClientRect();
  const sticky = (selector: string) => {
    const node = layer.querySelector<HTMLElement>(selector);
    return node && getComputedStyle(node).position === "sticky"
      ? node.getBoundingClientRect()
      : undefined;
  };
  const top = sticky(".layer-heading")?.bottom ?? bounds.top;
  const bottom =
    sticky(".layer-footer")?.top ??
    bounds.bottom - Number.parseFloat(getComputedStyle(layer).paddingBottom);
  const box = alert.getBoundingClientRect();
  const room = bottom - top - box.height;
  const gap = Math.max(0, Math.min(8, room / 2));
  if (room < 0 || box.top < top + gap) layer.scrollTop += box.top - top - gap;
  else if (box.bottom > bottom - gap)
    layer.scrollTop += box.bottom - bottom + gap;
  alert.tabIndex = -1;
  alert.focus({ preventScroll: true });
}

/** Only a new error from the current submission may take focus. Background reads leave it alone. */
function useLayerSubmission(busy: boolean) {
  const pending = useRef<(() => void) | null>(null);
  function capture(event: SyntheticEvent<HTMLElement>) {
    const layer = event.currentTarget;
    const source = event.target;
    // Portal events also bubble to any layers beneath the submitted one.
    if (busy || !(source instanceof Element) || !layer.contains(source)) return;
    // Native validation is handled by Form and can update a Field without
    // rendering the layer. Do not arm a later background update.
    if (event.type === "submit" && source.matches("form:invalid")) {
      pending.current = null;
      return;
    }
    // A confirm action has no form. Other buttons inside the body (pickers,
    // expandable details) must not arm the next background refresh.
    if (
      event.type === "click" &&
      !source.closest('.layer-footer button[type="button"]')
    )
      return;
    const errors = () =>
      layer.querySelectorAll<HTMLElement>(
        ".notice--error, .failure, .field-error",
      );
    const before = new Map(
      Array.from(errors(), (node) => [node, node.textContent]),
    );
    const focused = document.activeElement;
    pending.current = () => {
      if (!layer.isConnected || layer.closest('[inert], [aria-hidden="true"]'))
        return;
      const active = document.activeElement;
      if (active !== document.body && active !== focused && active !== layer)
        return;
      for (const error of errors()) {
        if (before.get(error) === error.textContent) continue;
        if (error.classList.contains("field-error")) {
          const control = error
            .closest(".field")
            ?.querySelector("label")?.control;
          if (control && focusInvalidControl(control)) break;
          continue;
        }
        if (!error.getClientRects().length) continue;
        revealLayerFailure(layer, error);
        break;
      }
    };
  }
  // Read the committed result, including immediate form validation without a busy phase.
  useLayoutEffect(() => {
    if (busy || !pending.current) return;
    const reveal = pending.current;
    pending.current = null;
    reveal();
  });
  return { onClickCapture: capture, onSubmitCapture: capture };
}

/** Wrapped headings, sticky actions and a phone keyboard compete for the
 * same space. Scroll the whole panel only when too little body would remain. */
function observeLayer(popup: HTMLDivElement | null) {
  if (!popup) return;
  nameFocusGuards(popup, "Return to dialog");
  const measure = () => {
    const height = (selector: string) =>
      Math.ceil(
        popup.querySelector(selector)?.getBoundingClientRect().height ?? 0,
      );
    const head = height(".layer-heading");
    const foot = height(".layer-footer");
    const room =
      popup.clientHeight -
      head -
      foot -
      Number.parseFloat(getComputedStyle(popup).paddingBottom);
    popup.style.setProperty("--layer-head", `${head}px`);
    popup.style.setProperty("--layer-foot", `${foot}px`);
    popup.toggleAttribute(
      "data-scrollable",
      popup.scrollHeight > popup.clientHeight + 1,
    );
    popup.toggleAttribute("data-unpinned", room < 90);
    const active = document.activeElement;
    if (active && popup.contains(active)) revealFieldError(active);
  };
  const observer = new ResizeObserver(measure);
  for (const node of [popup, ...popup.children])
    observer.observe(node, { box: "border-box" });
  measure();
  return () => observer.disconnect();
}

export function Modal({
  title,
  titleContent,
  children,
  onClose,
  busy = false,
  wide,
  footer,
  initialFocus,
  className = "",
}: LayerProps) {
  const body = useRef<HTMLDivElement>(null);
  const submission = useLayerSubmission(busy);
  const [opener] = useState(layerOpener);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop forceRender className="scrim" />
        <Dialog.Viewport className="modal-viewport">
          <Dialog.Popup
            {...submission}
            ref={observeLayer}
            finalFocus={opener}
            className={`modal ${wide ? "modal--wide" : ""} ${className}`}
            initialFocus={(type) =>
              firstTarget(body.current, type, initialFocus)
            }
          >
            <header className="layer-heading">
              <Dialog.Title className={titleContent ? "sr-only" : undefined}>
                {title}
              </Dialog.Title>
              {titleContent}
              <Dialog.Close render={<CloseButton busy={busy} />} />
            </header>
            <div className="layer-body stack" ref={body}>
              {children}
            </div>
            {footer && <footer className="layer-footer">{footer}</footer>}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * A confirm step with Cancel. Danger confirms focus Cancel first, so the
 * safe action is the default.
 */
export function ConfirmDialog({
  title,
  children,
  confirm,
  cancel = "Cancel",
  tone = "primary",
  onConfirm,
  onClose,
  busy = false,
  disabled = false,
  error,
}: {
  title: string;
  children?: ReactNode;
  confirm: string;
  cancel?: string;
  tone?: "primary" | "danger";
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  /** The action cannot run yet; it keeps its label. */
  disabled?: boolean;
  error?: Error | null;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      title={title}
      onClose={onClose}
      busy={busy}
      className="modal--confirm"
      initialFocus={
        tone === "danger" || disabled ? cancelButton : confirmButton
      }
      footer={
        <>
          <Button ref={cancelButton} onClick={onClose} disabled={busy}>
            {cancel}
          </Button>
          <Button
            ref={confirmButton}
            variant={tone}
            onClick={onConfirm}
            disabled={busy || disabled}
          >
            {confirm}
          </Button>
        </>
      }
    >
      {children}
      {error && <Notice tone="error">{error.message}</Notice>}
    </Modal>
  );
}

export function Sheet({
  title,
  children,
  onClose,
  busy = false,
  titleContent,
  footer,
  initialFocus,
  className = "",
}: LayerProps) {
  const body = useRef<HTMLDivElement>(null);
  const submission = useLayerSubmission(busy);
  const [opener] = useState(layerOpener);
  return (
    <Drawer.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Backdrop forceRender className="scrim" />
        <Drawer.Viewport className="sheet-viewport">
          <Drawer.Popup
            {...submission}
            ref={observeLayer}
            finalFocus={opener}
            className={`sheet ${className}`}
            initialFocus={(type) =>
              firstTarget(body.current, type, initialFocus)
            }
          >
            <header className="layer-heading">
              <Drawer.Title className={titleContent ? "sr-only" : undefined}>
                {title}
              </Drawer.Title>
              {titleContent}
              <Drawer.Close render={<CloseButton busy={busy} />} />
            </header>
            <Drawer.Content className="layer-body stack" ref={body}>
              {children}
            </Drawer.Content>
            {footer && <footer className="layer-footer">{footer}</footer>}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
