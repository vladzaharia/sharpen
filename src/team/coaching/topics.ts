import definitions from "./topics.json" with { type: "json" };

export type Metric = keyof typeof definitions;
/** The few words a replay shows: what went wrong, what to do, and a name for
 * each of the three beats of the scene. */
export type ReplayWords = { wrong: string; right: string; steps: string[] };
export type Topic = ReplayWords & {
  kind: string;
  name: string;
  /** What the film is read for (video/reviewer), word for word. People read `unit`. */
  denom: string;
  unit: string[];
  observed: string;
  action: string;
  more?: string;
  drill: number;
  scheme: string;
};
export const topics: Record<Metric, Topic> = definitions;
export function isMetric(value: unknown): value is Metric {
  return typeof value === "string" && Object.hasOwn(topics, value);
}
export const isRisk = (key: Metric) => key === "offside" || key === "ownClear";
export function teaching(key: Metric, matched: boolean) {
  if (topics[key].kind === "scout") return matched ? "Watch for" : "Other look";
  // An outcome alone cannot establish technique or fault.
  if (
    isRisk(key) ||
    ["finish", "hold", "retrieval", "press1", "press2"].includes(key)
  )
    return "Review";
  return matched ? "Repeat" : "Improve";
}

export type Side = "home" | "away";
export type Angle = "rink" | "goalie";
/** Agreed source frame times in game seconds, around this read's decision at `at`. */
export type ReviewedSequence = { before: number; after: number };
export type JerseyPrint = { number: number; color?: number };
/** Keep the original microsecond clock through the processor, Workshop and player. */
export function sightingTimes(
  c: { start: number; end: number },
  pair: unknown,
): [number, number] | undefined {
  if (!Array.isArray(pair) || pair.length !== 2) return;
  const [first, last] = pair;
  if (
    Number.isFinite(c.start) &&
    Number.isFinite(c.end) &&
    c.start >= 0 &&
    Number.isFinite(first) &&
    Number.isFinite(last) &&
    first >= c.start &&
    last < c.end &&
    Math.round((last - first) * 1e6) >= 400000
  )
    return [first, last];
}
/** Upper torso on the published 3840 by 1920 panorama, in seenAt order. */
export type JerseyPoints = [[number, number], [number, number]];
export function validJerseyPoints(value: unknown): value is JerseyPoints {
  const point = (p: unknown) =>
    Array.isArray(p) &&
    p.length === 2 &&
    Number.isInteger(p[0]) &&
    p[0] >= 0 &&
    p[0] < 3840 &&
    Number.isInteger(p[1]) &&
    p[1] >= 0 &&
    p[1] < 1920;
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    point(value[0]) &&
    point(value[1])
  );
}
/** Half-open intervals in game seconds, limited to reviewed frames on this reel. */
export type ControlWindow = {
  start: number;
  end: number;
  control: "ours" | "theirs" | "loose" | "contested" | "player";
};
export type ClipMarker = {
  /** Private goalie angle on the session clock. Never a team replay grant. */
  net?: { start: number; end: number };
  sourceStart?: number;
  print?: JerseyPrint & { seenAt?: [number, number]; points?: JerseyPoints };
  reel?: string;
  replay?: { start: number; end: number };
  control?: ControlWindow[];
  id: string;
  at: number;
  sequence?: ReviewedSequence;
  angle: Angle;
  score: number;
  matched: boolean;
  /** Names this play to the thumbs under it. */
  rate?: string;
  /** The viewer said it is not them, or never happened. It stands last in its own game's clips, and nowhere else. */
  out?: true;
  /** Places of this decision's own pictures. Absent means none. */
  stills?: { at: number; before?: number; after?: number };
};
export type EvidenceGame = {
  print?: JerseyPrint;
  id: string;
  title: string;
  at: number;
  session?: "scrimmage" | "practice";
  hits: number;
  seen: number;
  unclear: number;
  clips: ClipMarker[];
};
export type Finding = {
  key: Metric;
  hits: number;
  seen: number;
  unclear: number;
  games: EvidenceGame[];
};
export type ScoutProfile = {
  id: string;
  name: string;
  played: number;
  last: number;
  findings: Finding[];
  /** Excludes individual cuts across every camera, including the owner's. */
  group?: Finding[];
};
export type Matchup = {
  id: string;
  name: string;
  /** Staff only. Direct dates with opponent evidence absent from our findings and units. */
  meetings?: Pick<EvidenceGame, "id" | "title" | "at">[];
  findings: Finding[];
  units: { players: string[]; findings: Finding[] }[];
};
