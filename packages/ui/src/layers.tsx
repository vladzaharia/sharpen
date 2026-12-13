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
} from "react";
import { Button, IconButton } from "./buttons.js";
import { Notice } from "./feedback.js";

const FIELD =
  "input:not([type='hidden'], [type='checkbox'], [type='radio'], :disabled), select:not(:disabled), textarea:not(:disabled), [role='combobox']:not([data-disabled])";
const PRIMARY = ".button--primary:not(:disabled), .button--ink:not(:disabled)";

/** The first field, else the primary action; on touch, never a text field. */
function firstTarget(
  body: HTMLElement | null,
  type: string,
): HTMLElement | true {
  if (!body) return true;
  const layer = body.parentElement ?? body;
  const field = body.querySelector<HTMLElement>(FIELD);
  const typing =
    field instanceof HTMLTextAreaElement ||
    (field instanceof HTMLInputElement &&
      !["date", "time", "datetime-local", "number"].includes(field.type));
  if (field && !(type === "touch" && typing)) return field;
  return (
    layer.querySelector<HTMLElement>(PRIMARY) ??
    body.querySelector<HTMLElement>(
      "[role='radio']:not([data-disabled]), input[type='radio']:not(:disabled)",
    ) ??
    true
  );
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
      <X size={19} aria-hidden />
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
    // A confirm action has no form. Other buttons inside the body (pickers,
    // expandable details) must not arm the next background refresh.
    if (
      event.type === "click" &&
      !source.closest('.layer-footer button[type="button"]')
    )
      return;
    const errors = () =>
      layer.querySelectorAll<HTMLElement>(".notice--error, .failure");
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
        if (
          before.get(error) === error.textContent ||
          !error.getClientRects().length
        )
          continue;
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

// WebKit exposes the two adjacent guards as buttons so VoiceOver can
// return to the dialog. Base UI sets their roles in a layout effect and
// provides no label prop. Leave its focus handlers and hidden guards alone.
function nameFocusGuards(popup: HTMLDivElement | null) {
  if (!popup) return;
  queueMicrotask(() => {
    for (const guard of [
      popup.previousElementSibling,
      popup.nextElementSibling,
    ]) {
      if (
        guard?.matches(
          '[data-base-ui-focus-guard][role="button"]:not([aria-label], [aria-labelledby])',
        )
      )
        guard.setAttribute("aria-label", "Return to dialog");
    }
  });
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
            ref={nameFocusGuards}
            className={`modal ${wide ? "modal--wide" : ""} ${className}`}
            initialFocus={
              initialFocus ?? ((type) => firstTarget(body.current, type))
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
            ref={nameFocusGuards}
            className={`sheet ${className}`}
            initialFocus={
              initialFocus ?? ((type) => firstTarget(body.current, type))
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
