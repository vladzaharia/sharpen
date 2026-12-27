import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  AddButton,
  Badge,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import { EVENT_ADD, NO_REPLY, SYNC_CHECKING } from "../../../../src/copy";
import { noReplyCount } from "../../../../src/core/answers";
import { RowMenu, RowMenuItem } from "../../../row-menu";
import { clock } from "../../../team/format";
import { InFlight } from "../../../ui";
import type { Home } from "../data";
import { useTeamEvents } from "../events";
import { AddGameSheet, ListNudge, RestoreButton } from "../game-actions";
import { gameOutcome, lineupWords } from "../game-facts";
import { rallyPlaceLink } from "../game-links";
import { RowLead, TeamEventLink, TeamEventRow } from "../team-event-row";
import { SyncNowItem, useSyncNow } from "../team-ops";
import { useDay } from "./context";
import { TheirCrest, useGameLink } from "./parts";
import { titleOf } from "./words";

type Upcoming = Home["upcoming"][number];
type Line = Upcoming | Home["calledOff"][number] | Home["played"][number];

function GameRow({
  game,
  meta,
  action,
}: {
  game: Pick<
    Line,
    | "id"
    | "kind"
    | "opponent"
    | "opponentLogo"
    | "opponentColor"
    | "startsAt"
    | "rink"
  >;
  meta: ReactNode;
  action?: ReactNode;
}) {
  const { zone } = useDay();
  const open = useGameLink(game);
  return (
    <ListRow
      item={game.id}
      lead={
        <RowLead at={game.startsAt} zone={zone}>
          <TheirCrest game={game} />
        </RowLead>
      }
      name={titleOf(game)}
      meta={meta}
      action={action}
      open={<Link {...open("game")} />}
    />
  );
}

function WrapUp({ id }: { id: string }) {
  const open = useGameLink({ id });
  return (
    <Link className="button button--secondary" {...open("after")}>
      Wrap-up
    </Link>
  );
}

/** A badge is said on the line under the name, so every row has one height and
 * Restore stands at its end. */
const CELLS = {
  lead: true,
  action: true,
  last: true,
};
/** The team's games: coming up, called off and played, with what a Captain does about each. */
/** `step`: the list stands in a side of its own, so Add game is one step in it. */
export function GamesPane({
  step = false,
  nudged,
}: {
  step?: boolean;
  /** The game whose nudge is on the page beside this. */
  nudged?: string;
}) {
  const { home, guild, online, zone } = useDay();
  const team = home.team.id;
  const sync = useSyncNow(guild, team);
  const [adding, setAdding] = useState(false);
  const off = new Set(home.calledOff.map(({ id }) => id));
  const events = useTeamEvents({
    guild,
    team,
    timeZone: zone,
    serverClock: home.serverClock,
  });
  const coming = [
    ...home.upcoming.map((game) => ({ at: game.startsAt, game })),
    ...home.calledOff.map((game) => ({ at: game.startsAt, game })),
    ...events.rows.map((row) => ({ at: row.event.startsAt, row })),
  ].sort((a, b) => a.at - b.at);
  const silent = home.upcoming.filter(
    ({ standing }) => standing.nudge.count > 0,
  );
  const placed = (game: Pick<Line, "id" | "rink" | "startsAt">) => {
    const place = rallyPlaceLink(game.rink) ?? game.rink;
    return (
      <>
        {clock(game.startsAt, zone)}
        {place && (
          <>
            , <span className="rally-day__at">{place}</span>
          </>
        )}
      </>
    );
  };
  return (
    <>
      <Group
        className="rally-day__own"
        name="Games"
        fact={
          sync.waiting && (
            <InFlight>
              <span className="sr-only">{SYNC_CHECKING}</span>
            </InFlight>
          )
        }
        action={
          <>
            <AddButton disabled={!online} onClick={() => setAdding(true)}>
              Add game
            </AddButton>
            <RowMenu label="More games actions">
              <RowMenuItem disabled={events.denied} onClick={events.add}>
                <Plus size={16} aria-hidden /> {EVENT_ADD}
              </RowMenuItem>
              {home.leagueLinked && <SyncNowItem sync={sync} />}
            </RowMenu>
          </>
        }
        none={coming.length ? undefined : "No upcoming games"}
      >
        {coming.length > 0 && (
          <RowList label="Games" cells={CELLS}>
            {coming.map((item) => {
              if ("row" in item) {
                const { event } = item.row;
                return (
                  <TeamEventRow
                    key={event.id}
                    row={item.row}
                    badgeInLine
                    zone={zone}
                    open={<TeamEventLink guild={guild} event={event} />}
                  />
                );
              }
              const { game } = item;
              const called = off.has(game.id);
              const standing =
                !called && "standing" in game ? game.standing : undefined;
              // What is left to do about it, the first thing only.
              const left = called ? (
                <Badge>
                  {"status" in game && game.status === "postponed"
                    ? "Postponed"
                    : "Cancelled"}
                </Badge>
              ) : !standing ? undefined : !standing.hasGoalie ? (
                <Badge tone="warning">No goalie</Badge>
              ) : standing.noReply ? (
                noReplyCount(standing.noReply)
              ) : standing.lineupEnabled !== false &&
                standing.lineup !== "published" ? (
                lineupWords(standing.lineup)
              ) : undefined;
              return (
                <GameRow
                  key={game.id}
                  game={game}
                  meta={
                    <>
                      {placed(game)}
                      {left && (
                        <>
                          <br />
                          {left}
                        </>
                      )}
                    </>
                  }
                  action={
                    called && "restorable" in game && game.restorable ? (
                      <RestoreButton
                        gameId={game.id}
                        guild={guild}
                        online={online}
                      />
                    ) : undefined
                  }
                />
              );
            })}
          </RowList>
        )}
        {events.failure}
      </Group>
      {silent.map((game) => {
        const { count, people } = game.standing.nudge;
        return (
          <Group
            className="rally-day__silent"
            key={game.id}
            name={titleOf(game)}
            fact={noReplyCount(count)}
            action={
              game.id !== nudged && (
                <ListNudge
                  gameId={game.id}
                  count={count}
                  guild={guild}
                  timeZone={zone}
                  online={online}
                />
              )
            }
          >
            <RowList
              label={`${NO_REPLY}, ${titleOf(game)}`}
              cells={{ lead: true }}
            >
              {people.map(({ id, name, number }) => (
                <ListRow
                  key={id}
                  item={id}
                  lead={<Plate name={name} number={number} />}
                  name={name}
                />
              ))}
            </RowList>
          </Group>
        );
      })}
      {home.played.length > 0 && (
        <Group name="Played">
          <RowList label="Played" cells={{ lead: true, action: true }}>
            {home.played.map((game) => (
              <GameRow
                key={game.id}
                game={game}
                meta={
                  <>
                    {placed(game)}
                    <br />
                    {gameOutcome(game, home.team, home.now, zone)}
                  </>
                }
                action={game.wrapUp ? <WrapUp id={game.id} /> : undefined}
              />
            ))}
          </RowList>
        </Group>
      )}
      {events.layers}
      {adding && (
        <AddGameSheet
          guild={guild}
          teamId={team}
          stay
          back={
            step ? { to: "Games", onClick: () => setAdding(false) } : undefined
          }
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}
