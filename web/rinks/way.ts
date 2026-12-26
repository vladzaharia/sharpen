import { useState } from "react";
import type { RinkGuide, RinkGuideId } from "../../src/core/rink-guides";
import type { TravelMode } from "./details/guide";
import {
  type Drawing,
  type Layout,
  type Pin,
  type Point,
  pinLabel,
  type Survey,
  stopAt,
} from "./maps/model";
import { roomDestination, roomMarker, sheetDestination } from "./maps/rooms";
import {
  chosenSite,
  type GuideNavigation,
  placeIn,
  travelMode,
  tripFor,
} from "./navigation";
import type { Scene } from "./plan";
import { rinkPoint, rinkWords } from "./words";

export type Layer = "floor" | "upper";

/** Where a guide opens: at the room of a game, on a sheet, or where the rooms are posted. */
export function firstStop(
  guide: RinkGuide,
  survey: Survey,
  sheet?: number,
  room?: { label: string | null } | null,
) {
  if (room) return roomDestination(guide.id, survey, room.label);
  return (
    sheetDestination(guide, sheet) ??
    (guide.id === "angel"
      ? "r2"
      : guide.sheets.length === 1
        ? "r1"
        : "roomArea")
  );
}

const both = <T>(drawing: Layout<Drawing>, of: (d: Drawing) => T): T =>
  of(drawing.wide);

const said = (survey: Survey) => (pin: Pin) =>
  pinLabel(survey, pin).replaceAll(" · ", ", ");

/** The pictures of one rink: a floor with the way on it, the roof from the air, the streets. */
export function sceneOf({
  id,
  survey,
  layer,
  dest,
  chosen,
  from,
  site,
  arrival,
}: {
  id: RinkGuideId;
  survey: Survey;
  layer: Layer;
  dest: string;
  /** A place was picked. Until then its flag only stands lit. */
  chosen: boolean;
  from: string;
  site: string;
  arrival: boolean;
}): Scene {
  const say = said(survey);
  if (arrival) {
    const trip = stopAt(survey.trips, site);
    const drawing = survey.campus ?? trip.route;
    if (!drawing) throw new Error(`Missing streets ${site}`);
    return {
      kind: survey.campus ? "floor" : "streets",
      rink: `${id} ${site}`,
      name: rinkWords(id).poster.join(" "),
      drawing,
      say,
      pick: `@${site}`,
      lit: trip.entrance,
      trace: {
        wide: trip.path ?? drawing.wide.path,
        narrow: trip.path ?? drawing.narrow.path,
      },
    };
  }
  if (layer === "upper" && id !== "iceplex")
    return {
      kind: "aerial",
      rink: id,
      drawing: survey.upper,
      shot: `${id === "angel" ? "everett" : id}.jpg`,
      say,
      lit: from,
      from: both(
        survey.upper,
        ({ width, height }): Point => [width / 2, height / 2],
      ),
    };
  const place = stopAt(survey.places, dest);
  const way =
    from === survey.doors[1] && place.alternate ? place.alternate : place.way;
  const here = (place.upstairs ? "upper" : "floor") === layer;
  const mark = here ? roomMarker(id, dest) : way.transfer ? "lift" : undefined;
  return {
    kind: "floor",
    rink: id,
    level: layer === "upper" ? 2 : 1,
    drawing: survey[layer],
    say,
    pick: chosen ? mark : undefined,
    lit: chosen ? undefined : mark,
    trace: here
      ? { wide: way.path, narrow: way.narrowPath ?? way.path }
      : { wide: way.transfer, narrow: way.transfer },
    from: rinkPoint(id),
  };
}

/** The ways here of one kind, to choose between. A rink with a campus plan has a
 * button for each on the plan itself. */
export const tripChoices = (survey: Survey, mode: TravelMode) => {
  const keys = survey.campus
    ? []
    : Object.keys(survey.trips).filter((key) => travelMode(key) === mode);
  return keys.length > 1
    ? keys.map((id) => ({ id, name: stopAt(survey.trips, id).name }))
    : [];
};

/** What a guide shows and where every press leads. The address keeps the trip. */
export function useWay({
  guide,
  survey,
  sheet,
  room,
  navigation,
}: {
  guide: RinkGuide;
  survey: Survey;
  sheet?: number;
  room?: { label: string | null } | null;
  navigation: GuideNavigation;
}) {
  const { id } = guide;
  const { section, topic, show, choose } = navigation;
  // Links from before 2027 say "arrival".
  const arrival = section === "getting-here" || section === "arrival";
  const first = firstStop(guide, survey, sheet, room);
  const asked = arrival ? undefined : placeIn(survey, navigation.place);
  // The room of a game is where the guide opens, and no address names it.
  const selected = room && asked === first ? undefined : asked;
  const [layer, setLayer] = useState<Layer>();
  const [door, setDoor] = useState<string>(survey.doors[0]);
  const [kept, setKept] = useState(() => tripFor(survey, topic));
  const dest = selected ?? first;
  // Another place, or Back from one: the plan shows the level it is on.
  const [seen, setSeen] = useState(dest);
  if (seen !== dest) {
    setSeen(dest);
    setLayer(undefined);
  }
  const place = stopAt(survey.places, dest);
  const { mode, site } = arrival ? tripFor(survey, topic) : kept;
  const trip = stopAt(survey.trips, site);
  const from = arrival ? trip.entrance : door;
  const doors = survey.doors.filter((key) => survey.places[key]);
  const way =
    from === survey.doors[1] && place.alternate ? place.alternate : place.way;
  const shown = layer ?? (place.upstairs ? "upper" : "floor");

  function visit(next: string, by: TravelMode = travelMode(next)) {
    const to = stopAt(survey.trips, next);
    setKept({ mode: by, site: next });
    setDoor(to.entrance);
    show("getting-here", `${by}.${next}`);
  }
  function inside(at?: string) {
    if (arrival) {
      setKept({ mode, site });
      setDoor(at ?? trip.entrance);
      show("map");
    } else {
      if (at) setDoor(at);
      if (section) show("map");
      else choose();
    }
    setLayer(undefined);
  }
  function pick(key: string) {
    if (key.startsWith("@")) return visit(key.slice(1));
    const outside = arrival || (shown === "upper" && id !== "iceplex");
    if (outside && doors.includes(key)) return inside(key);
    let next = key;
    // Both rinks in Everett stand in one building, and each guide starts in its own.
    if (outside && (id === "angel" || id === "everett"))
      next = key === "arena" ? "r2" : key === "main" ? "r1" : key;
    if (!survey.places[next]) return;
    if (arrival) {
      setKept({ mode, site });
      setDoor(trip.entrance);
    }
    setLayer(undefined);
    if (next !== first || !room) choose(next);
    else if (section) show("map");
    else choose();
  }
  return {
    id,
    guide,
    survey,
    arrival,
    first,
    dest,
    place,
    way,
    from,
    door: stopAt(survey.places, from),
    doors,
    mode,
    site,
    trip,
    layer: shown,
    chosen: selected !== undefined,
    /** Level 2 is only looked at: the way there is the elevator. */
    upstairs: id === "iceplex" && shown === "upper" && !place.upstairs,
    scene: sceneOf({
      id,
      survey,
      layer: shown,
      dest,
      chosen: selected !== undefined || !!room?.label,
      from,
      site,
      arrival,
    }),
    setLayer(next: Layer) {
      if (arrival) inside();
      setLayer(next);
    },
    /** The other door this place has a way from. */
    swap: () =>
      setDoor(
        (from === survey.doors[1] ? survey.doors[0] : survey.doors[1]) ??
          survey.doors[0],
      ),
    travel: (by: TravelMode) => visit(chosenSite(by, survey), by),
    /** The ways here of the same kind, where there are several. */
    trips: tripChoices(survey, mode),
    arrive: () => visit(kept.site, kept.mode),
    visit,
    inside,
    pick,
    room() {
      choose();
      setLayer(undefined);
    },
  };
}
export type RinkWay = ReturnType<typeof useWay>;
