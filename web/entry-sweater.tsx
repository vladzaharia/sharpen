import { useId } from "react";
import { SWEATER, type SweaterProps, sweaterFor } from "../src/core/sweater";
import { useChangeMotion } from "./brand/motion";

export function HockeySweater(props: SweaterProps) {
  const id = useId();
  const art = sweaterFor(props);
  const cut = `url(#${id}-cut)`;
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
            <use href={`${SWEATER}#fabric`} />
          </clipPath>
        </defs>
        <use href={`${SWEATER}#body`} />
        <use className="sweater-body" href={`${SWEATER}#fabric`} />
        <g clipPath={cut}>
          <use href={`${SWEATER}#panels`} />
        </g>
        <use href={`${SWEATER}#${art.side}`} />
        <g ref={detail} className="sweater-stitches">
          {art.side === "front" ? (
            <image href={art.mark} x="160" y="219" width="128" height="128" />
          ) : (
            <>
              <text
                clipPath={cut}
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
