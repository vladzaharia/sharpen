import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { JerseyDisc } from "../../brand";
import { playerPaths } from "../../routes";
import { Avatar, Button, Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerHome } from "./api";
import { Claims, PlayerTeams } from "./claims";
import { RegisterDialog } from "./register";
import { PlayerLoading, playerSearch, profileTeams } from "./shared";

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
    data: me,
    isPending,
    isError,
    error,
    refetch,
  } = useQuery({ ...meQuery(guild), retry: false });
  if (isPending) return <PlayerLoading hero={false} />;
  if (isError) return <Failure error={error} retry={() => void refetch()} />;
  const search = playerSearch(guild);
  const listed = me ? profileTeams(me) : teams;
  const rostered = teams.length > 0 || listed.length > 0;
  const calendarFirst = rostered && me?.registered !== false;
  return (
    <section className="player-quiet">
      <div className="player-quiet__identity">
        {me?.numeral ? (
          <JerseyDisc number={me.numeral} size={48} variant="me" />
        ) : me?.name ? (
          <Avatar name={me.name} size={48} />
        ) : null}
        <div>
          {me?.name ? <h2>{me.name}</h2> : null}
          <p>{rostered ? "No games coming up." : "No team on this server."}</p>
        </div>
      </div>
      <div className="player-actions">
        {me && !me.registered ? (
          <Button variant="primary" onClick={() => setRegistering(true)}>
            Register
          </Button>
        ) : (
          <Link
            className="button button--primary"
            to={rostered ? playerPaths.schedule : playerPaths.profile}
            search={search}
          >
            {rostered ? "View calendar" : "Open my profile"}
          </Link>
        )}
        <Link
          className="button button--secondary"
          to={calendarFirst ? playerPaths.profile : playerPaths.schedule}
          search={search}
        >
          {calendarFirst ? "Open my profile" : "View calendar"}
        </Link>
      </div>
      {children}
      <PlayerTeams teams={listed} person={me} />
      {me?.personId && !rostered ? <Claims person={me} /> : null}
      {registering && me ? (
        <RegisterDialog me={me} onClose={() => setRegistering(false)} />
      ) : null}
    </section>
  );
}
