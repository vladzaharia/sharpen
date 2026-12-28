import type {
  StrengthChange,
  StrengthState,
} from "../../training/away/session";
import type { WorkoutChange, WorkoutLog } from "../../training/away/workout";
import type { Position } from "../../training/platform";
import type { WatchChange } from "../../training/watch";
import type { RankRoles } from "../ranks";
import type { Place } from "./steps";

/** Drill keys index the stable catalog. Never use an index as a player-facing number. */
export type IceSetup = {
  people: number;
  goalie: boolean;
  minutes: number;
  basics: boolean;
  small: boolean;
  /** The ice time the plan is for, in Unix seconds; 0 is none, absent the next one. */
  on?: number;
};
export type PracticePerson = { id: string; name: string; number?: string };
export type IcePlan = IceSetup & {
  drills: number[];
  /** The first participant plays goal if goalie is set. */
  participants: PracticePerson[];
  /** The person's own share of the saved plan, kept while it is changed. */
  shareId?: string;
  /** How many drills the last run went past; none while it has not run. */
  ran?: number;
  /** For next time. Read by its writer alone, never part of a shared plan. */
  note?: string;
};
export type SharedSkate = IcePlan & {
  id: string;
  at: number;
  owner: string;
  mine: boolean;
  /** What the owner wrote to everybody in the plan. */
  note?: string;
};
/** How a logged session went, told to its owner alone. */
export type Remark = {
  /** `FEELS` in the shared words. */
  feel?: 1 | 2 | 3;
  note?: string;
};
export type PracticeLog = Remark & {
  started?: number;
  pauses?: [number, number][];
  counts?: number[];
  id: string;
  at: number;
  drills: number[];
  minutes: number;
  people: number;
  goalie: boolean;
};
export type PracticeState = {
  /** Personal coaching preferences are independent of roster assignments. */
  position?: Position;
  usual?: Position;
  goals?: Partial<Record<Position, string>>;
  /** Steps the player marked done, and when in Unix seconds. */
  steps?: Partial<Record<string, number>>;
  strength?: StrengthState;
  /** Past completions their owner can view or remove in Stride. Excluded
   * from workout progress, recommendations and health exports. */
  rallyHistory?: { revision: number; ice?: PracticeLog[]; away?: WorkoutLog[] };
  revision: number;
  favorites: number[];
  plan: IcePlan | null;
  shared: SharedSkate[];
  log: PracticeLog[];
  roster: PracticePerson[];
  self: PracticePerson | null;
  priorities: number[];
};
export type PracticeChange =
  | { op: "position"; position: Position }
  /** The focus. `place` is where a skater stands in the lineup, forwards' if
   * left out: it decides what is ahead and what comes before. */
  | { op: "goal"; position: Position; skill: string; place?: Place }
  | {
      op: "step";
      position: Position;
      skill: string;
      done: boolean;
      place?: Place;
    }
  /** Marks everything before the step as done and makes it the focus. */
  | { op: "start"; position: Position; skill: string; place?: Place }
  | StrengthChange
  | WorkoutChange
  | WatchChange
  | { op: "favorite"; drill: number; save: boolean }
  | {
      op: "build";
      setup: IceSetup;
      participants: string[];
      priority?: number[];
    }
  | { op: "edit"; setup: IceSetup; participants: string[]; drills: number[] }
  | { op: "share"; participants?: string[]; note?: string }
  /** Empty clears it. */
  | { op: "note"; note: string }
  | { op: "unshare"; id: string }
  | { op: "copy"; id: string }
  | (Remark & {
      op: "complete";
      elapsed?: number;
      /** Seconds since the session stopped, when it is logged later. */
      ago?: number;
      drills: number[];
      people: number;
      goalie: boolean;
    })
  /** The entry says exactly this from now on: what is left out is cleared. */
  | (Remark & { op: "remark"; id: string })
  | { op: "forget"; id: string }
  | { op: "forget-rally"; kind: "ice" | "away"; revision: number; id: string };
export type PracticeActor = {
  /** Server-only. The acting member's live roles take precedence over cached roles. */
  rankRoles?: RankRoles;
  roles?: string[];
  readOnly?: boolean;
  teamId: string;
  userId: string;
  personId?: string;
  staff: boolean;
  now: number;
  priorities: number[];
};
