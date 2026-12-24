import { Link } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  AddButton,
  Badge,
  Group,
  IconButton,
  ListRow,
  Plate,
  RowList,
} from "../../../../packages/ui/src";
import {
  EVENT_ADD,
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_TO_SEND,
  NO_REPLY,
  SYNC_CHECKING,
} from "../../../../src/copy";
import { noReplyCount } from "../../../../src/core/answers";
import { RowMenu, RowMenuItem } from "../../../row-menu";
import { Sign } from "../../../shell/sign";
import { clock } from "../../../team/format";
import { InFlight } from "../../../ui";
import type { Home } from "../data";
import { useTeamEvents } from "../events";
import {
  AddGameSheet,
  GameLayer,
  ListNudge,
  RestoreButton,
} from "../game-actions";
import { gameOutcome, lineupWords, skatersWords } from "../game-facts";
import { rallyPlaceLink } from "../game-links";
import { SyncNowItem, useSyncNow } from "../team-ops";
import { useDay } from "./context";
import { TheirCrest, useGameLink } from "./parts";
import { dayWord, isPractice, titleOf } from "./words";

type Upcoming = Home["upcoming"][number];
type Line = Upcoming | Home["calledOff"][number] | Home["played"][number];

function GameRow({
  game,
  meta,
  badge,
  action,
  edit,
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
  badge?: ReactNode;
  action?: ReactNode;
  edit?: ReactNode;
}) {
  const open = useGameLink(game);
  return (
    <ListRow
      lead={<TheirCrest game={game} />}
      name={titleOf(game)}
      meta={meta}
      badge={badge}
      action={action}
      menu={edit}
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

const CELLS = { lead: true, badge: true, action: true, last: true };
/** The team's games: coming up, called off and played, with what a Captain does about each. */
export function GamesPane() {
  const { home, guild, online, now, zone } = useDay();
  const team = home.team.id;
  const sync = useSyncNow(guild, team);
  const [adding, setAdding] = useState(false);
  const [layer, setLayer] = useState<{ kind: "edit" | "cancel"; id: string }>();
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
  const when = (at: number) => `${dayWord(at, now, zone)}, ${clock(at, zone)}`;
  const silent = home.upcoming.filter(
    ({ standing }) => standing.nudge.count > 0,
  );
  const placed = (game: Pick<Line, "id" | "rink">, text: string) => {
    const place = rallyPlaceLink(game.rink) ?? game.rink;
    return (
      <>
        {text}
        {place && (
          <>
            {" · "}
            <span className="rally-day__at">{place}</span>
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
                const { event, pending } = item.row;
                return (
                  <ListRow
                    key={event.id}
                    lead={<Sign of="event" />}
                    name={event.title}
                    meta={[when(event.startsAt), event.place]
                      .filter(Boolean)
                      .join(" · ")}
                    badge={
                      pending ? (
                        <Badge>{EVENT_TO_SEND}</Badge>
                      ) : event.cancelled ? (
                        <Badge>{EVENT_CANCELLED_BADGE}</Badge>
                      ) : undefined
                    }
                    menu={
                      event.cancelled ? undefined : (
                        <IconButton
                          disabled={pending}
                          label={`${EVENT_EDIT} ${event.title}`}
                          onClick={() => events.edit(event.id)}
                        >
                          <Pencil size={18} aria-hidden />
                        </IconButton>
                      )
                    }
                  />
                );
              }
              const { game } = item;
              const called = off.has(game.id);
              const standing =
                !called && "standing" in game ? game.standing : undefined;
              return (
                <GameRow
                  key={game.id}
                  game={game}
                  meta={
                    <>
                      {placed(game, when(game.startsAt))}
                      {standing && (
                        <>
                          <br />
                          {skatersWords(standing)} ·{" "}
                          {noReplyCount(standing.noReply)}
                          {standing.lineupEnabled !== false &&
                            ` · ${lineupWords(standing.lineup)}`}
                        </>
                      )}
                    </>
                  }
                  badge={
                    called ? (
                      <Badge>
                        {"status" in game && game.status === "postponed"
                          ? "Postponed"
                          : "Cancelled"}
                      </Badge>
                    ) : standing && !standing.hasGoalie ? (
                      <Badge tone="warning">No goalie</Badge>
                    ) : undefined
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
                  edit={
                    called ? undefined : (
                      <IconButton
                        disabled={!online}
                        label={
                          isPractice(game)
                            ? "Edit practice"
                            : `Edit game ${titleOf(game)}`
                        }
                        onClick={() => setLayer({ kind: "edit", id: game.id })}
                      >
                        <Pencil size={18} aria-hidden />
                      </IconButton>
                    )
                  }
                />
              );
            })}
          </RowList>
        )}
        {events.failure}
      </Group>
      {silent.length > 0 && (
        <Group name={NO_REPLY}>
          <RowList label={NO_REPLY} cells={{ action: true }}>
            {silent.map((game) => {
              const { count, people } = game.standing.nudge;
              const names = people.slice(0, 2);
              return (
                <ListRow
                  key={game.id}
                  name={titleOf(game)}
                  meta={
                    <span className="rally-day__names">
                      {names.map(({ id, name, number }) => (
                        <span key={id}>
                          <Plate number={number} /> {name}
                        </span>
                      ))}
                      {count > names.length && `+${count - names.length}`}
                    </span>
                  }
                  action={
                    <ListNudge
                      gameId={game.id}
                      count={count}
                      guild={guild}
                      timeZone={zone}
                      online={online}
                    />
                  }
                />
              );
            })}
          </RowList>
        </Group>
      )}
      {home.played.length > 0 && (
        <Group name="Played">
          <RowList label="Played" cells={{ lead: true, action: true }}>
            {home.played.map((game) => (
              <GameRow
                key={game.id}
                game={game}
                meta={placed(
                  game,
                  gameOutcome(game, home.team, home.now, zone),
                )}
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
          onClose={() => setAdding(false)}
        />
      )}
      {layer && (
        <GameLayer
          team={team}
          kind={layer.kind}
          id={layer.id}
          guild={guild}
          onKind={(kind) => setLayer({ ...layer, kind })}
          onClose={() => setLayer(undefined)}
        />
      )}
    </>
  );
}
