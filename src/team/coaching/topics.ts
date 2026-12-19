import definitions from "./topics.json" with { type: "json" };

export type Metric = keyof typeof definitions;
export type Topic = {
  kind: string;
  name: string;
  denom: string;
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
  return topics[key].kind === "scout"
    ? matched
      ? "Watch for"
      : "Other look"
    : isRisk(key) === matched
      ? "Improve"
      : "Repeat";
}

export type Side = "home" | "away";
export const reverse = (side: Side): Side =>
  side === "home" ? "away" : "home";
export type Angle = "rink" | "goalie";
export type ClipMarker = {
  reel?: string;
  replay?: { start: number; end: number };
  id: string;
  at: number;
  angle: Angle;
  score: number;
  matched: boolean;
};
export type EvidenceGame = {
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
};
export type Matchup = {
  id: string;
  name: string;
  findings: Finding[];
  units: { players: string[]; findings: Finding[] }[];
};
