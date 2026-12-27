import { BLOCKED_PEOPLE, HONE_PRIVACY } from "../../../src/copy";
import type { Meaning } from "../../shell/meanings";

/** The side panels Settings lists, in Stride and in Rally: the name and the sign of each. */
export const PANELS = {
  "sub-requests": { title: "Sub requests", sign: "subs" },
  reminders: { title: "Discord reminders", sign: "notices" },
  duties: { title: "Duties", sign: "duties" },
  trips: { title: "Trips and alarms", sign: "trips" },
  credits: { title: "Credits", sign: "credits" },
  blocked: { title: BLOCKED_PEOPLE, sign: "blocked" },
  "hone-privacy": { title: HONE_PRIVACY, sign: "privacy" },
  account: { title: "Account", sign: "account" },
  settings: { title: "Settings", sign: "settings" },
} as const satisfies Record<string, { title: string; sign: Meaning }>;

export type PanelName = keyof typeof PANELS;

export const isPanel = (name: string): name is PanelName =>
  Object.hasOwn(PANELS, name);
