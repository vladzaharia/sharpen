import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { EVENT_ADD, SYNC_CHECKING, SYNC_NOW } from "../../../../src/copy";
import { accessRefused } from "../../../query-client";
import type { Search } from "../../../router";
import { useSessionClock } from "../../../session-clock";
import { Button, Failure, InFlight, Sheet } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch } from "../../../workspace";
import { calendarDay, calendarRange } from "../../calendar/dates";
import { useCalendarIce } from "../../calendar/ice";
import type { CalendarItem } from "../../calendar/model";
import { Calendar } from "../../calendar/schedule";
import { PracticeTeam } from "../../calendar/training";
import { rememberRun, runKey } from "../../run";
import { eventItem, gameItem } from "../calendar-day";
import { rallySelection } from "../calendar-search";
import { todayKey, useCalendarGames } from "../data";
import { useTeamEvents } from "../events";
import { AddGameSheet, GameLayer } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { useSyncNow } from "../team-ops";

export const title = "Calendar";

type Layer = "add" | "game" | { kind: "edit" | "cancel"; id: string };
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
  const sync = useSyncNow(guild, team.id);
  const denied = events.denied || accessRefused(games.error);
  useEffect(() => {
    if (denied)
      void client.invalidateQueries({ queryKey: todayKey(guild), exact: true });
  }, [client, denied, guild]);
  const waiting = !games.isFetchedAfterMount && games.isFetching;
  const data = denied || waiting ? undefined : games.data;
  const gameError = games.error || (!data && games.isPaused);
  const context = { guild, team, search, zone };
  const items: CalendarItem[] = denied
    ? []
    : [
        ...(data?.games.map((game) =>
          gameItem(game, data, context, now, online && !gameError, () =>
            setLayer({ kind: "edit", id: game.id }),
          ),
        ) ?? []),
        ...events.rows.map((row) =>
          eventItem(row, context, now, {
            edit: () => events.edit(row.event.id),
            replies: () => events.replies(row.event.id),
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
            <Button
              variant="primary"
              disabled={denied}
              onClick={() => setLayer("add")}
            >
              <Plus size={20} aria-hidden /> Add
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
