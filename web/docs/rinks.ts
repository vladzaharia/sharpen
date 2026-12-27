import {
  publicRinkPath,
  RINK_GUIDES,
  type RinkGuide,
} from "../../src/core/rink-guides";
import type { TravelMode } from "../rinks/details/guide";
import { surveys } from "../rinks/maps/surveys";
import {
  chosenSite,
  placePath,
  sharePath,
  travelMode,
} from "../rinks/navigation";
import { hoursWord, rinkWords, roomNumber } from "../rinks/words";

/** What people call a way there, beside the name it has at the rink. */
const WAYS: Record<TravelMode, string> = {
  drive: "parking, park, car",
  transit: "transit, bus, train",
  walk: "walk",
  bike: "bike",
};

/** A heading of a guide: its name, what follows the guide's address, other words for it. */
export type Part = [name: string, at: string, words: string];

function parts(guide: RinkGuide): Part[] {
  const { id } = guide;
  const survey = surveys[id];
  const path = publicRinkPath(id);
  const at = (whole: string) => whole.slice(path.length);
  const own = chosenSite("drive", survey);
  const ways = Object.entries(survey.trips).sort(
    ([a], [b]) => Number(b === own) - Number(a === own),
  );
  const places = Object.entries(survey.places).filter(
    ([, place]) => !ways.some(([, trip]) => trip.name === place.name),
  );
  return [
    ...places.map(
      ([key, { name, hint, terms }]): Part => [
        name,
        at(placePath(id, undefined, key)),
        [
          // Which room is ours stands on the screens, so that is where a search leads.
          key === "roomArea" && "locker, lockers, locker room, locker rooms",
          !roomNumber(key) && hint,
          !roomNumber(key) && terms,
        ]
          .filter(Boolean)
          .join(", "),
      ],
    ),
    ...ways.map(([key, { name, hint }]): Part => {
      const mode = travelMode(key);
      return [
        name,
        at(sharePath(id, undefined, mode, key)),
        [WAYS[mode], hint].filter(Boolean).join(", "),
      ];
    }),
    [hoursWord(id), "?section=services", "hours, open"],
    ["Hockey", "?section=hockey", "stick and puck, drop in, league"],
  ];
}

/** Every rink with its headings, for the guides' search. */
export const rinkGuides = () =>
  RINK_GUIDES.map((guide) => {
    const { street, listed, poster } = rinkWords(guide.id);
    return {
      path: publicRinkPath(guide.id),
      title: guide.name,
      words: [poster.join(" "), guide.address, street, listed]
        .filter(Boolean)
        .join(", "),
      parts: parts(guide),
    };
  });
