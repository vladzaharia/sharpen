import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { accessRefused } from "../../../query-client";
import type { Search } from "../../../router";
import { useSessionClock } from "../../../session-clock";
import { Failed } from "../../../shell/failed";
import { Button, Failure } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { calendarDay, calendarRange } from "../../calendar/dates";
import { useCalendarIce } from "../../calendar/ice";
import type { CalendarItem } from "../../calendar/model";
import { Calendar } from "../../calendar/schedule";
import { Staff } from "../../calendar/staff-switch";
import { PracticeTeam } from "../../calendar/training";
import { rememberRun, runKey } from "../../run";
import { AddSheet } from "../add-sheet";
import { eventItem, gameItem } from "../calendar-day";
import { rallySelection } from "../calendar-search";
import { CancelGame, ChangeGame } from "../change-game";
import { todayKey, useCalendarGames } from "../data";
import { useTeamEvents } from "../events";
import { useOnline, type ViewProps } from "../gameday";

export const title = "Calendar";

type Layer = "add" | { kind: "edit" | "cancel"; id: string };
const NO_ICE = { items: [], types: [], arenas: [], regions: [] };

/** The calendar before a team could be read: its head, and what failed. */
export function CalendarUnread({ retry }: { retry(): void }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const now = useSessionClock([]);
  return (
    <Staff value>
      <Calendar
        guild={guild}
        search={search}
        range={calendarRange(search, calendarDay(now, DEFAULT_TIMEZONE))}
        timeZone={DEFAULT_TIMEZONE}
        now={now}
        teamId={search.team}
        teams={[]}
        items={[]}
        ice={NO_ICE}
        onChange={(selection, team = search.team) =>
          void navigate({
            to: "/apps/gameday/team/$view",
            params: { view: "calendar" },
            search: scopedSearch(search, guild, { ...selection, team }),
            resetScroll: false,
          })
        }
        unavailable
        failed={<Unread retry={retry} />}
        actions={<Add disabled />}
      />
    </Staff>
  );
}

/** No game and no event could be read. */
const Unread = (props: { error?: unknown; retry(): void }) => (
  <Failed under scene="broke" what="games" error={null} {...props} />
);

const Add = (props: { disabled: boolean; onClick?(): void }) => (
  <Button variant="primary" {...props}>
    <Plus size={20} aria-hidden />
    <span className="calendar-schedule__add-word">Add</span>
  </Button>
);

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
      <Staff value>
        <PracticeTeam
          value={
            data && !gameError && data.team.coaching !== false
              ? data.team
              : null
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
                    {...(denied && games.error
                      ? { error: games.error }
                      : { what: "games" })}
                    retry={() => void games.refetch()}
                  />
                )}
                {events.failure}
              </>
            }
            failed={
              !denied &&
              gameError && (
                <Unread
                  error={games.error}
                  retry={() => {
                    void games.refetch();
                    if (events.failure) events.retry();
                  }}
                />
              )
            }
            actions={
              <Add
                disabled={denied || !online}
                onClick={() => setLayer("add")}
              />
            }
          />
        </PracticeTeam>
      </Staff>
      {!denied && (
        <>
          {events.layers}
          {layer === "add" ? (
            <AddSheet
              guild={guild}
              teamId={team.id}
              linked={!!data?.leagueLinked}
              zone={zone}
              today={calendarDay(now, zone)}
              day={range.day}
              save={events.save}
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
                team={team.name}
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
