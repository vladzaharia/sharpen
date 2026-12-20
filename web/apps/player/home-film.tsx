import { focusManager } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useSyncExternalStore } from "react";
import { dateLabel } from "../../../src/copy";
import { sessionJersey } from "../../../src/team/coaching/scrimmage-types";
import { iceTime } from "../hone/data";
import { HoneLink, useCurrentFilmAccess } from "../hone/entry";
import type { PlayerHome, PlayerMe } from "./api";

const visible = () => focusManager.isFocused();

export function HomeFilm({
  teams,
  me,
}: {
  teams: PlayerHome["teams"];
  me?: PlayerMe;
}) {
  const shown = useSyncExternalStore(focusManager.subscribe, visible, visible);
  if (!shown || !me?.registered || !me.personId) return null;
  // Both reads are scoped to the current server. Profile-only memberships
  // and access requests must never trigger a private team read.
  const matches = me.teams.filter(
    (t) => t.hone === "plus" && teams.some((team) => team.id === t.id),
  );
  const team = matches.length === 1 && matches[0]?.id;
  return team ? <LatestScrimmage key={me.personId} team={team} /> : null;
}

function LatestScrimmage({ team }: { team: string }) {
  const data = useCurrentFilmAccess(team, false);
  const session = data?.scrimmages?.sessions[0];
  if (!session) return null;
  const mine = session.skaters.find((s) => s.number === session.myNumber);
  return (
    <HoneLink
      className="button button--quiet button--compact player-more-link"
      team={team}
      section="scrimmages"
      game={session.date}
    >
      <span>
        Scrimmage · {dateLabel(session.date)}
        {mine && ` · ${sessionJersey(session, mine.number)} · ${iceTime(mine)}`}
      </span>
      <ChevronRight size={17} aria-hidden />
    </HoneLink>
  );
}
