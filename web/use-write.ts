import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { SetupView } from "../src/core/onboarding";
import type { Profile } from "../src/profiles";
import { ApiError, post, workspaceKey } from "./client";

type Saved = {
  saved: boolean;
  created?: number;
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

/** Retry an unacknowledged write from the same control under its original request ID. */
export function useMutationPost(path: string, guild: string, csrf: string) {
  return useMemo(() => {
    const attempts = new Map<string, { body: string; id: string }>();
    return async <T>(payload: object, control = ""): Promise<T> => {
      if ((payload as { requestId?: string }).requestId) {
        attempts.delete(control);
        return post<T>(path, guild, csrf, payload);
      }

      const body = JSON.stringify(payload);
      let attempt = attempts.get(control);
      if (attempt?.body !== body) {
        attempt = { body, id: crypto.randomUUID() };
        attempts.set(control, attempt);
      }
      try {
        const result = await post<T>(path, guild, csrf, {
          ...payload,
          requestId: attempt.id,
        });
        if (attempts.get(control) === attempt) attempts.delete(control);
        return result;
      } catch (error) {
        // A transport failure or a server error may follow a successful commit.
        if (
          error instanceof ApiError &&
          error.status < 500 &&
          attempts.get(control) === attempt
        )
          attempts.delete(control);
        throw error;
      }
    };
  }, [path, guild, csrf]);
}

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
  const send = useMutationPost(path, guild, csrf);
  const mutation = useMutation({
    mutationFn: (payload: object) => send<Saved>(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
    },
  });
  return mutation;
}
