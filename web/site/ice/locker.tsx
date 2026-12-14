import { renderToStaticMarkup } from "react-dom/server";
import { HockeySweater } from "../../entry-sweater";

const sweaters = [
  { name: "Rae", number: "9" },
  { name: "Lu", number: "27" },
  { name: "Sam", number: "7" },
];

function Stalls() {
  return (
    <svg
      aria-hidden
      className="stalls"
      viewBox="0 0 640 427"
      preserveAspectRatio="none"
      fill="#0c141b"
    >
      <path d="M0 0H640V427H0Z" />
      <path
        fill="#1e2b35"
        d="M0 40H172V377H0ZM207 40H433V377H207ZM468 40H640V377H468Z"
      />
      <path
        fill="#293945"
        d="M0 40H172L0 212ZM207 40H421L207 254ZM468 40H640L468 212Z"
      />
      <path fill="#314450" d="M152 6H203V378H153ZM437 6H488V378H437Z" />
      <path fill="#101a21" d="M172 15H203V378H180ZM454 15H484V378H465Z" />
      <path fill="#637985" d="M151 6H172V378H151ZM434 6H455V378H434Z" />
      <path fill="#afc1c8" d="M151 6H156V378H151ZM434 6H439V378H434Z" />
      <path d="M0 0H640V19L606 35H469L454 19H173L157 35H0Z" />
      <path fill="#354754" d="M0 0H640V9H0Z" />
      <path fill="#394d59" d="M0 52H640V65H0Z" />
      <path fill="#849da9" d="M0 52H640V58H0Z" />
      <path fill="#e7f3f6" d="M0 52H640V54H0Z" />
      <path d="M143 40H178V77H143ZM427 40H462V77H427Z" />
      <path fill="#768e99" d="M148 40H170V71H148ZM432 40H454V71H432Z" />
      <path stroke="#f1f8f9" strokeWidth="4" d="M155 48H163M439 48H447" />
      <path fill="#d5e1e8" d="M200 15H440L426 25H214Z" />
      <path fill="#f6fdfc" d="M216 16H424L416 22H224Z" />
      <path fill="#536872" d="M0 373H640V418H0Z" />
      <path fill="#30414c" d="M35 378H605L640 407H0Z" />
      <path
        fill="#12202a"
        d="M89 373 49 408H71L105 373ZM541 373 574 408H589L551 373ZM0 411H640V427H0Z"
      />
    </svg>
  );
}

// The taped shaft sweeps past the lens. Its left edge carries the cut to
// the rink. Leave the sleeve beyond the frame so the grip can lift freely.
function Grip() {
  return (
    <svg
      aria-hidden
      className="bench-grip"
      viewBox="0 0 640 427"
      preserveAspectRatio="none"
      strokeLinejoin="round"
      fill="#17232c"
    >
      <g transform="matrix(1 0 -.15 1 512 0)">
        <path d="M-19-120H19V680H-19Z" stroke="#090e13" strokeWidth="6" />
        <path fill="#43515e" d="M-16-120H-7V680H-16Z" />
        <path
          fill="#c9fa3d"
          d="M-19 162 19 129V147L-19 180ZM-19 186 19 153V160L-19 193Z"
        />
        <path fill="#edf3f6" d="M-20-120H20V107L-20 124Z" />
        <path fill="#adbec7" d="M7-120H20V107L7 112Z" />
        <path
          d="M-20 22 20 7M-20 49 20 34M-20 76 20 61M-20 103 20 88"
          fill="none"
          stroke="#7b929f"
          strokeWidth="3"
        />
      </g>
      <g stroke="#080f16" strokeWidth="7">
        <path fill="#273945" d="M481 300 609 261 808 519 600 616Z" />
        <path d="M477 183 482 149Q485 130 499 133L523 144Q555 173 566 202L600 268 495 324 444 298 438 197Z" />
        <path d="M434 184 483 178 498 213 469 310 424 309Q410 291 419 262L425 209Z" />
        {[0, 1, 2, 3].map((n) => (
          <g key={n} transform={`translate(${-4 * n} ${31 * n})`}>
            <path
              fill="#344451"
              d="M435 179 479 174 486 203 434 209Q424 205 426 191Z"
            />
            <path
              fill="#728591"
              stroke="none"
              d="M434 185 477 179 478 184 431 194Z"
            />
            <path
              fill="#19242d"
              stroke="none"
              d="M439 197 480 191 481 200 436 205Z"
            />
          </g>
        ))}
        <path
          d="M483 175Q518 146 531 161L581 214 581 274 509 312 473 292Z"
          fill="#344451"
        />
        <path d="M481 309 589 236 646 299 539 387Z" fill="#e8f1f4" />
      </g>
      <path fill="#16242e" d="M526 163 577 217 578 264 549 277Z" />
      <path fill="#738994" d="M487 178 520 158 522 167 491 191Z" />
      <path d="M480 252 554 196 566 212 479 275Z" fill="#c9fa3d" />
      <path
        d="M498 198 526 179M497 209 529 188"
        stroke="#15232c"
        strokeWidth="5"
      />
      <path fill="#97acb6" d="M621 277 641 299 540 382 525 361Z" />
      <path fill="#17232c" d="M499 315 587 254 613 282 527 349Z" />
      <path fill="#c9fa3d" d="M502 319 587 260 596 269 511 330Z" />
    </svg>
  );
}

export const rack = renderToStaticMarkup(
  <div className="locker" aria-hidden>
    <div className="rail">
      <div className="locker-wall">
        <Stalls />
        {sweaters.map(({ name, number }, index) => (
          <div key={number} className={`sweater-slot slot${index}`}>
            <HockeySweater identity={{ name, number }} />
          </div>
        ))}
      </div>
    </div>
    <Grip />
  </div>,
  { identifierPrefix: "bench-" },
);
