/** Compact Relay. The crossbar travels under the letters and becomes the plus. */
export function Relay() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="hv-relay"
      viewBox="-16 -18 370 137"
      width="76"
      height="30"
      fill="currentColor"
      fillRule="evenodd"
    >
      <g className="hv-mark">
        <g transform="matrix(1 0 -.225 1 18 0)">
          <path className="hv-blade" d="M0 6L6 0H21V74L15 80H0Z" />
          <path className="hv-bridge" d="M16 30H49V50H16Z" />
          <g transform="translate(43)">
            <path className="hv-blade hv-right" d="M0 6L6 0H21V74L15 80H0Z" />
          </g>
          <g className="hv-letters">
            <path d="M103 18C123 18 135 30 135 50S122 82 103 82S71 70 71 50S83 18 103 18Z M103 35C95 35 92 41 92 50S96 65 103 65S114 59 114 50S111 35 103 35Z" />
            <path d="M142 20H162V27Q169 18 181 18Q202 18 202 42V80H181V46Q181 36 173 36Q163 36 163 48V80H142Z" />
            <path d="M270 55H230Q231 67 241 67Q249 67 252 61H270Q265 82 240 82C221 82 209 70 209 50C209 31 222 18 240 18Q274 18 270 55Z M230 43H251Q250 33 241 33Q232 33 230 43Z" />
          </g>
        </g>
      </g>
      <g className="hv-cross">
        <path className="hv-arm" d="M-24 -3L-19 -8H24V3L19 8H-24Z" />
        <path className="hv-stem" d="M-8 -19L-3 -24H8V19L3 24H-8Z" />
      </g>
    </svg>
  );
}
