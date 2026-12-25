import { GAME_DAY } from "../copy";
import { press } from "../discord/parts";
import { webUrl } from "../discord-layout";
import type { MessageRows } from "../protocol";

/** What an alert's key says it is about: `susp:<id>`, `warn:<eventId>`, `appeal:<id>` or `pen:<id>`. */
export const DISCIPLINE_KINDS = ["suspension", "appeal-due", "penalty-check"];

const to = (ref: string, action: string) => `tm:alert:${ref}:${action}`;

/**
 * The controls of a discipline alert. A Captain or Alternate works from Discord and Game Day, never the dashboard.
 * In a direct message only links work. `seen` is a warning's version, and 1 on a suspension whose player is on lines
 * still to be played.
 */
export function disciplineRows(
  key: string,
  ref: string,
  dm: boolean,
  seen?: number,
): MessageRows[number]["components"] {
  const gameDay = {
    type: 2,
    style: 5,
    label: GAME_DAY,
    url: webUrl("/apps/gameday"),
  } as const;
  if (dm) return [gameDay];
  const rule = press("therule", to(ref, "rules"));
  if (key.startsWith("warn:"))
    return [
      press("addsusp", to(ref, "add-susp")),
      press("notsusp", to(ref, `dismiss:${seen}`)),
      rule,
    ];
  if (key.startsWith("appeal:"))
    return [press("appealsent", to(ref, "appeal-sent")), rule];
  if (key.startsWith("susp:"))
    return seen ? [press("pull", to(ref, "pull")), rule] : [rule, gameDay];
  return [gameDay];
}
