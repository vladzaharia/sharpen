import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { SYNC_CHECKING } from "../../../../src/copy";
import { accessRefused } from "../../../query-client";
import type { Search } from "../../../router";
import { useSessionClock } from "../../../session-clock";
import { Button, Failure, InFlight } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch } from "../../../workspace";
import { calendarDay, calendarRange } from "../../calendar/dates";
import { useCalendarIce } from "../../calendar/ice";
import type { CalendarItem } from "../../calendar/model";
import { Calendar } from "../../calendar/schedule";
import { PracticeTeam } from "../../calendar/training";
import { rememberRun, runKey } from "../../run";
import { AddSheet } from "../add-sheet";
import { eventItem, gameItem } from "../calendar-day";
import { rallySelection } from "../calendar-search";
import { CancelGame, ChangeGame } from "../change-game";
import { todayKey, useCalendarGames } from "../data";
import { useTeamEvents } from "../events";
import { useOnline, type ViewProps } from "../gameday";
import { useSyncNow } from "../team-ops";

export const title = "Calendar";

type Layer = "add" | { kind: "edit" | "cancel"; id: string };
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
          gameItem(game, data, context, now, online && !gameError, {
            add: () => setLayer("add"),
            change: () => setLayer({ kind: "edit", id: game.id }),
            cancel: () => setLayer({ kind: "cancel", id: game.id }),
          }),
        ) ?? []),
        ...events.rows.map((row) =>
          eventItem(row, context, now, {
            edit: () => events.edit(row.event.id),
            cancel: () => events.cancel(row.event.id),
            replies: () => events.replies(row.event.id),
          }),
        ),
      ];

  const cancelling =
    layer !== "add" && layer?.kind === "cancel"
      ? data?.games.find((game) => game.id === layer.id)
      : undefined;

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
              <Plus size={20} aria-hidden />
              <span className="calendar-schedule__add-word">Add</span>
            </Button>
          }
        />
      </PracticeTeam>
      {!denied && (
        <>
          {events.layers}
          {layer === "add" ? (
            <AddSheet
              guild={guild}
              teamId={team.id}
              zone={zone}
              today={calendarDay(now, zone)}
              day={range.day}
              save={events.save}
              sync={data?.leagueLinked ? sync : undefined}
              onSaved={reveal}
              onClose={close}
            />
          ) : layer?.kind === "edit" ? (
            <ChangeGame
              guild={guild}
              team={team.id}
              id={layer.id}
              onSaved={reveal}
              onClose={close}
            />
          ) : (
            cancelling && (
              <CancelGame
                game={cancelling}
                guild={guild}
                zone={zone}
                onClose={close}
              />
            )
          )}
        </>
      )}
    </>
  );
}
