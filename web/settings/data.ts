import type { Choice, SettingsData } from "../client";
import type { FieldEnv } from "./fields";

/** What the settings read gives every page: the manager's, or a sharpener's posts. */
export type PageData = SettingsData;

/** What the controls need from the read: Discord's channels and roles, and the message defaults. */
export const envOf = (data: PageData): FieldEnv => ({
  channels: data.channels,
  forums: data.forums,
  roles: ("roles" in data ? data.roles : undefined) ?? ([] as Choice[]),
  messages: "messageDefaults" in data ? data.messageDefaults : null,
});

/** The values and lines of the sections that keep their own, by section id; none on a sharpener's read. */
export const ownOf = (
  data: PageData,
): Record<string, Record<string, unknown>> =>
  ("own" in data ? data.own : undefined) ?? {};
