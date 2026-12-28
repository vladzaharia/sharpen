// Film input is in absolute rink feet, with height last. After fitting,
// all positions are in metres, Y up, positive Z toward lower rink y.
import { STICKS } from "../../../src/team/coaching/record/body";

export const P = {
  rAnkle: 0,
  rKnee: 1,
  rHip: 2,
  lHip: 3,
  lKnee: 4,
  lAnkle: 5,
  neck: 6,
  head: 7,
  rWrist: 8,
  rElbow: 9,
  rShoulder: 10,
  lShoulder: 11,
  lElbow: 12,
  lWrist: 13,
  butt: 14,
  heel: 15,
  toe: 16,
  rSkate: 17,
  lSkate: 18,
  gaze: 19,
} as const;

/** One person's way through the film, in the record's own form. */
export type RawTrack = {
  /** Moments a second. */
  rate: number;
  /** The first moment's number. */
  from: number;
  /** 42 numbers a moment, or null where nothing is known. */
  xyz: (ArrayLike<number> | null)[];
  /** 14 signs a moment: s seen, w worked out between looks, f filled in. */
  how?: (string | null)[];
  /** 14 numbers a moment, 0 to 1. */
  sure?: (ArrayLike<number> | null)[];
  stick?: {
    xyz: (ArrayLike<number> | null)[];
    how?: (string | null)[];
    sure?: (ArrayLike<number> | null)[];
  } | null;
  /** Turn and tip of the right and the left skate, in degrees, where known. */
  skates?: (ArrayLike<number> | null)[];
  /** Turn and tip of the head, in degrees, where known. */
  head?: (ArrayLike<number> | null)[];
  /** Confidence of skate angles [right, left], and head, from zero to one. */
  skatesSure?: (ArrayLike<number> | null)[];
  headSure?: (number | null)[];
  /** Marks for right skate, left skate and head, in that order. */
  anglesHow?: (string | null)[];
};

/** Everything the figure needs for one moment. Reused between questions. */
export type Stance = {
  /** Preserve authored stick contact and lifts without film settling. */
  readonly authored: boolean;
  /** 17 points: the 14, then butt, heel and toe of the stick. */
  points: Float32Array;
  /** Meters a second of the hips. */
  velocity: Float32Array;
  /** Where each skate points on the ice, a unit vector: right x, z, left x, z. */
  skates: Float32Array;
  /** Measured skate pitch in radians. */
  tips: Float32Array;
  /** How much each skate stands on the ice, 0 to 1: right, left. */
  onIce: Float32Array;
  /** Where the eyes look, a unit vector. */
  look: Float32Array;
  /** How firmly each hand holds the stick, 0 to 1: right, left. */
  hold: Float32Array;
  /**
   * Where things turn to around a line that itself says nothing of it, in unit
   * vectors: right and left elbow, right and left knee, the thumb of the right
   * and of the left hand around the forearm, the blade around the shaft.
   */
  ways: Float32Array;
  /** 0 when there is no stick, 1 when there is. */
  stick: number;
  /** How well each of the 17 points and three directions is known, 0 to 1. */
  known: Float32Array;
  /** Which hand is the lower one. */
  shoots: "right" | "left";
};

export type Track = {
  /** Seconds of the film. */
  from: number;
  to: number;
  shoots: "right" | "left";
  /** False where nobody is there. */
  at(t: number, into: Stance, xFt?: number, yFt?: number): boolean;
};

export const FOOT = 0.3048;

export const newStance = (authored = false): Stance => ({
  authored,
  points: new Float32Array(51),
  velocity: new Float32Array(3),
  skates: new Float32Array(4),
  onIce: new Float32Array(2),
  tips: new Float32Array(2),
  look: new Float32Array(3),
  hold: new Float32Array(2),
  ways: new Float32Array(21),
  stick: 0,
  known: new Float32Array(20),
  shoots: "right",
});

export const BLADE_LENGTH = 0.29;

export const dimensions = (goalie: boolean) => ({
  shaft: (goalie ? STICKS.goalie : STICKS.skater) * FOOT,
  blade: goalie ? 0.045 : 0.035,
});

export type Piece = {
  /** Film seconds of the first fine step. */
  from: number;
  /** Fine steps. */
  size: number;
  points: Float32Array;
  skates: Float32Array;
  tips: Float32Array;
  onIce: Float32Array;
  look: Float32Array;
  hold: Float32Array;
  ways: Float32Array;
  stick: Float32Array;
  lower: Float32Array;
  known: Float32Array;
};

export type Fit = { pieces: Piece[]; step: number };
