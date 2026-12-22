import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { playerPaths } from "../../routes";
import { Button, Empty, Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerHome } from "./api";
import { Claims } from "./claim";
import { PlayerTeams } from "./profile-teams";
import { RegisterDialog } from "./register-sheet";
import { PlayerLoading, playerSearch } from "./shared";
import { profileTeams } from "./teams";

/** The results page of somebody without a game: what is missing, and the way to it. */
export function NoGames({
  teams,
  children,
}: {
  teams: PlayerHome["teams"];
  children?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const [registering, setRegistering] = useState(false);
  const {
    data: person,
    isPending,
    isError,
    error,
    refetch,
  } = useQuery({ ...meQuery(guild), retry: false });
  if (isPending) return <PlayerLoading hero={false} />;
  if (isError) return <Failure error={error} retry={() => void refetch()} />;
  const search = playerSearch(guild);
  const me = person?.guildId === guild ? person : undefined;
  const listed = me ? profileTeams(me) : teams;
  const rostered = teams.length > 0 || listed.length > 0;
  const unregistered = !!me && !me.registered;
  const needsAccess = !!me?.accessAsks.length;
  const memberships = <PlayerTeams teams={listed} person={me} />;
  return (
    <>
      <Empty
        action={
          <div className="player-actions">
            {unregistered ? (
              <Button variant="primary" onClick={() => setRegistering(true)}>
                Register
              </Button>
            ) : null}
            <Link
              className={`button button--${unregistered ? "secondary" : "primary"}`}
              to={playerPaths.schedule}
              search={search}
            >
              View calendar
            </Link>
            <Link
              className="button button--secondary"
              to={playerPaths.profile}
              search={search}
            >
              Open my profile
            </Link>
          </div>
        }
      >
        {rostered ? "No games coming up." : "No team on this server."}
      </Empty>
      {needsAccess && memberships}
      {me?.personId && !rostered ? <Claims person={me} /> : null}
      {children}
      {!needsAccess && memberships}
      {registering && me ? (
        <RegisterDialog me={me} onClose={() => setRegistering(false)} />
      ) : null}
    </>
  );
}
