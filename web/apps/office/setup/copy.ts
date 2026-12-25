import { ROLE_SLOT_COPY, SLOT_COPY } from "../../../../src/copy";
import type { InitStep } from "../../../../src/core/module-registry";

/** What each initialise step does, in the person's words. */
export const INIT_NAMES: Record<InitStep, string> = {
  members: "Load members",
  league: "Get league games",
  panel: "Booking panel",
  check: "Check channels and roles",
};
export const DONE_NAMES: Record<InitStep, string> = {
  members: "Members loaded",
  league: "League games on their way",
  panel: "Booking panel on its way",
  check: "Channels and roles checked",
};

const NAMES: Record<string, string> = {
  "sharpening.panel": "Booking panel channel",
};

/** A check names the thing it tested, a channel or a role. Legacy results kept only the role when both used the same key. */
export function slotLabel(slot: string, role: boolean) {
  const kind = role ? "role" : "channel";
  const label = (
    role
      ? ROLE_SLOT_COPY[slot as keyof typeof ROLE_SLOT_COPY]
      : SLOT_COPY[slot as keyof typeof SLOT_COPY]
  )?.label;
  if (!label) return undefined;
  if (!role && NAMES[slot]) return NAMES[slot];
  return label.endsWith(kind) ? label : `${label} ${kind}`;
}
