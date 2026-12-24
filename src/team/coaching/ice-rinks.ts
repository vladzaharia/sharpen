import {
  gameSheet,
  type RinkGuideId,
  rinkGuideFor,
} from "../../core/rink-guides";

// Calendar labels stay with the session. Only the processor uses the exact
// directory labels. Authorize its quote against the pinned pair of IDs as
// well, so a sponsor rename or a reused name cannot select another sheet.
type Rink = { venue: string; surface: string };
type Sheet = Readonly<Rink & { venueId: string; surfaceId: string }>;
const sheets = new Map<string, Sheet>();
const key = (venue: string, surface: string) =>
  JSON.stringify([venue, surface]);

function register(
  name: string,
  venueId: string,
  entries: readonly (readonly [
    label: string,
    id: string,
    directoryLabel?: string,
  ])[],
  venue = name,
) {
  for (const [label, surfaceId, surface = label] of entries) {
    sheets.set(key(name, label), { venue, surface, venueId, surfaceId });
  }
}

// Directory order is unrelated to rink numbering. Never infer an ID from it.
register("Kraken Community Iceplex", "1227", [
  ["Rink 1", "2270", "Starbucks Community Rink"],
  ["Rink 2", "2271", "Smartsheet Rink"],
  ["Rink 3", "2272", "Virginia Mason Franciscan Health Rink"],
]);
register("Sno-King Kirkland", "615", [["Kirkland Ice", "1049", "Rink #1"]]);
register("Sno-King Renton", "614", [
  ["Large Ice", "1047", "Rink #1"],
  ["Small Ice", "1048", "Rink #2"],
]);
register("Sno-King Snoqualmie", "884", [
  ["Rink A", "1533"],
  ["Rink B", "1532"],
]);
register("Olympicview Arena", "483", [["Olympicview", "761", "Main Rink"]]);
register("Lynnwood Ice Center", "541", [["Lynnwood", "893", "Main Rink"]]);
register("Kent Valley Ice Centre", "714", [["Kent Valley", "1276", "Rink #1"]]);
register(
  "Everett Community Ice Rink",
  "1033",
  [["Community Rink", "1687", "Everett Community Ice Rink"]],
  "Angel Of The Winds Arena",
);

register(
  "Canlan Sports North Shore",
  "1408",
  [
    ["Rink 1", "2310", "Rink #1"],
    ["Rink 2", "2311", "Rink #2"],
    ["Rink 3", "2312", "Rink #3"],
  ],
  "Canlan Sports - North Shore",
);
register(
  "Canlan Sports Langley Twin Rinks",
  "1429",
  [
    ["Rink 1", "2351", "Rink #1"],
    ["Rink 2", "2352", "Rink #2"],
  ],
  "Canlan Sports - Langley Twin Rinks",
);
register("Planet Ice Coquitlam", "1053", [
  ["Rink 1", "1725"],
  ["Rink 2", "1726"],
  ["Rink 3", "1727"],
  ["Rink 4", "1728"],
]);
register("Planet Ice Maple Ridge", "1054", [["Rink 2", "1723"]]);

export function iceRink(rink: Rink): Sheet | undefined {
  return sheets.get(key(rink.venue, rink.surface));
}

// The registered name of each building's sheets, in the order the schedule counts them.
const gameSheets: Partial<
  Record<RinkGuideId, readonly [venue: string, ...surfaces: string[]]>
> = {
  iceplex: ["Kraken Community Iceplex", "Rink 1", "Rink 2", "Rink 3"],
  kirkland: ["Sno-King Kirkland", "Kirkland Ice"],
  renton: ["Sno-King Renton", "Large Ice", "Small Ice"],
  snoqualmie: ["Sno-King Snoqualmie", "Rink A", "Rink B"],
  olympicview: ["Olympicview Arena", "Olympicview"],
  lynnwood: ["Lynnwood Ice Center", "Lynnwood"],
  "kent-valley": ["Kent Valley Ice Centre", "Kent Valley"],
  everett: ["Everett Community Ice Rink", "Community Rink"],
};

/** The recording of a game's sheet, only when its rink names one sheet. */
export function gameRecording(rink: string): Rink | undefined {
  const guide = rinkGuideFor(rink);
  const names = guide && gameSheets[guide.id];
  const sheet = names && gameSheet(guide, rink);
  const surface = sheet ? names[sheet] : undefined;
  return names && surface ? { venue: names[0], surface } : undefined;
}

const recorded = new Set(
  Array.from(sheets.values(), (s) => rinkGuideFor(s.venue, s.surface)?.id),
);

/**
 * Whether a recording is from the building a game is in. A game whose rink names no building recorded here
 * says nothing about it.
 */
export function atGameRink(recording: Rink, rink: string | undefined): boolean {
  const home = rinkGuideFor(rink)?.id;
  return (
    !home ||
    !recorded.has(home) ||
    rinkGuideFor(recording.venue, recording.surface)?.id === home
  );
}
