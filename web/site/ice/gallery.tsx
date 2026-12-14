import { Button, ComponentProvider, Modal } from "@sharpen/ui";
import { Expand } from "lucide-react";
import { useState } from "react";
import { APP_NAMES } from "../../../src/core/app-names";
import { image, photos } from "./photos";

// On phones the heading can appear a screen before the first metric.
// Observe the data itself, and only once the lazy photo has arrived.
function showReport(report: HTMLDivElement | null) {
  if (!report || typeof IntersectionObserver !== "function") return;
  const fields = report.querySelectorAll("i");
  const last = fields[fields.length - 1];
  const photo = report.querySelector("img");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  if (!last || !photo || !motion.matches) return;

  const events = new AbortController();
  const { signal } = events;
  const observer = new IntersectionObserver((entries) => {
    if (signal.aborted || !entries.some((entry) => entry.isIntersecting))
      return;
    observer.disconnect();
    report.dataset.read = "run";
  });
  const watch = () => {
    for (const field of fields) observer.observe(field);
  };
  const finish = () => {
    events.abort();
    observer.disconnect();
    delete report.dataset.read;
  };
  motion.addEventListener("change", finish, { signal });
  matchMedia("(min-width: 61rem)").addEventListener("change", finish, {
    signal,
  });
  last.addEventListener("animationend", finish, { signal });
  photo.addEventListener("error", finish, { signal });
  report.dataset.read = "primed";
  if (photo.complete && photo.naturalWidth) watch();
  else photo.addEventListener("load", watch, { once: true, signal });
  return finish;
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
        height={app === "ice" ? 363 : confirming ? 391 : 844}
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
              <span aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
            </div>
          ) : (
            pic
          )}
        </div>
      </div>
      <Button
        className="expand interactive"
        variant="quiet"
        onClick={() => expand(true)}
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
