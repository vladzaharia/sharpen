import { Map as MapIcon, Navigation } from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { gameSheet, type RinkGuide } from "../../src/core/rink-guides";
import { Task } from "../shell/side";
import { Styles } from "../shell/styles";
import { Button } from "../ui";
import { useRinkBrowser } from "./browse";
import type { TravelMode } from "./details/guide";
import { Directions } from "./directions";
import panels from "./panels.css?url";
import { eventVenue, type Place } from "./place";
import type { DisplayRoom } from "./room";

export { eventVenue, RinkPlace } from "./place";

const Preview = lazy(() => import("./preview"));

function Navigate({ guide }: { guide: RinkGuide }) {
  const [open, setOpen] = useState(false);
  const [mode, choose] = useState<TravelMode>("drive");
  return (
    <>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Navigation size={17} aria-hidden />
        Directions
      </Button>
      {open && (
        <Task title="Directions" onClose={() => setOpen(false)}>
          <Styles href={panels} />
          <Directions guide={guide} mode={mode} choose={choose} />
        </Task>
      )}
    </>
  );
}

/** Keep a game's room and its private guide together. Other sessions use
 * the same plan without ever consulting or constructing a team assignment. */
export function EventRink({
  site,
  game,
  compact = false,
  ...place
}: Place & {
  site?: ReactNode;
  compact?: boolean;
  game?: { room?: DisplayRoom; report: ReactNode; link: ReactNode };
}) {
  const { show } = useRinkBrowser();
  const guide = eventVenue(place);
  if (!guide)
    return (
      <div className="rg-event-title">
        <strong>
          {[place.rink, place.surface].filter(Boolean).join(" · ")}
        </strong>
        {site}
      </div>
    );
  const sheet = gameSheet(guide, place.rink, place.surface);
  const surface =
    sheet && guide.sheets.length > 1 ? guide.sheets[sheet - 1] : place.surface;
  return (
    <section
      className="rg-event"
      aria-label="Rink"
      data-game={game ? true : undefined}
      data-compact={compact || undefined}
    >
      <div className="rg-event-layout">
        <div className="rg-event-info">
          <div className="rg-event-title">
            <strong>
              {guide.name}
              {surface &&
                (compact ? (
                  <span className="rg-event-sheet">{surface}</span>
                ) : (
                  ` · ${surface}`
                ))}
            </strong>
            {!compact && site}
          </div>
          <span className="rg-event-address">{guide.address}</span>
          {compact && site}
          {!compact && game?.report}
        </div>
        <Suspense fallback={<div className="rg-preview" />}>
          <Preview
            key={`${guide.id}:${sheet}:${game?.room?.label}`}
            guide={guide}
            sheet={sheet}
            room={game?.room}
            game={compact || !!game}
          />
        </Suspense>
        {compact && game?.report}
        <div className="rg-event-tools">
          <Navigate guide={guide} />
          {game ? (
            game.link
          ) : (
            <Button
              aria-haspopup="dialog"
              onClick={() => show(guide.id, sheet)}
            >
              <MapIcon size={17} aria-hidden />
              Rink guide
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
