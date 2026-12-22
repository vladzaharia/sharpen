import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { onResize } from "./climb.js";

/** How far each letter of the poster face runs, in hundredths of its size:
 * Archivo at weight 900 and width 62. Letters only ever stand closer together
 * than this, so a line that is added up from it never runs over. */
const RUNS: Record<number, string> = {
  11: " ",
  18: "′",
  20: "`|'’",
  22: ",.:;·",
  23: "ijl",
  25: "-",
  27: "!I",
  28: "/\\",
  29: "f",
  30: "rt",
  31: "–",
  38: '_z″“”"*',
  39: "()[]{}",
  40: "$Fs",
  41: "vy",
  42: "cg?",
  43: "eo",
  44: "0123456789bdhnpqua",
  45: "xJ",
  46: "Ek",
  47: "LSTZ",
  49: "PY",
  50: "BXV#U",
  52: "CDHKNRQG",
  53: "A+<=>^~×",
  56: "OQ&",
  62: "—",
  65: "wm",
  69: "@",
  71: "M",
  73: "W",
  75: "%",
};
const runs = new Map(
  Object.entries(RUNS).flatMap(([run, letters]) =>
    [...letters].map((letter) => [letter, Number(run) / 100] as const),
  ),
);
/** The tracking and the wider space of the style, as shares of the size. */
const TRACKING = -0.014;
const SPACE = 0.055;

/** How far a line runs for each pixel of its size. */
export function runOf(line: string): number {
  return [...line.normalize("NFD").replace(/\p{M}/gu, "")].reduce(
    (sum, letter) =>
      sum +
      (runs.get(letter) ?? 0.6) +
      TRACKING +
      (/\s/.test(letter) ? SPACE : 0),
    0,
  );
}
const widest = (words: string[]) => Math.max(0.2, ...words.map(runOf));
const hasTail = (line: string) => /[gjpqyQ,;]/.test(line);

/** So long that it takes a second line on a phone. */
const WRAPS = 8;

/** Everything the style needs to know of the words. */
export function posterShape(lines: string[]) {
  const run = widest(lines);
  return {
    lines: lines.length,
    run,
    word: widest(lines.flatMap((line) => line.split(/\s+/))),
    /** The height of a line: a tail needs room above the next one. */
    line:
      run > WRAPS || lines.slice(0, -1).some(hasTail)
        ? 0.9
        : lines.length > 1
          ? 0.84
          : 0.8,
    tail: hasTail(lines.at(-1) ?? "") ? 0.17 : 0,
  };
}

const FACE = "900 1em Archivo";
/** What the words run in the face that is on the screen, or null when they
 * have no place there. */
function measure(text: HTMLElement): number | null {
  const size = Number.parseFloat(getComputedStyle(text).fontSize);
  text.dataset.measure = "";
  const width = Math.max(
    ...[...text.querySelectorAll<HTMLElement>(".ui-poster__line")].map(
      (line) => line.offsetWidth,
    ),
  );
  delete text.dataset.measure;
  return width > 0 && size > 0 ? (width + 0.5) / size : null;
}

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
 * quarter at most and only when that brings the last line into sight. */
export function givePosters(item: Element, over: number) {
  for (const text of item.querySelectorAll<HTMLElement>(".ui-poster__text")) {
    text.style.removeProperty("--give");
    if (!over) continue;
    const { fontSize, lineHeight } = getComputedStyle(text);
    const size = Number.parseFloat(fontSize);
    const tall =
      Number.parseFloat(lineHeight) *
      text.querySelectorAll(".ui-poster__line").length;
    const less = (over / tall) * size;
    if (less <= size * 0.4)
      text.style.setProperty("--give", `${Math.min(less, size * 0.25)}px`);
    return;
  }
}

export type PosterProps = {
  /** One or two short lines. Each keeps to its own line. */
  lines: string[];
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
 * the words and the width by style alone, so nothing is measured on resize. */
export function Poster({
  lines,
  as: Text = "p",
  lede,
  aside,
  cap,
  width = 1,
}: PosterProps) {
  const root = useRef<HTMLDivElement>(null);
  const words = lines.join("\n");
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
    refit();
    const { fonts } = document;
    const waits = fonts && !fonts.check(FACE);
    if (waits) fonts.addEventListener("loadingdone", refit);
    const release = corner ? onResize(box, () => drop(box)) : undefined;
    return () => {
      if (waits) fonts.removeEventListener("loadingdone", refit);
      release?.();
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
              {line}{" "}
            </span>
          ))}
        </Text>
        {aside && <div className="ui-poster__aside">{aside}</div>}
      </div>
    </div>
  );
}
