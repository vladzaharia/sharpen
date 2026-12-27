import { useLayoutEffect, useRef } from "react";
import { move, unseen } from "../../../packages/ui/src/motion";
import { cuts as DIGITS, PLACE } from "../../../packages/ui/src/numerals";

const GAP = 15;

/** From one line of the plate to the next. */
const LINE = 26;
/** The smallest letters of a plate. A name that is still too long ends in an ellipsis. */
const SMALLEST = 17;

/** A long double name takes two lines and breaks at its hyphen, or three where its first half
 * is long on its own. */
function linesOf(plate?: string) {
  const at = plate?.indexOf("-") ?? -1;
  if (!plate || plate.length <= 13 || at <= 0 || at === plate.length - 1)
    return [plate ?? ""];
  const first = plate.slice(0, at + 1);
  const space = first.lastIndexOf(" ");
  return [
    ...(first.length > 20 && space > 0
      ? [first.slice(0, space), first.slice(space + 1)]
      : [first]),
    plate.slice(at + 1),
  ];
}

/** The plate takes the room there is: its letters narrow first, down to 62, and only then shrink. */
function fitPlate(svg: SVGSVGElement) {
  const lines = [...svg.querySelectorAll("text")];
  if (!lines.length) return;
  const width = svg.viewBox.baseVal.width;
  const room = width - 34;
  let size = 27;
  const measure = () =>
    Math.max(...lines.map((line) => line.getComputedTextLength()));
  for (const line of lines) {
    line.textContent = line.dataset.words ?? "";
    line.style.fontSize = "27px";
  }
  for (const stretch of [112, 100, 88, 76, 62]) {
    for (const line of lines) line.style.fontStretch = `${stretch}%`;
    if (measure() <= room) break;
  }
  const long = measure();
  if (long > room) {
    size = Math.max(SMALLEST, Math.floor(((27 * room) / long) * 10) / 10);
    const shrink = () => {
      for (const line of lines) line.style.fontSize = `${size}px`;
    };
    shrink();
    // Some systems round every letter to a whole pixel, so the line can still be a little over.
    while (size > SMALLEST && measure() > room) {
      size = Math.max(SMALLEST, size - 0.5);
      shrink();
    }
    for (const line of lines) {
      let words = line.dataset.words ?? "";
      while (words.length > 1 && line.getComputedTextLength() > room) {
        words = words.slice(0, -1);
        line.textContent = `${words}…`;
      }
    }
  }
  const head = 6 - (lines.length - 1) * LINE;
  lines.forEach((line, index) => {
    line.setAttribute(
      "y",
      String(22 + size * 0.356 - (lines.length - 1 - index) * LINE),
    );
  });
  const half = (Math.min(long, room) + 32) / 2;
  const box = (inset: number) =>
    `M${width / 2 - half + inset} ${head + inset}H${width / 2 + half - inset}V${38 - inset}H${width / 2 - half + inset}Z`;
  svg.querySelector(".home-apps__patch")?.setAttribute("d", box(0));
  svg.querySelector(".home-apps__stitch")?.setAttribute("d", box(2.5));
}

/** The plate and each number settle where they stand, then the thread runs round. */
function sew(svg: SVGSVGElement) {
  if (unseen()) return;
  const plate = svg.querySelector(".home-apps__plate-in");
  if (plate)
    move(
      plate,
      { translate: "0 0", opacity: 1 },
      { from: { translate: "0 -6px", opacity: 0 }, ms: 320 },
    );
  svg
    .querySelectorAll(".home-apps__face, .home-apps__place")
    .forEach((face, index) => {
      move(
        face,
        { scale: 1, opacity: 1 },
        {
          from: { scale: 1.05, opacity: 0 },
          ms: 420,
          delay: 60 + index * 70,
        },
      );
    });
  svg.querySelectorAll(".home-apps__thread").forEach((thread, index) => {
    move(
      thread,
      { strokeDasharray: "100 0" },
      {
        from: { strokeDasharray: "0 100" },
        ms: 520,
        delay: 300 + index * 70,
      },
    );
  });
}

/** Name and number in twill. A guest finds two places cut out, which wait for a number; a name
 * without a number stands over the same two places. A loose number is only marked out until its player registers. */
export function Back({
  name,
  number,
  loose = false,
}: {
  name?: string;
  number?: string;
  loose?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const plate = name?.toUpperCase();
  const lines = linesOf(plate);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The lettering is measured again when its words or its number change.
  useLayoutEffect(() => {
    const drawing = svg.current;
    if (!drawing) return;
    let here = true;
    fitPlate(drawing);
    void document.fonts?.ready.then(() => here && fitPlate(drawing));
    return () => {
      here = false;
    };
  }, [plate, number]);
  useLayoutEffect(() => {
    if (svg.current) sew(svg.current);
  }, []);
  const digits = number ? [...number].map(Number) : [];
  const widths = number
    ? digits.map((digit) => (digit === 1 ? 80 : 90))
    : [90, 90];
  const wide =
    widths.reduce((sum, width) => sum + width, 0) + (widths.length - 1) * GAP;
  // A name has the room of a two-digit sweater, whatever its number.
  const width = Math.max(wide, plate ? 2 * 90 + GAP : 128) + 20;
  const top = plate ? (1 - lines.length) * LINE : 42;
  const bottom = 208;
  const at = widths.map(
    (_, index) =>
      (width - wide) / 2 +
      widths.slice(0, index).reduce((sum, before) => sum + before + GAP, 0),
  );
  const label = [name, number, number && loose && "to be confirmed"]
    .filter(Boolean)
    .join(", ");
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: named by aria-label, or hidden when it says nothing.
    <svg
      ref={svg}
      className="home-apps__back"
      viewBox={`0 ${top} ${width} ${bottom - top}`}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
    >
      {plate && (
        <g className="home-apps__plate-in">
          <path className="home-apps__patch" />
          <path className="home-apps__stitch" />
          {lines.map((line) => (
            <text
              key={line}
              x={width / 2}
              textAnchor="middle"
              data-words={line}
            >
              {line}
            </text>
          ))}
        </g>
      )}
      {number
        ? digits.map((digit, index) => (
            <g
              // biome-ignore lint/suspicious/noArrayIndexKey: A number may hold the same digit twice.
              key={index}
              transform={`translate(${at[index]} 52)`}
            >
              {loose ? (
                <path className="home-apps__place" d={DIGITS[digit]} />
              ) : (
                <g className="home-apps__face">
                  <path className="home-apps__rim" d={DIGITS[digit]} />
                  <path className="home-apps__number" d={DIGITS[digit]} />
                  <path
                    className="home-apps__thread"
                    d={DIGITS[digit]}
                    pathLength="100"
                  />
                </g>
              )}
            </g>
          ))
        : at.map((x) => (
            <path
              key={x}
              className="home-apps__place home-apps__empty"
              transform={`translate(${x} 52)`}
              d={PLACE}
            />
          ))}
    </svg>
  );
}
