import list from "../../../../src/team/coaching/record/stats.json";

/** One number as the server answers it. Moments are film seconds. */
export type Shown = {
  id: string;
  value: number | number[] | null;
  low: number | null;
  high: number | null;
  why?: "few" | "unseen";
  moments?: [from: number, to: number][];
  /** The teammate's sweater number, on rows of `together`. */
  with?: number;
  name?: string;
};
export type FiguresAnswer = { about: "player" | "team"; figures: Shown[] };

export type Figure = {
  id: string;
  name: string;
  value: number | null;
  /** The value in words, or what stands in its place. */
  text: string;
  range?: string;
  /** Parts of a number with several. */
  parts?: string[];
  counts?: number[];
  /** Time at each speed, slowest first. */
  bands?: [band: string, share: string][];
  /** Time shared with each teammate, longest first. */
  mates?: { number: string; name?: string; time: string }[];
  moments?: [from: number, to: number][];
};

type Stat = { id: string; name: string; unit: string; limits?: object };
const stats = new Map((list.stats as Stat[]).map((stat) => [stat.id, stat]));

// The record counts time in moments, ten to a second.
const RATE = 10;
const MPH = 3600 / 5280;
const tidy = (n: number) => String(Math.round(n * 10) / 10);

/** A number and the words after it. */
function written(unit: string, value: number): [string, string] {
  switch (unit) {
    case "moments": {
      const seconds = value / RATE;
      return seconds >= 120
        ? [String(Math.round(seconds / 60)), " min"]
        : [String(Math.round(seconds)), " s"];
    }
    case "seconds":
      return value >= 180
        ? [String(Math.round(value / 60)), " min"]
        : [String(Math.round(value)), " s"];
    case "share":
      return [String(Math.round(value * 100)), "%"];
    case "feet":
      return [String(Math.round(value)), " ft"];
    case "feet a minute":
      return [String(Math.round(value)), " ft/min"];
    case "feet a second":
      return [tidy(value * MPH), " mph"];
    default:
      return [tidy(value), ""];
  }
}
export const say = (unit: string, value: number) =>
  unit === "ratio" ? pace(value) : written(unit, value).join("");

/** A ratio of two speeds, as the difference in whole percent. */
const change = (ratio: number) =>
  Math.abs(ratio - 1) < 0.00501 ? 0 : Math.round((ratio - 1) * 100);
const way = (percent: number) => (percent < 0 ? "slower" : "faster");
const difference = (percent: number) =>
  percent ? `${Math.abs(percent)}% ${way(percent)}` : "same speed";
function pace(ratio: number) {
  const text = difference(change(ratio));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function rangeText(unit: string, low: number, high: number) {
  if (unit === "ratio") {
    const [from, to] = [change(low), change(high)];
    if (from === to) return undefined;
    // Both ends on one side: the nearer one first, the word once.
    if (from * to > 0) {
      const [near, far] = [Math.abs(from), Math.abs(to)].sort((a, b) => a - b);
      return `${near} to ${far}% ${way(from)}`;
    }
    return `${difference(from)} to ${difference(to)}`;
  }
  const [from, fromUnit] = written(unit, low);
  const [to, toUnit] = written(unit, high);
  if (from === to && fromUnit === toUnit) return undefined;
  return `${from}${fromUnit === toUnit ? "" : fromUnit} to ${to}${toUnit}`;
}

function paceBands(limits: object | undefined) {
  const at = (limits ?? {}) as Record<string, number>;
  const [a, b, c] = [at.slow_ft_s, at.middle_ft_s, at.fast_ft_s].map((v) =>
    Math.round((v ?? 0) * MPH),
  );
  return [
    `Under ${a} mph`,
    `${a} to ${b} mph`,
    `${b} to ${c} mph`,
    `Over ${c} mph`,
  ];
}

/** The answer's rows by number: one entry for each, however many sums it has. */
export function readFigures(shown: Shown[]): Figure[] {
  const rows = new Map<string, Shown[]>();
  for (const row of shown) rows.set(row.id, [...(rows.get(row.id) ?? []), row]);
  return [...rows].flatMap(([id, group]): Figure[] => {
    const stat = stats.get(id);
    const first = group[0];
    if (!stat || !first) return [];
    if (id === "together") return together(stat.name, group);
    const moments = group.find((row) => row.moments?.length)?.moments;
    const base = { id, name: stat.name, moments };
    const values = group.flatMap((row) => row.value);
    if (first.why || values.every((value) => value === null))
      return [{ ...base, value: null, text: "Not enough seen" }];
    const numbers = values.map((value) => value ?? 0);
    const one = numbers[0] ?? 0;
    if (values.length === 1) {
      const { low, high } = first;
      return [
        {
          ...base,
          value: one,
          text: say(stat.unit, one),
          range:
            low !== null && high !== null
              ? rangeText(stat.unit, low, high)
              : undefined,
        },
      ];
    }
    if (id === "faceoffs") {
      const total = numbers.reduce((sum, n) => sum + n, 0);
      return [
        {
          ...base,
          value: total,
          text: say(stat.unit, total),
          counts: numbers,
        },
      ];
    }
    if (id === "pace") {
      const bands = paceBands(stat.limits).map((band, i): [string, string] => [
        band,
        say("share", numbers[i] ?? 0),
      ]);
      const text = bands.map((band) => band.join(" ")).join(", ");
      return [{ ...base, value: one, text, bands }];
    }
    const parts =
      id === "long_wide"
        ? [`${say("feet", one)} long`, `${say("feet", numbers[1] ?? 0)} wide`]
        : numbers.map((n) => say(stat.unit, n));
    return [{ ...base, value: one, text: parts.join(", "), parts }];
  });
}

// Minutes from the first one, so the rows compare.
const shared = (seconds: number) =>
  seconds >= 60
    ? `${Math.round(seconds / 60)} min`
    : `${Math.round(seconds)} s`;

/** Time together: a line for each teammate, the longest five. */
function together(name: string, group: Shown[]): Figure[] {
  const longest = group
    .flatMap((row) =>
      row.with !== undefined && typeof row.value === "number" && !row.why
        ? [{ number: row.with, name: row.name, seconds: row.value }]
        : [],
    )
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5);
  const first = longest[0];
  if (!first) return [];
  const mates = longest.map((mate) => ({
    number: String(mate.number),
    name: mate.name,
    time: shared(mate.seconds),
  }));
  const text = mates
    .map((m) => [m.number, m.name, m.time].filter(Boolean).join(" "))
    .join(", ");
  return [{ id: "together", name, value: first.seconds, text, mates }];
}

// The six, in the order to take them. Later ones fill in while others are
// not counted yet.
const SKATER = [
  "shift", // change sooner
  "rest", // how long to sit before going again
  "late", // legs that fade mean shorter shifts
  "still", // keep the feet moving
  "crowd", // get into open ice
  "sprints", // go hard in bursts
  "double", // two in a row is too little rest
  "shifts",
  "ice",
];
const GOALIE = ["goalie", "still", "third", "ice", "shifts", "top"];
const TEAM = [
  "ready", // be set for the faceoff
  "change", // stay at full strength
  "spread", // stay close enough to support
  "long_wide", // use the width, close the gaps
  "lines", // keep the three lines
  "faceoffs", // which dots come up most
];

export function pickSix(answer: FiguresAnswer) {
  const goalie =
    answer.about === "player" &&
    answer.figures.some((row) => row.id === "goalie" && row.why !== "unseen");
  const all = readFigures(
    answer.figures.filter(
      // What the camera never shows of this position is left out.
      (row) => !(row.why === "unseen" && (goalie || row.id === "goalie")),
    ),
  );
  const order = answer.about === "team" ? TEAM : goalie ? GOALIE : SKATER;
  const six = order
    .flatMap((id) => all.find((figure) => figure.id === id) ?? [])
    .slice(0, 6);
  return { six, rest: all.filter((figure) => !six.includes(figure)) };
}
