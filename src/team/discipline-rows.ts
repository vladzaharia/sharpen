import {
  DISC_ADD,
  DISC_APPEAL_SENT,
  DISC_DISMISS,
  DISC_RULE,
  GAME_DAY,
} from "../copy";
import { webUrl } from "../discord-layout";
import type { MessageRows } from "../protocol";

/** What an alert's key says it is about: `susp:<id>`, `warn:<eventId>`, `appeal:<id>` or `pen:<id>`. */
export const DISCIPLINE_KINDS = ["suspension", "appeal-due", "penalty-check"];

const button = (label: string, ref: string, action: string) =>
  ({
    type: 2,
    style: 2,
    label,
    custom_id: `tm:alert:${ref}:${action}`,
  }) as const;

/**
 * The controls of a discipline alert. A Captain or Alternate works from Discord and Game Day, never the dashboard.
 * In a direct message only links work.
 */
export function disciplineRows(
  key: string,
  ref: string,
  dm: boolean,
  version?: number,
): MessageRows[number]["components"] {
  const gameDay = {
    type: 2,
    style: 5,
    label: GAME_DAY,
    url: webUrl("/apps/gameday"),
  } as const;
  if (dm) return [gameDay];
  if (key.startsWith("warn:"))
    return [
      button(DISC_ADD, ref, "add-susp"),
      button(DISC_DISMISS, ref, `dismiss:${version}`),
      button(DISC_RULE, ref, "rules"),
    ];
  if (key.startsWith("appeal:"))
    return [
      button(DISC_APPEAL_SENT, ref, "appeal-sent"),
      button(DISC_RULE, ref, "rules"),
    ];
  if (key.startsWith("susp:"))
    return [button(DISC_RULE, ref, "rules"), gameDay];
  return [gameDay];
}
