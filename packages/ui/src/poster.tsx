import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { onResize } from "./climb.js";
import { posterShape } from "./poster-shape.js";

const FACE = "900 1em Archivo";
/** What the words run in the face that is on the screen, or null when they
 * have no place there. */
function measure(text: HTMLElement): number | null {
  text.dataset.measure = "";
  // Read while measuring: a theme's room for its drawing sets the words
  // smaller, and only off the measure.
  const size = Number.parseFloat(getComputedStyle(text).fontSize);
  const width = Math.max(
    ...[...text.querySelectorAll<HTMLElement>(".ui-poster__line")].map(
      (line) => line.offsetWidth,
    ),
  );
  delete text.dataset.measure;
  return width > 0 && size > 0 ? (width + 0.5) / size : null;
}

/** Whether a poster of this block has given way. */
export const posterGave = (item: Element) =>
  !!item.querySelector('.ui-poster__text[style*="--give"]');

/** What stands in the corner moves under the poster when they would touch. */
function drop(box: HTMLElement) {
  delete box.dataset.drop;
  const side = box.querySelector<HTMLElement>(".ui-poster__aside");
  if (!side) return;
  const foot = side.offsetTop + side.offsetHeight;
  const touches = [
    ...box.querySelectorAll<HTMLElement>(".ui-poster__line"),
  ].some(
    (line) =>
      line.offsetLeft + line.offsetWidth > side.offsetLeft - 8 &&
      line.offsetTop + line.offsetHeight * 0.15 < foot,
  );
  if (touches) box.dataset.drop = "";
}

/** For a stack that is `over` pixels too tall: its poster gives way, by a
 * quarter at most and only when that brings the last line into sight. One that
 * has given way (`gave`) stays so when there is less room still: words never
 * grow because something came above them. */
export function givePosters(item: Element, over: number, gave = false) {
  for (const text of item.querySelectorAll<HTMLElement>(".ui-poster__text")) {
    text.style.removeProperty("--give");
    if (!over) continue;
    const { fontSize, lineHeight } = getComputedStyle(text);
    const size = Number.parseFloat(fontSize);
    const tall =
      Number.parseFloat(lineHeight) *
      text.querySelectorAll(".ui-poster__line").length;
    const less = (over / tall) * size;
    if (gave || less <= size * 0.4)
      text.style.setProperty("--give", `${Math.min(less, size * 0.25)}px`);
    return;
  }
}

export type PosterProps = {
  /** One or two short lines. Each keeps to its own line. */
  lines: string[];
  /** The half of the day of an hour, small at its foot. The poster is as tall as without it. */
  unit?: string;
  as?: "h1" | "h2" | "h3" | "p";
  /** A word above that says what the poster is. */
  lede?: ReactNode;
  /** Something small in the poster's own empty corner. It moves under the
   * poster when it would touch it. */
  aside?: ReactNode;
  /** At most this share of the screen's height. */
  cap?: number;
  /** This share of the block's width. */
  width?: number;
};

/** The one thing to know, as large as its place allows. The size follows from
 * the words and the width by style alone: once measured, a resize measures
 * nothing. */
export function Poster({
  lines,
  unit,
  as: Text = "p",
  lede,
  aside,
  cap,
  width = 1,
}: PosterProps) {
  const root = useRef<HTMLDivElement>(null);
  const words = [...lines, unit].join("\n");
  const shape = posterShape(lines);

  const corner = Boolean(aside);

  useLayoutEffect(() => {
    const box = root.current;
    const text = box?.querySelector<HTMLElement>(".ui-poster__text");
    if (!box || !text || !words) return;
    const refit = () => {
      const run = measure(text);
      if (run) text.style.setProperty("--run", String(run));
      if (corner) drop(box);
    };
    // A poster drawn where it is not shown has nothing to measure until the
    // place has a size.
    const release = onResize(box, () => {
      if (!text.style.getPropertyValue("--run")) refit();
      else if (corner) drop(box);
    });
    // The face may arrive after the first measure. WebKit does not always say
    // so with `loadingdone`, so wait for the fonts themselves too.
    const { fonts } = document;
    let here = true;
    const again = () => {
      if (here) refit();
    };
    fonts?.addEventListener("loadingdone", again);
    if (fonts && !fonts.check(FACE)) void fonts.load(FACE).then(again, again);
    void fonts?.ready.then(again);
    return () => {
      here = false;
      fonts?.removeEventListener("loadingdone", again);
      release();
    };
  }, [words, corner]);

  return (
    <div
      className="ui-poster"
      ref={root}
      data-lines={Math.min(lines.length, 2)}
      data-capped={cap === undefined ? undefined : ""}
      style={
        {
          "--lines": shape.lines,
          "--sum": shape.run,
          "--word": shape.word,
          "--line": shape.line,
          "--tail": shape.tail,
          "--share": width,
          "--cap": cap,
        } as CSSProperties
      }
    >
      {lede && <div className="ui-poster__lede">{lede}</div>}
      <div className="ui-poster__field">
        <Text className="ui-poster__text">
          {lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line has no other name
            <span className="ui-poster__line" key={index}>
              {line}
              {unit && index === lines.length - 1 && (
                <small className="ui-poster__unit"> {unit}</small>
              )}{" "}
            </span>
          ))}
        </Text>
        {aside && <div className="ui-poster__aside">{aside}</div>}
      </div>
    </div>
  );
}
