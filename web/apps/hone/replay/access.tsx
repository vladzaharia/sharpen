import { type ReactNode, useMemo } from "react";
import { nativeClient } from "../../../../src/core/native-client";
import type { HoneData } from "../../../../src/team/coaching/view";
import { ApiError, embedded, endpoint, post, request } from "../../../client";
import { StillsContext, useStillBook } from "../film";
import {
  AngleContext,
  type Asset,
  ReadContext,
  type ReadReplay,
} from "./context";
import { type LoadNet, privateAngles } from "./paired";

export type { Asset, ReadReplay } from "./context";

/** Asks again by itself, without a word, when told to wait a short while. */
export async function patiently<T>(
  ask: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (let tried = 0; ; tried++)
    try {
      return await ask();
    } catch (error) {
      if (
        !(error instanceof ApiError && error.status === 429) ||
        tried === 3 ||
        !error.retryAfter ||
        error.retryAfter > 30_000
      )
        throw error;
      const wait = error.retryAfter;
      await new Promise((done) => setTimeout(done, wait));
      signal?.throwIfAborted();
    }
}

export function ReplayAccess({
  guild,
  team,
  staff,
  data,
  clip,
  csrf,
  children,
}: {
  guild: string;
  team: string;
  staff: boolean;
  data?: HoneData;
  clip?: LoadNet;
  csrf?: string;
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
    const get = (address: URL, signal?: AbortSignal) =>
      patiently(() => request(address, { signal }, guild), signal);
    const read: ReadReplay = (id, asset, signal) => get(url(id, asset), signal);
    read.figures = (id, jersey, signal) =>
      get(
        endpoint(route.replace(/replay$/, "figures"), guild, {
          team,
          id,
          ...jersey,
        }),
        signal,
      );
    if (staff && csrf) {
      const address = (id: string) =>
        endpoint("/api/gameday/hone/number", guild, { team, id });
      read.numbers = {
        list: async (id, signal) => (await get(address(id), signal)).json(),
        // Told to wait, nothing was changed yet.
        change: (id, change) =>
          patiently(() =>
            post(
              `${address(id).pathname}${address(id).search}`,
              guild,
              csrf,
              change,
            ),
          ),
      };
    }
    if (csrf) {
      const address = (id: string) =>
        endpoint(route.replace(/replay$/, "taps"), guild, { team, id });
      read.taps = {
        read: async (id, signal) => (await get(address(id), signal)).json(),
        // Told to wait, nothing was kept yet.
        press: (id, press) =>
          patiently(() =>
            post(
              `${address(id).pathname}${address(id).search}`,
              guild,
              csrf,
              press,
            ),
          ),
      };
    }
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
  }, [guild, team, staff, csrf]);
  const angles = useMemo(
    () =>
      data?.plus && data.hone && data.team === team && clip
        ? { replays: data.replays, tracks: privateAngles(data, staff), clip }
        : undefined,
    [data, team, staff, clip],
  );
  // Whoever gets the clips of this team's record gets their pictures, with a
  // player profile of their own or without one.
  const viewer = data?.plus && data.hone && data.team === team;
  const person = viewer ? data.practice.self?.id : undefined;
  const book = useStillBook({ guild, team, person: person ?? "", staff });
  return (
    <ReadContext value={load}>
      <AngleContext value={angles}>
        <StillsContext value={viewer ? book : undefined}>
          {children}
        </StillsContext>
      </AngleContext>
    </ReadContext>
  );
}
