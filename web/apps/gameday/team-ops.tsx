import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import {
  ALERT_NOT_SAVED,
  DUTY_SAVING,
  PLAYER_REMOVE,
  playerRemoved,
  REMOVE_PLAYER_NOTE,
  removePlayerTitle,
  SYNC_CHECKING,
  SYNC_NOW,
} from "../../../src/copy";
import { ApiError } from "../../client";
import { RowMenuItem } from "../../row-menu";
import { toastHeld } from "../../sign-in-again";
import { Button, ConfirmDialog, InFlight, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { todayKey } from "./game-actions";
import { useOnline } from "./gameday";
import { classifyGameday } from "./ops";
import { useRallyQueues } from "./queues";

type Answer = { saved?: boolean; conflict?: unknown };
type TeamOp =
  | { action: "player-remove"; team: string; personId: string }
  | { action: "sync-now"; team: string };

const PATH = {
  "player-remove": "/api/gameday/bench/people",
  "sync-now": "/api/gameday/bench/league",
} as const;

/**
 * A team action of the bench, through the same offline queue as every other Game Day action: the op id is the
 * request id, so a replay after a lost answer is one change. A refusal comes back as the server's own sentence.
 */
function useTeamOp(
  guild: string,
  scope: string,
  listeners: {
    onSaved: (payload: TeamOp) => void;
  },
) {
  const { viewer, post } = useRallyQueues();
  const client = useQueryClient();
  const offline = useOfflineQueue<Answer>(
    "gameday",
    `${guild}:${viewer.discordId}:${scope}`,
    (payload, opId, signal) => {
      // Changes stored by an earlier page also carried the name.
      const { name: _name, ...wire } = payload as TeamOp & { name?: string };
      return post<Answer>(
        PATH[(payload as TeamOp).action],
        { ...wire, requestId: opId },
        signal,
      );
    },
    {
      classify: classifyGameday,
      onResult(op) {
        listeners.onSaved(op.payload as TeamOp);
      },
      onDrop(_op, error) {
        toast((error as Error).message, "error");
        void client.invalidateQueries({ queryKey: todayKey(guild) });
      },
      onHold(op, error) {
        toastHeld(error);
        // Signed out: the change waits for the same person.
        if (!(error instanceof ApiError && error.status === 401))
          void offline.queue.remove([op.opId]);
      },
    },
    Boolean(viewer.discordId),
  );
  const waiting = offline.ops.length > 0;
  return {
    waiting,
    send: (payload: TeamOp) =>
      void offline.queue.enqueue(payload).then(() => offline.queue.replay()),
  };
}

/** What a waiting action says while it is sent. */
function Waiting({ online, saving }: { online: boolean; saving: string }) {
  // Without a signal the app's own strip says it.
  return online ? (
    <InFlight>
      <span className="sr-only">{saving}</span>
    </InFlight>
  ) : null;
}

/** Removes a player from the team. The name is for the screen only; the queued change holds ids. */
export function useRemovePlayer({
  guild,
  team,
  personId,
  name,
  onRemoved,
}: {
  guild: string;
  team: string;
  personId: string;
  name: string;
  onRemoved: () => void;
}) {
  const client = useQueryClient();
  const op = useTeamOp(guild, `remove:${personId}`, {
    onSaved: () => {
      toast(playerRemoved(name));
      void client.invalidateQueries({
        queryKey: [...todayKey(guild), "players", team],
      });
      onRemoved();
    },
  });
  return {
    waiting: op.waiting,
    run: () => op.send({ action: "player-remove", team, personId }),
  };
}

/** Remove from team, in a player sheet's footer, for a player the read says is removable. */
export function RemovePlayer({
  guild,
  team,
  personId,
  name,
  onRemoved,
}: {
  guild: string;
  team: string;
  personId: string;
  name: string;
  onRemoved: () => void;
}) {
  const online = useOnline();
  const op = useRemovePlayer({ guild, team, personId, name, onRemoved });
  const [asking, setAsking] = useState(false);
  return (
    <span className="gd-remove">
      <Button
        variant="danger"
        disabled={op.waiting}
        onClick={() => setAsking(true)}
      >
        {PLAYER_REMOVE}
      </Button>
      {op.waiting && <Waiting online={online} saving={DUTY_SAVING} />}
      {asking && (
        <ConfirmDialog
          title={removePlayerTitle(name)}
          confirm={PLAYER_REMOVE}
          tone="danger"
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            op.run();
          }}
        >
          <p>{REMOVE_PLAYER_NOTE}</p>
        </ConfirmDialog>
      )}
    </span>
  );
}

/** Sync now, for a team with a league: the same limits as Discord's button, said in the server's words. */
export function useSyncNow(guild: string, team: string) {
  const client = useQueryClient();
  const online = useOnline();
  const op = useTeamOp(guild, `sync:${team}`, {
    onSaved: () => {
      toast(SYNC_CHECKING);
      void client.invalidateQueries({ queryKey: todayKey(guild) });
    },
  });
  return {
    waiting: op.waiting,
    disabled: op.waiting || !online,
    run: () => op.send({ action: "sync-now", team }),
  };
}

/** The Sync now entry of a menu. */
export function SyncNowItem({ sync }: { sync: ReturnType<typeof useSyncNow> }) {
  return (
    <RowMenuItem disabled={sync.disabled} onClick={sync.run}>
      <RefreshCw size={16} aria-hidden /> {SYNC_NOW}
    </RowMenuItem>
  );
}
