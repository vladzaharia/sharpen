import { useLayoutEffect, useRef } from "react";
import { move, unseen } from "../../../packages/ui/src/motion";
import { cuts as DIGITS } from "../../../packages/ui/src/numerals";

const PLACE = "M13 0H77L90 13V133L77 146H13L0 133V13Z";
const GAP = 15;

/** The plate takes the room there is: its letters narrow first, down to 62, and only then shrink. */
function fitPlate(svg: SVGSVGElement) {
  const text = svg.querySelector("text");
  if (!text) return;
  const width = svg.viewBox.baseVal.width;
  const room = width - 34;
  let size = 27;
  text.style.fontSize = "27px";
  for (const stretch of [112, 100, 88, 76, 62]) {
    text.style.fontStretch = `${stretch}%`;
    if (text.getComputedTextLength() <= room) break;
  }
  const long = text.getComputedTextLength();
  if (long > room) {
    size = Math.floor(((27 * room) / long) * 10) / 10;
    text.style.fontSize = `${size}px`;
  }
  text.setAttribute("y", String(22 + size * 0.356));
  const half = (Math.min(long, room) + 32) / 2;
  const box = (inset: number) =>
    `M${width / 2 - half + inset} ${6 + inset}H${width / 2 + half - inset}V${38 - inset}H${width / 2 - half + inset}Z`;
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
 * without a number stands alone. A loose number is only marked out until its player registers. */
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
  const alone = !!plate && !number;
  const widths = number
    ? digits.map((digit) => (digit === 1 ? 80 : 90))
    : [90, 90];
  const wide =
    widths.reduce((sum, width) => sum + width, 0) + (widths.length - 1) * GAP;
  const width = Math.max(wide, 128) + 20;
  const top = plate ? 0 : 42;
  const bottom = alone ? 46 : 208;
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
          <text x={width / 2} textAnchor="middle">
            {plate}
          </text>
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
        : !alone &&
          at.map((x) => (
            <path
              key={x}
              className="home-apps__place"
              transform={`translate(${x} 52)`}
              d={PLACE}
            />
          ))}
    </svg>
  );
}
