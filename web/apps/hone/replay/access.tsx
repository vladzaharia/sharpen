import { createContext, type ReactNode, useMemo } from "react";
import { nativeClient } from "../../../../src/core/native-client";
import type { HoneData } from "../../../../src/team/coaching/view";
import { embedded, endpoint, request } from "../../../client";
import { type LoadNet, type NetCut, privateAngles } from "./paired";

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

export const AngleContext = createContext<
  | {
      replays: HoneData["replays"];
      tracks: Map<string, NetCut[]>;
      clip: LoadNet;
    }
  | undefined
>(undefined);

export function ReplayAccess({
  guild,
  team,
  staff,
  data,
  clip,
  children,
}: {
  guild: string;
  team: string;
  staff: boolean;
  data?: HoneData;
  clip?: LoadNet;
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
  const angles = useMemo(
    () =>
      data?.plus && data.hone && data.team === team && clip
        ? { replays: data.replays, tracks: privateAngles(data, staff), clip }
        : undefined,
    [data, team, staff, clip],
  );
  return (
    <ReadContext value={load}>
      <AngleContext value={angles}>{children}</AngleContext>
    </ReadContext>
  );
}
