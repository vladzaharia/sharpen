import { useState } from "react";
import { Button } from "../../../../packages/ui/src";
import { serverNowMs } from "../../../session-clock";
import { toast } from "../../../ui";
import type { Game, RosterPayload } from "../ops";
import { firstName } from "./words";

/** An accepted sub into the open net and out to the team, in one write. */
export function PutIn({
  game,
  person,
  to,
  send,
  blocked,
}: {
  game: Game;
  person: { personId: string; name: string };
  to: string;
  send: (payload: RosterPayload) => Promise<unknown>;
  blocked: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const published = game.roster?.state === "published";
  const putIn = async () => {
    if (serverNowMs(game.serverClock) >= game.startsAt * 1000) return;
    setBusy(true);
    try {
      const answer = (await send({
        action: published ? "roster-update" : "roster-publish",
        gameId: game.id,
        expectedRevision: game.roster?.revision ?? null,
        put: { personId: person.personId, to },
      })) as { saved?: boolean } | undefined;
      if (answer?.saved)
        toast(published ? "Lineup updated" : "Lineup published");
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      variant="primary"
      size="big"
      wide
      disabled={blocked || busy}
      onClick={() => void putIn()}
    >
      {`Put ${firstName(person.name)} in and ${published ? "update" : "publish"}`}
    </Button>
  );
}
