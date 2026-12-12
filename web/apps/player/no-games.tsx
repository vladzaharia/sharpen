import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Crest, JerseyDisc } from "../../brand";
import { playerPaths } from "../../routes";
import { Avatar, Button } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { meQuery, type PlayerHome } from "./api";
import { Claims } from "./claims";
import { RegisterDialog } from "./register";
import { PlayerLoading } from "./shared";
import "./css/profile.css";

export function NoGames({ teams }: { teams: PlayerHome["teams"] }) {
  const { guild } = useWorkspace();
  const [registering, setRegistering] = useState(false);
  const { data: me, isPending } = useQuery({ ...meQuery(guild), retry: false });
  if (isPending) return <PlayerLoading hero={false} />;
  const search = scopedSearch({}, guild);
  const rostered = teams.length > 0;
  const scheduleFirst = rostered && me?.registered !== false;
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
      {rostered ? (
        <ul aria-label="My teams">
          {teams.map((team) => {
            const entry = me?.teams.find((row) => row.id === team.id);
            return (
              <li key={team.id}>
                <Crest
                  team={{ name: team.name, logoUrl: entry?.logo }}
                  size={32}
                  decorative
                />
                <b>{team.name}</b>
                {entry?.numeral && entry.numeral !== me?.numeral ? (
                  <JerseyDisc number={entry.numeral} size={32} />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {me?.personId && !rostered ? <Claims person={me} /> : null}
      <div className="actions">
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
            {rostered ? "View schedule" : "Open my profile"}
          </Link>
        )}
        <Link
          className="button button--secondary"
          to={scheduleFirst ? playerPaths.profile : playerPaths.schedule}
          search={search}
        >
          {scheduleFirst ? "Open my profile" : "View schedule"}
        </Link>
      </div>
      {registering && me ? (
        <RegisterDialog me={me} onClose={() => setRegistering(false)} />
      ) : null}
    </section>
  );
}
