import { useQuery } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { profileQuery } from "../../../client";
import { useWorkspace } from "../../../workspace";
import type { PlayerSharpening, Read } from "../api";
import {
  parseSkates,
  reconcileCuts,
  type SkateLog,
  skateSnapshot,
  skateStorageKey,
  subscribeSkates,
  writeSkates,
} from "../skate-log";

export type LogState = {
  /** `waiting`: whose device this is, is not known yet. `broken`: this device cannot read it.
      `stale`: a correction from the shop did not reach it. */
  status: "waiting" | "broken" | "stale" | "ready";
  storageKey: string;
  snapshot: string | null | undefined;
  log: SkateLog | null;
  retry: () => void;
};

/** The skate log of the signed-in person, kept on this device. Without a read of
    the shop it is theirs all the same, and nothing in it is corrected. */
export function useSkateLog(data?: Read<PlayerSharpening>): LogState {
  const { guild } = useWorkspace();
  const profile = useQuery({ ...profileQuery(guild), enabled: false });
  const owner = profile.data?.profile.discord_id;
  const mine = Boolean(
    owner &&
      profile.data?.guildId === guild &&
      (!data || (data.guildId === guild && data.viewer?.discordId === owner)),
  );
  const storageKey = mine && owner ? skateStorageKey(guild, owner) : "";
  const snapshot = useSyncExternalStore(subscribeSkates, () =>
    storageKey ? skateSnapshot(storageKey) : null,
  );
  const saved = useMemo(
    () => (snapshot === undefined ? null : parseSkates(snapshot)),
    [snapshot],
  );
  const log = useMemo(
    () => saved && (data ? reconcileCuts(saved, data) : saved),
    [saved, data],
  );
  const [failed, setFailed] = useState(false);
  const correct = useCallback(() => {
    if (!storageKey || !log || log === saved || snapshot === undefined) return;
    writeSkates(storageKey, snapshot, log).then(
      () => setFailed(false),
      () => setFailed(true),
    );
  }, [storageKey, log, saved, snapshot]);
  useEffect(correct, [correct]);
  return {
    status: !storageKey
      ? "waiting"
      : !log
        ? "broken"
        : failed && log !== saved
          ? "stale"
          : "ready",
    storageKey,
    snapshot,
    log,
    retry: correct,
  };
}
