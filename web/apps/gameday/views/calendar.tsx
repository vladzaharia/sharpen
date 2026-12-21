import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import {
  EVENT_ADD,
  OPPONENT_FALLBACK,
  SYNC_CHECKING,
  SYNC_NOW,
} from "../../../../src/copy";
import { ApiError } from "../../../client";
import type { Search } from "../../../router";
import { useSessionClock } from "../../../session-clock";
import { dayLabel, plural } from "../../../team/format";
import { Badge, Button, Failure, InFlight, Sheet } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch } from "../../../workspace";
import { Calendar } from "../../calendar/calendar";
import { calendarDay, calendarRange } from "../../calendar/dates";
import { useCalendarIce } from "../../calendar/ice";
import type { CalendarItem } from "../../calendar/model";
import { CalendarRow } from "../../calendar/row";
import { PracticeTeam } from "../../calendar/training";
import { rememberRun, runKey } from "../../run";
import { RallyEventRow } from "../calendar-event";
import { CalendarGameSummary } from "../calendar-game";
import { rallySelection } from "../calendar-search";
import { type CalendarRead, todayKey, useCalendarGames } from "../data";
import { useTeamEvents } from "../events";
import {
  AddGameSheet,
  GameLayer,
  ListNudge,
  RestoreButton,
} from "../game-actions";
import { gameOutcome, lineupWords } from "../game-facts";
import { gameLink, rallyPlaceLink } from "../game-links";
import { useOnline, type ViewProps } from "../gameday";
import { useSyncNow } from "../team-ops";

export const title = "Calendar";

type CalendarGame = CalendarRead["games"][number];
type Layer = "add" | "game" | { kind: "edit" | "cancel"; id: string };
type Context = Pick<ViewProps, "guild" | "team"> & {
  search: Search;
  zone: string;
};

function gameItem(
  game: CalendarGame,
  data: CalendarRead,
  { guild, team, search, zone }: Context,
  now: number,
  online: boolean,
  edit: () => void,
): CalendarItem {
  const { id, startsAt, endsAt, standing } = game;
  const practice = game.kind === "practice";
  const opponent = game.opponent || OPPONENT_FALLBACK;
  const marker = practice
    ? null
    : {
        name: opponent,
        logoUrl: game.opponentLogo,
        colour: game.opponentColor,
      };
  const timeZone = game.timeZone || zone;
  const context = `${practice ? "practice" : `game vs ${opponent}`} · ${dayLabel(startsAt, timeZone)}`;
  const target = { id, teamId: team.id };
  const summary = (
    <CalendarGameSummary
      game={game}
      data={data}
      now={now}
      online={online}
      edit={edit}
      label={
        standing
          ? `${plural(standing.in, "player")} in${standing.noReply ? ` · ${standing.noReply} no reply` : ""}`
          : gameOutcome(game, team, now, timeZone)
      }
    />
  );
  const off = game.status === "cancelled" || game.status === "postponed";
  const action = off ? (
    game.restorable && (
      <RestoreButton
        context={context}
        guild={guild}
        online={online}
        gameId={id}
      />
    )
  ) : standing || game.wrapUp ? (
    <>
      {standing && (
        <Button
          disabled={!online}
          aria-label={`Edit ${context}`}
          onClick={edit}
        >
          Edit
        </Button>
      )}
      {!!standing?.nudgeCount && (
        <ListNudge
          context={context}
          guild={guild}
          gameId={id}
          count={standing.nudgeCount}
          timeZone={timeZone}
          online={online}
        />
      )}
      {game.wrapUp && (
        <Link
          className="button button--secondary"
          aria-label={`Wrap-up ${context}`}
          {...gameLink(search, guild, target, "after", true)}
        >
          Wrap-up
        </Link>
      )}
    </>
  ) : null;
  return {
    key: `game-${id}`,
    kind: practice ? "practice" : "game",
    startsAt,
    endsAt: game.status === "scheduled" ? endsAt : undefined,
    teamId: team.id,
    marker,
    row: (
      <CalendarRow
        startsAt={startsAt}
        endsAt={endsAt}
        timeZone={timeZone}
        title={practice ? "Practice" : opponent}
        team={team.name}
        marker={marker}
        place={game.rink}
        placeAction={rallyPlaceLink(guild, team.id, game, "calendar")}
        link={(children) => (
          <Link {...gameLink(search, guild, target, "game", true)}>
            {children}
          </Link>
        )}
        action={action}
      >
        {off ? (
          <span>
            <Badge>
              {game.status === "postponed" ? "Postponed" : "Cancelled"}
            </Badge>
          </span>
        ) : standing ? (
          <>
            {summary}
            <span>
              {standing.lineupEnabled !== false && lineupWords(standing.lineup)}
              {!standing.hasGoalie && (
                <>
                  {" "}
                  {standing.lineupEnabled !== false && "· "}
                  <Badge tone="warning">No goalie</Badge>
                </>
              )}
            </span>
          </>
        ) : (
          summary
        )}
      </CalendarRow>
    ),
  };
}

export default function RallyCalendar({ team, today, guild }: ViewProps) {
  const online = useOnline();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const client = useQueryClient();
  const [layer, setLayer] = useState<Layer>();
  const close = () => setLayer(undefined);
  const zone = today.timeZone;
  const now = useSessionClock([], zone, today.serverClock, true);
  const range = calendarRange(
    search,
    today.serverClock ? calendarDay(now, zone) : today.date,
  );
  const change = (selection: Search, id = team.id, replace = false) => {
    if (id !== team.id)
      rememberRun(runKey("gameday", "team", guild), { teamId: id }, zone);
    void navigate({
      to: "/apps/gameday/team/$view",
      params: { view: "calendar" },
      search: scopedSearch(search, guild, { ...selection, team: id }),
      replace,
      resetScroll: false,
    });
  };
  const reveal = (day: string, id?: string) => {
    if (isCurrent()) change({ ...rallySelection(search), day }, id);
  };
  const games = useCalendarGames(
    guild,
    team.id,
    today.viewer,
    range,
    search.replyGame,
  );
  const ice = useCalendarIce(guild, range);
  const events = useTeamEvents({
    guild,
    team: team.id,
    timeZone: zone,
    serverClock: today.serverClock,
    range,
    onSaved: reveal,
  });
  const sync = useSyncNow(guild, today.csrf, team.id);
  const denied =
    events.denied ||
    (games.error instanceof ApiError &&
      [401, 403, 404].includes(games.error.status));
  useEffect(() => {
    if (denied)
      void client.invalidateQueries({ queryKey: todayKey(guild), exact: true });
  }, [client, denied, guild]);
  const waiting = !games.isFetchedAfterMount && games.isFetching;
  const data = denied || waiting ? undefined : games.data;
  const gameError = games.error || (!data && games.isPaused);
  const context = { guild, team, search, zone };
  const items = denied
    ? []
    : [
        ...(data?.games.map((game) =>
          gameItem(game, data, context, now, online && !gameError, () =>
            setLayer({ kind: "edit", id: game.id }),
          ),
        ) ?? []),
        ...events.rows.map(
          (row): CalendarItem => ({
            key: `event-${row.event.id}`,
            kind: "event",
            startsAt: row.event.startsAt,
            endsAt: row.event.cancelled ? undefined : row.event.endsAt,
            teamId: team.id,
            row: (
              <RallyEventRow
                row={row}
                zone={zone}
                now={now}
                calendar={context}
                onEdit={() => events.edit(row.event.id)}
                onReplies={() => events.replies(row.event.id)}
              />
            ),
          }),
        ),
      ];

  return (
    <>
      <PracticeTeam
        value={
          data && !gameError && data.team.coaching !== false ? data.team : null
        }
      >
        <Calendar
          guild={guild}
          search={search}
          range={range}
          timeZone={zone}
          now={now}
          teamId={team.id}
          teams={today.teams}
          items={items}
          ice={ice}
          onChange={change}
          busy={waiting || events.busy}
          unavailable={!!gameError || !!events.failure}
          notice={
            <>
              {gameError && (
                <Failure
                  error={
                    denied && games.error
                      ? games.error
                      : new Error(
                          online
                            ? "Couldn’t load games."
                            : "Games unavailable offline.",
                        )
                  }
                  retry={() => void games.refetch()}
                />
              )}
              {events.failure}
              {sync.waiting && <InFlight>{SYNC_CHECKING}</InFlight>}
            </>
          }
          actions={
            <Button disabled={denied} onClick={() => setLayer("add")}>
              <Plus size={16} aria-hidden /> Add
            </Button>
          }
        />
      </PracticeTeam>
      {!denied && (
        <>
          {events.layers}
          {layer === "add" ? (
            <Sheet title="Add" onClose={close}>
              <div className="stack">
                <Button disabled={!online} onClick={() => setLayer("game")}>
                  Add game
                </Button>
                <Button
                  onClick={() => {
                    close();
                    events.add();
                  }}
                >
                  {EVENT_ADD}
                </Button>
                {data?.leagueLinked && (
                  <Button
                    disabled={sync.disabled}
                    onClick={() => {
                      close();
                      sync.run();
                    }}
                  >
                    <RefreshCw size={16} aria-hidden /> {SYNC_NOW}
                  </Button>
                )}
              </div>
            </Sheet>
          ) : layer === "game" ? (
            <AddGameSheet
              guild={guild}
              teamId={team.id}
              initialDate={range.day}
              stay
              onSaved={reveal}
              onClose={close}
            />
          ) : (
            layer && (
              <GameLayer
                team={team.id}
                kind={layer.kind}
                id={layer.id}
                guild={guild}
                onKind={(kind) => setLayer({ ...layer, kind })}
                onSaved={reveal}
                onClose={close}
              />
            )
          )}
        </>
      )}
    </>
  );
}
