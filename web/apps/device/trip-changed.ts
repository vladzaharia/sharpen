import { useQuery } from "@tanstack/react-query";
import type { Agenda, Plan } from "../../../src/mobile/model";
import { useWorkspace } from "../../workspace";
import { gameQuery } from "../player/api";
import { planName } from "./trip-list";
import { changedWords } from "./trip-words";

/** The game the address names, also when the phone no longer has a plan for it. */
export const namedGame = (id: string | undefined, agenda: Agenda) =>
  agenda.entries.find((e) => e.plan.id === id)?.gameId ??
  (id?.startsWith("game-") ? id.slice("game-".length) : undefined);

/** Which game a trip that is gone was for, and what became of it, as far as the reads know. */
export function useChangedWords(
  id: string | undefined,
  plan: Plan | undefined,
  agenda: Agenda | null | undefined,
  now: number,
) {
  const { guild } = useWorkspace();
  const gameId = agenda ? namedGame(id, agenda) : undefined;
  const read = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: !!gameId,
  }).data;
  const said = changedWords(
    plan,
    read?.game.id === gameId ? read?.game : undefined,
    now,
  );
  return (
    said && { ...said, name: said.name ?? (plan ? planName(plan) : undefined) }
  );
}
