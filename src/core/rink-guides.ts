import { playerPaths } from "./player-paths";

/** Public arrival choices. Two sheets in Everett share a postal address but
 * have different entrances, contacts and event instructions. */
export const RINK_GUIDES = [
  {
    id: "iceplex",
    name: "Kraken Community Iceplex",
    address: "10601 5th Ave NE, Seattle, WA 98125",
    phone: "+12062797770",
    checkIn: "Check the screens outside Rinks 2 and 3.",
    sheets: ["Rink 1 · Starbucks", "Rink 2 · Smartsheet", "Rink 3 · VMFH"],
  },
  {
    id: "kirkland",
    name: "Sno-King Kirkland",
    address: "14326 124th Ave NE, Kirkland, WA 98034",
    phone: "+14252548750",
    checkIn: "Check the screens near the entrance.",
    sheets: ["Kirkland Ice"],
  },
  {
    id: "renton",
    name: "Sno-King Renton",
    address: "12620 164th Ave SE, Renton, WA 98059",
    phone: "+14252548750",
    checkIn: "Check the screens or ask at the information window.",
    sheets: ["Large Ice", "Small Ice"],
  },
  {
    id: "snoqualmie",
    name: "Sno-King Snoqualmie",
    address: "35323 SE Douglas St, Snoqualmie, WA 98065",
    phone: "+14252548750",
    checkIn: "Check the screens near the entrance.",
    sheets: ["Rink A", "Rink B"],
  },
  {
    id: "olympicview",
    name: "Olympicview Arena",
    address: "22202 70th Ave W, Mountlake Terrace, WA 98043",
    phone: "+14256729012",
    checkIn: "Check the screens or ask arena staff.",
    sheets: ["Olympicview"],
  },
  {
    id: "lynnwood",
    name: "Lynnwood Ice Center",
    address: "19803 68th Ave W, Lynnwood, WA 98036",
    phone: "+14256409999",
    checkIn: "Check the screens or ask at the front desk.",
    sheets: ["Lynnwood"],
  },
  {
    id: "everett",
    name: "Everett Community Ice Rink",
    address: "2000 Hewitt Ave, Everett, WA 98201",
    phone: "+14253222653",
    checkIn: "Check the screens or ask at the skate counter.",
    sheets: ["Community Rink"],
  },
  {
    id: "angel",
    name: "Angel of the Winds Arena",
    address: "2000 Hewitt Ave, Everett, WA 98201",
    phone: "+14253222600",
    checkIn:
      "Check the screens or ask the skate counter about Main Rink access.",
    sheets: ["Main Rink"],
  },
  {
    id: "kent-valley",
    name: "Kent Valley Ice Centre",
    address: "6015 S 240th St, Kent, WA 98032",
    phone: "+12538502400",
    checkIn: "Check the screens in the lobby.",
    sheets: ["Kent Valley"],
  },
  {
    id: "showare",
    name: "accesso ShoWare Center",
    address: "625 W James St, Kent, WA 98032",
    phone: "+12538566777",
    checkIn: "Check the screens or ask the organizer.",
    sheets: ["Main ice"],
  },
] as const;

export type RinkGuide = (typeof RINK_GUIDES)[number];
export type RinkGuideId = RinkGuide["id"];
const byId = new Map<string, RinkGuide>(RINK_GUIDES.map((r) => [r.id, r]));

export function rinkGuide(id: RinkGuideId): RinkGuide {
  const guide = byId.get(id);
  if (!guide) throw new Error("Unknown rink guide");
  return guide;
}
export function guideId(value?: string): RinkGuideId | undefined {
  return value ? byId.get(value)?.id : undefined;
}

export function publicRinkPath(id?: RinkGuideId, sheet?: number) {
  if (!id) return "/rinks";
  const surfaces = rinkGuide(id).sheets;
  const selected = sheet && surfaces.length > 1 && surfaces[sheet - 1];
  return `/rinks/${id}${selected ? `?sheet=${sheet}` : ""}`;
}
export const gameRinkPath = (gameId: string) =>
  `${playerPaths.games}/${encodeURIComponent(gameId)}?tab=rink`;

const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
// Match named facilities at the start of the rink field. A bare sheet label,
// city shared by two venues, team name or street address cannot identify a guide.
const venues: [RinkGuideId, RegExp][] = [
  ["iceplex", /^(?:kraken(?: community)? iceplex|kci|iceplex)(?: |$)/],
  ["kirkland", /^(?:(?:sno ?king(?: ice arenas?)? |sk )?kirkland)(?: |$)/],
  ["renton", /^(?:(?:sno ?king(?: ice arenas?)? |sk )?renton)(?: |$)/],
  ["snoqualmie", /^(?:(?:sno ?king(?: ice arenas?)? |sk )?snoqualmie)(?: |$)/],
  ["olympicview", /^(?:olympic ?view(?: (?:ice )?arena)?|ova)(?: |$)/],
  ["lynnwood", /^(?:lynnwood(?: ice cent(?:er|re))?|lic)(?: |$)/],
  [
    "everett",
    /^(?:everett community(?: ice)?(?: rink)?|evt comm|everett (?:ice rink|community rink))(?: |$)/,
  ],
  [
    "angel",
    /^(?:angel of the winds(?: arena)?|everett main(?: rink| arena)?)(?: |$)|^angel$/,
  ],
  ["kent-valley", /^(?:kent valley|kvic)(?: |$)/],
  ["showare", /^(?:accesso )?sho ?ware(?: |$)|^show$/],
];
/** A schedule's stable ID may be a bare city. A manually entered city can
 * be ambiguous, especially when two sheets share a street address. */
export function scheduleRinkGuide(id: string, surface?: string | null) {
  const known = guideId(
    id === "kraken" ? "iceplex" : id.replace(/^snoking-/, ""),
  );
  return known ? rinkGuideFor(rinkGuide(known).name, surface) : undefined;
}

/** A booking calendar may cover multiple entrances. Preserve the source
 * name for unrecognized IDs, even when it resembles a local rink alias. */
export function scheduleRinkName(
  id: string,
  name: string,
  surface: string | null,
) {
  return scheduleRinkGuide(id, surface)?.name ?? name;
}

export function rinkGuideFor(
  rink: string | null | undefined,
  sheet?: string | null,
): RinkGuide | undefined {
  if (!rink?.trim()) return;
  const name = key(rink);
  if (/^(?:everett|evt comm|angel of the winds(?: arena)?)(?: |$)/.test(name)) {
    const ice = key(sheet?.trim() || rink.split(",").at(-1) || rink);
    if (/\bmain (?:arena|rink|ice)\b/.test(ice) || ice === "main")
      return rinkGuide("angel");
    if (/\b(?:evt comm|community (?:ice )?rink|community ice)\b/.test(ice))
      return rinkGuide("everett");
    if (/\bangel\b/.test(ice)) return rinkGuide("angel");
  }
  if (name === "kraken") return rinkGuide("iceplex");
  const match = venues.find(([, pattern]) => pattern.test(name));
  return match && rinkGuide(match[0]);
}

/** An explicit sheet is independent of the assigned room and the entrance.
 * Multi-sheet venues with an unspecified surface open at check-in. */
export function gameSheet(
  guide: RinkGuide,
  rink: string,
  surface?: string | null,
): number | undefined {
  if (guide.sheets.length === 1) return 1;
  const name = key(surface?.trim() || rink);
  if (surface?.trim() && /^\d$/.test(name)) {
    const n = Number(name);
    if (guide.id === "iceplex" && guide.sheets[n - 1]) return n;
  }
  if (guide.id === "iceplex") {
    if (/\b(?:rink 1|starbucks|star)\b/.test(name)) return 1;
    if (/\b(?:rink 2|smartsheet|smrt)\b/.test(name)) return 2;
    if (/\b(?:rink 3|vmfh|virginia mason)\b/.test(name)) return 3;
  } else if (guide.id === "snoqualmie") {
    if (name === "a" || /\b(?:rink|ice|snoqualmie|sheet) a\b/.test(name))
      return 1;
    if (name === "b" || /\b(?:rink|ice|snoqualmie|sheet) b\b/.test(name))
      return 2;
  } else if (guide.id === "renton") {
    if (/\blarge\b/.test(name)) return 1;
    if (/\bsmall\b/.test(name)) return 2;
  }
  if (surface?.trim()) return gameSheet(guide, rink);
}

/** A gathering can meet at a restaurant or park. Short city names that are
 * useful in a league's rink column aren't enough in a free-text location. */
export function eventRinkGuide(place: string | null | undefined) {
  if (!place) return;
  const guide = rinkGuideFor(place);
  if (!guide) return;
  const name = key(place);
  const facility = key(guide.name);
  if (name === facility || name.startsWith(`${facility} `)) return guide;
  if (
    /^(?:kci|kraken iceplex|iceplex|sk (?:kirkland|renton|snoqualmie)|sno ?king (?:ice arenas? )?(?:kirkland|renton|snoqualmie)|olympic ?view (?:ice )?arena|ova|lic|lynnwood ice centre|kvic|kent valley ice cent(?:er|re)|evt comm|everett (?:main (?:rink|ice|arena)|community (?:ice|rink)|ice rink)|sho ?ware center)(?: |$)/.test(
      name,
    ) ||
    /^(?:renton (?:large|small)(?: ice)?|snoqualmie (?:(?:ice|rink|sheet) )?[ab])$/.test(
      name,
    )
  )
    return guide;
}
