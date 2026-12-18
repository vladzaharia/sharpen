import type { JerseyColors } from "../../core/jerseys";
import type {
  BudgetLevel,
  BudgetQuote,
  BudgetSnapshot,
  BudgetUsage,
} from "./budget";
import type { Angle, Metric, Side } from "./topics";

export type { JerseyColors };
export type NumberLink = { number: number; personId: string; goalie: boolean };
export type VideoFeed = {
  id: string;
  angle: Angle;
  offset: number;
  seconds: number;
};
export type Recording = {
  venue: string;
  surface: string;
  view: "auto" | "pano";
};
export type Assignment = {
  expectedSide: Side;
  colors?: JerseyColors;
  numbers: NumberLink[];
};
export type ScoutFixture = {
  key?: string;
  home: string;
  away: string;
  startsAt: number;
  minutes: number;
};
export type RunRequest = {
  id: string;
  level: Exclude<BudgetLevel, "quick">;
  gameId?: string;
  fixture?: ScoutFixture;
  feeds: VideoFeed[];
  recording?: Recording;
  assignment: Assignment;
};
export type RunStatus =
  | "reserved"
  | "running"
  | "complete"
  | "failed"
  | "cancelled"
  | "uncertain"
  | "withdrawn";
export type Coverage = {
  complete: false;
  seconds: number;
  sampledFrames: number;
  mode: "full" | "clips";
  intervals: { start: number; end: number }[];
};
export type Read = {
  side: Side;
  metric: Metric;
  at: number;
  observed: boolean | null;
  confidence: number;
  sideConfidence: number;
  number?: number | null;
  numberConfidence?: number;
  unit?: number[];
};
export type ControlSample = {
  start: number;
  end: number;
  control: Side | "loose" | "contested" | "unknown";
  number?: number;
  visible?: number[];
};
export type ReviewedClip = {
  id: string;
  angle: Angle;
  start: number;
  end: number;
  at: number;
  score: number;
  reads: Read[];
  samples?: ControlSample[];
};
export type AnalysisResult = {
  coverage: Coverage;
  clips: ReviewedClip[];
  reviewed: number;
  usage: BudgetUsage;
};
export type VideoJob = {
  id: string;
  gameId: string | null;
  title: string;
  state: RunStatus;
  level: BudgetLevel;
  startsAt: number;
  created: number;
  clips: number;
  seen: number;
  coverage: Coverage | null;
  error: string | null;
  heldMicros: number;
  paidMicros: number | null;
};
export type VideoOptions = {
  billed: boolean;
  livebarn: boolean;
  upload: boolean;
  games: {
    id: string;
    opponent: string;
    startsAt: number;
    endsAt: number;
    rink: string;
    kind: string;
    side?: Side;
  }[];
  colors?: JerseyColors;
  teams: { id: string; name: string }[];
  jobs: VideoJob[];
  budget: BudgetSnapshot;
};
export type VideoDispatch = {
  teamId: string;
  guildId: string;
  id: string;
  kind: string;
  startsAt: number;
  endsAt: number;
  level: RunRequest["level"];
  request: RunRequest;
  quote: BudgetQuote;
  previous?: string;
};
