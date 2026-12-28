import { Compass } from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { TOUR_COPY } from "../../src/copy";
import type { TourDescriptor } from "../../src/core/tours";
import { Button } from "../ui";
import { DIALOG, interrupted, returnFocus, shown } from "./anchors";
import { follow } from "./follow";
import { clearOf, footing, pageEnv } from "./page-env";

type Stand = {
  /** From the window's lower edge. */
  floor: number;
  /** Where the menu or the page begins. */
  left: number;
  /** The menu's width, where it stands at its foot. */
  width?: number;
  /** It stands free on a wide page. Else it goes from side to side. */
  corner: boolean;
  low: boolean;
};

const MENU = '.shell-everything[aria-label="Places"]';
/** What it takes of a wide page, as its styles have it. */
const CORNER = 400;
/** A menu narrower than this has no place for it at its foot. */
const MENU_MIN = 200;
/** The height the page and the menu leave free for it. */
const ROOM = "--offer-room";

/** The page's own buttons that the slope would cut and a level strip would not. */
function cut(floor: number, height: number, rise: number) {
  const level = floor - height + rise;
  return [
    ...document.querySelectorAll<HTMLElement>("main :is(button, a[href])"),
  ].some((node) => {
    const rect = node.getBoundingClientRect();
    if (!rect.width || rect.width > innerWidth * 0.75) return false;
    const edge = level - rise * (rect.right / innerWidth);
    return rect.bottom > edge + 1 && rect.bottom <= level + 8;
  });
}

/** It slides out by itself, so that the page never waits for it. */
function leave(strip: HTMLElement | null) {
  const layer = strip?.parentElement;
  if (!strip || !layer || strip.style.visibility === "hidden") return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ghost = document.createElement("div");
  ghost.dataset.volume = layer.dataset.volume;
  ghost.inert = true;
  ghost.ariaHidden = "true";
  const copy = strip.cloneNode(true) as HTMLElement;
  for (const name of ["role", "aria-labelledby", "data-anchor", "data-in"])
    copy.removeAttribute(name);
  copy.classList.remove("coach", "coach--offer");
  copy.dataset.out = "";
  ghost.appendChild(copy);
  layer.parentElement?.appendChild(ghost);
  const gone = () => ghost.remove();
  copy.addEventListener("animationend", gone);
  copy.addEventListener("animationcancel", gone);
}

export default function Offer({
  tour,
  at,
  resume,
  start,
  hide,
}: {
  tour: TourDescriptor;
  at: number;
  resume: boolean;
  start: () => void;
  hide: (dismiss: boolean) => void;
}) {
  const title = useId();
  const layer = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const [place, setPlace] = useState<Stand | null>(null);
  const step = tour.steps[at];
  // Above the dialog's own content, as a running tour's card is.
  const attach = useCallback((node: HTMLDivElement | null) => {
    layer.current = node;
    if (node?.popover && node.isConnected) node.showPopover?.();
  }, []);
  const dismiss = (remember: boolean) => {
    leave(card.current);
    hide(remember);
    if (
      remember &&
      (card.current?.contains(document.activeElement) ||
        document.activeElement === document.body)
    )
      returnFocus(before.current);
  };
  const latest = useRef(dismiss);
  latest.current = dismiss;

  useLayoutEffect(() => {
    const panel = card.current;
    if (!step || !panel) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body)
      before.current = active;
    let level: { key: string; low: boolean } | undefined;
    const measure = () => {
      const anchor = shown(step);
      if (!anchor || interrupted(anchor)) return latest.current(false);
      const menu = document.querySelector(MENU)?.getBoundingClientRect();
      const corner = innerWidth >= 768 && !!menu?.right;
      const dialog = anchor.closest(DIALOG);
      let left = corner
        ? menu.right
        : clearOf({
            left: 0,
            top: 0,
            width: innerWidth,
            height: innerHeight,
          }).left;
      let floor = innerHeight;
      let width: number | undefined;
      let low = false;
      const root = document.documentElement;
      // On a phone the page ends above it, and at a menu's foot the menu does: no row lies under it.
      if (!dialog) root.style.setProperty(ROOM, `${panel.offsetHeight + 8}px`);
      else root.style.removeProperty(ROOM);
      if (corner && menu && menu.width >= MENU_MIN) {
        left = menu.left + 8;
        width = menu.width - 16;
      } else if (corner) {
        // A dialog over the page keeps its own buttons: there it stands beside it.
        if (dialog && dialog.getBoundingClientRect().left < left + CORNER)
          left = 0;
        else floor = footing(panel, null, left);
      } else {
        const height = panel.offsetHeight;
        const above = dialog?.getBoundingClientRect().top ?? 0;
        // On the upper edge of a sheet, where there is room: its own buttons stay free.
        floor =
          above >= height + 8 && above < innerHeight
            ? above
            : footing(panel, dialog);
        if (floor - height < 96 && floor !== above)
          return latest.current(false);
        // Settled once for a size, so that it keeps its form while the page scrolls.
        const key = `${innerWidth} ${innerHeight} ${Math.round(floor)}`;
        if (level?.key !== key) {
          const rise =
            panel.offsetWidth *
            (Number.parseFloat(
              getComputedStyle(panel).getPropertyValue("--tan"),
            ) || 0);
          level = {
            key,
            low:
              innerHeight < 480 ||
              (!dialog &&
                cut(
                  floor,
                  height + (panel.hasAttribute("data-low") ? rise : 0),
                  rise,
                )),
          };
        }
        low = level.low;
      }
      const next: Stand = {
        floor: innerHeight - floor,
        left,
        width,
        corner,
        low,
      };
      setPlace((old) =>
        JSON.stringify(old) === JSON.stringify(next) ? old : next,
      );
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        interrupted(step && shown(step))
      )
        return;
      event.preventDefault();
      latest.current(true);
    };
    // The strip leaves only after a tap has landed: a page that changes under a finger
    // takes that first tap for a hover on a phone, and no click follows.
    let pressed = false;
    const isOutside = (event: Event) =>
      event.target instanceof Node && !panel.contains(event.target);
    const press = (event: Event) => {
      pressed = isOutside(event);
    };
    const tapped = (event: Event) => {
      if (isOutside(event)) setTimeout(() => latest.current(false));
    };
    const scrolled = () => {
      if (pressed) latest.current(false);
      pressed = false;
    };
    const released = () => setTimeout(() => (pressed = false));
    const focused = (event: Event) => {
      if (!pressed && isOutside(event)) latest.current(false);
    };
    const watch = follow(measure, pageEnv());
    watch.observe(panel);
    const anchor = shown(step);
    if (anchor) watch.observe(anchor);
    measure();
    document.addEventListener("keydown", dismissOnEscape);
    const heard = [
      ["pointerdown", press],
      ["pointerup", released],
      ["pointercancel", scrolled],
      ["click", tapped],
      ["focusin", focused],
    ] as const;
    for (const [type, listener] of heard)
      document.addEventListener(type, listener, true);
    return () => {
      watch.stop();
      document.documentElement.style.removeProperty(ROOM);
      document.removeEventListener("keydown", dismissOnEscape);
      for (const [type, listener] of heard)
        document.removeEventListener(type, listener, true);
    };
  }, [step]);
  // Inside the dialog that holds its anchor, so that it can be seen and pressed there.
  const dialog = step && shown(step)?.closest(DIALOG);
  const { volume } = document.documentElement.dataset;
  // A strip stands on the edge; a corner and a level panel stand free of it.
  const stands = !!place?.corner || volume === "calm";
  return createPortal(
    <div
      className="tour-layer"
      data-volume={volume}
      data-in-dialog={dialog ? true : undefined}
      popover={dialog ? "manual" : undefined}
      ref={attach}
    >
      <section
        className="coach coach--offer tour-offer"
        data-paint="snow"
        role="dialog"
        // Safari gives a pressed button no focus: it would go to the dialog behind, and end the offer.
        tabIndex={-1}
        aria-modal="false"
        aria-labelledby={title}
        data-anchor={step?.anchor}
        data-in={place ? "" : undefined}
        data-wide={place?.corner ? undefined : ""}
        data-low={place?.low ? "" : undefined}
        ref={card}
        style={
          (place
            ? {
                "--floor": `calc(${place.floor}px + ${stands ? "8px" : "0px"})`,
                "--left": `${place.left}px`,
                "--width": place.width && `${place.width}px`,
              }
            : { visibility: "hidden" }) as CSSProperties
        }
      >
        <div className="tour-offer__in">
          <Compass
            className="tour-offer__sign"
            size={24}
            strokeWidth={2.4}
            aria-hidden
          />
          <h2 className="tour-offer__name" id={title}>
            {tour.label}
          </h2>
          <div className="tour-offer__acts">
            <Button
              className="tour-offer__act"
              variant="quiet"
              onClick={() => dismiss(true)}
            >
              {TOUR_COPY.later}
            </Button>
            <Button
              className="tour-offer__act tour-offer__act--go"
              variant="primary"
              onClick={() => {
                leave(card.current);
                start();
              }}
            >
              {resume ? TOUR_COPY.resume : TOUR_COPY.start}
            </Button>
          </div>
        </div>
      </section>
    </div>,
    dialog || document.body,
  );
}
