import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import type { SetupView } from "../src/core/onboarding";
import type { Profile } from "../src/profiles";
import { ApiError, post, workspaceKey } from "./client";

type Saved = {
  saved: boolean;
  batchId?: string;
  teamId?: string;
  started?: boolean;
  profile?: Profile;
  /** A setup save answers the steps and the initialise state as they now stand. */
  setup?: SetupView;
  failed?: string[];
  /** How many accepted suggestions were applied. */
  applied?: number;
};

export function useWrite(
  guild: string,
  csrf: string,
  target:
    | boolean
    | "team"
    | "settings"
    | "setup"
    | "league-source"
    | "league-link"
    | "rink" = false,
) {
  const path =
    target === "settings"
      ? "/api/settings"
      : target === "setup"
        ? "/api/setup"
        : target === "league-source"
          ? "/api/team/league-source"
          : target === "league-link"
            ? "/api/team/league-link"
            : target === "rink"
              ? "/api/team/rink"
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
