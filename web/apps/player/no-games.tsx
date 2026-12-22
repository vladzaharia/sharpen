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
import { PlayerLoading, playerSearch, roleName } from "./shared";
import { profileTeams } from "./teams";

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
  const club =
    listed.length === 1 && !me?.accessAsks.length
      ? me?.teams.find((t) => t.id === listed[0]?.id)
      : undefined;
  const facts =
    club &&
    [
      club.name,
      roleName(club.role),
      club.numeral && club.numeral !== me?.numeral ? `#${club.numeral}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const calendarFirst = rostered && me?.registered !== false;
  const memberships = !club && <PlayerTeams teams={listed} person={me} />;
  const needsAccess = !!me?.accessAsks.length;
  return (
    <section className="player-quiet">
      <div className="player-quiet__head">
        <div className="player-quiet__identity">
          {me?.numeral ? (
            <JerseyDisc number={me.numeral} size={48} variant="me" />
          ) : me?.name ? (
            <Avatar name={me.name} size={48} />
          ) : null}
          <div>
            {me?.name ? <h2>{me.name}</h2> : null}
            <p>
              {facts && <span>{facts} </span>}
              <span>
                {rostered ? "No games coming up." : "No team on this server."}
              </span>
            </p>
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
      </div>
      {needsAccess && memberships}
      {me?.personId && !rostered ? <Claims person={me} /> : null}
      {children}
      {!needsAccess && memberships}
      {registering && me ? (
        <RegisterDialog me={me} onClose={() => setRegistering(false)} />
      ) : null}
    </section>
  );
}
