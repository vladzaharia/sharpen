import { Temporal } from "@js-temporal/polyfill";
import { publicHoliday } from "../../src/core/holidays";
import type { RinkGuideId } from "../../src/core/rink-guides";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { facilities } from "./details/facilities";
import type { Detail, GuideLink } from "./details/guide";
import type { SignName } from "./plan/signs";

export type Row = {
  title: string;
  /** The whole fact, as the rink states it. */
  text: string;
  links: GuideLink[];
  sign: SignName;
  short?: string;
  end?: string;
  /** Whoever does not read it stands there for nothing. */
  warning?: boolean;
};

/** One sign per meaning, and the same one as on the plan. */
const signs: Record<string, SignName> = {
  "32 Bar & Grill": "utensils",
  "After dark": "moon",
  "After the game": "car",
  "Arena office": "desk",
  "Before lunch": "utensils",
  "Breakaway Hockey": "sharpening",
  Changing: "restroom",
  "Changing and restrooms": "restroom",
  "Community skate counter": "desk",
  Equipment: "shirt",
  "Equipment and rentals": "shirt",
  "Equipment rental": "shirt",
  "First aid": "aid",
  "Food and water": "utensils",
  "Food nearby": "utensils",
  "Gear bags": "shirt",
  "Guest Services": "desk",
  "Kraken Team Store": "shop",
  "Locker rooms": "room",
  "Lost and found": "lost",
  "Oakes lobby": "door",
  "Off-ice training": "training",
  "On the Edge Café": "coffee",
  "Payment and Wi-Fi": "card",
  "Public skate rentals": "skate",
  "Rental skates": "skate",
  Restrooms: "restroom",
  "Restrooms and showers": "restroom",
  "Rink office": "desk",
  "Seattle Junior Hockey": "people",
  "Sensory support": "sensory",
  "Session payment": "card",
  Sharpening: "sharpening",
  "Skate rentals": "skate",
  "Skate sharpening": "sharpening",
  "Snack bar": "utensils",
  Starbucks: "coffee",
  "Step-free access": "accessible",
  "Stick and Puck": "hockey",
  "Two entrances": "door",
  "Viewing and sled hockey": "seat",
  "Visitor rooms": "room",
  "Warm lobby and bleachers": "seat",
  "Warm viewing lobby": "seat",
  "Watching a game": "seat",
  "Water and snacks": "water",
};

const eaten = new Set([
  "32 Bar & Grill",
  "Before lunch",
  "Food and water",
  "Food nearby",
  "On the Edge Café",
  "Snack bar",
  "Starbucks",
  "Water and snacks",
]);
const sold = new Set(["Kraken Team Store"]);

type Said = { short?: string; end?: string; warning?: boolean };

/** A few words from the rink's own sentence, and the price it states. */
const said: Partial<Record<RinkGuideId, Record<string, Said>>> = {
  iceplex: {
    "Skate sharpening": {
      short: "30 to 60 min, some days longer",
      end: "from $13.12",
    },
    "Rental skates": { short: "Hockey and figure, Y8 to 16" },
    "Kraken Team Store": { short: "Level 2" },
    Starbucks: { short: "Level 2" },
    "32 Bar & Grill": { short: "All ages" },
    "Water and snacks": { short: "Fountains in the hallway" },
    "Payment and Wi-Fi": { short: "Cards only" },
    "Guest Services": { short: "Check-in and lost items" },
    "First aid": { short: "Desk has supplies, staff have an AED" },
    "After dark": { short: "Evening escorts to your car" },
    "Step-free access": { short: "Elevator by the desk" },
    Restrooms: { short: "Near Rink 2 and upstairs" },
    "Sensory support": { short: "Sensory bags at the desk" },
    "Viewing and sled hockey": { short: "Wheelchair spots at Rink 1" },
  },
  lynnwood: {
    "Skate rentals": { end: "$5" },
    "Session payment": { warning: true },
  },
  kirkland: { "Public skate rentals": { end: "$6" } },
  renton: { "Public skate rentals": { end: "$6" } },
  snoqualmie: { "Public skate rentals": { end: "$6" } },
  everett: { "Skate rentals": { end: "$6" } },
  "kent-valley": { "Skate sharpening": { end: "$12.69" } },
};

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const named = weekdays.join("|");

/** The weekday in Seattle, 7 for Sunday. */
export const seattleDay = (now: Date) =>
  weekdays.indexOf(
    new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      timeZone: "America/Los_Angeles",
    }).format(now),
  ) + 1;

/** The usual hours do not hold in Seattle today. */
export const holidayHours = (now: Date) =>
  publicHoliday(
    Temporal.Instant.fromEpochMilliseconds(now.getTime())
      .toZonedDateTimeISO(DEFAULT_TIMEZONE)
      .toPlainDate(),
  );

/** Where each rink says what it does on a holiday, the likeliest first. */
const notices = [
  "Rink notices",
  "Rink hours",
  "Ice calendar",
  "Ice schedule",
  "Public skating",
  "Arena events",
];
export function noticeOf(id: RinkGuideId): GuideLink {
  const links = facilities[id].hours.flatMap(([, , ...links]) => links);
  for (const notice of notices) {
    const link = links.find(({ label }) => label === notice);
    if (link) return link;
  }
  throw new Error(`Missing notices ${id}`);
}

/** An early session or a season's box office is no closing time. */
const early = /^(?!12)\d+:\d\d\u00a0AM$/;
const span = /[\d:]+(?:\u00a0[AP]M)?\u2013([\d:]+\u00a0[AP]M|Midnight|Noon)/;
const days = new RegExp(`\\b(${named})(?:\u2013(${named}))?\\b`, "g");

/** When the sentence for this weekday says a facility closes. */
export function closes(hours: string | undefined, day: number) {
  for (const sentence of hours?.split(". ") ?? []) {
    const end = span.exec(sentence)?.[1];
    if (!end || /^During\b/.test(sentence) || early.test(end)) continue;
    if (/^Weekdays\b/.test(sentence) && day > 5) continue;
    const spans = [...sentence.matchAll(days)];
    const today = spans.some(
      ([, from = "", to = from]) =>
        day >= weekdays.indexOf(from) + 1 && day <= weekdays.indexOf(to) + 1,
    );
    if (today || !spans.length) return end;
  }
}

/** The facts about a building, on the shelves a person looks along. */
export function shelves(id: RinkGuideId, now: Date) {
  const day = seattleDay(now);
  const holiday = holidayHours(now);
  const row = ([title, text, ...links]: Detail): Row => {
    const { short, end, warning } = said[id]?.[title] ?? {};
    const until = holiday
      ? undefined
      : closes(hours.find(([name]) => name === title)?.[1], day);
    return {
      title,
      text,
      links,
      sign: signs[title] ?? "route",
      short,
      end: end ?? (until && `to ${until}`),
      warning,
    };
  };
  const { gear, visit, help, access, hours } = facilities[id];
  const bought = [...gear, ...visit];
  const only = (rows: Detail[], keep: (title: string) => boolean) =>
    rows.filter(([title]) => keep(title));
  return [
    {
      name: "Skates and gear",
      rows: [
        ...only(gear, (title) => !eaten.has(title)),
        ...only(visit, (title) => sold.has(title)),
      ],
    },
    {
      name: "Food and drink",
      rows: only(bought, (title) => eaten.has(title)),
    },
    {
      name: "At the rink",
      rows: only(visit, (title) => !eaten.has(title) && !sold.has(title)),
    },
    { name: "Help", rows: help },
    { name: "Access", rows: access },
  ]
    .filter(({ rows }) => rows.length)
    .map(({ name, rows }) => ({ name, rows: rows.map(row) }));
}
