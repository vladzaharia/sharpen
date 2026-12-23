import { useId, useLayoutEffect, useRef } from "react";
import { move, unseen } from "../../../packages/ui/src/motion";
import { cuts as DIGITS } from "../../../packages/ui/src/numerals";
import { SIX_STOPS } from "../../../src/core/six-stops";

/** The back of the sweater. Yoke and body stretch to any shape, the collar and the mesh keep theirs. */
export function Cloth() {
  const mesh = useId();
  return (
    <div className="home-apps__cloth" aria-hidden="true">
      <div className="home-apps__cut">
        <svg className="home-apps__mesh" aria-hidden="true">
          <defs>
            <linearGradient id="th-six" x2="0" y2="1">
              {SIX_STOPS.map((stop) => (
                <stop key={stop.offset + stop.className} {...stop} />
              ))}
            </linearGradient>
            <linearGradient id="th-across" href="#th-six" x2="1" y2="0" />
          </defs>
          <defs>
            <pattern
              id={mesh}
              width="9"
              height="9"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1.25" />
              <circle cx="6.5" cy="6.5" r="1.25" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${mesh})`} />
        </svg>
        <svg
          className="home-apps__folds"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 52C13 61 21 80 18 100H0ZM100 40C86 54 79 76 84 100H100Z" />
        </svg>
        <svg
          className="home-apps__yoke"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            className="home-apps__shoulders"
            d="M-2 -400H102V71.4L100 72Q50 116 0 72L-2 71.4Z"
          />
          <path
            className="home-apps__pipe"
            d="M0 72Q50 116 100 72"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <svg
          className="home-apps__yoke home-apps__yoke--wide"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            className="home-apps__shoulders"
            d="M-2 -400H102V96.4L100 97C82 97 62 86 47 89S16 100 0 71L-2 68Z"
          />
          <path
            className="home-apps__pipe"
            d="M100 97C82 97 62 86 47 89S16 100 0 71"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <svg
          className="home-apps__collar"
          viewBox="0 0 150 46"
          aria-hidden="true"
        >
          <path fill="#000" d="M10 0H140L130 21Q75 32 20 21Z" />
          <path className="home-apps__tag" d="M63 6H87V22H63Z" />
          <path
            className="home-apps__rib"
            d="M0 0H13L24 17Q75 28 126 17L137 0H150L136 31Q75 46 14 31Z"
          />
          <path
            className="home-apps__ribs"
            d="M9 14 24 9M17 27 29 16M31 33 38 21M47 36 51 23M65 39 66 25M85 39 84 25M103 36 99 23M119 33 112 21M133 27 121 16M141 14 126 9"
          />
        </svg>
      </div>
    </div>
  );
}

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

/** Plate first, then each number falls in place and is sewn round. */
function sew(svg: SVGSVGElement) {
  if (unseen()) return;
  const plate = svg.querySelector(".home-apps__plate-in");
  if (plate)
    move(
      plate,
      { translate: "0 0", opacity: 1 },
      { from: { translate: "0 -46px", opacity: 0 }, ms: 320 },
    );
  svg.querySelectorAll(".home-apps__face").forEach((face, index) => {
    move(
      face,
      { scale: 1, rotate: "0deg", opacity: 1 },
      {
        from: { scale: 1.45, rotate: index % 2 ? "7deg" : "-7deg", opacity: 0 },
        ms: 420,
        delay: 140 + index * 110,
      },
    );
  });
  svg.querySelectorAll(".home-apps__thread").forEach((thread, index) => {
    move(
      thread,
      { strokeDasharray: "100 0" },
      {
        from: { strokeDasharray: "0 100" },
        ms: 420,
        delay: 380 + index * 110,
      },
    );
  });
}

/** Name and number in twill. Without a number its two places are cut out and wait. */
export function Back({ name, number }: { name?: string; number?: string }) {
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
  const widths = number
    ? digits.map((digit) => (digit === 1 ? 80 : 90))
    : [90, 90];
  const wide =
    widths.reduce((sum, width) => sum + width, 0) + (widths.length - 1) * GAP;
  const width = Math.max(wide, 128) + 20;
  const top = plate ? 0 : 42;
  const at = widths.map(
    (_, index) =>
      (width - wide) / 2 +
      widths.slice(0, index).reduce((sum, before) => sum + before + GAP, 0),
  );
  const label = [name, number].filter(Boolean).join(", ");
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: named by aria-label, or hidden when it says nothing.
    <svg
      ref={svg}
      className="home-apps__back"
      viewBox={`0 ${top} ${width} ${208 - top}`}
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
              <path className="home-apps__holes" d={DIGITS[digit]} />
              <g className="home-apps__face">
                <path className="home-apps__rim" d={DIGITS[digit]} />
                <path className="home-apps__number" d={DIGITS[digit]} />
                <path
                  className="home-apps__thread"
                  d={DIGITS[digit]}
                  pathLength="100"
                />
              </g>
            </g>
          ))
        : at.map((x) => (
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
