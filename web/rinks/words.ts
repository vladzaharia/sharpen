import type { RinkGuide, RinkGuideId } from "../../src/core/rink-guides";
import type { TravelMode } from "./details/guide";
import { travel } from "./details/travel";
import { type Drawing, type Layout, media, type Pin } from "./maps/model";
import type { SignName } from "./plan/signs";

/** The short words of a rink: its poster, its flag on the map, where the rooms are posted. */
type Short = {
  over?: string;
  poster: string[];
  flag?: string;
  check: string;
  fact: string;
  /** The corner people know it by, which a search finds. */
  street?: string;
  /** Its own door, where another rink has the same address. */
  doors?: string;
  /** Initials the game listings call it, which a search finds. */
  listed?: string;
};
const shorts: Record<RinkGuideId, Short> = {
  iceplex: {
    poster: ["Iceplex"],
    check: "Screens by Rinks 2 and 3",
    fact: "3 rinks",
    listed: "KCI",
  },
  kirkland: {
    over: "Sno-King",
    poster: ["Kirkland"],
    check: "Screens by the entrance",
    fact: "1 rink",
  },
  renton: {
    over: "Sno-King",
    poster: ["Renton"],
    check: "Screens, or ask at the window",
    fact: "2 rinks",
  },
  snoqualmie: {
    over: "Sno-King",
    poster: ["Snoqualmie"],
    check: "Screens by the entrance",
    fact: "2 rinks",
  },
  olympicview: {
    poster: ["Olympicview"],
    check: "Screens, or ask arena staff",
    fact: "1 rink",
  },
  lynnwood: {
    poster: ["Lynnwood"],
    check: "Screens, or ask at the front desk",
    fact: "1 rink",
  },
  everett: {
    poster: ["Everett"],
    check: "Screens, or ask at the skate counter",
    fact: "1 rink",
    street: "Hewitt and Broadway, Everett",
    doors: "Broadway\u00a0doors",
  },
  angel: {
    poster: ["Angel of", "the Winds"],
    check: "Screens, or ask at the skate counter",
    fact: "1 rink",
    street: "Hewitt and Oakes, Everett",
    doors: "Oakes\u00a0lobby",
  },
  "kent-valley": {
    poster: ["Kent Valley"],
    check: "Screens in the lobby",
    fact: "1 rink",
  },
  showare: {
    poster: ["ShoWare"],
    check: "Screens, or ask the organizer",
    fact: "1 rink",
  },
};
export const rinkWords = (id: RinkGuideId) => shorts[id];

/** Each rink on the map: its point, where its flag hangs and by which end. */
const spots: [RinkGuideId, number, number, number, number, "start" | "end"][] =
  [
    ["angel", 362, 120, 312, 184, "end"],
    ["everett", 362, 120, 424, 184, "start"],
    ["lynnwood", 254, 329, 334, 290, "start"],
    ["olympicview", 250, 359, 224, 382, "end"],
    ["kirkland", 388, 447, 474, 436, "start"],
    ["iceplex", 253, 478, 196, 512, "end"],
    ["snoqualmie", 659, 717, 676, 634, "end"],
    ["renton", 435, 763, 372, 756, "end"],
    ["kent-valley", 313, 900, 260, 906, "end"],
    ["showare", 329, 898, 400, 912, "start"],
  ];
const region: Drawing = {
  width: 800,
  height: 1000,
  image: media("seattle.svg"),
  pins: spots.map(
    ([id, px, py, x, y, anchor]): Pin => ({
      id,
      style: "town",
      x,
      y,
      width: 0,
      height: 0,
      text: shorts[id].poster.join(" "),
      to: [px, py],
      anchor,
    }),
  ),
};
export const REGION: Layout<Drawing> = { wide: region, narrow: region };
export const rinkPoint = (id: string): [number, number] | undefined => {
  const spot = spots.find(([rink]) => rink === id);
  return spot && [spot[1], spot[2]];
};

/** A name on two lines when one line would make it small. */
export function halves(name: string): string[] {
  if (name.length <= 13 || !name.includes(" ")) return [name];
  const words = name.split(" ");
  const cuts = words.slice(1).map((_, index) => {
    const lines = [
      words.slice(0, index + 1).join(" "),
      words.slice(index + 1).join(" "),
    ];
    return { lines, longest: Math.max(...lines.map(({ length }) => length)) };
  });
  return cuts.reduce((best, cut) => (cut.longest < best.longest ? cut : best))
    .lines;
}

export const roomNumber = (place: string) => /^l(\d+)$/.exec(place)?.[1];

/** What stands in poster letters over the way to a place. */
export function placePoster(place: string, name: string) {
  const room = roomNumber(place);
  if (room) return [`Room ${room}`];
  if (place === "roomArea") return ["Screens"];
  return halves(name);
}

/** The room of a game, said first where the plan has no numbered door for it. */
export function gamePoster(
  place: string,
  name: string,
  label: string | null | undefined,
) {
  const posted = label?.trim();
  if (!posted || roomNumber(place)) return placePoster(place, name);
  const number = /^(?:(?:lr|locker\s*room|room)\s*)?[-#:.]?\s*(\d{1,2})$/i.exec(
    posted,
  );
  return number ? [`Room ${number[1]}`] : halves(posted);
}

export const upToComma = (text: string) => text.split(/, | · /)[0] ?? text;

/** "East entrance C" and "Door C" are both said as "door C". */
export const doorName = (name: string) =>
  name.replace(/^(?:Door|(?:East|West) entrance) (?=[A-Z]$)/, "door ");

const started: Record<TravelMode, string> = {
  drive: "Park",
  transit: "Get off",
  walk: "Come up",
  bike: "Lock up",
};
export const tripSign = (site: string, mode: TravelMode): SignName =>
  mode === "transit"
    ? site === "rail"
      ? "train"
      : "bus"
    : mode === "walk"
      ? "walk"
      : mode === "bike"
        ? "bike"
        : "car";
export function tripLine(site: string, mode: TravelMode, door: string) {
  const first =
    mode === "drive" && site === "drop" ? "Drop off" : started[mode];
  return `${first}, then ${doorName(door)}`;
}

const signs: [RegExp, SignName][] = [
  [/accessible|elevator|ramp/i, "accessible"],
  [/\b(?:lots?|park(?:ing)?|garage|stalls?|plate|free)\b/i, "parking"],
  [/metro|bus|transit|shuttle/i, "bus"],
  [/station|link|rail|train/i, "train"],
  [/\b(?:evenings?|nights?|late)\b/i, "moon"],
  [/pickup|pick up|drop/i, "car"],
  [/bike|rack|trail/i, "bike"],
  [/walk|foot|path/i, "walk"],
  [/lobby|entrance|door/i, "door"],
];
export const factSign = (title: string): SignName =>
  signs.find(([words]) => words.test(title))?.[1] ?? "route";

/** What people ask at Guest Services, each with its sign. */
export const deskFacts: { text: string; sign: SignName }[] = [
  { text: "Sharpening", sign: "sharpening" },
  { text: "Check-in", sign: "badge" },
  { text: "First aid", sign: "aid" },
  { text: "Lost and found", sign: "lost" },
];

/** The first things to know about a way here, without the one the poster says. */
export const tripFacts = (id: RinkGuideId, mode: TravelMode, name: string) =>
  travel[id][mode]
    .map(([title]) => title)
    .filter((title) => title.toLowerCase() !== name.toLowerCase())
    .slice(0, 4);

const rail: [keys: string[], label: string][] = [
  [["desk"], "Desk"],
  [["wc1", "wc"], "Restrooms"],
  [["shop"], "Shop"],
  [["coffee"], "Coffee"],
  [["cafe"], "Café"],
  [["grill"], "Grill"],
  [["seats"], "Seats"],
  [["score"], "Score"],
  [["aid"], "First aid"],
  [["pickup"], "Pickup"],
  [["dropoff"], "Drop-off"],
  [["lift"], "Elevator"],
  [["bench"], "Viewing"],
];
/** The signs between the plan and the block under it: the first five the rink has. The
 * locker rooms stand between the desk and restrooms and the others. */
export function railPlaces(id: RinkGuideId, places: Record<string, unknown>) {
  const all = rail
    .flatMap(([keys, label]) => {
      const place = keys.find((key) => Object.hasOwn(places, key));
      // At Angel of the Winds the counter is the arena's own, on another street.
      return place && !(id === "angel" && place === "desk")
        ? [{ id: place, label }]
        : [];
    })
    .slice(0, 5);
  const near = ({ label }: { label: string }) =>
    label === "Desk" || label === "Restrooms";
  return [all.filter(near), all.filter((place) => !near(place))] as const;
}

/** Street, then town. */
export function addressLines(guide: RinkGuide): [string, string] {
  const [street = guide.address, ...town] = guide.address.split(", ");
  return [street, town.join(", ")];
}
export const rinkCount = ({ sheets: { length } }: RinkGuide) =>
  length > 1 ? `${length} rinks` : "";
/** Street and town, the way they stand under a name in a list. Two rinks with one address add their doors. */
export const shortAddress = (guide: RinkGuide) =>
  [...guide.address.split(", ").slice(0, 2), shorts[guide.id].doors]
    .filter(Boolean)
    .join(", ");

/** These rinks print their public hours nowhere; they have a schedule. */
export const hoursWord = (id: RinkGuideId) =>
  shorts[id].over ? "Schedule" : "Hours";
export const hoursSign = (id: RinkGuideId): SignName =>
  shorts[id].over ? "calendar" : "hours";

const plain = (text: string) => text.toLowerCase().replaceAll("-", " ").trim();
/** The rinks a search leaves. */
export const foundRinks = (guides: readonly RinkGuide[], wanted: string) =>
  guides.filter((guide) =>
    plain(
      [
        guide.name,
        shorts[guide.id].poster.join(" "),
        guide.id,
        guide.address,
        shorts[guide.id].street ?? "",
        ...guide.sheets,
        shorts[guide.id].listed ?? "",
      ].join(" "),
    ).includes(plain(wanted)),
  );
