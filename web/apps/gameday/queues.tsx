import { createContext, type ReactNode, useContext } from "react";
import { ApiError, post } from "../../client";
import { useAnnouncementQueue } from "./announcement-queue";
import { useDutyQueue } from "./duties";
import { useEventQueue } from "./events";
import { useGameQueue } from "./game-queue";
import { privateGameUnavailable, sendFresh, type Viewer } from "./ops";
import { useSubQueue } from "./sub-queue";

type Identity = { viewer: Viewer; csrf: string };
export type QueueSession = {
  guild: string;
  viewer: Viewer;
  team: string;
  gameId?: string;
  privateUnavailable?: boolean;
  ready: boolean;
  post<T>(path: string, body: object, signal: AbortSignal): Promise<T>;
};

function useQueues(session: QueueSession) {
  const game = useGameQueue(session);
  const subs = useSubQueue(session);
  const duties = useDutyQueue(session);
  const events = useEventQueue(session);
  const announcements = useAnnouncementQueue(session);
  return {
    game,
    subs,
    duties,
    events,
    announcements,
    viewer: session.viewer,
    team: session.team,
    privateUnavailable: session.privateUnavailable,
  };
}

const Queues = createContext<ReturnType<typeof useQueues> | null>(null);

export function useRallyQueues() {
  const value = useContext(Queues);
  if (!value) throw new Error("Missing Rally session.");
  return value;
}

/** Every authorized Rally screen can finish pending work. Only the original operation supplies its target. */
export function RallyQueues({
  guild,
  team,
  gameId,
  readError,
  identity,
  refresh,
  children,
}: {
  guild: string;
  team: string;
  gameId?: string;
  readError?: Error | null;
  identity: Identity;
  refresh: () => Promise<{ data?: Identity; error: Error | null }>;
  children: ReactNode;
}) {
  const { viewer, csrf } = identity;
  const session: QueueSession = {
    guild,
    team,
    viewer,
    gameId,
    privateUnavailable: privateGameUnavailable(readError),
    ready: Boolean(viewer?.discordId && csrf),
    post<T>(path: string, body: object, signal: AbortSignal) {
      let token = csrf;
      return sendFresh(
        () => post<T>(path, guild, token, body, signal),
        async () => {
          const { data, error } = await refresh();
          if (error) throw error;
          if (!data?.csrf || data.viewer?.discordId !== viewer.discordId)
            throw new ApiError("Sign in again.", 401);
          token = data.csrf;
        },
      );
    },
  };
  // Old in-flight callbacks must never adopt another viewer's credentials or queue.
  return (
    <Sender
      key={`${guild}:${viewer?.discordId}:${viewer?.personId}`}
      session={session}
    >
      {children}
    </Sender>
  );
}

function Sender({
  session,
  children,
}: {
  session: QueueSession;
  children: ReactNode;
}) {
  const queues = useQueues(session);
  return <Queues value={queues}>{children}</Queues>;
}
