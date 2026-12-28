import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  type RefObject,
  Suspense,
  type SyntheticEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button, IconButton } from "./buttons.js";
import { drag } from "./drag.js";
import {
  holdTab,
  layerOpener,
  nameFocusGuards,
  quietly,
} from "./focus-guards.js";
import { focusInvalidControl, revealFieldError } from "./form-focus.js";
import { HeldScope } from "./held.js";
import {
  addLayer,
  keepFocus,
  layersChanged,
  leave,
  returnsTo,
  topLayer,
} from "./layer-stack.js";
import { flip, move, volumeOf } from "./motion.js";
import { type Paint, paintProps } from "./paint.js";
import { useOpenLayer } from "./provider.js";
import { Refusal } from "./states.js";
import { durations, media } from "./tokens.js";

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

/** The body scrolls under its head. Where too little of it would be left, the
 * whole panel does. */
const scrollerOf = (layer: Element) =>
  (!layer.hasAttribute("data-unpinned") &&
    layer.querySelector<HTMLElement>(":scope > .layer-body")) ||
  (layer as HTMLElement);
const scrolling = (layer: Element) =>
  [layer, layer.querySelector(":scope > .layer-body")].some(
    (node) => node && node.scrollHeight > node.clientHeight + 1,
  );

/** Resolve once, after portal placement. A footer can be sticky and still
 * scroll its dialog past the title when the browser focuses it. */
function firstTarget(
  body: HTMLElement | null,
  type: string,
  requested?: RefObject<HTMLElement | null>,
): HTMLElement | true {
  const layer = body?.parentElement;
  if (!body || !layer) return true;
  // Opened on a named part: focus goes there, so no field pulls the scroll back.
  const landing = layer.querySelector<HTMLElement>("[data-landing]");
  if (landing) return landing;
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
  // What stands above it is still to come, and would push it away.
  const pending = body.querySelector('[aria-busy="true"]');
  const early =
    pending &&
    target &&
    target !== requested?.current &&
    !pending.contains(target) &&
    pending.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING;
  const touch =
    type === "touch" ||
    (!type &&
      window.matchMedia("(pointer: coarse)").matches &&
      !document.activeElement?.matches(":focus-visible"));
  const keyboard =
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !target.matches(CHOICE));
  const scrolls = scrolling(layer);
  const footer = layer.querySelector<HTMLElement>(".layer-footer");
  const bottom = Math.min(
    layer.getBoundingClientRect().bottom,
    footer?.getBoundingClientRect().top ?? Infinity,
  );
  const below = target && target.getBoundingClientRect().bottom > bottom - 8;
  if (
    title &&
    (early ||
      (touch && keyboard && !requested) ||
      (scrolls && (!target || footer?.contains(target) || below)))
  ) {
    if (title.getBoundingClientRect().height > layer.clientHeight - 16)
      return layer;
    title.tabIndex = -1;
    return title;
  }
  // Only something to read: the title, not the way out.
  if (!target && title) {
    title.tabIndex = -1;
    return title;
  }
  return target ?? true;
}

export type LayerProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** The address holds it, so Back needs no entry from it. */
  addressed?: boolean;
  busy?: boolean;
  wide?: boolean;
  titleContent?: ReactNode;
  footer?: ReactNode;
  /** Told when the layer stands, and when it goes. A layer that is not its
   * child may come over it from then on: one that is in the page any sooner is
   * hidden from a screen reader by this one. */
  onStand?: (stands: boolean) => void;
  initialFocus?: RefObject<HTMLElement | null>;
  /** The head is a strip of this paint, with a sign before the title and one
   * short fact after it. */
  paint?: Paint;
  sign?: ReactNode;
  /** A control before the title, in the place of the sign: the way back. */
  lead?: ReactNode;
  fact?: ReactNode;
  /** A picture, a map or a drawing above the rest. It runs up to the head and
   * is cut by its slope, so nothing important stands in its upper left corner. */
  fill?: ReactNode;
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

/** Scroll only the active layer, by as little as shows the message. */
function revealLayerFailure(layer: HTMLElement, alert: HTMLElement) {
  const scroller = scrollerOf(layer);
  const bounds = scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  const top = bounds.top + (Number.parseFloat(style.scrollPaddingTop) || 0);
  const bottom =
    bounds.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0);
  const box = alert.getBoundingClientRect();
  if (
    !alert.closest(".layer-footer") &&
    (box.top < top || box.height > bottom - top)
  )
    scroller.scrollTop += box.top - top;
  // The foot is always in sight: what stands there moves no field.
  else if (box.bottom > bottom && !alert.closest(".layer-footer"))
    scroller.scrollTop += box.bottom - bottom;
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
        ".notice--error, .refusal, .failure, .field-error",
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

/** Wrapped headings, actions and a phone keyboard compete for the same space.
 * Scroll the whole panel only when too little body would remain. */
function measureLayer(popup: HTMLElement) {
  const measure = () => {
    const height = (selector: string) =>
      Math.ceil(
        popup.querySelector(selector)?.getBoundingClientRect().height ?? 0,
      );
    const head = height(".layer-heading");
    const foot = height(".layer-footer");
    const scrolls = scrolling(popup);
    popup.style.setProperty("--layer-head", `${head}px`);
    popup.style.setProperty("--layer-foot", `${foot}px`);
    popup.toggleAttribute("data-scrollable", scrolls);
    popup.toggleAttribute(
      "data-unpinned",
      scrolls && popup.clientHeight - head - foot < 90,
    );
    const active = document.activeElement;
    if (active && popup.contains(active)) revealFieldError(active);
    // A keyboard or a turn can leave the draft being written out of sight.
    if (active instanceof HTMLTextAreaElement && popup.contains(active))
      active.scrollIntoView({ block: "nearest", behavior: "instant" });
    layersChanged();
  };
  // At once: a frame later, what is being written would be out of sight for that frame.
  const observer = new ResizeObserver(measure);
  for (const node of [popup, ...popup.children])
    observer.observe(node, { box: "border-box" });
  measure();
  return () => observer.disconnect();
}

type Kind = "sheet" | "modal" | "confirm";
/** How a layer stands at this width: on the lower edge, as a pane on the right
 * or in the middle. The same elements in every form, so turning a tablet
 * keeps what was typed. */
function formOf(kind: Kind): "foot" | "pane" | "middle" {
  if (kind === "confirm") return "middle";
  const wide = matchMedia(kind === "sheet" ? media.three : media.side).matches;
  return wide ? (kind === "sheet" ? "pane" : "middle") : "foot";
}
const OUT = {
  foot: { translate: "0 105%" },
  pane: { translate: "105% 0" },
  middle: { translate: "0 36px", scale: 0.96 },
} as const;

/** So long a second tap is still meant for what the first one closed. */
const SECOND_TAP = 350;

/** Pixels before a pull can close, and how fast a flick has to be. */
const PULL = { least: 12, flick: 0.5 };

/** A finger on the content moves the sheet only when nothing under it wants
 * the way down for itself. */
function pullsContent(popup: Element, target: EventTarget | null) {
  for (
    let node = target instanceof Element ? target : null;
    node && node !== popup;
    node = node.parentElement
  ) {
    if (/none|pan-x|pan-y/.test(getComputedStyle(node).touchAction))
      return false;
    if (node.scrollTop > 0 && node.scrollHeight > node.clientHeight + 1)
      return false;
  }
  return popup.scrollTop <= 0;
}

/** Lets the panel follow a finger from its head, and from its content once that
 * stands at the top. `close` answers whether the layer goes. */
function letGo(
  popup: HTMLElement,
  scrim: HTMLElement | null,
  kind: Kind,
  busy: () => boolean,
  close: () => boolean,
) {
  let at = 0;
  let waits: ReturnType<typeof setTimeout> | undefined;
  const veil = () =>
    Math.max(0, 1 - Math.max(0, at) / (popup.offsetHeight || 1));
  const settle = () => {
    const from = { opacity: veil() };
    at = 0;
    flip([popup], () => {
      popup.style.translate = "";
    });
    if (!scrim) return;
    scrim.style.opacity = "";
    if (volumeOf(scrim) !== "calm") move(scrim, { opacity: 1 }, { from });
  };
  const stop = drag(popup, {
    axis: "y",
    start({ target, pointerType }, delta) {
      if (formOf(kind) !== "foot") return false;
      if (target instanceof Element && target.closest(".layer-heading"))
        return true;
      return (
        pointerType !== "mouse" && delta > 0 && pullsContent(popup, target)
      );
    },
    move(delta) {
      clearTimeout(waits);
      // Up there is nothing to pull, and a busy layer only gives a little.
      at = delta < 0 || busy() ? delta / 6 : delta;
      popup.style.translate = `0 ${at}px`;
      if (scrim) scrim.style.opacity = `${veil()}`;
    },
    end(delta, velocity) {
      const goes =
        !busy() &&
        delta > PULL.least &&
        (velocity > PULL.flick || delta > popup.offsetHeight / 3);
      if (!goes || !close()) return settle();
      // It leaves from where the finger let go. A layer with an address of its
      // own goes a moment later, with its page.
      waits = setTimeout(() => popup.isConnected && settle(), 300);
    },
  });
  return () => {
    clearTimeout(waits);
    stop();
  };
}

/** Base UI hides what is outside a modal in an effect, once it has the popup.
 * This stands after the popup in the tree and speaks a commit later, so it
 * comes behind that effect. */
function Standing({ onStand }: { onStand: (stands: boolean) => void }) {
  const [seen, setSeen] = useState(false);
  useEffect(() => setSeen(true), []);
  useEffect(() => {
    if (!seen) return;
    onStand(true);
    return () => onStand(false);
  }, [seen, onStand]);
  return null;
}

type Opener = ReturnType<typeof layerOpener>;

/** Whether what a layer opens from stands already. For content that is drawn apart from the
 * sheet it is shown in: a layer in it that came first would lie beneath that sheet. */
export const LayerBase = createContext(true);

/** Where layers stand while a part of the page covers everything else from the browser's top
 * layer, as a full-screen player does. A layer beside that part would lie under it. */
export const LayerHome = createContext<HTMLElement | null>(null);

/** A refusal above the buttons takes new room, never the field above it. A layer
 * grows upwards only, so the pressed button stays where it was: one on the lower
 * edge does so by itself, one in the middle is moved. With no room left its body
 * gives up some, and scrolls by what the foot gained so that what was read last
 * stays in sight. A keyboard that opens takes no room from the foot, so it
 * scrolls nothing, and somebody who has since scrolled or typed is not moved. */
function growUpwards(footer: HTMLElement) {
  const layer = footer.parentElement as HTMLElement;
  const body = layer.querySelector<HTMLElement>(":scope > .layer-body");
  const alert = () => footer.querySelector('[role="alert"]');
  let height = layer.offsetHeight;
  let room = body?.clientHeight ?? 0;
  let foot = footer.offsetHeight;
  let said = "";
  let moved = false;
  let lost = 0;
  let scrolling = 0;
  let measuring = 0;
  // Scrolling waits for the next frame: inside the observer it would be a
  // change of layout in the pass that reports one.
  const follow = () => {
    scrolling = 0;
    if (!body || moved || !lost) return;
    body.scrollTop += lost;
    lost = 0;
    // What is left below is then only the body's own room: show its end.
    if (body.scrollHeight - body.clientHeight - body.scrollTop < 40)
      body.scrollTop = body.scrollHeight;
  };
  const sizes = new ResizeObserver(() => {
    const left = body?.clientHeight ?? 0;
    const tall = footer.offsetHeight;
    const gained = Math.min(tall - foot, room - left);
    if (alert() && gained > 0) {
      lost += gained;
      scrolling ||= requestAnimationFrame(follow);
    }
    room = left;
    foot = tall;
    if (!alert()) height = layer.offsetHeight;
  });
  const own = () => {
    moved = true;
  };
  const moves = ["wheel", "touchmove", "keydown", "input"] as const;
  for (const type of moves)
    layer.addEventListener(type, own, { passive: true });
  const comes = new MutationObserver(() => {
    // A spinner or a label that changes in the foot is no new refusal.
    const now = alert()?.querySelector("span")?.textContent ?? "";
    if (now === said) return;
    said = now;
    lost = 0;
    moved = false;
    layer.style.top = "";
    const viewport = layer.parentElement;
    if (!now || !viewport) return;
    // Where the whole panel scrolls, the refusal can start out below its edge. Two
    // frames: the layer is measured in the first.
    cancelAnimationFrame(measuring);
    measuring = requestAnimationFrame(() => {
      measuring = requestAnimationFrame(() => {
        if (!moved && layer.hasAttribute("data-unpinned"))
          footer.scrollIntoView({ block: "nearest", behavior: "instant" });
      });
    });
    // A question stands in the middle by itself, also where sheets stand at the edge.
    const { alignSelf } = getComputedStyle(layer);
    const stands =
      alignSelf === "auto" ? getComputedStyle(viewport).alignItems : alignSelf;
    if (stands !== "center") return;
    const half = (layer.offsetHeight - height) / 2;
    layer.style.top = `${-Math.min(half, layer.offsetTop)}px`;
  });
  // A refusal changes the foot's height and the body's room.
  sizes.observe(footer);
  if (body) sizes.observe(body);
  comes.observe(footer, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return () => {
    cancelAnimationFrame(scrolling);
    cancelAnimationFrame(measuring);
    for (const type of moves) layer.removeEventListener(type, own);
    sizes.disconnect();
    comes.disconnect();
    layer.style.top = "";
  };
}

/** What a layer still waits for, its styles above all, holds up that layer
 * alone. Without a boundary of its own the page and every layer under it would
 * go and come back. */
function Layer(props: LayerProps & { kind: Kind }) {
  const [opener] = useState(layerOpener);
  const based = useContext(LayerBase);
  return (
    <Suspense fallback={null}>
      {based && <Panel {...props} opener={opener} />}
    </Suspense>
  );
}

function Panel({
  opener,
  kind,
  title,
  titleContent,
  children,
  addressed,
  onClose,
  busy = false,
  wide,
  footer,
  fill,
  initialFocus,
  onStand,
  paint = "accent",
  sign,
  lead,
  fact,
  className = "",
}: LayerProps & { kind: Kind; opener: Opener }) {
  const home = useContext(LayerHome);
  const body = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement | null>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const submission = useLayerSubmission(busy);
  const latest = useRef<{ busy: boolean; onClose: () => unknown }>({
    busy,
    onClose,
  });
  useLayoutEffect(() => {
    latest.current = { busy, onClose };
  });
  /** Whoever opened it decides, and may ask first in a layer of its own. Then
   * this one stays, as it does while it is busy or when `onClose` returns
   * `false`. */
  const [close] = useState(() => () => {
    if (latest.current.busy) return false;
    if (flushSync(() => latest.current.onClose()) === false) return false;
    return !popup.current || topLayer() === popup.current;
  });
  useOpenLayer(!addressed, close);

  const [attach] = useState(() => (node: HTMLDivElement | null) => {
    if (!node) return;
    popup.current = node;
    nameFocusGuards(node, "Return to dialog");
    returnsTo(node, opener);
    const veil = scrim.current;
    const stops = [
      measureLayer(node),
      letGo(node, veil, kind, () => latest.current.busy, close),
      addLayer(node),
      holdTab(node),
    ];
    const form = formOf(kind);
    move(
      node,
      { translate: "0 0", ...(form === "middle" && { scale: 1 }) },
      { from: OUT[form], ms: durations.layerIn, spring: "settle" },
    );
    if (veil) move(veil, { opacity: 1 }, { from: { opacity: 0 }, ms: 200 });
    return () => {
      popup.current = null;
      for (const stop of stops) stop();
    };
  });
  // Asked for here and not as the popup goes: by then React has the portal out of the page, and
  // there is no place left to play the way out in. Nothing under it takes a touch until it is gone.
  useLayoutEffect(
    () => () => {
      const node = popup.current;
      const viewport = node?.parentElement;
      if (!node || !viewport) return;
      const veil = scrim.current;
      const now = formOf(kind);
      leave(
        veil ? [veil, viewport] : [viewport],
        () => [
          move(
            node,
            now === "middle" ? { ...OUT.middle, opacity: 0 } : OUT[now],
            { ms: durations.layerOut },
          ),
          ...(veil ? [move(veil, { opacity: 0 }, { ms: 160 })] : []),
        ],
        Object.assign(document.createElement("div"), {
          className: "layer-leaving",
        }),
        SECOND_TAP,
      );
    },
    [kind],
  );

  const confirm = kind === "confirm";
  const heading = (
    <Dialog.Title className={titleContent ? "sr-only" : undefined}>
      {title}
    </Dialog.Title>
  );
  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        // A question may not have taken focus yet, or is not this one's child:
        // the key still belongs to the top layer alone, which hears it next.
        if (details.reason === "escape-key" && topLayer() !== popup.current) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal container={home ?? undefined}>
        <Dialog.Backdrop forceRender className="scrim" ref={scrim} />
        <Dialog.Viewport
          className={kind === "sheet" ? "sheet-viewport" : "modal-viewport"}
        >
          <HeldScope>
            <Dialog.Popup
              {...submission}
              {...(confirm && paintProps(paint))}
              ref={attach}
              finalFocus={() => {
                // What took this one's place already has focus on the part it named.
                if (document.activeElement?.matches("[data-landing]"))
                  return false;
                const target = opener();
                // Later than this, or it would take focus before it is given.
                queueMicrotask(() => keepFocus(opener));
                return target ?? false;
              }}
              className={`${kind === "sheet" ? "sheet" : "modal"} ${confirm ? "modal--confirm" : ""} ${wide && kind === "modal" ? "modal--wide" : ""} ${className}`}
              initialFocus={(type) => {
                const target = firstTarget(body.current, type, initialFocus);
                return target === true ? target : quietly(target);
              }}
            >
              {confirm ? (
                <header className="layer-heading">{heading}</header>
              ) : (
                <header
                  className="layer-heading"
                  data-edge=""
                  {...paintProps(paint)}
                >
                  {lead}
                  {sign && !lead && (
                    <span className="layer-sign" aria-hidden>
                      {sign}
                    </span>
                  )}
                  {heading}
                  {titleContent}
                  {fact && (
                    <Dialog.Description
                      render={<span />}
                      className="layer-fact"
                    >
                      {fact}
                    </Dialog.Description>
                  )}
                  <Dialog.Close render={<CloseButton busy={busy} />} />
                </header>
              )}
              <div className="layer-body stack" ref={body}>
                {fill && <div className="layer-fill">{fill}</div>}
                {children}
              </div>
              {footer && (
                <footer ref={growUpwards} className="layer-footer">
                  {footer}
                </footer>
              )}
            </Dialog.Popup>
          </HeldScope>
        </Dialog.Viewport>
        {onStand && <Standing onStand={onStand} />}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** On a phone a sheet, wider a dialog in the middle. */
export function Modal(props: LayerProps) {
  return <Layer {...props} kind="modal" />;
}

/** On a phone and a tablet it stands on the lower edge, on a wide screen as a
 * pane on the right. */
export function Sheet(props: LayerProps) {
  return <Layer {...props} kind="sheet" />;
}

/** Asks before something others will feel or that cannot be undone. The title
 * is the question. Focus stands on the safe button, or where `initialFocus`
 * says when nothing can be lost. Without `cancel` one button closes it. */
export function ConfirmDialog({
  title,
  children,
  confirm,
  cancel = "Cancel",
  tone = "primary",
  paint = tone === "danger" ? "trouble" : "snow",
  onConfirm,
  onClose,
  busy = false,
  disabled = false,
  error,
  initialFocus,
}: {
  title: string;
  children?: ReactNode;
  /** Left out where there is nothing to do but to close. */
  confirm?: string;
  cancel?: string | null;
  tone?: "primary" | "danger";
  paint?: Paint;
  onConfirm?: () => void;
  onClose: () => void;
  busy?: boolean;
  /** The action cannot run yet; it keeps its label. */
  disabled?: boolean;
  /** What was thrown, or the page's own words for it. */
  error?: Error | string | null;
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  const safe = useRef<HTMLButtonElement>(null);
  return (
    <Layer
      kind="confirm"
      title={title}
      paint={paint}
      onClose={onClose}
      busy={busy}
      initialFocus={initialFocus ?? safe}
      footer={
        <>
          {typeof error === "string" ? (
            <Refusal>{error}</Refusal>
          ) : (
            error && <Refusal error={error} />
          )}
          {cancel !== null && (
            <Button ref={safe} onClick={onClose} disabled={busy}>
              {cancel}
            </Button>
          )}
          {/* While it saves it stays focusable, so it can be pressed again after a refusal. */}
          {confirm && (
            <Button
              ref={cancel === null ? safe : undefined}
              variant={cancel === null ? undefined : tone}
              onClick={() => {
                if (!busy) onConfirm?.();
              }}
              disabled={disabled}
              aria-disabled={busy || undefined}
            >
              {confirm}
            </Button>
          )}
        </>
      }
    >
      {children}
    </Layer>
  );
}
