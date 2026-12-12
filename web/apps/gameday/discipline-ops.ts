import type { QueryClient } from "@tanstack/react-query";
import type { TeamDiscipline } from "./data";
import { gameKey } from "./data";
import { todayKey } from "./game-actions";

type Match = TeamDiscipline["open"][number]["matches"][number];
type Mark = "served" | "not-served";
type MarkOp = {
  action: "susp-game-mark";
  /** Older stored marks identify their team only by game. */
  teamId?: string;
  gameId: string;
  personId: string;
  state: Mark;
  expectedVersion: number;
};
type AppealOp = {
  action: "susp-appeal";
  teamId: string;
  id: string;
  expectedVersion: number;
};

export type DisciplinePayload = MarkOp | AppealOp;
export function isDiscipline(payload: object): payload is DisciplinePayload {
  const { action } = payload as { action?: string };
  return action === "susp-game-mark" || action === "susp-appeal";
}

/** A suspension can appear on more than one team. A served game belongs to only one. */
export function refreshDiscipline(
  client: QueryClient,
  guild: string,
  payload: DisciplinePayload,
  result?: unknown,
) {
  const { current } = (result ?? {}) as { current?: Record<string, unknown> };
  const filter = {
    queryKey: [
      ...todayKey(guild),
      "discipline",
      ...(payload.teamId ? [payload.teamId] : []),
    ],
  };
  if (current)
    client.setQueriesData<TeamDiscipline>(filter, (before) =>
      before ? saved(before, payload, current) : before,
    );
  void client.invalidateQueries(filter);
  if (payload.action === "susp-game-mark")
    void client.invalidateQueries({ queryKey: gameKey(guild, payload.gameId) });
}

/** The cached read with one saved answer folded in. */
function saved(
  before: TeamDiscipline,
  payload: MarkOp | AppealOp,
  current: Record<string, unknown>,
): TeamDiscipline {
  return {
    ...before,
    open: before.open.map((row) => {
      if (payload.action === "susp-appeal")
        return row.id === payload.id
          ? {
              ...row,
              version: Number(current.version),
              appealSentOn: (current.appealSentOn as string | null) ?? null,
            }
          : row;
      if (row.personId !== payload.personId) return row;
      return {
        ...row,
        matches: row.matches.map((match) =>
          match.gameId === payload.gameId
            ? {
                ...match,
                state: current.state as Match["state"],
                version: Number(current.version),
              }
            : match,
        ),
      };
    }),
  };
}
