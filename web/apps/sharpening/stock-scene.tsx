import type { ReactNode } from "react";
import { Poster } from "../../../packages/ui/src/poster";

const SQUARES = [
  [34, 34],
  [122, 34],
  [34, 122],
  [122, 122],
  [34, 210],
] as const;

/** A sheet of stickers with nobody's name on them, the last one coming off. */
const Sheet = () => (
  <svg viewBox="0 0 260 320" aria-hidden="true">
    <g transform="rotate(-5 130 160)">
      <path data-part="paper" d="M16 16h228v284H16z" />
      {SQUARES.map(([x, y]) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          <path data-part="line" d="M0 0h72v72H0z" />
          <path
            data-part="ink"
            d="M10 10h20v20H10zM42 10h20v20H42zM10 42h20v20H10zM42 42h8v8h-8zM54 54h8v8h-8zM54 42h8v6h-8z"
          />
        </g>
      ))}
      <path data-part="line" d="M122 210h72v72h-72z" />
      <g transform="translate(142 196) rotate(14)">
        <path data-part="mark" d="M0 0h72v52L52 72H0z" />
        <path data-part="fold" d="M72 52 52 72V52z" />
      </g>
    </g>
  </svg>
);

/** The rail the rings hang on, with one ring left and its pegs bare. */
const Rail = () => (
  <svg viewBox="0 0 340 260" aria-hidden="true">
    <path data-part="steel" d="M0 34h340v22H0z" />
    {[62, 170, 278].map((x) => (
      <path
        key={x}
        data-part="paper"
        d={`M${x - 7} 45h14v38a7 7 0 0 1-14 0z`}
      />
    ))}
    {[62, 278].map((x) => (
      <circle key={x} data-part="gone" cx={x} cy="136" r="46" />
    ))}
    <circle data-part="ring" cx="170" cy="136" r="46" />
    <circle data-part="core" cx="170" cy="136" r="60" />
    <circle data-part="core" cx="170" cy="136" r="31" />
  </svg>
);

/** The end of a blade, and the circle its hollow is cut from. */
const Blade = () => (
  <svg viewBox="0 0 260 320" aria-hidden="true">
    <path
      data-part="paper"
      d="M70 0h120v214c-14-26-36-40-60-40s-46 14-60 40z"
    />
    <path data-part="steel" d="M70 0h26v187c-10 7-19 16-26 27z" />
    <circle data-part="gone" cx="130" cy="244" r="70" />
    <path data-part="edge" d="M70 214c14-26 36-40 60-40s46 14 60 40" />
  </svg>
);

/** A roll of tape with nothing wound off it. */
const Tape = () => (
  <svg viewBox="0 0 320 260" aria-hidden="true">
    <path data-part="steel" d="M150 226h170v-26H150z" />
    <circle data-part="paper" cx="130" cy="124" r="102" />
    <circle data-part="wound" cx="130" cy="124" r="84" />
    <circle data-part="wound" cx="130" cy="124" r="68" />
    <circle data-part="mark" cx="130" cy="124" r="52" />
    <circle data-part="hole" cx="130" cy="124" r="40" />
  </svg>
);

/** A sheet of ice that was never drawn in: nothing stands at this address. */
const Ice = () => (
  <svg viewBox="-4 -4 208 108" aria-hidden="true">
    <rect data-part="gone" width="200" height="100" rx="27" />
    <path data-part="gone" d="M100 0v100" />
    <circle data-part="gone" cx="100" cy="50" r="16" />
  </svg>
);

const ART = {
  labels: Sheet,
  hollows: Rail,
  requests: Blade,
  reports: Tape,
  session: Ice,
};

/** A page of Grind with nothing on it: what is missing, one picture and the way on, set as the bench sets its own. */
export function StockScene({
  lines,
  art,
  children,
}: {
  lines: string[];
  art: keyof typeof ART;
  children?: ReactNode;
}) {
  const Art = ART[art];
  return (
    <div className="grind-rings-page__scene" data-art={art}>
      <Poster as="p" lines={lines} cap={0.17} />
      <Art />
      {children && <div className="grind-rings-page__way">{children}</div>}
    </div>
  );
}
