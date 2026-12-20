import { createContext, useContext } from "react";
import type { Agenda, Snapshot } from "../../../src/mobile/model";
import type { CheckRange, Preferences } from "../../../src/mobile/planner";
import type { HealthWorkout } from "../../../src/training/timing";
import type { Feature, Reply } from "./bridge";
export type Options = {
  training?: import("../../../src/training/watch").TrainingRequest;
  workout?: HealthWorkout;
  enabled?: boolean;
  plan?: string;
  ranges?: CheckRange[];
  time?: number;
};
export type Phone = {
  native: boolean;
  agenda?: Agenda;
  snapshot?: Snapshot;
  settings: Preferences;
  save: (settings: Preferences) => boolean;
  refresh: () => void;
  loading: boolean;
  failed: boolean;
  unavailable?: string;
  refreshing: boolean;
  supports: (feature: Feature) => boolean;
  request: (feature: Feature, options: Options) => Promise<Reply>;
  status?: Reply;
  checkedAt?: number;
  syncing: boolean;
};

export const DeviceContext = createContext<Phone | null>(null);
export const usePhone = () => useContext(DeviceContext);
