import { useId } from "react";
import {
  SWEATER,
  SWEATER_BODY,
  type SweaterProps,
  sweaterFor,
} from "../src/core/sweater";
import { useChangeMotion } from "./brand/motion";

export function HockeySweater(props: SweaterProps) {
  const id = useId();
  const art = sweaterFor(props);
  const detail = useChangeMotion<SVGGElement>(
    [props.guild, props.identity?.name, props.identity?.number].join(":"),
    "count",
  );
  return (
    <div className="sweater-rack">
      <svg
        className="sweater"
        data-kit={art.kit}
        viewBox="0 0 448 480"
        aria-hidden
      >
        <defs>
          <clipPath id={`${id}-cut`}>
            <path d={SWEATER_BODY} />
          </clipPath>
          <pattern
            id={`${id}-knit`}
            width="5"
            height="5.8"
            patternUnits="userSpaceOnUse"
          >
            <use href={`${SWEATER}#knit`} />
          </pattern>
        </defs>
        <use href={`${SWEATER}#body`} />
        <path className="sweater-body" d={SWEATER_BODY} />
        <g clipPath={`url(#${id}-cut)`}>
          <use href={`${SWEATER}#panels`} />
          <path d="M85 67h279v406H85Z" fill={`url(#${id}-knit)`} opacity=".5" />
        </g>
        <use href={`${SWEATER}#tag`} />
        <use href={`${SWEATER}#${art.side}`} />
        <g ref={detail} className="sweater-stitches">
          {art.side === "front" ? (
            <image href={art.mark} x="160" y="219" width="128" height="128" />
          ) : (
            <>
              <text
                x="224"
                y="193"
                textLength={art.width}
                lengthAdjust="spacingAndGlyphs"
              >
                {art.label}
              </text>
              {art.digits.map(({ x, href }) => (
                <use key={x} x={x} y="218" href={href} />
              ))}
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
