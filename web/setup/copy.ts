import { SLOT_COPY } from "../../src/copy";
import type { InitStep } from "../../src/core/module-registry";

/** What each initialise step does, in the person's words. */
export const INIT_NAMES: Record<InitStep, string> = {
  members: "Load members",
  league: "Fetch the league",
  panel: "Post the service panel",
  check: "Check channels",
};

/** The label of a channel slot the check names. */
export const slotLabel = (slot: string) =>
  SLOT_COPY[slot as keyof typeof SLOT_COPY]?.label ?? slot;

/** What to do when a picker has nothing to list. */
export const NO_CHANNELS =
  "No channel Sharpen can post in. Add Sharpen to one in Discord.";
export const NO_ROLES = "No roles yet. Make one in Discord's server settings.";
