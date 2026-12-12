import { tidyName } from "../groups";
import type {
  GroupRule,
  Pack,
  PackGroup,
  PlainRule,
  Region,
  Rink,
  SessionKind,
  SourceConfig,
} from "../types";

const REGIONS: Region[] = [
  { id: "vancouver", name: "Vancouver" },
  { id: "north-shore", name: "North Shore" },
  { id: "burnaby-new-west", name: "Burnaby and New Westminster" },
  { id: "tri-cities", name: "Tri-Cities" },
  { id: "ridge-meadows", name: "Ridge Meadows" },
  { id: "richmond", name: "Richmond" },
  { id: "delta", name: "Delta" },
  { id: "surrey-white-rock", name: "Surrey and White Rock" },
  { id: "langley", name: "Langley" },
];

// Vancouver Park Board arenas: one instance, every rink told apart by its location label.
const parkBoard = (
  facility: string,
  query: "puck" | "hockey",
  center: number,
): SourceConfig => ({
  adapter: "activenet",
  instance: "vancouver",
  centers: [center],
  ...(query === "hockey" ? { seriesCalendar: 3 } : {}),
  query,
  facility,
});
const parkBoardPage = (page: string) =>
  `https://vancouver.ca/parks-recreation-culture/${page}.aspx`;
const parkBoardRink = (
  id: string,
  name: string,
  facility: string,
  center: number,
  page: string,
): Rink => ({
  id,
  name,
  region: "vancouver",
  url: parkBoardPage(page),
  source: parkBoard(facility, "puck", center),
  dropIn: parkBoard(facility, "hockey", center),
});

const ubc: SourceConfig = {
  adapter: "ubc",
  location: "Doug Mitchell Thunderbird Sports Centre",
};

const westVan = (query: "puck" | "hockey"): SourceConfig => ({
  adapter: "activenet",
  instance: "westvanrec",
  query,
  facility: "Ice Arena",
});

const nvrc = (location: string, ...ids: [string, string][]): SourceConfig => ({
  adapter: "perfectmind",
  instance: "nvrc",
  listing: "courses",
  site: 23734,
  widget: "a28b2c65-61af-407f-80d1-eaa58f30a94a",
  calendar: "a1213731-2476-4eb7-9546-31627d57fd70",
  services: ids.map(([id, name]) => ({ id, name })),
  location,
});
const NVRC_HOCKEY: [string, string] = [
  "5e3e7376-e943-43c3-96ba-c46cc62eb89d",
  "Hockey Recreational Adult",
];
const NVRC_STICK_PUCK: [string, string] = [
  "1bde64a3-89e3-40dd-acf5-6de7faacb795",
  "Stick & Puck/Ringette",
];
const nvrcLink = (location: number) =>
  `https://www.nvrc.ca/drop-in-schedules?activity=475&location=${location}`;

const canlan = (facility: number, eventTypes: string[]): SourceConfig => ({
  adapter: "daysmart",
  company: "canlan",
  facility,
  eventTypes,
  roles: "plural",
});
const planetIce = (facility: number): SourceConfig => ({
  adapter: "daysmart",
  company: "planetice",
  facility,
  eventTypeId: "54",
});

const burnaby = (center: number): SourceConfig => ({
  adapter: "activenet",
  instance: "burnaby",
  centers: [center],
  categories: [28],
  types: [7],
  facility: "",
});
const BURNABY_LINK =
  "https://www.burnaby.ca/recreation-and-arts/activities-and-registration/daily-activities?activity_tid=656";
const burnabyRink = (
  id: string,
  name: string,
  center: number,
  facility: string,
  surfaces?: Rink["surfaces"],
): Rink => {
  const config = { ...burnaby(center), facility } as SourceConfig;
  return {
    id,
    name,
    region: "burnaby-new-west",
    url: BURNABY_LINK,
    source: config,
    dropIn: config,
    ...(surfaces ? { surfaces } : {}),
  };
};

const NEW_WEST = {
  adapter: "perfectmind",
  instance: "cityofnewwestminster",
  site: 23693,
  widget: "2edd14d7-7dee-4a06-85e1-e211553c48d5",
  calendar: "8008f9e0-3515-4bfd-8e14-b56cc27c5341",
} as const;
const NEW_WEST_STICK_PUCK_RING = {
  id: "4664a36e-8e3a-4b31-be45-4eea35e131c4",
  name: "Stick, Puck & Ring",
};
const NEW_WEST_STICK_PUCK_ADULT = {
  id: "7e1e0c81-0008-40fc-8206-c1c52b49ad6d",
  name: "Stick & Puck - Adult",
};
const NEW_WEST_HOCKEY = {
  id: "ac8a5836-e562-4388-9c90-4b25572d2460",
  name: "Ice Hockey - Adult",
};

const POIRIER = {
  adapter: "perfectmind",
  instance: "cityofcoquitlam",
  site: 23902,
  widget: "15f6af07-39c5-473e-b053-96653f77a406",
  calendar: "4f07c977-74de-46ab-9d0a-2397f83f254f",
  location: "Poirier Sport & Leisure Complex",
} as const;

const PORT_MOODY = {
  adapter: "perfectmind",
  instance: "cityofportmoody",
  site: 23909,
  widget: "15f6af07-39c5-473e-b053-96653f77a406",
  calendar: "da287199-756a-422e-8fbc-b2e5063b77f8",
  singleCalendar: true,
  services: [
    {
      id: "d8f9f80c-257c-478c-8fe3-53a7799cee0f",
      name: "Drop-in Stick & Puck & Hockey",
    },
  ],
  location: "Port Moody Recreation Complex",
} satisfies SourceConfig;

const RICHMOND = {
  adapter: "perfectmind",
  instance: "richmondcity",
  site: 23650,
  widget: "15f6af07-39c5-473e-b053-96653f77a406",
  calendar: "8bd697eb-ee1e-4067-b6bb-be1901a7753d",
  location: "Richmond Ice Centre",
} as const;

const delta = (location: string): SourceConfig => ({
  adapter: "perfectmind",
  instance: "cityofdelta",
  site: 24140,
  widget: "0da93182-93fb-4314-87bd-a8ba4ee9a4c9",
  calendar: "c9b7ca71-56dc-43e3-aec7-d976239a5660",
  location,
});
const DELTA_LINK =
  "https://www.delta.ca/parks-recreation/sports-activities/programs-registration/arenas";

const surrey = (location: string): SourceConfig => ({
  adapter: "perfectmind",
  instance: "cityofsurrey",
  site: 23615,
  widget: "b4059e75-9755-401f-a7b5-d7c75361420d",
  calendar: "7333623a-774c-4e63-aaac-b85a2cfbd17d",
  location,
});
const SURREY_LINK =
  "https://www.surrey.ca/parks-recreation/activities-registration/drop-schedules";
const surreyRink = (
  id: string,
  name: string,
  location: string,
  surfaces: Record<string, string>,
): Rink => ({
  id,
  name,
  region: "surrey-white-rock",
  url: SURREY_LINK,
  source: surrey(location),
  dropIn: surrey(location),
  surfaces,
});
/** Delta lists its one sheet as "<code> Arena Ice"; a rink with one sheet has no surface to name. */
const deltaSurfaces = (code: string) => ({ [`${code} Arena Ice`]: "" });

const LEC_VENUE = "the-arenas-at-langley-events-centre";

const rinks: Rink[] = [
  parkBoardRink(
    "britannia-arena",
    "Britannia Arena",
    "Britannia Rink",
    24,
    "britannia-rink",
  ),
  parkBoardRink(
    "hillcrest-arena",
    "Hillcrest Arena",
    "Hillcrest Rink",
    22,
    "hillcrest-rink",
  ),
  parkBoardRink(
    "killarney-arena",
    "Killarney Arena",
    "Killarney Rink",
    25,
    "killarney-rink",
  ),
  parkBoardRink(
    "kitsilano-arena",
    "Kitsilano Arena",
    "Kitsilano Rink",
    26,
    "kitsilano-rink",
  ),
  parkBoardRink(
    "kerrisdale-arena",
    "Kerrisdale Cyclone Taylor Arena",
    "Kerrisdale Cyclone Taylor Arena",
    23,
    "kerrisdale-cyclone-taylor-arena",
  ),
  parkBoardRink(
    "sunset-arena",
    "Sunset Arena",
    "Sunset Rink",
    27,
    "sunset-rink",
  ),
  parkBoardRink(
    "trout-lake-arena",
    "Trout Lake Arena",
    "Trout Lake Rink",
    28,
    "trout-lake-rink",
  ),
  parkBoardRink(
    "west-end-arena",
    "West End Arena",
    "West End Rink",
    9,
    "west-end-rink",
  ),
  {
    id: "ubc-thunderbird",
    name: "Doug Mitchell Thunderbird Sports Centre",
    region: "vancouver",
    url: "https://recreation.ubc.ca/ice/drop-in-ice/",
    source: ubc,
    dropIn: ubc,
    surfaces: {
      "Protrans Arena": "Protrans Arena",
      "Father Bauer Arena": "Father Bauer Arena",
    },
  },

  {
    id: "karen-magnussen-arena",
    name: "Karen Magnussen Arena",
    region: "north-shore",
    url: nvrcLink(592),
    source: nvrc(
      "Karen Magnussen Community Recreation Centre",
      NVRC_STICK_PUCK,
    ),
    dropIn: nvrc("Karen Magnussen Community Recreation Centre", NVRC_HOCKEY),
  },
  {
    id: "harry-jerome-arena",
    name: "Harry Jerome Arena",
    region: "north-shore",
    url: nvrcLink(1922),
    source: nvrc("Harry Jerome Community Recreation Centre", NVRC_STICK_PUCK),
  },
  {
    id: "canlan-north-shore",
    name: "Canlan Sports North Shore",
    region: "north-shore",
    url: "https://www.canlansports.com/",
    source: canlan(8, ["56"]),
    dropIn: canlan(8, ["56"]),
    surfaces: { "Rink 1": "Rink 1", "Rink 2": "Rink 2", "Rink 3": "Rink 3" },
  },
  {
    id: "west-vancouver-ice-arena",
    name: "West Vancouver Ice Arena",
    region: "north-shore",
    url: "https://www.activewestvanrec.ca/",
    source: westVan("puck"),
    dropIn: westVan("hockey"),
  },

  burnabyRink(
    "bill-copeland-sports-centre",
    "Bill Copeland Sports Centre",
    56,
    "Bill Copeland Sports Centre (BCS)",
  ),
  burnabyRink(
    "kensington-complex",
    "Kensington Complex",
    147,
    "Kensington Complex (KEN)",
  ),
  burnabyRink(
    "rosemary-brown-rec-centre",
    "Rosemary Brown Recreation Centre",
    180,
    "Rosemary Brown Recreation Centre (RBR)",
  ),
  {
    id: "canlan-scotia-barn",
    name: "Canlan Scotia Barn",
    region: "burnaby-new-west",
    url: "https://www.canlansports.com/locations/ca/bc/scotia-barn/",
    source: canlan(1, ["13", "56"]),
  },
  {
    id: "queens-park-arena",
    name: "Queen's Park Arena",
    region: "burnaby-new-west",
    url: "https://www.newwestcity.ca/parks-recreation/facilities/queens-park-arena",
    source: {
      ...NEW_WEST,
      services: [NEW_WEST_STICK_PUCK_ADULT],
      location: "Queen's Park Arena",
    },
    dropIn: {
      ...NEW_WEST,
      services: [NEW_WEST_HOCKEY],
      location: "Queen's Park Arena",
    },
  },
  {
    id: "moody-park-arena",
    name: "Moody Park Arena",
    region: "burnaby-new-west",
    url: "https://www.newwestcity.ca/drop-in",
    source: {
      ...NEW_WEST,
      services: [NEW_WEST_STICK_PUCK_RING],
      location: "Moody Park Arena",
    },
  },

  {
    id: "poirier-complex",
    name: "Poirier Sport and Leisure Complex",
    region: "tri-cities",
    url: "https://www.coquitlam.ca/384/Poirier-Sport-and-Leisure-Complex",
    source: {
      ...POIRIER,
      services: [
        {
          id: "de538195-bc6f-4de8-95c0-f38c64f42488",
          name: "Drop In Stick, Ring, Puck",
        },
      ],
    },
    dropIn: {
      ...POIRIER,
      services: [
        { id: "68601afe-db4d-47a0-b055-205dd1059d0b", name: "Drop In Hockey" },
      ],
    },
  },
  {
    id: "planet-ice-coquitlam",
    name: "Planet Ice Coquitlam",
    region: "tri-cities",
    url: "https://planetice.ca/",
    source: planetIce(3),
    surfaces: {
      "Rink #1": "Rink 1",
      "Rink #2": "Rink 2",
      "Rink #3": "Rink 3",
      "Rink #4": "Rink 4",
    },
  },
  {
    id: "port-coquitlam-cc",
    name: "Port Coquitlam Community Centre",
    region: "tri-cities",
    url: "https://www.portcoquitlam.ca/media/file/public-skate-schedule",
    source: {
      adapter: "activenet",
      instance: "cityofportcoquitlam",
      categories: [49],
      facility: "Port Coquitlam Cmty Centre",
      aliases: ["Arena 1", "Arena 2 (Green)", "Arena 3 (Purple)"],
      goalieSuffix: " (18+)",
    },
    dropIn: {
      adapter: "activenet",
      instance: "cityofportcoquitlam",
      categories: [49],
      facility: "Port Coquitlam Cmty Centre",
      aliases: ["Arena 1", "Arena 2 (Green)", "Arena 3 (Purple)"],
      goalieSuffix: " (18+)",
    },
  },
  {
    id: "port-moody-rec-complex",
    name: "Port Moody Recreation Complex",
    region: "tri-cities",
    url: "https://www.portmoody.ca/parks-recreation-and-environment/recreation/ice-sports/public-skating/",
    source: PORT_MOODY,
    dropIn: PORT_MOODY,
    surfaces: {
      "Rec.Complex - Arena 1": "Arena 1",
      "Rec.Complex - Arena 2": "Arena 2",
    },
  },

  {
    id: "planet-ice-maple-ridge",
    name: "Planet Ice Maple Ridge",
    region: "ridge-meadows",
    url: "https://planetice.ca/maple-ridge/programs/",
    source: planetIce(4),
    surfaces: { "PIMR Rink 2": "Rink 2" },
  },

  {
    id: "richmond-ice-centre",
    name: "Richmond Ice Centre",
    region: "richmond",
    url: "https://www.richmond.ca/parks-recreation/about/arenas.htm",
    source: RICHMOND,
    dropIn: RICHMOND,
    surfaces: {
      "Registered Visits - Coliseum": "Coliseum",
      "Registered Visits - Forum": "Forum",
      "Registered Visits - Gardens": "Gardens",
      "Registered Visits - Igloo": "Igloo",
      "Registered Visits - Pond": "Pond",
    },
  },

  {
    id: "sungod-rec-centre",
    name: "Sungod Recreation Centre",
    region: "delta",
    url: DELTA_LINK,
    source: delta("Sungod Recreation Centre"),
    surfaces: deltaSurfaces("SRC"),
  },
  {
    id: "ladner-leisure-centre",
    name: "Ladner Leisure Centre",
    region: "delta",
    url: DELTA_LINK,
    source: delta("Ladner Leisure Centre"),
    surfaces: deltaSurfaces("LLC"),
  },
  {
    id: "south-delta-rec-centre",
    name: "South Delta Recreation Centre",
    region: "delta",
    url: DELTA_LINK,
    source: delta("South Delta Recreation Centre"),
    dropIn: delta("South Delta Recreation Centre"),
    surfaces: deltaSurfaces("SDRC"),
  },
  {
    id: "north-delta-rec-centre",
    name: "North Delta Recreation Centre",
    region: "delta",
    url: DELTA_LINK,
    dropIn: delta("North Delta Recreation Centre & Outdoor Pool"),
    surfaces: deltaSurfaces("NDRC"),
  },
  {
    id: "planet-ice-delta",
    name: "Planet Ice Delta",
    region: "delta",
    url: "https://planetice.ca/delta/programs/",
    source: planetIce(5),
  },

  surreyRink(
    "surrey-sport-leisure-complex",
    "Surrey Sport and Leisure Complex",
    "Surrey Sport and Leisure Complex - Arenas",
    {
      "SSLCAr - Ice Rink 1 - Zone A": "Rink 1 zone A",
      "SSLCAr - Ice Rink 1 - Zone B": "Rink 1 zone B",
      "SSLCAr - Ice Rink 2": "Rink 2",
    },
  ),
  surreyRink(
    "north-surrey-sport-ice-complex",
    "North Surrey Sport and Ice Complex",
    "North Surrey Sport and Ice Complex",
    {
      "NSSIC - Ice Rink 1": "Rink 1",
      "NSSIC - Ice Rink - Zone 2A": "Rink 2 zone A",
      "NSSIC - Ice Rink - Zone 2B": "Rink 2 zone B",
    },
  ),
  surreyRink(
    "cloverdale-sport-ice-complex",
    "Cloverdale Sport and Ice Complex",
    "Cloverdale Sport and Ice Complex",
    {
      "CSIC - Ice Rink 1": "Rink 1",
      "CSIC - Ice Rink - Zone 1A": "Rink 1 zone A",
      "CSIC - Ice Rink - Zone 1B": "Rink 1 zone B",
    },
  ),
  surreyRink("cloverdale-arena", "Cloverdale Arena", "Cloverdale Arena", {
    "CAr - Ice Rink": "Rink",
    "CAr - Ice Rink - Zone A": "Rink zone A",
    "CAr - Ice Rink - Zone B": "Rink zone B",
  }),
  surreyRink("newton-arena", "Newton Arena", "Newton Arena", {
    "NAr - Ice Rink": "",
  }),
  surreyRink("south-surrey-arena", "South Surrey Arena", "South Surrey Arena", {
    "SSAr - Ice Rink": "",
  }),

  {
    id: "canlan-langley",
    name: "Canlan Sports Langley Twin Rinks",
    region: "langley",
    url: "https://www.canlansports.com/locations/ca/bc/langley-twin-rinks/",
    source: canlan(2, ["56"]),
    dropIn: canlan(2, ["56"]),
    surfaces: { "Rink 1": "Rink 1", "Rink 2": "Rink 2" },
  },
  {
    id: "george-preston-rec-centre",
    name: "George Preston Recreation Centre",
    region: "langley",
    url: "https://www.tol.ca/parks-recreation/skating",
    source: {
      adapter: "perfectmind",
      instance: "tol",
      site: 23784,
      widget: "9df8cfdc-4bb7-44ef-9675-f52f350f8251",
      calendar: "cf49c042-3bfa-4624-bcc9-2151e004d44a",
      singleCalendar: true,
      location: "George Preston Recreation Centre",
    },
  },
  {
    id: "langley-events-centre",
    name: "Langley Events Centre",
    region: "langley",
    url: "https://www.langleyeventscentre.com/communityprogramming",
    source: {
      adapter: "showpass",
      venue: LEC_VENUE,
      q: "stick puck arenas",
    },
    dropIn: {
      adapter: "showpass",
      venue: LEC_VENUE,
      q: "langley events centre hockey",
    },
  },
];

const GROUPS: PackGroup[] = [
  { kind: "stick-puck", group: "family", name: "Family" },
  { kind: "drop-in", group: "family", name: "Family" },
  { kind: "stick-puck", group: "youth", name: "Kids and youth" },
  { kind: "drop-in", group: "youth", name: "Kids and youth" },
  { kind: "stick-puck", group: "women", name: "Women and gender diverse" },
  { kind: "drop-in", group: "women", name: "Women and gender diverse" },
  { kind: "stick-puck", group: "toonie", name: "Toonie" },
  { kind: "drop-in", group: "toonie", name: "Toonie" },
  { kind: "drop-in", group: "30-40", name: "30+ and 40+ hockey" },
  { kind: "drop-in", group: "seniors", name: "Seniors hockey (50+)" },
  { kind: "drop-in", group: "para", name: "Para and sledge hockey" },
  { kind: "drop-in", group: "skills", name: "Skills and learn to play" },
  { kind: "drop-in", group: "fun", name: "Adult fun hockey" },
];

const FAMILY =
  /family|parent (and|&) tot|parent participation|parent and child|adult and child|tot and parent/i;
const YOUTH =
  /under 12|\byouth\b|children|elementary|teen|8-17|13-17|10-17|13-18|6-18|5-8y|9-11y|12y\+?|ages? (0|6|13)-/i;
const WOMEN = /women|female|gender diverse/i;
const TOONIE = /toonie/i;
const PUCK_OR_HOCKEY = /hockey|puck/i;
const THIRTY_FORTY = /\b(30|40) ?\+/i;
const SENIORS = /\b(50|55|60|65|70)\s?(yrs\s?)?\+|senior/i;
const PARA = /para hockey|sledge/i;
const SKILLS = /skills (and|&) drills|learn to play/i;
const FUN = /adult fun hockey/i;

const both = (group: string, test: GroupRule["test"]): GroupRule[] =>
  (["stick-puck", "drop-in"] as SessionKind[]).map((kind) => ({
    kind,
    group,
    test,
  }));
const dropIn = (group: string, test: GroupRule["test"]): GroupRule => ({
  kind: "drop-in",
  group,
  test,
});

/** First rule wins, in the order of the groups. */
const RULES: GroupRule[] = [
  ...both("family", (t) => FAMILY.test(t)),
  ...both("youth", (t) => YOUTH.test(t)),
  ...both("women", (t) => WOMEN.test(t)),
  ...both("toonie", (t) => TOONIE.test(t) && PUCK_OR_HOCKEY.test(t)),
  dropIn("30-40", (t) => THIRTY_FORTY.test(t)),
  dropIn("seniors", (t) => SENIORS.test(t)),
  dropIn("para", (t) => PARA.test(t)),
  dropIn("skills", (t) => SKILLS.test(t)),
  dropIn("fun", (t) => FUN.test(t)),
];

/** Skating, lessons, other sports and rooms: never a session of either kind. A hockey lesson that is a per-day drop-in is a session. */
const NEVER: RegExp[] = [
  /\bpublic skat/i,
  /\badult skate\b/i,
  /\btoonie skate\b/i,
  /\bsanta skate\b/i,
  /\bholiday skate\b/i,
  /\bfamily skate\b/i,
  /\bfamily play and skate\b/i,
  /\beveryone welcome skate\b/i,
  /\bwinter wonderland\b/i,
  /\bplaytime on ice\b/i,
  /\bplay\s?skate\b/i,
  /\bfigure skat/i,
  /\bcompetitive dance\b/i,
  /\blearn to skate\b/i,
  /\bhockey lessons\b(?!.*drop-?in)/i,
  /\bhockey basics\b/i,
  /\bpower skating\b/i,
  /\btot and parent hockey\b/i,
  /\bringette\b/i,
  /\bball hockey\b/i,
  /\bfloor hockey\b/i,
  /\bsportball\b/i,
  /^\s*LR\s*\d+|\bdressing room\b|\bDR\s*#\s*\d+/i,
  /\bsub[\s-]*goalie/i,
];

/** A title that does not say stick and puck (or shoot and score). */
const NOT_STICK_PUCK =
  /^(?!.*\bstick\b.*\bpuck\b|.*\bpuck\b.*\bstick\b|.*\bshoot\b.*\bscore\b)/i;
/** A title that names neither hockey nor shinny. */
const NOT_HOCKEY = /^(?!.*\b(?:hockey|shinny)\b)/i;

const WEEKDAY = "(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?";
const CLOCK = "\\d{1,2}(?::\\d{2})?\\s*(?:[ap]m)?";
const NAME_STEPS: [RegExp, string][] = [
  // What the booking sites wrap around a name: their own prefix, the rink, the day and time.
  [/^reserve in advance:\s*/i, ""],
  [/^registered visit\s*-\s*/i, ""],
  [/^[^-]*\b(?:arena|rink)\s*-\s*/i, ""],
  [/^(?:drop[- ]?in hockey|hockey lessons|skating|skate)\s*[:-]\s*/i, ""],
  [
    new RegExp(
      `\\s*-?\\s*\\b${WEEKDAY}\\s+${CLOCK}(?:\\s*-\\s*${CLOCK})?\\s*$`,
      "i",
    ),
    "",
  ],
  [new RegExp(`\\s*\\(\\s*${WEEKDAY}\\s*\\)\\s*$`, "i"), ""],
  [/\s*-\s*arena\s*\d+\s*$/i, ""],
  [/\|/g, ""],
  [/\b(?:karen magnussen|harry jerome|canlan)\b/gi, ""],
  // The role: goalies and players are one session.
  [/\s*-\s*(?:players?|goalies?)\b/gi, ""],
  [/\(\s*(?:players?|goalies?)(?:\s+only)?\s*\)|\bgoalies?\b/gi, ""],
  [/\([^)]*equipment[^)]*\)/gi, ""],
  // Adult is the plain audience, and "drop in" is the kind.
  [/\(\s*ages?\s*(?:18|19)\s*\+\s*\)|\b(?:18|19)\s*(?:yrs?|y)?\s*\+/gi, ""],
  [/\s+-\s+adults?\s*$/i, ""],
  [/\bdrop[- ]?in\b/gi, ""],
  // An audience reads after the sport: "Senior hockey (60+)", "Youth ice hockey".
  [/^\s*(\S+)\s*\(\s*ages?\s*(\d+\+)\s*\)\s*(.*)$/i, "$1 $3 ($2)"],
  [/^\s*(.+?)\s+-\s+youth\s*$/i, "Youth $1"],
  [/\s+-\s+(?=\d)/g, " "],
  [/(\w)\+(?=\w)/g, "$1 + "],
  [/\b(\d+) \+/g, "$1+"],
];

/** A title as the sites write it, reduced to the name a person knows: no rink, day or time, role or site wording; sentence case. */
const vancouverName = (title: string): string => {
  let name = /[a-z]/.test(title) ? title : title.toLowerCase();
  for (const [from, to] of NAME_STEPS) name = name.replace(from, to);
  name = name
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-:|·/]+|[\s\-:|·/]+$/g, "");
  return tidyName(name.charAt(0).toUpperCase() + name.slice(1));
};

/** The adult drop-in with no group. "Evening hockey", "Noon hour" and "Shinny" are the plain one at their rink, and their name says which. */
const PLAIN: PlainRule[] = [
  {
    test: /^(adult )?(hockey|public hockey|recreational hockey|ice hockey)$/i,
  },
  {
    test: /^(adult )?(noon hockey|noon hour|evening hockey|weekend hockey|early morning hockey|shinny)$|^early morning adult hockey$/i,
    named: true,
  },
];

export const VANCOUVER: Pack<"vancouver"> = {
  id: "vancouver",
  name: "Vancouver",
  timeZone: "America/Vancouver",
  companies: { canlan: "Canlan", planetice: "Planet Ice" },
  // A day with a team tracked on both DaySmart companies is about 290 requests.
  dailyBudget: 480,
  hostDaily: {
    default: 40,
    // Four ActiveNet sites share one host: a day of paged searches is about 100 requests.
    hosts: {
      "anc.ca.apm.activecommunities.com": 170,
      // Session reads and an hourly league read for each of two tracked companies: about 80 requests.
      "api.daysmartrecreation.com": 140,
    },
  },
  refreshMs: { spots: 21_600_000, plain: 21_600_000 },
  regions: REGIONS,
  rinks,
  groups: GROUPS,
  rules: RULES,
  plain: PLAIN,
  dropInName: vancouverName,
  never: {
    // A DaySmart event type holds both kinds, so each kind admits only the titles that say so: Stick and Puck says stick and puck, a drop-in says hockey or shinny.
    "stick-puck": [...NEVER, /\bshinny\b/i, NOT_STICK_PUCK],
    "drop-in": [
      ...NEVER,
      /\bstick\b[\s,]*(?:&|and|n)?\s*puck\b|\bshoot\s*(?:&|and)\s*score\b/i,
      NOT_HOCKEY,
    ],
  },
};
