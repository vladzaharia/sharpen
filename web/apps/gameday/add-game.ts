import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useRef } from "react";
import { ApiError, post } from "../../client";
import { accessRefused } from "../../query-client";
import { toast } from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch } from "../../workspace";
import { todayKey, todayQuery } from "./data";
import { sendFresh } from "./ops";

/** The one write behind every form that adds a game. */
export function useAddGame({
  guild,
  stay,
  onSaved,
  onClose,
}: {
  guild: string;
  /** Stay on the page that opened the form instead of opening the new game. */
  stay: boolean;
  onSaved?: (day: string, team: string) => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const search = useSearch({ strict: false });
  const client = useQueryClient();
  const list = useQuery({
    ...todayQuery(guild),
    staleTime: 30_000,
  });
  // The form belongs to whoever it opened for.
  const owner = useRef("");
  owner.current ||= list.data?.viewer?.discordId ?? "";
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const write = useMutation({
    // Keep the originating visit even if the mutation options change mid-save.
    onMutate: () => isCurrent,
    mutationFn: (fields: Record<string, unknown>) => {
      const payload = { action: "game-add", ...fields };
      const serialized = JSON.stringify(payload);
      // A retry of the same form is the same op, so a lost answer never adds a second game.
      if (attempt.current?.payload !== serialized)
        attempt.current = { payload: serialized, id: crypto.randomUUID() };
      const opId = attempt.current.id;
      return sendFresh(
        owner.current,
        list.data,
        async () => {
          const fresh = await list.refetch();
          if (fresh.error) throw fresh.error;
          return fresh.data;
        },
        (csrf) =>
          post<{ current: { gameId: string } }>(
            "/api/gameday/action",
            guild,
            csrf,
            { ...payload, opId },
          ),
      );
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status < 500)
        attempt.current = null;
      if (accessRefused(error))
        void client.invalidateQueries({ queryKey: todayKey(guild) });
    },
    onSuccess: (result, fields, stillHere) => {
      attempt.current = null;
      toast(fields.kind === "practice" ? "Practice added" : "Game added");
      void client.invalidateQueries({ queryKey: todayKey(guild) });
      if (!stillHere()) return;
      onClose();
      onSaved?.(String(fields.date), String(fields.teamId));
      if (!stay)
        void navigate({
          to: "/apps/gameday/$gameId",
          params: { gameId: result.current.gameId },
          search: scopedSearch(search, guild),
        });
    },
  });
  return { list, write };
}
