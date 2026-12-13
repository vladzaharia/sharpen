import { Button, ComponentProvider, Modal } from "@sharpen/ui";
import { Expand } from "lucide-react";
import { useState } from "react";
import { APP_NAMES } from "../../../src/core/app-names";

const photos = {
  player: [
    [
      "Next game",
      "player-next-game-phone",
      null,
      "Kim’s 9:30 PM game, center assignment, Running late button and announcement in Stride.",
    ],
    [
      "Calendar",
      "player-calendar-phone",
      null,
      "The week’s game, gathering, sharpening slot and public ice.",
    ],
    [
      "Profile",
      "player-profile-phone",
      null,
      "The player’s name, jersey and team details in Stride.",
    ],
  ],
  ice: [
    [
      "Drop-In",
      "player-ice-phone",
      null,
      "Kirkland Rink 2 offers four skater spots and a choice of Skater or Goalie.",
    ],
  ],
  gameday: [
    [
      "Lineup",
      "captain-draft-phone",
      "captain-lineup-desktop",
      "Rally’s lineup draft with Hone and Traditional choices.",
    ],
    [
      "Roll call",
      "captain-roll-call-phone",
      "captain-roll-call-desktop",
      "The captain marks arrivals at the rink.",
    ],
    [
      "Wrap-up",
      "captain-wrap-up-phone",
      "captain-wrap-up-desktop",
      "Enter a result after the game.",
    ],
  ],
  sharpening: [
    [
      "Roster",
      "admin-scan-phone",
      null,
      "The session roster in Grind with a Walk-in and a Scan label action.",
    ],
    [
      "Hollow",
      "admin-scan-result-phone",
      null,
      "Kim requested 1/2 inch. The sharpener records 5/8 inch and 13 passes per blade.",
    ],
    [
      "Confirm",
      "admin-scan-confirm-phone",
      null,
      "The extra confirmation shows 26 ring cycles for 13 passes on each blade.",
    ],
  ],
  dashboard: [
    [
      "Server overview",
      "admin-overview-phone",
      "admin-overview-desktop",
      "The club’s tasks and next sharpening session in Front Office.",
    ],
  ],
} as const;
const image = (name: string) => `/docs/img/${name}.webp`;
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
