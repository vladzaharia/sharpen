import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import type { Profile } from "../src/profiles";
import { ApiError, post, workspaceKey } from "./client";

type Saved = {
  saved: boolean;
  batchId?: string;
  teamId?: string;
  started?: boolean;
  profile?: Profile;
};

export function useWrite(
  guild: string,
  csrf: string,
  target: boolean | "team" | "settings" = false,
) {
  const path =
    target === "settings"
      ? "/api/settings"
      : target === "team"
        ? "/api/team/action"
        : target
          ? "/api/profile-action"
          : "/api/action";
  const queryClient = useQueryClient();
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const mutation = useMutation({
    mutationFn: (payload: object) => {
      const given = (payload as { requestId?: string }).requestId;
      if (given) return post<Saved>(path, guild, csrf, payload);
      const serialized = JSON.stringify(payload);
      if (attempt.current?.payload !== serialized)
        attempt.current = { payload: serialized, id: crypto.randomUUID() };
      return post<Saved>(path, guild, csrf, {
        ...payload,
        requestId: attempt.current.id,
      });
    },
    onError: (error) => {
      // An ambiguous transport failure can be retried with the same ID.
      if (error instanceof ApiError && error.status < 500)
        attempt.current = null;
    },
    onSuccess: () => {
      attempt.current = null;
      void queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
    },
  });
  return mutation;
}
