import type { Lesson } from "./lessons";
import type { HighlightKind } from "./replay-highlights";
import type { StudyPlay } from "./study-index";
import type { Metric } from "./topics";

export type LearningJump =
  | {
      kind: "replay";
      id: string;
      at: number;
      start?: number;
      play?: number;
      highlight?: HighlightKind;
      step?: number;
      shift?: number;
    }
  | {
      kind: "clip";
      subject: "personal" | "team" | "scout";
      opponent?: string;
      key: Metric;
      game: string;
      watch: string;
      matched?: boolean;
      at: number;
      goalie?: true;
    }
  | { kind: "report"; game: string };

export type LearningSample = {
  game: string;
  title: string;
  startsAt: number;
  session?: "scrimmage" | "practice";
  /** The count always means the outcome named by topics[key].observed. */
  count?: { hits: number; seen: number; unclear: number };
  jump?: LearningJump;
  other?: LearningJump;
  /** Only present when supported by a confirmed historical shift. */
  shift?: number;
  /** Individual chart evidence. Never carried on a shared focus. */
  fact?: string;
};
export type Opportunity = {
  scene?: StudyPlay["scene"];
  id: string;
  source: "personal" | "team" | "opponent" | "report" | "play" | "highlight";
  title: string;
  role: "skater" | "goalie";
  key?: Metric;
  kind?: HighlightKind;
  /** Newest first, one activity and one comparable context per opportunity. */
  samples: LearningSample[];
  lesson: Lesson;
};
export type Focus = {
  id: string;
  since: number;
  /** The original date is stable even when later games arrive. */
  baseline: LearningSample;
  latest?: LearningSample;
  /** Private, exact setup completions since choosing this focus. */
  practice?: { ice: number; away: number; solo?: number };
};
export type Learning = {
  cards: Opportunity[];
  /** Web and Discord submit the same actor-scoped, opaque version. */
  version?: string;
  personal?: Focus;
  team?: Focus;
  /** The previous team cue can be reviewed after the final. */
  recap?: { card: Opportunity; focus: Focus };
};
export type FocusChange = {
  action: "focus";
  id: string | null;
  version: string;
};

export type StudyKits = {
  id: string;
  title: string;
  startsAt: number;
  choices: number[];
  home?: number;
  away?: number;
  /** A scrimmage against a named team can be said to be our own, with both sides ours. */
  mayBeBoth?: true;
  both?: true;
  ourSide: "home" | "away";
  version: string;
};
export type KitChange = {
  action: "study-colors";
  id: string;
  /** Both zero: both sides are ours. */
  home: number | null;
  away: number | null;
  version: string;
};
