export type Film = {
  number: number;
  role: "skater" | "goalie";
  url: string;
  seconds: number;
  shifts: number;
  longest: number;
  goalsFor: number;
  goalsAgainst: number;
  shiftSeconds?: number[];
  estimatedEdges?: number;
  located?: number;
  neutral?: number;
  offensive?: number;
  defensive?: number;
  partners: { number: number; seconds: number }[];
  focus?: string;
};
export type Review = Film & {
  kind?: string;
  archiveRevision?: number;
  personId: string;
  gameId: string;
  startsAt: number;
};
export type Plan = {
  strength: string;
  before: string;
  during: string;
  after: string;
  drill: string;
  measure: string;
};
