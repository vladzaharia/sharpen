import { expect, it } from "vitest";
import { scheduleRinkGuide } from "../src/core/rink-guides";
import { PACKS } from "../src/stick-puck/packs";
import {
  atGameRink,
  gameRecording,
  iceRink,
} from "../src/team/coaching/ice-rinks";

it("resolves the exact calendar names even where directory order is reversed", () => {
  const mapped: Record<string, string[]> = {};
  for (const pack of Object.values(PACKS)) {
    for (const rink of pack.rinks) {
      const names = rink.surfaces
        ? Object.entries(rink.surfaces).map(([key, name]) => name || key)
        : (scheduleRinkGuide(rink.id)?.sheets ?? []);
      const matches: string[] = [];
      for (const surface of new Set(names)) {
        const sheet = iceRink({ venue: rink.name, surface });
        if (sheet)
          matches.push(`${surface}=${sheet.venueId}/${sheet.surfaceId}`);
      }
      if (matches.length) mapped[rink.id] = matches.sort();
    }
  }
  expect(mapped).toEqual({
    kraken: ["Rink 1=1227/2270", "Rink 2=1227/2271", "Rink 3=1227/2272"],
    "snoking-kirkland": ["Kirkland Ice=615/1049"],
    "snoking-renton": ["Large Ice=614/1047", "Small Ice=614/1048"],
    "snoking-snoqualmie": ["Rink A=884/1533", "Rink B=884/1532"],
    olympicview: ["Olympicview=483/761"],
    lynnwood: ["Lynnwood=541/893"],
    "kent-valley": ["Kent Valley=714/1276"],
    everett: ["Community Rink=1033/1687"],
    "canlan-north-shore": [
      "Rink 1=1408/2310",
      "Rink 2=1408/2311",
      "Rink 3=1408/2312",
    ],
    "canlan-langley": ["Rink 1=1429/2351", "Rink 2=1429/2352"],
    "planet-ice-coquitlam": [
      "Rink 1=1053/1725",
      "Rink 2=1053/1726",
      "Rink 3=1053/1727",
      "Rink 4=1053/1728",
    ],
    "planet-ice-maple-ridge": ["Rink 2=1054/1723"],
  });
});

it("distinguishes shared entrances, sponsor names, area names and sheet numbers", () => {
  expect(
    iceRink({ venue: "Everett Community Ice Rink", surface: "Community Rink" }),
  ).toMatchObject({
    venue: "Angel Of The Winds Arena",
    surface: "Everett Community Ice Rink",
  });
  expect(
    iceRink({ venue: "Kraken Community Iceplex", surface: "Rink 3" }),
  ).toMatchObject({ surface: "Virginia Mason Franciscan Health Rink" });
  expect(
    iceRink({ venue: "Sno-King Renton", surface: "Large Ice" }),
  ).toMatchObject({ surface: "Rink #1" });
  expect(
    iceRink({ venue: "Canlan Sports North Shore", surface: "Rink 2" }),
  ).toMatchObject({ venue: "Canlan Sports - North Shore", surface: "Rink #2" });
});

it.each([
  ["Everett Community Ice Rink", ""],
  ["Everett Community Ice Rink", "Angel Of The Winds Arena"],
  ["Kraken Community Iceplex", "Small Ice"],
  ["Kraken Community Iceplex", "Smartsheet Rink"],
  ["Kraken Community Iceplex", "Rink 2 zone A"],
  ["Canlan Sports Langley Twin Rinks", "Rink 3"],
  ["Planet Ice Maple Ridge", "Rink 1"],
  ["Other arena", "Rink 2"],
])("does not assume a sheet for %s / %s", (venue, surface) => {
  expect(iceRink({ venue, surface })).toBeUndefined();
});

it.each([
  ["Kraken Community Iceplex Rink 1", "Kraken Community Iceplex", "Rink 1"],
  ["KCI Smartsheet", "Kraken Community Iceplex", "Rink 2"],
  ["Iceplex Rink 3", "Kraken Community Iceplex", "Rink 3"],
  ["Sno-King Kirkland", "Sno-King Kirkland", "Kirkland Ice"],
  ["Sno-King Renton Large Ice", "Sno-King Renton", "Large Ice"],
  ["SK Renton Small", "Sno-King Renton", "Small Ice"],
  ["Snoqualmie A", "Sno-King Snoqualmie", "Rink A"],
  ["Sno-King Snoqualmie Rink B", "Sno-King Snoqualmie", "Rink B"],
  ["Olympic View Arena", "Olympicview Arena", "Olympicview"],
  ["Lynnwood Ice Center", "Lynnwood Ice Center", "Lynnwood"],
  ["KVIC", "Kent Valley Ice Centre", "Kent Valley"],
  [
    "Everett Community Ice Rink",
    "Everett Community Ice Rink",
    "Community Rink",
  ],
])("reads the recorded sheet of a game at %s", (rink, venue, surface) => {
  const recording = gameRecording(rink);
  expect(recording).toEqual({ venue, surface });
  expect(iceRink({ venue, surface })).toBeDefined();
  expect(atGameRink({ venue, surface }, rink)).toBe(true);
});

it.each([
  "Sno-King Renton",
  "Renton",
  "Snoqualmie",
  "Kraken Community Iceplex",
  "Angel Of The Winds Arena",
  "accesso ShoWare Center",
  "Canlan Sports North Shore",
  "Paper Lake Arena",
  "Rink 2",
  "",
])("gives no sheet for %s", (rink) => {
  expect(gameRecording(rink)).toBeUndefined();
});
