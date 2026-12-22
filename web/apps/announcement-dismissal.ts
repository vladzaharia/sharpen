import {
  type QueryKey,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLayoutEffect } from "react";
import { clearToasts, toast } from "../../packages/ui/src";
import type { GameAnnouncement } from "../../src/team/announcements";
import { ApiError, post, workspaceKey } from "../client";
import { type AnnouncementVersion, acknowledged } from "./announcement-notices";

export type Reader = {
  guild: string;
  team: string;
  viewer: string;
  csrf: string;
  /** The read that holds the announcements. */
  queryKey: QueryKey;
};

const NONE: AnnouncementVersion[] = [];

// The workspace clears this memory on account or grant changes. No text,
// credentials or operations go to persistent storage or the offline queue.
const dismissedKey = ({ guild, viewer, team }: Reader, gameId: string) => [
  ...workspaceKey(guild),
  "dismissed-announcements",
  viewer,
  team,
  gameId,
];

/** What this reader put away of one game. */
export function useDismissed(reader: Reader, gameId: string) {
  return (
    useQuery<AnnouncementVersion[]>({
      queryKey: dismissedKey(reader, gameId),
      queryFn: skipToken,
      enabled: false,
      gcTime: Infinity,
    }).data ?? NONE
  );
}

/** The same with the way to put one away. The header's notices and the page of
 * the game share it. */
export function useDismissal(reader: Reader, gameId: string) {
  const { guild, team, csrf, queryKey } = reader;
  const client = useQueryClient();
  const key = dismissedKey(reader, gameId);
  const local = useDismissed(reader, gameId);
  const scope = JSON.stringify(key);
  useLayoutEffect(() => () => clearToasts(scope), [scope]);

  async function dismiss(note: GameAnnouncement) {
    const seen = client.getQueryData<AnnouncementVersion[]>(key) ?? [];
    if (acknowledged(note, seen)) return;
    client.setQueryData(key, [...seen, { id: note.id, version: note.version }]);
    if (!navigator.onLine) return;
    const refresh = () => client.invalidateQueries({ queryKey, exact: true });
    try {
      const result = await post<{ dismissed: boolean }>(
        "/api/announcements/dismiss",
        guild,
        csrf,
        {
          team,
          gameId,
          announcementId: note.id,
          expectedVersion: note.version,
        },
      );
      if (!result.dismissed) await refresh();
    } catch (error) {
      if (
        error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.status)
      ) {
        await refresh();
      } else if (
        client.getQueryCache().find({ queryKey: key })?.getObserversCount()
      ) {
        toast("Dismissed for this visit.", "neutral", scope);
      }
    }
  }
  return { local, dismiss };
}
