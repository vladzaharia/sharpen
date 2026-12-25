import { paintProps } from "../../../../packages/ui/src/paint";

const BLADE =
  "M29 167Q34 177 48 177H190Q204 176 210 163L214.5 165.5Q213 189 188 189H50Q30 189 24.5 170Z";

/** The page could not be read: the skate stands there and its blade lies under it. */
export function LostBlade() {
  return (
    <div
      {...paintProps("snow")}
      className="stride-skates__lost"
      data-dress="flush"
      aria-hidden
    >
      <svg viewBox="0 100 240 152">
        <path
          className="stride-skates__lost-ice"
          d="M-900 214H1200V900H-900Z"
        />
        <path
          className="stride-skates__lost-boot"
          d="M43 9Q50 6 55 11L62 27Q84 21 110 31L121 66Q128 85 150 92L174 96Q203 101 209 125 212 142 202 142H46Q36 142 37 130 38 110 45 91 51 72 44 50 38 30 43 9Z"
        />
        <path
          className="stride-skates__lost-seam"
          d="M56 98Q80 100 98 121 108 131 128 133M163 141Q149 117 160 93.7M106 45 121 39M109.5 56 125 50M114.5 67 130 60.5M122 78 137 70.5M132 87.5 145 79"
        />
        <path
          className="stride-skates__lost-sole"
          d="M37.5 138H208.5Q209 150 199 151H48Q38 150 37.5 138Z"
        />
        <path
          className="stride-skates__lost-holder"
          fillRule="evenodd"
          d="M50 151H112Q111 160 116 165L121 169.5H141L146 165Q152 159 152 151H197Q198 161 189 167L185 178H56L52 168Q44 161 50 151Z"
        />
        <path className="stride-skates__lost-gap" d={BLADE} />
        <g className="stride-skates__lost-blade">
          <path d={BLADE} />
          <path d="M36 183Q42 187 50 187H188Q200 187 207 180" />
        </g>
      </svg>
    </div>
  );
}
