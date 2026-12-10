import { NUDGE_QUIET } from "../../../src/copy";
import { clock, plural } from "../../team/format";

/** Whether a nudge's answer sent or queued anything. */
export const nudgeSent = (result: unknown) =>
  Boolean(
    (result as { current?: { queued?: number } } | undefined)?.current?.queued,
  );

/** The words a nudge's answer is told in. */
export function nudgeWords(result: unknown, timeZone: string) {
  const { queued, at, quiet } = ((result as { current?: object } | undefined)
    ?.current ?? {}) as { queued?: number; at?: number; quiet?: boolean };
  if (quiet && !queued) return NUDGE_QUIET;
  if (!queued) return "Already nudged";
  if (quiet && at)
    return `${plural(queued, "nudge")} held until ${clock(at, timeZone)}`;
  return `Nudged ${plural(queued, "player")}`;
}
