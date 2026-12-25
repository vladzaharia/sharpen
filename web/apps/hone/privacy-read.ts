import { get, workspaceKey } from "../../client";
import type { Keep } from "../../offline/policy";
import { untilOwn } from "../../offline/policy";
import { read } from "../../offline/read";

/** The Hone+ addendum as the server gives it, and the version this person has seen. */
export type HonePrivacy = {
  version: number;
  seen: number | null;
  parts: { title: string; lines: string[] }[];
};

export const privacyPath = (staff: boolean) =>
  staff ? "/api/gameday/hone/privacy" : "/api/player/hone/privacy";

/** The last text read stands without a signal. It names no team and nobody. */
const keepPrivacy: Keep<HonePrivacy, HonePrivacy> = {
  of: "person",
  teams: () => [],
  names: false,
  version: 1,
  fields: ({ version, seen, parts }) => ({ version, seen, parts }),
  restore: (kept) => kept,
  until: (_, confirmed) => untilOwn(confirmed),
};

/** Whether there is anything to show is this read's answer, never the Hone+ switch: a team
 * that turned Hone+ off can read it while its film is kept. */
export const privacyQuery = (guild: string, staff: boolean) =>
  read({
    queryKey: [
      ...workspaceKey(guild),
      "hone-privacy",
      staff ? "gameday" : "player",
    ] as const,
    queryFn: ({ signal }) =>
      get<HonePrivacy>(privacyPath(staff), { guild, signal }),
    keep: keepPrivacy,
  });

/** A newer text than the one they saw. Someone who saw none has nothing that changed. */
export const privacyChanged = (data: HonePrivacy) =>
  data.seen !== null && data.seen < data.version;

/** Marks the version on the screen as seen, once. `sent` holds the last one sent. */
export function markPrivacySeen(
  data: HonePrivacy | undefined,
  sent: { current: number },
  send: (version: number) => void,
) {
  if (!data || (data.seen ?? 0) >= data.version) return;
  if (sent.current === data.version) return;
  sent.current = data.version;
  send(data.version);
}
