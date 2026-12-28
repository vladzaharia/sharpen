import type { JerseyColors } from "../../core/jerseys";
import type { IceEvent } from "../../stick-puck/film-calendar";
import type { AdviceMoment } from "./advice";
import type { BudgetLevel, BudgetQuote, BudgetUsage } from "./budget";
import type { Still } from "./stills";
import type {
  Angle,
  JerseyPoints,
  Metric,
  ReviewedSequence,
  Side,
} from "./topics";

export type { JerseyColors };
export type NumberHint = { number: number; goalie: boolean; color?: number };
export type NumberLink = NumberHint & { personId: string };
export type VideoFeed = {
  panorama?: true;
  id: string;
  angle: Angle;
  offset: number;
  seconds: number;
  /** Its file lies under `held/`. */
  held?: true;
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
  /** A focused skill session on a scheduled practice date. */
  skills?: true;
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
  /** Time ran out in the search: a camera's film was seen only up to this game second. */
  cut?: number;
  /** Clips chosen for review, only when some of them were not reviewed. */
  offered?: number;
  /** A timed sample is never a continuous census, even with a full recording. */
  screening?: {
    windows: number;
    frames: number;
    reviewed: number;
    reviewedFrames: number;
    reviewedSeconds: number;
    audited: number;
  };
};
export type Read = {
  side: Side;
  metric: Metric;
  at: number;
  sequence?: ReviewedSequence;
  observed: boolean | null;
  confidence: number;
  sideConfidence: number;
  number?: number | null;
  sweater?: number;
  numberConfidence?: number;
  seenAt?: [number, number];
  jerseyPoints?: JerseyPoints;
  // Display-only competitive replay proof. Never a roster or control key.
  mapColor?: number;
  unit?: number[];
};
export type ControlSample = {
  start: number;
  end: number;
  control: Side | "loose" | "contested" | "unknown";
  number?: number;
  sweater?: number;
  visible?: number[];
};
export type ReviewedClip = {
  stills?: Still[];
  id: string;
  angle: Angle;
  start: number;
  end: number;
  at: number;
  score: number;
  /** The retained replay cannot show the original camera for the entire cut. */
  sourceOnly?: true;
  reads: Read[];
  samples?: ControlSample[];
};
/** Internal settlement only. What failed twice and was passed over, and what the
 * questions without an answer cost: part of openaiMicros, in no other meter. */
export type PassedOver = {
  plays: number;
  /** Windows of the search, by view. */
  action: number;
  wide: number;
  lost: Record<"action" | "wide" | "read" | "check", number>;
  micros: number;
  /** Part of micros that nobody confirmed, at the most it can be. */
  heldMicros: number;
};
export type AnalysisResult = {
  coverage: Coverage;
  clips: ReviewedClip[];
  reviewed: number;
  /** Clips chosen for review, only when some of them were not reviewed. */
  offered?: number;
  passedOver?: PassedOver;
  /** Moments of a review by advice from the tracking. */
  advice?: AdviceMoment[];
  /** Independent checks, omitted when every primary review was checked. */
  crossChecks?: number;
  /** Part of openaiMicros used for the blind detailed checks (protocol 3). */
  verificationMicros?: number;
  usage: BudgetUsage;
  /** The film program's own OpenAI bill, when the job settles at more. */
  billed?: number;
  screening?: ScreenReceipt;
};
/** Internal settlement only. The public coverage projection excludes both meters. */
export type ScreenReceipt = Omit<
  NonNullable<Coverage["screening"]>,
  "reviewed"
> &
  Pick<BudgetUsage, "openaiMicros"> & {
    /** Wide-angle share of combined screening spend. */
    wideMicros?: number;
    /** Issued before protocol 3. */
    anthropicMicros?: number;
  };
export type VideoJob = {
  goalieCamera?: true;
  cameraSessionId?: string;
  replayOnly?: true;
  id: string;
  gameId: string | null;
  title: string;
  state: RunStatus;
  waiting?: true;
  partial?: true;
  level: BudgetLevel;
  startsAt: number;
  created: number;
  /** Only how far the film was seen, when time ran out. */
  coverage: Pick<Coverage, "cut"> | null;
  error: string | null;
};
// The browser only receives film and recording quantities. All monetary
// estimates, provider meters and prices stay in the Workshop.
export type VideoMeters = Pick<
  BudgetUsage,
  "footageMinutes" | "downloadMinutes" | "downloads"
>;
export type VideoUsage = {
  teamId: string;
  month: string;
  enabled: boolean;
  livebarn: boolean;
  upload: boolean;
  used: VideoMeters;
  /** The month's readings of opponents by itself, against their limit. */
  scouting?: { games: number; minutes: number; limit: number };
};
export type VideoCheck = VideoMeters & {
  id: string;
  credits: number;
  level: RunRequest["level"];
  duplicate: boolean;
  upgrade: boolean;
  clips: number;
};
export type VideoReview = {
  teamId: string;
  payer: "team" | "player";
  confirmation: string;
  games: VideoCheck[];
};
export type GameJersey = {
  personId: string;
  number: string;
  role: "skater" | "goalie";
};
export type VideoOptions = VideoUsage & {
  games: {
    id: string;
    opponent: string;
    startsAt: number;
    endsAt: number;
    rink: string;
    kind: string;
    side?: Side;
    players?: GameJersey[];
  }[];
  colors?: JerseyColors;
  teams: { id: string; name: string }[];
  jobs: VideoJob[];
  /** Held goalie clips, for a Captain or an Alternate to answer. */
  asks?: {
    id: string;
    name: string;
    number: number;
    seconds: number;
    credits: number;
    /** Team credits there are now. */
    left: number;
    team: string;
    /** "vs Bears", or "Practice". */
    game: string;
    startsAt: number;
  }[];
};
export type CameraSession = Pick<
  IceEvent,
  "id" | "kind" | "venue" | "surface" | "startsAt" | "endsAt"
>;
export type GoalieInput = (
  | { gameId: string; sessionId?: never }
  | { sessionId: string; gameId?: never }
) & {
  offset: number;
  /** Presentation correction to the processor's whole-second source clock. */
  syncMs?: number;
  seconds: number;
  expectedSide: Side;
  colors?: JerseyColors;
  personId: string;
  number: number;
  color?: number;
};
export type GoalieOptions = {
  teamId: string;
  upload: boolean;
  self?: string;
  games: VideoOptions["games"];
  session?: CameraSession;
  colors?: JerseyColors;
  clips: {
    id: string;
    gameId: string;
    personId: string;
    offset: number;
    seconds: number;
    state: RunStatus;
    waiting?: true;
    partial?: true;
    reviewed: boolean;
  }[];
  /** The player's own clips that wait for a Captain, or were not confirmed. */
  held?: {
    id: string;
    gameId: string;
    offset: number;
    seconds: number;
    state: "waiting" | "no";
  }[];
};
export type VideoDispatch = {
  teamId: string;
  guildId: string;
  id: string;
  kind: string;
  startsAt: number;
  endsAt: number;
  level: RunRequest["level"];
  request: Omit<RunRequest, "assignment"> & {
    // Supplied by Workshop only after resolving a listed ice time. These
    // fields never leave the Worker in the processor envelope.
    sessionId?: string;
    sessionKind?: "stick-puck" | "drop-in";
    personal?: true;
    sessionStart?: number;
    sessionEnd?: number;
    /** Surface authenticated at upload and again before reservation. */
    goalieCamera?: "player" | "gameday";
    /** Private net feed. No provider recording, Going choice or skater match. */
    cameraSession?: CameraSession;
    cameraSyncMs?: number;
    /** Another team's game, read for its record alone. */
    recordOnly?: true;
    assignment: Omit<Assignment, "numbers"> & { numbers: NumberHint[] };
  };
  quote: BudgetQuote;
  previous?: string;
};
