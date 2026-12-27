import { useNavigate, useSearch } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { useState } from "react";
import {
  AddButton,
  Button,
  Chips,
  DataTable,
  Empty,
  Fault,
  Plate,
} from "../../../packages/ui/src";
import {
  counted,
  DISC_ADD,
  gamesLeft,
  MANAGERS_ONLY,
  SUSPENSIONS,
} from "../../../src/copy";
import { today as clubToday, dayOfDate } from "../../../src/core/game-clock";
import type { Suspensions } from "../../../src/team/discipline";
import { AppealDeadline } from "../../appeal-deadline";
import { RosterStyles } from "../../office-roster";
import { accessRefused } from "../../query-client";
import { useRinkDay } from "../../session-clock";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { usePageDetail } from "../../use-page-search";
import { useTeamOverview, useWorkspace } from "../../workspace";
import css from "./discipline.css?url";
import {
  NameCell,
  orNone,
  PersonCellStyles,
  TeamCell,
} from "./parts/person-cells";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { useSuspensions } from "./suspended-data";
import { SuspendSide, SuspensionSide } from "./suspension-side";

type Suspended = Suspensions["suspended"][number];
type Row = Suspended | Suspensions["record"][number];

const nextBack = ({ back }: Suspended) =>
  back && `${dayOfDate(back.localDate, clubToday())}, ${back.opponent}`;

/** "Fighting, back Sat Jan 3, Bears": what for and the next game back, in one line. */
const awayFor = (row: Suspended) => {
  const back = nextBack(row);
  if (!back) return row.kind ?? undefined;
  return row.kind ? `${row.kind}, back ${back}` : `Back ${back}`;
};

function Who({
  row,
  more,
  onOpen,
}: {
  row: Row;
  /** What the narrow list has no column for. */
  more?: string;
  onOpen: () => void;
}) {
  // The club's clock, not the device's, says whether a deadline has passed.
  const today = useRinkDay(undefined, useWorkspace().serverClock);
  return (
    <span className="office-person__who office-discipline__who">
      <Plate
        number={row.number}
        name={row.name}
        size={32}
        label={row.number || undefined}
      />
      <NameCell
        name={row.name}
        under={
          <>
            {/* These stand here where their columns have no room. */}
            {[row.team, more].map(
              (line) =>
                line && (
                  <span key={line} className="office-discipline__under">
                    {line}
                  </span>
                ),
            )}
            {row.appealBy ? (
              <span className="office-discipline__warn">
                <AppealDeadline deadline={row.appealBy} today={today} />
              </span>
            ) : row.appealSentOn ? (
              <span>{`Appeal sent ${dayOfDate(row.appealSentOn, clubToday())}`}</span>
            ) : null}
          </>
        }
        onOpen={onOpen}
      />
    </span>
  );
}

const crest = (row: Row) => (
  <span key="team" className="office-discipline__team">
    <TeamCell
      teams={[
        { id: row.teamId, name: row.team, logo_emoji_id: row.logoEmojiId },
      ]}
    />
  </span>
);

/** Every suspension, whichever team it is on. A row opens the player's record at the side. */
export function SuspensionsPage() {
  const scope = useWorkspace();
  const query = useSuspensions(scope.guild, scope.manager);
  const overview = useTeamOverview(scope.guild, scope.manager);
  const search = useSearch({ strict: false }) as { team?: string };
  const navigate = useNavigate();
  const detail = usePageDetail("player");
  const [side, setSide] = useState<"suspend" | { changes: string }>();
  const data = query.data;
  const teams = overview.data?.teams ?? [];
  const team = teams.find((one) => one.id === search.team);
  const mine = <T extends { teamId: string; teamIds?: string[] }>(
    rows: readonly T[] = [],
    id = team?.id,
  ) => rows.filter((row) => !id || (row.teamIds ?? [row.teamId]).includes(id));
  const suspended = mine(data?.suspended);
  const likely = mine(data?.likely);
  const changes = mine(data?.changes);
  const record = mine(data?.record);
  const bare = !suspended.length && !record.length;
  // The team a player's record is read on: the one narrowed to, else the row's own.
  const home =
    team?.id ??
    [
      ...(data?.suspended ?? []),
      ...(data?.likely ?? []),
      ...(data?.changes ?? []),
      ...(data?.record ?? []),
    ].find((row) => row.personId === detail.value)?.teamId ??
    search.team;
  // A record stays on its team when a change takes its player off the list.
  const [held, setHeld] = useState<{ player: string; team: string }>();
  const readOn =
    held && held.player === detail.value ? held.team : (home ?? undefined);
  if (detail.value && home && held?.player !== detail.value)
    setHeld({ player: detail.value, team: home });
  const open = (personId: string) => {
    setSide(undefined);
    detail.open(personId);
  };
  const beside = !!side || !!detail.value;
  const add = (
    <AddButton
      className="office-suspensions__add"
      variant={beside ? "secondary" : "primary"}
      disabled={!data || !teams.length}
      onClick={() => {
        if (detail.value) detail.close();
        setSide("suspend");
      }}
    >
      {DISC_ADD}
    </AddButton>
  );
  return (
    <Place
      id="office-suspensions"
      title={SUSPENSIONS}
      paint="snow"
      low
      sign={<Sign of="suspensions" />}
      fact={suspended.length || undefined}
      // In its place from the first moment, dimmed until the list is there.
      action={
        scope.manager && !(data && bare) && !accessRefused(query.error) && add
      }
      wide
    >
      <Styles href={css} />
      <RosterStyles />
      <PersonCellStyles />
      {!scope.manager ? (
        <EmptyPage sign={<Sign of="suspensions" />}>{MANAGERS_ONLY}</EmptyPage>
      ) : !data && query.isError ? (
        <FailedRead
          what="suspensions"
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : !data || overview.isLoading ? (
        // The teams to choose from stand above the list: they come with it, not after it.
        <LoadingRows what="suspensions" />
      ) : (
        <>
          {(changes.length > 0 || likely.length > 0) && (
            <ul className="office-discipline__jobs">
              {changes.map((row) => (
                <Fault
                  key={row.id}
                  sign={<Trophy />}
                  name={
                    row.name ? `${row.name}: league change` : "League change"
                  }
                  since={row.team}
                  action={
                    <Button
                      onClick={() => {
                        if (row.personId) return open(row.personId);
                        if (detail.value) detail.close();
                        setSide({ changes: row.teamId });
                      }}
                    >
                      Review
                    </Button>
                  }
                />
              ))}
              {likely.map((row) => (
                <Fault
                  key={row.id}
                  sign={<Sign of="suspensions" />}
                  name={`${row.name}: likely ${
                    row.games === null
                      ? "suspension"
                      : counted(row.games, "game")
                  }`}
                  since={`${row.opponent}, ${dayOfDate(row.localDate, clubToday())}`}
                  action={
                    <Button onClick={() => open(row.personId)}>Review</Button>
                  }
                />
              ))}
            </ul>
          )}
          {teams.length > 1 && (!bare || team) && (
            <div className="office-discipline__teams">
              <Chips
                label="Team"
                single
                options={[
                  { value: "", label: "All", count: data.suspended.length },
                  ...teams.map((one) => ({
                    value: one.id,
                    label: one.name,
                    count: mine(data.suspended, one.id).length,
                  })),
                ]}
                value={[team?.id ?? ""]}
                onChange={([next]) => {
                  void navigate({
                    to: ".",
                    replace: true,
                    resetScroll: false,
                    search: (now: object) =>
                      ({ ...now, team: next || undefined }) as never,
                  });
                }}
              />
            </div>
          )}
          {bare && !team ? (
            <EmptyPage sign={<Sign of="suspensions" />} action={add}>
              Nobody is suspended
            </EmptyPage>
          ) : suspended.length ? (
            <div className="office-discipline__list">
              <DataTable
                label={SUSPENSIONS}
                columns={[
                  { key: "player", label: "Player" },
                  { key: "team", label: "Team", extra: true },
                  { key: "kind", label: "What for", extra: true },
                  { key: "back", label: "Next game back", extra: true },
                  { key: "served", label: "Served", num: true },
                ]}
                rows={suspended.map((row) => ({
                  id: row.personId,
                  name: row.name,
                  current: row.personId === detail.value,
                  cells: [
                    <Who
                      key="player"
                      row={row}
                      more={awayFor(row)}
                      onOpen={() => open(row.personId)}
                    />,
                    crest(row),
                    orNone(row.kind),
                    nextBack(row) ?? orNone(),
                    <span key="served" className="office-discipline__danger">
                      {row.openEnded
                        ? gamesLeft(null)
                        : row.games
                          ? `${row.served} of ${counted(row.games, "game")}`
                          : gamesLeft(row.remaining)}
                    </span>,
                  ],
                }))}
                onOpen={(id) => open(String(id))}
              />
            </div>
          ) : (
            <Empty>Nobody is suspended</Empty>
          )}
          {record.length > 0 && (
            <section
              className="office-discipline__year"
              data-tour="office-discipline-records"
            >
              <h2>Last 12 months</h2>
              <DataTable
                label="Last 12 months"
                columns={[
                  { key: "player", label: "Player" },
                  { key: "team", label: "Team", extra: true },
                  { key: "three", label: "3-penalty games", num: true },
                  { key: "majors", label: "Majors", num: true },
                  { key: "end", label: "Suspension", extra: true },
                ]}
                rows={record.map((row) => ({
                  id: row.personId,
                  name: row.name,
                  current: row.personId === detail.value,
                  cells: [
                    <Who
                      key="player"
                      row={row}
                      onOpen={() => open(row.personId)}
                    />,
                    crest(row),
                    row.threePenalty || orNone(),
                    row.majors || orNone(),
                    row.lifted ? "Lifted" : orNone(),
                  ],
                }))}
                onOpen={(id) => open(String(id))}
              />
            </section>
          )}
        </>
      )}
      {scope.manager && detail.value && readOn ? (
        <SuspensionSide
          key={`${readOn}:${detail.value}`}
          teamId={readOn}
          personId={detail.value}
          onClose={detail.close}
        />
      ) : scope.manager && side === "suspend" ? (
        <SuspendSide
          teams={teams}
          teamId={team?.id}
          onClose={() => setSide(undefined)}
        />
      ) : (
        typeof side === "object" && (
          <SuspensionSide
            teamId={side.changes}
            onClose={() => setSide(undefined)}
          />
        )
      )}
    </Place>
  );
}
