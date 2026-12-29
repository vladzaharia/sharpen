import { useQuery } from "@tanstack/react-query";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  type ReplayGoal,
  validGoals,
} from "../../../../src/team/coaching/replay-goals";
import { ApiError, endpoint, request, workspaceKey } from "../../../client";
import type { RecapStep } from "../../gameday/recap-words";

/** Where the goals of the score sheet play on the film, by the key of the goal.
 * With the score both name it is the same goal. Without one the goals of a side
 * are told apart only when the film has all of them. */
export function playsAt(
  steps: readonly RecapStep[],
  found: readonly ReplayGoal[],
) {
  const plays = new Map<string, number>();
  for (const ours of [true, false]) {
    const side = steps.filter((step) => !!step.ours === ours);
    const seen = found.filter((goal) => goal.forTeam === ours);
    for (const [n, step] of side.entries()) {
      const goal =
        (step.score &&
          seen.find((one) => one.score === step.score?.join("–"))) ||
        (seen.length === side.length && !(seen[n]?.score && step.score)
          ? seen[n]
          : undefined);
      if (goal) plays.set(step.key, goal.at);
    }
  }
  return plays;
}

/** The goals of a league game that its film shows. The page is whole without them. */
export function useFoundGoals(
  guild: string,
  team: string,
  staff: boolean,
  /** The film of the game, once its goals stand on the page. */
  replay?: ReplayListing,
) {
  const { data } = useQuery({
    queryKey: [...workspaceKey(guild), "hone-goals", team, staff, replay?.id],
    queryFn: async ({ signal }) => {
      try {
        const answer = await request(
          endpoint(`/api/${staff ? "gameday" : "player"}/hone/replay`, guild, {
            team,
            id: replay?.id,
            goals: 1,
          }),
          { signal },
          guild,
        );
        const goals: unknown = await answer.json();
        return validGoals(goals, replay?.seconds ?? 0) ? goals : [];
      } catch (error) {
        // A film of a part of the game has no goals to tell.
        if (error instanceof ApiError && error.status === 404) return [];
        throw error;
      }
    },
    enabled: replay?.kind === "game" || replay?.kind === "playoff",
    retry: false,
    staleTime: 3_600_000,
  });
  return data;
}
