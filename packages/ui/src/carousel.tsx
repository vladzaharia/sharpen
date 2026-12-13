import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { Button, IconButton } from "./buttons.js";
import { Image } from "./media-image.js";

export type MediaSlide = {
  label: string;
  content: ReactNode;
  thumbnail?: string;
};

/** A manual, one-based deck. A swipe is an alternative to the named actions.
 * Never take a gesture from a child control or turn a vertical scroll into a page change. */
export function Carousel({
  label,
  slides,
  current,
  onChange,
}: {
  label: string;
  slides: readonly MediaSlide[];
  current: number;
  onChange: (current: number) => void;
}) {
  const pane = useId();
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const slide = slides[current - 1];
  if (!slide) return null;
  const previous = current > 1;
  const following = current < slides.length;
  function choose(index: number) {
    if (index !== current && slides[index - 1]) onChange(index);
  }
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    if (
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      event.defaultPrevented
    )
      return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const { key } = event;
    if (!["Home", "End", "ArrowLeft", "ArrowRight"].includes(key)) return;
    event.preventDefault();
    const next =
      key === "Home"
        ? 1
        : key === "End"
          ? slides.length
          : current + ((key === "ArrowRight") !== rtl ? 1 : -1);
    choose(next);
    if (event.currentTarget.closest(".ui-thumbnails"))
      event.currentTarget.parentElement
        ?.querySelectorAll("button")
        [next - 1]?.focus();
  }
  const position = `${current} of ${slides.length}`;

  return (
    <section
      className="ui-carousel"
      aria-label={label}
      aria-roledescription="carousel"
    >
      <fieldset
        id={pane}
        className="ui-slide"
        aria-roledescription="slide"
        aria-label={`${slide.label}, ${position}`}
        onPointerDown={(event) => {
          const control =
            event.target instanceof Element
              ? event.target.closest(
                  "a,button,input,select,textarea,video,audio,[tabindex],[contenteditable]",
                )
              : null;
          if (
            !event.isPrimary ||
            event.currentTarget.matches(":disabled") ||
            event.button !== 0 ||
            event.pointerType === "mouse" ||
            (control && event.currentTarget.contains(control))
          ) {
            swipe.current = null;
            return;
          }
          swipe.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onPointerUp={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start || event.pointerId !== start.id) return;
          const dx = event.clientX - start.x;
          if (
            Math.abs(dx) < Math.max(32, Math.abs(event.clientY - start.y) * 1.4)
          )
            return;
          const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
          choose(current + (dx < 0 !== rtl ? 1 : -1));
        }}
      >
        {slide.content}
      </fieldset>
      <div className="ui-slide-nav">
        <IconButton
          aria-controls={pane}
          label="Previous slide"
          aria-disabled={!previous}
          onClick={() => choose(current - 1)}
          onKeyDown={move}
        >
          <ChevronLeft aria-hidden size={21} />
        </IconButton>
        <span role="status">
          <span>{slide.label}</span> <span>{position}</span>
        </span>
        <IconButton
          aria-controls={pane}
          label="Next slide"
          aria-disabled={!following}
          onClick={() => choose(current + 1)}
          onKeyDown={move}
        >
          <ChevronRight aria-hidden size={21} />
        </IconButton>
      </div>
      {slides.every((item) => item.thumbnail) && (
        <fieldset className="ui-thumbnails" aria-label="Choose slide">
          {slides.map(({ label, thumbnail }, index) => (
            <Button
              key={label}
              aria-label={`Show ${label}`}
              aria-controls={pane}
              aria-disabled={current === index + 1}
              aria-current={current === index + 1 || undefined}
              onClick={() => choose(index + 1)}
              onKeyDown={move}
            >
              <Image src={thumbnail} width={16} height={9} alt="" />
            </Button>
          ))}
        </fieldset>
      )}
    </section>
  );
}
