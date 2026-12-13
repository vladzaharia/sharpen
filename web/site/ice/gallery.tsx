import { Button, ComponentProvider, Modal } from "@sharpen/ui";
import { Expand } from "lucide-react";
import { useState } from "react";
import { APP_NAMES } from "../../../src/core/app-names";
import { image, photos } from "./photos";

export function Gallery({ app }: { app: keyof typeof photos }) {
  const [selection, set] = useState(0);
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
              onClick={() => set(i)}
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
          {pic}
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
