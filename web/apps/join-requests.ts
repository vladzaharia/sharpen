import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { JOIN_ENDED, JOIN_ROSTER_REFUSAL } from "../../src/copy";
import { get, post, workspaceKey } from "../client";
import { toast } from "../ui";
import { clock, dayKey, relativeDay } from "./player/shared";

/** How a request stands, as the server says it. */
export type JoinState = "asked" | keyof typeof JOIN_ENDED;

export type JoinAsk = {
  id: string;
  team: string;
  teamName: string;
  askedAt: number;
  name: string;
  avatar: string | null;
  /** Managers only: the names of the league roster that nobody holds. */
  roster?: { ref: string; name: string; number: string | null }[];
};

export type JoinView = {
  teams: { id: string; name: string; logo: string | null; canAsk: boolean }[];
  request: {
    id: string;
    team: string;
    state: JoinState;
    askedAt: number;
  } | null;
  csrf: string;
  guildId: string;
};

export const joinKey = (guild: string, ...more: string[]) =>
  [...workspaceKey(guild), "join", ...more] as const;

/** "Today, 5:40 PM", else "Wed Dec 16". */
export function askedWhen(seconds: number, timeZone: string) {
  const now = Date.now() / 1000;
  const day = relativeDay(seconds, now, timeZone);
  return dayKey(seconds, timeZone) === dayKey(now, timeZone)
    ? `${day}, ${clock(seconds, timeZone)}`
    : day;
}

const BENCH = "/api/gameday/bench/joins";
const MANAGER = "/api/people/join-requests";

/**
 * The open requests of one team, or of every team for a manager, and their
 * answers. An answered request stays in its row and says how it ended.
 */
export function useJoinAsks(guild: string, team?: string, enabled = true) {
  const client = useQueryClient();
  const path = team ? BENCH : MANAGER;
  const read = useQuery({
    queryKey: joinKey(guild, team ?? "every"),
    queryFn: ({ signal }) =>
      get<{ requests: JoinAsk[]; csrf: string }>(path, {
        guild,
        signal,
        values: { team },
      }),
    enabled,
    retry: false,
    refetchOnMount: "always",
  });
  const [ended, setEnded] = useState<
    Record<string, { ask: JoinAsk; state: JoinState }>
  >({});
  const [busy, setBusy] = useState<string>();
  const [refused, setRefused] = useState<
    Record<string, { roster: string; said: string }>
  >({});
  const open = read.data?.requests ?? [];
  const rows = [
    ...open,
    ...Object.values(ended)
      .map(({ ask }) => ask)
      .filter((ask) => !open.some((row) => row.id === ask.id)),
  ].sort((a, b) => b.askedAt - a.askedAt || a.id.localeCompare(b.id));
  async function answer(ask: JoinAsk, accept: boolean, roster?: string) {
    if (!read.data) return;
    setBusy(ask.id);
    try {
      const { state } = await post<{ state: JoinState }>(
        path,
        guild,
        read.data.csrf,
        { id: ask.id, accept, roster: roster || undefined },
      );
      setEnded((before) => ({ ...before, [ask.id]: { ask, state } }));
    } catch (error) {
      const said = (error as Error).message;
      // What is wrong with the chosen name stands at its field.
      if (roster && said === JOIN_ROSTER_REFUSAL)
        setRefused((before) => ({ ...before, [ask.id]: { roster, said } }));
      else toast(said, "error");
    }
    // The roster, the counts and the list all stand on the answer.
    await client.invalidateQueries({ queryKey: workspaceKey(guild) });
    setBusy(undefined);
  }
  return {
    rows,
    /** The first answer is still on its way: what stands around it waits. */
    loading: read.isLoading,
    /** How a row ended, in words, or nothing while it is open. */
    said: (id: string) => {
      const state = ended[id]?.state;
      return state && state !== "asked" ? JOIN_ENDED[state] : undefined;
    },
    /** Why the roster name that stands was refused, until another is chosen. */
    refused: (id: string, roster?: string) =>
      refused[id]?.roster === roster ? refused[id]?.said : undefined,
    waiting: rows.filter((row) => !ended[row.id]).length,
    busy,
    answer,
  };
}
