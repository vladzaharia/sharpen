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
import { post } from "../../client";
import { RowMenuItem } from "../../row-menu";
import { Button, ConfirmDialog, InFlight, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { useToday } from "./data";
import { todayKey } from "./game-actions";
import { useOnline } from "./gameday";
import { classifyGameday, sendFresh } from "./ops";

type Answer = { saved?: boolean; conflict?: unknown };
type TeamOp =
  | { action: "player-remove"; team: string; personId: string; name: string }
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
  csrf: string,
  scope: string,
  listeners: {
    onSaved: (payload: TeamOp) => void;
  },
) {
  const today = useToday(guild);
  const viewer = today.data?.viewer?.discordId ?? "";
  const client = useQueryClient();
  const offline = useOfflineQueue<Answer>(
    "gameday",
    `${guild}:${viewer}:${scope}`,
    (payload, opId, signal) => {
      const { name: _name, ...wire } = payload as TeamOp & { name?: string };
      return sendFresh(
        () =>
          post<Answer>(
            PATH[(payload as TeamOp).action],
            guild,
            current.csrf,
            { ...wire, requestId: opId },
            signal,
          ),
        async () => {
          const fresh = await today.refetch();
          if (fresh.data?.csrf) current.csrf = fresh.data.csrf;
        },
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
        toast((error as Error).message, "error");
        void offline.queue.remove([op.opId]);
      },
    },
    Boolean(csrf && viewer),
  );
  const current = useState({ csrf })[0];
  current.csrf = csrf;
  const waiting = offline.ops.length > 0;
  return {
    waiting,
    send: (payload: TeamOp) =>
      void offline.queue.enqueue(payload).then(() => offline.queue.replay()),
  };
}

/** What a waiting action says: sending, or not saved while there is no connection. */
function Waiting({ online, saving }: { online: boolean; saving: string }) {
  return online ? (
    <InFlight>
      <span className="sr-only">{saving}</span>
    </InFlight>
  ) : (
    <small>{ALERT_NOT_SAVED}</small>
  );
}

/** Remove from team, in a player sheet's footer, for a player the read says is removable. */
export function RemovePlayer({
  guild,
  csrf,
  team,
  personId,
  name,
  onRemoved,
}: {
  guild: string;
  csrf: string;
  team: string;
  personId: string;
  name: string;
  onRemoved: () => void;
}) {
  const client = useQueryClient();
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  const op = useTeamOp(guild, csrf, `remove:${personId}`, {
    onSaved: () => {
      toast(playerRemoved(name));
      void client.invalidateQueries({
        queryKey: [...todayKey(guild), "players", team],
      });
      onRemoved();
    },
  });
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
            op.send({ action: "player-remove", team, personId, name });
          }}
        >
          <p>{REMOVE_PLAYER_NOTE}</p>
        </ConfirmDialog>
      )}
    </span>
  );
}

/** Sync now, for a team with a league: the same limits as Discord's button, said in the server's words. */
export function useSyncNow(guild: string, csrf: string, team: string) {
  const client = useQueryClient();
  const online = useOnline();
  const op = useTeamOp(guild, csrf, `sync:${team}`, {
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
