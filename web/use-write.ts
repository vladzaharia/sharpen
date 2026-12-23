import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { SetupView } from "../src/core/onboarding";
import type { Profile } from "../src/profiles";
import { ApiError, post, workspaceKey } from "./client";
import { clearToasts } from "./ui";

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

/** What fetch throws without an answer carries the browser's own words ("Failed to fetch"). */
const plain = (error: unknown) =>
  error instanceof TypeError
    ? new TypeError(
        navigator.onLine ? "No answer. Try again." : "No signal. Try again.",
        { cause: error },
      )
    : error;

/** Retry an unacknowledged write from the same control under its original request ID. */
export function useMutationPost(path: string, guild: string, csrf: string) {
  return useMemo(() => {
    const attempts = new Map<string, { body: string; id: string }>();
    return async <T>(
      payload: object,
      control = "",
      feedbackScope?: string,
    ): Promise<T> => {
      // Some writes update a row silently. Retire its previous error even
      // when there is no new success notification to replace it.
      const submit = async (body: object) => {
        const data = await post<T>(path, guild, csrf, body);
        if (feedbackScope !== undefined) clearToasts(feedbackScope);
        return data;
      };
      if ((payload as { requestId?: string }).requestId) {
        attempts.delete(control);
        return submit(payload);
      }

      const body = JSON.stringify(payload);
      let attempt = attempts.get(control);
      if (attempt?.body !== body) {
        attempt = { body, id: crypto.randomUUID() };
        attempts.set(control, attempt);
      }
      try {
        const result = await submit({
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
        throw plain(error);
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
  /** "always" fails a write without a signal instead of holding it back. */
  networkMode?: "always",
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
    networkMode,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
    },
  });
  return mutation;
}
