// The rink is measured in feet. Time in a track runs from 0 to 100 percent.
export type Point = [x: number, y: number];
export type Keyframe = [time: number, x: number, y: number];
export type Track = Point | Keyframe[];

export type Scene = {
  asset: string;
  title: string;
  focus: string;
  role: string;
  view: [x: number, y: number, width: number, height: number];
  tracks: Record<string, Track>;
  decision: number;
  duration: number;
  beats: [string, string, string];
  cueAt?: [number, number];
  cones?: Point[];
  bench?: Point;
  sight?: [start: number, end: number, x: number, y: number][];
  guideLine?: [Point, Point];
  targetRing?: Point;
  facing?: [time: number, degrees: number][];
  exit?: [player: string, time: number];
  puckTrail?: number;
  markerScale?: number;
  calls?: {
    from: number;
    to: number;
    text: string;
    corner: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  }[];
  /** Degrees the ice under a scene was turned from the lengthwise rink. */
  turned?: -90 | 90;
};

export type Pair = {
  show: Scene;
  avoid: Scene;
  drill?: number;
  watch?: string;
  counter?: string;
  fallback?: string;
  opportunity?: string;
  transfer?: string;
};

export type Variant = Pair & {
  setup: string;
  why: string;
  fix: string;
  gear: string;
  steps: string[];
  target: string;
  space: string;
  roles: string[];
};

export { motion } from "./motion-data";
export { variants } from "./variants-data";
