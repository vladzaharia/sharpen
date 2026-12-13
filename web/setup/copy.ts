import { ROLE_SLOT_COPY, SLOT_COPY } from "../../src/copy";
import type { InitStep } from "../../src/core/module-registry";

/** What each initialise step does, in the person's words. */
export const INIT_NAMES: Record<InitStep, string> = {
  members: "Load members",
  league: "Fetch the league",
  panel: "Post the service panel",
  check: "Check channels and roles",
};

/** A check names the thing it tested. Legacy results kept only the role when both used the same key. */
export function slotLabel(slot: string, role: boolean) {
  const channelName = SLOT_COPY[slot as keyof typeof SLOT_COPY]?.label;
  const roleName = ROLE_SLOT_COPY[slot as keyof typeof ROLE_SLOT_COPY]?.label;
  if (channelName && roleName)
    return role ? `${roleName} role` : `${channelName} channel`;
  return role ? roleName : channelName;
}

/** What to do when a picker has nothing to list. */
export const NO_CHANNELS =
  "No channel Sharpen can post in. Add Sharpen to one in Discord.";
export const NO_ROLES = "No roles yet. Make one in Discord's server settings.";
