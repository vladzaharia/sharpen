import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { SUBS } from "../../../src/copy";
import { type SideProps, useSide } from "../../shell/area";
import { Task } from "../../shell/side";
import { Empty, Pending, toast } from "../../ui";
import { useWorkspace } from "../../workspace";
import { AnywayDialog } from "./anyway";
import { gameKey, todayQuery, unwatched, useGameRead } from "./data";
import { useOnline, type ViewProps } from "./gameday";
import { ListFailure } from "./home";
import { useSendInOrder } from "./lineup-send";
import type { Game } from "./ops";
import { RallyQueues, useRallyQueues } from "./queues";
import { findSubSide } from "./side-paths";
import { useTeam } from "./team";

const Subs = lazy(() => import("./views/subs"));
const FindSub = lazy(() => import("./views/find-sub"));
const Player = lazy(() => import("./views/player"));

/** A side of one team: the team of the game it stands beside, else the team in hand, and then
 * only for that team's games. What the page under it has read is not read again. */
function OfTeam({
  title,
  paint = "steel",
  game,
  onClose,
  children,
}: {
  title: string;
  paint?: Paint;
  game?: string;
  onClose: () => void;
  children: (props: Pick<ViewProps, "team" | "guild">) => ReactNode;
}) {
  const { guild } = useWorkspace();
  const { gameId } = useParams({ strict: false });
  const online = useOnline();
  const today = useQuery({
    ...todayQuery(guild),
    refetchOnMount: unwatched,
  });
  const listed = today.data?.games.find((item) => item.id === game);
  const read = useGameRead(
    guild,
    today.data && !listed ? game : undefined,
    false,
    true,
  );
  const hand = useTeam(today.data?.teams, guild, today.data?.timeZone);
  const of = listed?.teamId ?? read.data?.teamId;
  const team = hand.teams.find((item) => item.id === of) ?? hand.team;
  const alone = (body: ReactNode) => (
    <Task title={title} paint={paint} onClose={onClose}>
      {body}
    </Task>
  );
  if (!today.data && (today.error || today.isPaused))
    return alone(
      <ListFailure
        error={today.error}
        online={online}
        retry={() => void today.refetch()}
      />,
    );
  if (!today.data || (game && !listed && read.isLoading))
    return alone(<Pending />);
  if (!team) return alone(<Empty>No team.</Empty>);
  // A named game of another team is not opened under this one's name.
  if (game && game !== gameId && hand.team && team.id !== hand.team.id)
    return alone(<Empty>Game not found.</Empty>);
  return (
    <RallyQueues
      guild={guild}
      team={team.id}
      identity={today.data}
      refresh={today.refetch}
    >
      <Suspense fallback={alone(<Pending />)}>
        {children({ team, guild })}
      </Suspense>
    </RallyQueues>
  );
}

/** A side has its own queue: a gate that asks first asks here. */
function Asked({ guild }: { guild: string }) {
  const client = useQueryClient();
  const send = useSendInOrder(guild);
  const { anyway, setAnyway } = useRallyQueues().game;
  if (!anyway) return null;
  return (
    <AnywayDialog
      ask={anyway}
      forfeit={
        client.getQueryData<Game>(gameKey(guild, anyway.payload.gameId))
          ?.forfeit ?? null
      }
      onClose={() => setAnyway(null)}
      onConfirm={(payload) => {
        setAnyway(null);
        void send(payload as Parameters<typeof send>[0]).catch((error) =>
          toast((error as Error).message, "error"),
        );
      }}
    />
  );
}

export function SubsSide({ rest, onClose }: SideProps) {
  const { gameId } = useParams({ strict: false });
  return (
    <OfTeam title={SUBS} game={gameId} onClose={onClose}>
      {(of) => <Subs key={of.team.id} {...of} rest={rest} onClose={onClose} />}
    </OfTeam>
  );
}

export function FindSubSide({ rest, onClose }: SideProps) {
  const side = useSide();
  const [named = "next", kind = "skater", seat = "S", view] = rest.split("/");
  const game = named === "next" ? undefined : named;
  const position = seat === "S" ? null : seat;
  return (
    <OfTeam title="Find sub" paint="trouble" game={game} onClose={onClose}>
      {(of) => (
        <>
          <Asked guild={of.guild} />
          <FindSub
            key={`${of.team.id}:${named}:${kind}:${seat}`}
            {...of}
            game={game}
            kind={kind === "goalie" ? "goalie" : "skater"}
            position={position}
            order={view === "list"}
            onOrder={(order) =>
              side.replace(findSubSide(game, kind, position, order))
            }
            onClose={onClose}
          />
        </>
      )}
    </OfTeam>
  );
}

export function PlayerSide({ rest, onClose }: SideProps) {
  return (
    <OfTeam title="Player" onClose={onClose}>
      {(of) => <Player {...of} rest={rest} onClose={onClose} />}
    </OfTeam>
  );
}
