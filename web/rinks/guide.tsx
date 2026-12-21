import {
  BookOpen,
  Car,
  ChevronDown,
  Clock,
  DoorClosed,
  Images,
  Map as MapIcon,
  MapPin,
  Navigation,
  Phone,
  Search,
  Shirt,
  ShoppingBag,
} from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ActionLink, Segmented } from "../../packages/ui/src";
import {
  type RinkGuide as Facility,
  publicRinkPath,
  type RinkGuideId,
} from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { Button, Modal, SelectField, Sheet } from "../ui";
import { AerialCredit, Credits, PhotoCredit, StreetCredit } from "./credits";
import { Hockey, Hours, Services, Travel } from "./details";
import type { TravelMode } from "./details/guide";
import { Directions, DirectionsMode } from "./directions";
import { Directory } from "./directory";
import { Finder } from "./find";
import { InteractiveMap } from "./maps/canvas";
import { media, pinLabel, type Survey, stopAt, type Way } from "./maps/model";
import { roomDestination, roomMarker, sheetDestination } from "./maps/rooms";
import { surveys } from "./maps/surveys";
import {
  chosenSite,
  type GuideNavigation,
  type GuideSection,
  travelMode,
  tripFor,
} from "./navigation";
import { currentRoomName, type DisplayRoom, roomOrigin } from "./room";
import { GuideStyles } from "./styles";

export type GameVisit = {
  title: string;
  sheet?: number;
  room?: DisplayRoom;
  report?: ReactNode;
};
type GuideProps = {
  guide: Facility;
  initialSheet?: number;
  navigation: GuideNavigation;
  game?: GameVisit;
  brand?: ReactNode;
  browse?: (id?: RinkGuideId) => void;
};
const tabs = [
  ["map", "Map", MapIcon],
  ["arrival", "Getting here", Car],
  ["hockey", "Hockey", Shirt],
  ["services", "Services", ShoppingBag],
] as const;

const panels = {
  hours: "Hours",
  rooms: "Locker rooms",
  search: "Find a place",
  directions: "Directions",
  sources: "Sources and credits",
  directory: "Seattle rinks",
};
type Panel = keyof typeof panels;

function Steps({ way }: { way: Way }) {
  return (
    <>
      <ol className="rg-steps">
        {way.steps.map(([title, detail]) => (
          <li key={title}>
            <strong>{title}</strong>
            {detail}
          </li>
        ))}
      </ol>
      {way.tips?.length && (
        <ul className="rg-tips">
          {way.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function GameStops({
  guide,
  game,
  dest,
  pick,
  roomId,
  sheetId,
}: {
  guide: Facility;
  game: GameVisit;
  dest: string;
  pick: (id: string) => void;
  roomId: string;
  sheetId?: string;
}) {
  const { room, sheet } = game;
  return (
    <section className="rg-game">
      <h2>{game.title}</h2>
      {sheetId && sheet && (
        <button
          type="button"
          className="rg-game-stop"
          aria-pressed={sheetId === dest}
          onClick={() => pick(sheetId)}
        >
          <MapPin size={18} aria-hidden="true" />
          {guide.sheets[sheet - 1]}
        </button>
      )}
      {room && (
        <>
          <button
            type="button"
            className="rg-game-stop"
            aria-pressed={roomId === dest}
            onClick={() => pick(roomId)}
          >
            <DoorClosed size={18} aria-hidden="true" />
            {currentRoomName(room)}
          </button>
          {(room.source || game.report) && (
            <div className="rg-game-status">
              <span aria-live="polite">{roomOrigin(room)}</span>
              {game.report}
            </div>
          )}
          {room.label && !roomId.startsWith("l") && (
            <p>Confirm the door with rink staff.</p>
          )}
        </>
      )}
    </section>
  );
}

function photoName(survey: Survey, ice: boolean) {
  return ice
    ? "Rink 1 · Starbucks"
    : stopAt(survey.places, survey.doors[0]).name;
}

export function Guide({
  guide,
  game,
  brand,
  browse,
  initialSheet,
  navigation,
}: GuideProps) {
  const { id } = guide,
    survey = surveys[id];
  const { section, topic, show } = navigation;
  const opposite = id === "angel" ? "everett" : "angel";
  const otherGuide =
    id === "angel" ? "Community Rink guide" : "Main Rink guide";
  const page = tabs.find(([key]) => key === section)?.[0] ?? "map";
  const arrival = page === "arrival";
  const [previousTrip, rememberTrip] = useState<{
    mode: TravelMode;
    site: string;
  }>(() => tripFor(survey));
  const { mode, site } = arrival ? tripFor(survey, topic) : previousTrip;
  const [panel, open] = useState<Panel>();
  const [photo, showPhoto] = useState<"front" | "ice">();
  const [selected, setSelected] = useState<string>();
  const [layer, setLayer] = useState<"floor" | "upper">();
  const [from, setFrom] = useState(survey.doors[0]);
  const map = useRef<HTMLDivElement>(null);
  const roomId = roomDestination(id, survey, game?.room?.label);
  const sheet = game?.sheet ?? initialSheet;
  const sheetId = sheetDestination(guide, sheet);
  const defaultStop = game?.room
    ? roomId
    : (sheetId ??
      (id === "angel" ? "r2" : guide.sheets.length === 1 ? "r1" : "roomArea"));
  // A new assignment replaces even a manually selected door. Leave the
  // report form mounted so an open edit can show the updated posting.
  const assignment = game?.room?.label;
  const [lastAssignment, rememberAssignment] = useState(assignment);
  if (lastAssignment !== assignment) {
    rememberAssignment(assignment);
    setSelected(undefined);
    setLayer(undefined);
  }
  const dest = selected ?? defaultStop;
  const place = stopAt(survey.places, dest);
  const leg =
    from === survey.doors[1] && place.alternate ? place.alternate : place.way;
  const floor = place.upstairs ? "upper" : "floor";
  const level = layer ?? floor;

  const aerial = !arrival && id !== "iceplex" && level === "upper";
  const stop = stopAt(survey.trips, site);
  const drawing = arrival ? (survey.campus ?? stop.route) : survey[level];
  const visible = level === floor;
  const trace = arrival
    ? stop.path
    : aerial
      ? undefined
      : visible
        ? leg.path
        : leg.transfer;
  const highlighted = arrival
    ? `@${site}`
    : aerial
      ? from
      : visible
        ? roomMarker(id, dest)
        : leg.transfer
          ? "lift"
          : "";
  const caption = arrival
    ? stop.hint
    : aerial
      ? "Entrance and parking"
      : place.hint;
  const isIce = photo === "ice";
  const close = () => open(undefined);
  function showPage(next: GuideSection) {
    if (page === next) return;
    if (arrival) {
      rememberTrip({ mode, site });
      setFrom(stop.entrance);
    }
    show(next, next === "arrival" ? `${mode}.${site}` : undefined);
  }
  function visit(key: string, nextMode = mode, openMap = arrival) {
    rememberTrip({ mode: nextMode, site: key });
    setFrom(stopAt(survey.trips, key).entrance);
    if (openMap) show("arrival", `${nextMode}.${key}`);
  }
  function choose(mode: TravelMode) {
    visit(chosenSite(mode, survey), mode);
  }
  function pick(key: string) {
    close();
    setLayer(undefined);
    if (key.startsWith("@")) {
      const next = key.slice(1);
      visit(next, travelMode(next), true);
    } else {
      if (arrival || aerial) {
        if (survey.doors.includes(key)) {
          setFrom(key);
          key = defaultStop;
        } else if (
          (id === "angel" || id === "everett") &&
          (key === "arena" || key === "main")
        ) {
          // Both public entrances appear on the same site map.
          key = key === "arena" ? "r2" : "r1";
        }
      }
      if (page !== "map") show("map");
      setSelected(key === defaultStop ? undefined : key);
    }
  }
  function returnInside() {
    setLayer(undefined);
    setSelected(undefined);
    showPage("map");
    map.current?.scrollIntoView({ block: "nearest" });
  }
  const images = () => (
    <button
      type="button"
      className="rg-entrance"
      aria-label="Entrance view"
      aria-haspopup="dialog"
      onClick={() => showPhoto("front")}
    >
      <img alt={survey.alt} src={media(survey.photo)} />
      <span>
        <Images size={17} aria-hidden="true" />
        Entrance view
      </span>
    </button>
  );
  const origins = Object.entries(survey.trips).filter(
    ([key]) => travelMode(key) === mode,
  );
  const front = stopAt(survey.places, stop.entrance);
  const embedded = !!browse && !game;
  // A narrow phone can put the selected sheet below the fold even with
  // the contacts below the map. Reveal it once on entry, before exploring.
  useLayoutEffect(() => {
    if (!embedded || !sheetId || page !== "map") return;
    const frame = requestAnimationFrame(() => {
      const pin = map.current?.querySelector<HTMLElement>(
        ".rg-map-pin[data-sheet]",
      );
      const dialog = pin?.closest(".rg-browser");
      if (!pin || !dialog) return;
      const below =
        pin.getBoundingClientRect().bottom -
        dialog.getBoundingClientRect().bottom;
      if (below <= 0) return;
      pin.focus({ preventScroll: true });
      dialog.scrollTop += below + 12;
    });
    return () => cancelAnimationFrame(frame);
  }, [embedded, sheetId, page]);
  const directions = (
    <Button
      variant="primary"
      aria-haspopup="dialog"
      onClick={() => open("directions")}
    >
      <Navigation size={18} />
      Directions
    </Button>
  );
  const banner = (
    <div className="rg-banner">
      <div className="rg-name">
        {!embedded && <h1>{guide.name}</h1>}
        <p>
          <MapPin size={16} aria-hidden="true" />
          {guide.address}
        </p>
        <div className="rg-actions rg-contact">
          {!embedded && directions}
          <ActionLink href={`tel:${guide.phone}`} variant="secondary">
            <Phone size={18} />
            Call rink
          </ActionLink>
          <Button
            variant="quiet"
            aria-haspopup="dialog"
            onClick={() => open("hours")}
          >
            <Clock size={18} />
            Hours
          </Button>
        </div>
      </div>
      {images()}
    </div>
  );
  return (
    <div className="rg">
      <GuideStyles />
      <header className="rg-top">
        {brand}
        {embedded ? (
          directions
        ) : (
          <Button
            variant="quiet"
            onClick={() => (browse ? browse() : open("directory"))}
            aria-haspopup="dialog"
          >
            <span>Seattle rinks</span>
            <ChevronDown size={17} />
          </Button>
        )}
        <div className="rg-right">
          <Button
            variant="quiet"
            aria-label="Find a place"
            aria-haspopup="dialog"
            onClick={() => open("search")}
          >
            <Search size={18} />
            <span>Find a place</span>
          </Button>
          <Button
            variant="quiet"
            aria-label="Sources"
            aria-haspopup="dialog"
            onClick={() => open("sources")}
          >
            <BookOpen size={18} />
            <span>Sources</span>
          </Button>
        </div>
      </header>
      {!embedded && banner}
      <nav className="rg-tabs" aria-label="Rink guide">
        {tabs.map(([key, name, Icon]) => (
          <button
            key={key}
            type="button"
            aria-current={page === key ? "page" : undefined}
            onClick={() => showPage(key)}
          >
            <Icon size={18} aria-hidden="true" />
            {name}
          </button>
        ))}
      </nav>
      <Hockey
        id={id}
        active={page === "hockey"}
        selected={topic}
        select={(next) => show("hockey", next)}
      />
      {page === "services" && <Services id={id} />}
      {drawing && (arrival || page === "map") && (
        <div
          className="rg-layout"
          data-has-game={(!!game && !arrival) || undefined}
        >
          {game && !arrival && (
            <GameStops
              guide={guide}
              game={game}
              dest={dest}
              pick={pick}
              roomId={roomId}
              sheetId={sheetId}
            />
          )}
          <div className="rg-chart" ref={map}>
            <InteractiveMap
              drawing={drawing}
              title={arrival ? stop.name : place.name}
              active={highlighted}
              sheet={arrival || aerial ? undefined : sheetId}
              path={trace}
              narrowPath={!arrival && visible ? leg.narrowPath : undefined}
              aerial={
                aerial ? `${id === "angel" ? "everett" : id}.jpg` : undefined
              }
              label={(p) => pinLabel(survey, p)}
              onPick={pick}
              controls={
                arrival ? (
                  <DirectionsMode mode={mode} choose={choose} />
                ) : (
                  <Segmented
                    label="Map layer"
                    hideLabel
                    value={level}
                    onValueChange={(v) =>
                      setLayer(v === "upper" ? "upper" : "floor")
                    }
                    options={[
                      {
                        value: "floor",
                        label: id === "iceplex" ? "Level 1" : "Inside",
                      },
                      {
                        value: "upper",
                        label: id === "iceplex" ? "Level 2" : "Aerial",
                      },
                    ]}
                  />
                )
              }
              caption={
                <div className="rg-caption">
                  <span aria-live="polite">{caption}</span>
                  {aerial ? (
                    <AerialCredit />
                  ) : arrival && !survey.campus ? (
                    <StreetCredit />
                  ) : (
                    <button type="button" onClick={() => open("sources")}>
                      Sources
                    </button>
                  )}
                </div>
              }
            />
            <div className="rg-actions rg-shortcuts">
              {arrival ? (
                <Button onClick={returnInside}>Inside from {front.name}</Button>
              ) : (
                <>
                  <Button
                    variant="quiet"
                    onClick={() => open("rooms")}
                    aria-haspopup="dialog"
                  >
                    Locker rooms
                    <ChevronDown size={16} />
                  </Button>
                  {["desk", "wc1", "wc", "lift"]
                    .filter(
                      (k) =>
                        survey.places[k] && (id !== "angel" || k !== "desk"),
                    )
                    .map((k) => (
                      <Button variant="quiet" key={k} onClick={() => pick(k)}>
                        {stopAt(survey.places, k).name}
                      </Button>
                    ))}
                  {id === "iceplex" && (
                    <Button
                      variant="quiet"
                      onClick={() => showPhoto("ice")}
                      aria-haspopup="dialog"
                    >
                      See Rink 1
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="rg-route">
            {arrival ? (
              <>
                {origins.length > 1 ? (
                  <SelectField
                    label="From"
                    value={site}
                    onValueChange={(value) => visit(value)}
                    options={origins.map(([value, x]) => ({
                      value,
                      label: x.name,
                    }))}
                  />
                ) : (
                  <h2>{stop.name}</h2>
                )}
                <Travel id={id} mode={mode} />
              </>
            ) : (
              <>
                <div className="rg-route-top">
                  <h2>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => open("search")}
                    >
                      {place.name}
                      <ChevronDown size={18} aria-hidden="true" />
                    </button>
                  </h2>
                  {survey.doors.length > 1 && (
                    <SelectField
                      label="From"
                      value={from}
                      onValueChange={setFrom}
                      options={survey.doors.map((value) => ({
                        value,
                        label: stopAt(survey.places, value).name,
                      }))}
                    />
                  )}
                </div>
                {!visible && id === "iceplex" && (
                  <Button onClick={() => setLayer(floor)}>
                    Show Level {floor === "upper" ? 2 : 1}
                  </Button>
                )}
                <Steps way={leg} />
                {((id === "angel" && ["desk", "r1", "main"].includes(dest)) ||
                  (id === "everett" && ["r2", "arena"].includes(dest))) &&
                  (browse ? (
                    <Button onClick={() => browse(opposite)}>
                      {otherGuide}
                    </Button>
                  ) : (
                    <ActionLink
                      href={publicUrl(
                        publicRinkPath(opposite),
                        location.origin,
                      )}
                    >
                      {otherGuide}
                    </ActionLink>
                  ))}
              </>
            )}
          </div>
        </div>
      )}
      {embedded && banner}
      <footer className="rg-foot">
        {browse ? (
          <button type="button" onClick={() => browse()}>
            All Seattle rinks
          </button>
        ) : (
          <a href={publicUrl(publicRinkPath(), location.origin)}>
            All Seattle rinks
          </a>
        )}
        <button type="button" onClick={() => open("sources")}>
          Sources and credits · Dec 20, 2026
        </button>
      </footer>
      {panel && (
        <Sheet title={panels[panel]} onClose={close}>
          {panel === "hours" && <Hours id={id} />}
          {panel === "directions" && (
            <Directions guide={guide} mode={mode} choose={choose} />
          )}
          {panel === "directory" && <Directory active={id} />}
          {(panel === "search" || panel === "rooms") && (
            <Finder
              rooms={panel === "rooms"}
              guide={guide}
              survey={survey}
              onPick={pick}
            />
          )}
          {panel === "sources" && (
            <Credits id={id} evidence={survey.evidence} />
          )}
        </Sheet>
      )}
      {photo && (
        <Modal
          title={photoName(survey, isIce)}
          wide
          onClose={() => showPhoto(undefined)}
        >
          <div className="rg-details-stack">
            <img
              className="rg-photo"
              src={media(isIce ? "rink-1.webp" : survey.photo)}
              alt={isIce ? "Rink 1 seen from the bleachers" : survey.alt}
            />
            {!isIce && <p>{survey.landmark}</p>}
            {id === "iceplex" && <PhotoCredit index={isIce ? 1 : 0} />}
          </div>
        </Modal>
      )}
    </div>
  );
}
