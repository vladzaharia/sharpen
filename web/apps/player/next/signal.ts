import { useSignal } from "../../../offline/signal";

/** Why a control cannot be used now. Undefined while there is a signal. */
export const useNeedsSignal = (reason: string) =>
  useSignal().on ? undefined : reason;
