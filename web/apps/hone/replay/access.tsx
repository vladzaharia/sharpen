import { createContext, type ReactNode, useMemo } from "react";
import { nativeClient } from "../../../../src/core/native-client";
import { embedded, endpoint, request } from "../../../client";

export type Asset = {
  part?: number;
  map?: 1;
  plays?: 1;
  sightings?: 1;
  highlights?: 1;
  puck?: 1;
  motion?: 1;
  jersey?: number;
  color?: number;
};
export type ReadReplay = ((
  id: string,
  asset: Asset,
  signal: AbortSignal,
) => Promise<Response>) & {
  movieUrl?: (id: string, part: number) => URL;
};
export const ReadContext = createContext<ReadReplay | undefined>(undefined);

export function ReplayAccess({
  guild,
  team,
  staff,
  children,
}: {
  guild: string;
  team: string;
  staff: boolean;
  children: ReactNode;
}) {
  const load = useMemo<ReadReplay>(() => {
    const route = staff
      ? "/api/gameday/hone/replay"
      : "/api/player/hone/replay";
    const url = (id: string, asset: Asset) =>
      endpoint(route, guild, {
        team,
        id,
        ...asset,
        ...(asset.map && { tracks: 1 }),
      });
    const read: ReadReplay = (id, asset, signal) =>
      request(url(id, asset), { signal }, guild);
    // Web browsers send the existing same-origin session on each range. In
    // embedded clients use the authenticated request path for media too.
    if (
      typeof window !== "undefined" &&
      window.self === window.top &&
      !embedded &&
      !nativeClient(navigator.userAgent)
    ) {
      read.movieUrl = (id, part) => url(id, { part });
    }
    return read;
  }, [guild, team, staff]);
  return <ReadContext value={load}>{children}</ReadContext>;
}
