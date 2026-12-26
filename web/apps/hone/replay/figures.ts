import list from "../../../../src/team/coaching/record/stats.json";

/** One number as the server answers it. Moments are film seconds. */
export type Shown = {
  id: string;
  value: number | number[] | null;
  low: number | null;
  high: number | null;
  why?: "few" | "unseen";
  moments?: [from: number, to: number][];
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
  moments?: [from: number, to: number][];
};

type Stat = { id: string; name: string; unit: string; limits?: object };
const stats = new Map((list.stats as Stat[]).map((stat) => [stat.id, stat]));

// The record counts time in moments, ten to a second.
const RATE = 10;
const MPH = 3600 / 5280;
const many = (n: number, one: string) => (n === 1 ? one : `${one}s`);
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
    case "ratio":
      return [String(Math.round(value * 100)), "%"];
    case "feet":
      return [String(Math.round(value)), " ft"];
    case "feet a minute":
      return [String(Math.round(value)), " ft/min"];
    case "feet a second":
      return [tidy(value * MPH), " mph"];
    case "for 10 minutes":
      return [tidy(value), " per 10 min"];
    case "shifts":
      return [tidy(value), ` ${many(value, "shift")}`];
    case "faceoffs":
      return [tidy(value), ` ${many(value, "faceoff")}`];
    default:
      return [tidy(value), ""];
  }
}
export const say = (unit: string, value: number) =>
  written(unit, value).join("");

function rangeText(unit: string, low: number, high: number) {
  const [from, fromUnit] = written(unit, low);
  const [to, toUnit] = written(unit, high);
  if (from === to && fromUnit === toUnit) return undefined;
  // "1 shift to 3 shifts" reads as "1 to 3 shifts".
  const same = fromUnit === toUnit || unit === "shifts" || unit === "faceoffs";
  return `${from}${same ? "" : fromUnit} to ${to}${toUnit}`;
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
          name: "Faceoffs",
          value: total,
          text: say(stat.unit, total),
          counts: numbers,
        },
      ];
    }
    const parts =
      id === "pace"
        ? paceBands(stat.limits).map(
            (band, i) => `${band} ${say("share", numbers[i] ?? 0)}`,
          )
        : id === "long_wide"
          ? [`${say("feet", one)} long`, `${say("feet", numbers[1] ?? 0)} wide`]
          : numbers.map((n) => say(stat.unit, n));
    return [{ ...base, value: one, text: parts.join(", "), parts }];
  });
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
  "change", // get changes done faster
  "spread", // stay close enough to support
  "long_wide", // use the width, close the gaps
  "lines", // keep the three lines
  "faceoffs", // which dots come up most
  "live",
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
