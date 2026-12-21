import { focusManager } from "@tanstack/react-query";
import { ChevronRight, Play } from "lucide-react";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { dateLabel, GOALIE_TRAINING, TRAINING_TITLES } from "../../../src/copy";
import { reviewHistory } from "../../../src/team/coaching/review-summary";
import { scoring } from "../../../src/team/coaching/scrimmage-review";
import {
  scrimmageKey,
  sessionJersey,
} from "../../../src/team/coaching/scrimmage-types";
import { GameFigures } from "../../brand/game-figures";
import { Pending } from "../../ui";
import { clock, type HubData } from "../hone/data";
import { HoneLink, useCurrentFilmAccess } from "../hone/entry";
import type { PlayerHome } from "./api";
import { usePlayerIdentity } from "./app";

const visible = () => focusManager.isFocused();
// The drill catalogue and diagram code are only needed with a practice read.
const Practice = lazy(() => import("./home-practice"));

export function HomeFilm({ teams }: { teams: PlayerHome["teams"] }) {
  const { data: me, preferredTeamId } = usePlayerIdentity();
  const shown = useSyncExternalStore(focusManager.subscribe, visible, visible);
  if (!shown || !me?.registered || !me.personId) return null;
  // Both reads are scoped to the current server. Profile-only memberships
  // and access requests must never trigger a private team read.
  const clubs = me.teams.filter(
    (t) =>
      t.hone &&
      (!preferredTeamId || t.id === preferredTeamId) &&
      teams.some((team) => team.id === t.id),
  );
  const matches = clubs.filter((t) => t.hone === "plus");
  const team = matches.length === 1 && matches[0]?.id;
  if (team)
    return (
      <TeamFilm
        key={JSON.stringify([me.personId, team])}
        team={team}
        person={me.personId}
        goalie={me.kind === "goalie"}
      />
    );
  const club = clubs.length === 1 ? clubs[0] : undefined;
  if (club?.hone !== "training") return null;
  return (
    <section className="player-board__section">
      <h2>Practice</h2>
      <div className="player-actions">
        <HoneLink
          team={club.id}
          section="onice"
          className="button button--secondary"
        >
          {TRAINING_TITLES.onice}
        </HoneLink>
        <HoneLink
          team={club.id}
          section="goalies"
          className="button button--secondary"
        >
          {GOALIE_TRAINING}
        </HoneLink>
      </div>
    </section>
  );
}

function TeamFilm({
  team,
  person,
  goalie,
}: {
  team: string;
  person: string;
  goalie: boolean;
}) {
  const data = useCurrentFilmAccess(team, false);
  if (data === undefined) return <Pending page />;
  if (!data || (data.practice?.self && data.practice.self.id !== person))
    return null;
  const net = data.practice?.position
    ? data.practice.position === "goalie"
    : goalie;
  return (
    <>
      {!net && <LatestScrimmage data={data} />}
      {data.practice?.self && (
        <Suspense fallback={<Pending page />}>
          <Practice data={data} goalie={net} />
        </Suspense>
      )}
    </>
  );
}

function LatestScrimmage({ data }: { data: HubData }) {
  const session = data.scrimmages?.sessions[0];
  if (!session) return null;
  const { team } = data;
  const mine = session.skaters.find((s) => s.number === session.myNumber);
  const game = scrimmageKey(session.date);
  const review =
    mine &&
    data.practice?.self &&
    reviewHistory(data, false)?.some((r) => r.gameId === game);
  return (
    <section className="player-board__section player-board__film">
      <h2>Latest scrimmage</h2>
      <HoneLink
        className="player-board__match"
        team={team}
        section="scrimmages"
        game={session.date}
      >
        <span className="player-board__labels">
          <b>Against {session.opponent}</b>
          <span>
            {dateLabel(session.date)}
            {mine
              ? ` · ${sessionJersey(session, mine.number)}`
              : ` · ${session.rink}`}
          </span>
        </span>
        <span className="player-board__labels player-board__score">
          <b>{scoring(session).score}</b>
          <span>Video score</span>
        </span>
        <ChevronRight size={18} aria-hidden />
      </HoneLink>
      {mine && mine.shifts > 0 ? (
        <GameFigures
          items={[
            { label: "Ice time", value: clock(mine.seconds) },
            {
              label: mine.shifts === 1 ? "Shift" : "Shifts",
              value: mine.shifts,
            },
            {
              label: "Avg shift",
              value: clock(Math.round(mine.seconds / mine.shifts)),
            },
            { label: "Longest", value: clock(mine.longest) },
          ]}
        />
      ) : (
        <GameFigures
          items={[
            {
              label: "Length",
              value: clock(session.endsAt - session.startsAt),
            },
            {
              label: session.skaters.length === 1 ? "Skater" : "Skaters",
              value: session.skaters.length,
            },
            {
              label: "Offensive zone",
              full: "Share of team skating time in the offensive zone",
              value: `${session.offensive}%`,
            },
          ]}
        />
      )}
      <div className="player-actions">
        {review && (
          <HoneLink
            className="button button--primary"
            team={team}
            section="findings"
            game={game}
          >
            My review
          </HoneLink>
        )}
        <HoneLink
          className="button button--secondary"
          team={team}
          section="scrimmages"
          game={session.date}
          replay="0"
        >
          <Play size={17} aria-hidden />
          Watch replay
        </HoneLink>
      </div>
    </section>
  );
}
