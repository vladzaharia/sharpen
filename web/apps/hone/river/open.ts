import { useRemembered } from "../../../shell/memory";

const NONE: string[] = [];

/** The streams that stand open on the skill plan. A list that leads there
 * opens the one that was pressed. */
export const useOpenStreams = (role: string, first = NONE) =>
  useRemembered(`hone.river.${role}`, first);
