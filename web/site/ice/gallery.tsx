import { Button, ComponentProvider, Modal } from "@sharpen/ui";
import { Expand } from "lucide-react";
import { useState } from "react";
import { APP_NAMES } from "../../../src/core/app-names";
import { image, photos } from "./photos";

// A reader sees the unaltered gallery photo unless the photo and the
// close-up have both arrived. Loading the latter follows the lazy image.
function showReport(report: HTMLDivElement | null) {
  if (!report || typeof IntersectionObserver !== "function") return;
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const photo = report.querySelector("img");
  const study = report.querySelector("svg");
  const record = study?.querySelector("image");
  if (!photo || !study || !record || !motion.matches) return;

  const events = new AbortController();
  const { signal } = events;
  const observer = new IntersectionObserver(
    (entries) => {
      const frame = entries.at(-1);
      if (signal.aborted || !frame) return;
      if (frame.intersectionRatio >= 0.4) report.dataset.read = "run";
      else if (!frame.isIntersecting && report.dataset.read) finish();
    },
    { threshold: [0, 0.4] },
  );
  const finish = () => {
    events.abort();
    observer.disconnect();
    delete report.dataset.read;
  };
  const load = () => {
    record.addEventListener("load", () => observer.observe(study), {
      once: true,
      signal,
    });
    record.setAttribute("href", image(photos.dashboard[1][2]));
  };
  report.closest(".shot")?.addEventListener("click", finish, { signal });
  motion.addEventListener("change", finish, { signal });
  matchMedia("(min-width: 61rem)").addEventListener("change", finish, {
    signal,
  });
  study.addEventListener(
    "animationend",
    (event) => {
      if (event.target === study) finish();
    },
    { signal },
  );
  record.addEventListener("error", finish, { signal });
  photo.addEventListener("error", finish, { signal });
  if (photo.complete && photo.naturalWidth) load();
  else photo.addEventListener("load", load, { once: true, signal });
  return finish;
}

// Window the same Sync history capture used by the next tab. The full
// labels and bars remain readable even on a narrow phone.
function strip(x: number, y: number, w: number, h: number, box: string) {
  return (
    <svg
      aria-hidden="true"
      x={x}
      y={y}
      width={w}
      height={h}
      viewBox={box}
      overflow="hidden"
    >
      <use href="#sync-record" />
    </svg>
  );
}

function SyncReview() {
  return (
    <svg
      className="sync-review"
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 640 400"
    >
      <defs>
        <image id="sync-record" width="2880" height="1570" />
        <clipPath id="sync-view">
          <rect x="59" y="25" width="518" height="331" />
        </clipPath>
      </defs>
      <g className="review-desk">
        <path
          fill="#9db4c1"
          stroke="#101315"
          strokeWidth="8"
          d="M43 10H597L616 29V363L597 382H43L24 363V29Z"
        />
        <path fill="#3a515d" d="M28 352H611V361L594 378H46L28 360Z" />
        <path fill="#101213" d="M49 22H591L603 34V353L591 365H49L37 353V34Z" />
        <circle cx="585" cy="193" r="7" fill="#59717f" />
        <path d="M51 141V245" stroke="#41525e" strokeWidth="7" />
        <g clipPath="url(#sync-view)">
          <g className="two-schedules">
            {strip(64, 30, 246, 58, "166 189 560 117")}
            <path d="M65 96H574V218H65Z" fill="#2d3422" />
            <path d="M65 96V218" stroke="#c9fa3d" strokeWidth="6" />
            {strip(79, 110, 302, 47, "200 493 337 51")}
            {strip(454, 110, 105, 47, "1115 517 102 45")}
            {strip(75, 179, 487, 12, "201 598 1021 22")}
            <path d="M65 220H574V344H65Z" fill="#191b1f" />
            {strip(79, 236, 278, 47, "200 673 309 51")}
            {strip(442, 236, 117, 47, "1102 691 120 50")}
            {strip(75, 305, 487, 12, "201 776 1021 22")}
          </g>
          <g className="failed-record">
            {strip(73, 67, 474, 70, "1348 363 547 75")}
            <path fill="#191b1f" d="M65 152H574V303H65Z" />
            {strip(86, 173, 337, 47, "1378 494 340 47")}
            {strip(445, 172, 114, 49, "2561 490 116 54")}
            {strip(82, 235, 409, 47, "1378 546 315 34")}
          </g>
        </g>
        <g stroke="#101315" strokeWidth="7" strokeLinejoin="round">
          <path
            d="M-68 267 1 199 23 191 23 316 41 339 27 419-87 457Z"
            fill="#603625"
          />
          <path
            d="M-42 268 3 215 24 203 36 152Q42 136 55 146L70 164 65 254 51 278 55 304 17 390-70 385Z"
            fill="#ad6540"
          />
          <path
            d="M39 158Q44 144 52 151L61 162 59 191 39 188Z"
            fill="#ebae7b"
            stroke="none"
          />
          <path fill="#324956" d="M-77 307 81 376 -38 606H-111Z" />
          <path fill="#c9fa3d" d="M-10 350 69 389 57 413-18 374Z" />
        </g>
        <g
          className="check-run"
          stroke="#101315"
          strokeWidth="7"
          strokeLinejoin="round"
        >
          <path
            fill="#a85d39"
            d="M671 244 590 229 543 206Q520 194 527 179Q536 165 556 170L650 190 717 211 770 293 737 383 643 336 600 256Q589 242 607 233Z"
          />
          <path d="M643 211 680 221 692 254 670 266 637 242Z" fill="#6f3a28" />
          <path
            d="M608 256 600 244Q597 217 624 214L648 223 688 261 711 274M649 277 630 245 609 253"
            fill="#b87048"
          />
          <path
            fill="#d28753"
            d="M529 182Q537 167 556 172L639 192 657 204 556 184Z"
            stroke="none"
          />
          <path fill="#324956" d="M676 328 731 234 835 277 802 412Z" />
        </g>
      </g>
    </svg>
  );
}

export function Gallery({ app }: { app: keyof typeof photos }) {
  const [choice, set] = useState<number>();
  const selection = choice ?? 0;
  const [enlarged, expand] = useState(false);
  const title = app === "ice" ? "Public ice" : APP_NAMES[app];
  const items = photos[app];
  const [label, phone, wide, alt] = items[selection] ?? items[0];
  const confirming = phone === "admin-scan-confirm-phone";
  const pic = (
    <picture key={label}>
      {wide && (
        <source
          media="(min-width: 61rem)"
          width={1440}
          height={900}
          srcSet={image(wide)}
        />
      )}
      <img
        src={image(phone)}
        alt={alt}
        width={390}
        height={app === "ice" ? 633 : confirming ? 391 : 844}
        onLoad={
          choice === undefined
            ? undefined
            : (e) => {
                e.currentTarget.dataset.swapped = "";
              }
        }
        decoding="async"
        loading="lazy"
      />
    </picture>
  );
  return (
    <div
      className={`shot ${wide ? "wide" : "phone"}${app === "ice" ? " short" : ""}`}
    >
      {items.length > 1 && (
        <fieldset
          className="shot-tabs interactive"
          aria-label={`${title} screens`}
        >
          {items.map(([tab], i) => (
            <button
              key={tab}
              type="button"
              aria-pressed={i === selection}
              onClick={() => {
                if (selection !== i) set(i);
              }}
            >
              {tab}
            </button>
          ))}
        </fieldset>
      )}
      <div className="screen">
        <div className="screen-frame">
          {confirming && (
            <img
              className="dim"
              alt=""
              loading="lazy"
              src={image("admin-scan-result-phone")}
            />
          )}
          {app === "dashboard" && choice === undefined ? (
            <div className="office-shot" ref={showReport}>
              {pic}
              <SyncReview />
            </div>
          ) : (
            pic
          )}
        </div>
      </div>
      <Button
        className="expand interactive"
        variant="quiet"
        onClick={(event) => {
          // WebKit can leave focus on a previous control. The dialog provider
          // mounts on demand, too late to observe this pointer activation.
          event.currentTarget.focus({ preventScroll: true });
          expand(true);
        }}
        aria-haspopup="dialog"
      >
        <Expand size={17} aria-hidden />
        Enlarge {title}
      </Button>
      {enlarged && (
        <ComponentProvider>
          <Modal
            title={`${title} · ${label}`}
            onClose={() => expand(false)}
            className={wide ? "photo-modal photo-wide" : "photo-modal"}
          >
            {pic}
          </Modal>
        </ComponentProvider>
      )}
    </div>
  );
}
