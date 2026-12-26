import { Link, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Band, Crest, Poster } from "../../../packages/ui/src";
import {
  JOIN_ASK_TEAM,
  JOIN_HEADING,
  MY_PROFILE,
  NO_TEAM_YET,
  PICK_TEAM,
} from "../../../src/copy";
import { clubCrest } from "../../brand";
import { playerPaths } from "../../routes";
import { Sign } from "../../shell/sign";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "../hone/library.css?url";
import { DimRink } from "../hone/library-side";
import planCss from "../hone/plan.css?url";
import type { PlayerMe } from "./api";
import { useJoin } from "./use-join";

/** Training before it has a team: the page of an empty plan, with the way to one. */
export function TrainingNone({ me, name }: { me: PlayerMe; name: string }) {
  useTop("steel");
  const { teams } = me;
  return (
    <article className="hone-library hone-plan">
      <Styles href={css} />
      <Styles href={planCss} />
      <Band
        paint="steel"
        className="hone-library__top"
        sign={<Sign of="training" />}
        name={name}
      >
        <DimRink />
        <Poster
          as="h1"
          lines={[teams.length ? PICK_TEAM : NO_TEAM_YET]}
          cap={0.15}
        />
        {teams.length ? (
          <Teams teams={teams} />
        ) : me.registered ? (
          <Asks />
        ) : (
          <Way to={playerPaths.me}>{MY_PROFILE}</Way>
        )}
      </Band>
    </article>
  );
}

function Teams({ teams }: Pick<PlayerMe, "teams">) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <ul className="hone-plan__begin" aria-label="Teams">
      {teams.map((team) => (
        <li key={team.id}>
          <Link
            className="button button--secondary button--big button--wide"
            to={playerPaths.hone}
            search={scopedSearch(search, guild, { team: team.id })}
          >
            <Crest team={clubCrest(team)} size={28} decorative />
            {team.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Teams are asked on Next. Where none can be asked, the profile is the way. */
function Asks() {
  const { view, loading } = useJoin();
  const asked = view?.request?.state === "asked";
  const asks = loading || asked || !!view?.teams.length;
  return (
    <Way to={asks ? playerPaths.home : playerPaths.me} waits={loading}>
      {asked ? JOIN_HEADING : asks ? JOIN_ASK_TEAM : MY_PROFILE}
    </Way>
  );
}

/** Its room is held until it is known where it leads. */
function Way({
  to,
  waits,
  children,
}: {
  to: typeof playerPaths.home | typeof playerPaths.me;
  waits?: boolean;
  children: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <div className="hone-plan__begin" data-waits={waits || undefined}>
      <Link
        className="button button--primary button--big button--wide"
        to={to}
        search={scopedSearch(search, guild)}
      >
        {children}
      </Link>
    </div>
  );
}
