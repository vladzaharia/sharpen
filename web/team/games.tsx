import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { lockerRoomName, OPPONENT_FALLBACK } from "../../src/copy";
import { gameDateTime } from "../../src/core/game-clock";
import type { gamesView } from "../../src/team/games";
import { Crest, DayBlock, SegmentScore } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { FilterBar, ListRow, PageActions, RowList } from "../list";
import {
  type ServerClock,
  useSessionClock,
  withServerClock,
} from "../session-clock";
import {
  Button,
  Empty,
  Modal,
  PageHeading,
  Panel,
  Pending,
  StatusBadge,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { calledOffKey, clock, dayLabel, monthLabel } from "./format";
import { AddGameForm, type ScheduleError } from "./game-form";

type View = ReturnType<typeof gamesView> & {
  timeZone: string;
  csrf: string;
  guildId: string;
};
type Game = View["games"][number];
type TeamRef = View["teams"][number];

const PROBLEMS = {
  failed: "post-failed",
  held: "held",
  channel: "no-channel",
} as const;

const KIND_NOTE: Record<string, string> = {
  scrimmage: "Scrimmage",
  practice: "Practice",
  playoff: "Playoff",
};

export function GamesPage() {
  const { guild } = useWorkspace();
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-games"],
    queryFn: ({ signal }) =>
      get<View>("/api/team/games", { guild, signal }).then(withServerClock),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isPending) {
    return (
      <>
        <PageHeading title="Games" />
        <Pending page />
      </>
    );
  }
  if (query.isError && query.data === undefined)
    return (
      <>
        <PageHeading title="Games" />
        <QueryFailure error={query.error} retry={() => void query.refetch()} />
      </>
    );
  return (
    <QueryContent query={query}>{(data) => <Games data={data} />}</QueryContent>
  );
}

function Games({ data }: { data: View & { serverClock: ServerClock } }) {
  // The Worker uses whole seconds and counts the end second as upcoming.
  const now = Math.floor(
    useSessionClock(
      data.games.map((game) => ({ startsAt: game.ends_at + 1 })),
      data.timeZone,
      data.serverClock,
    ),
  );
  const { guild } = useWorkspace();
  const [teamFilter, setTeam] = useState("");
  const [seasonFilter, setSeason] = useState(data.season ?? "");
  const team = data.teams.some((item) => item.id === teamFilter)
    ? teamFilter
    : "";
  const chooseSeason =
    data.seasons.length > 1 ||
    (data.seasons.length === 1 &&
      data.games.some(
        (game) =>
          game.season_ref &&
          (game.seasonKey ?? game.season_ref) !== data.seasons[0]?.ref,
      ));
  const season =
    chooseSeason && data.seasons.some((item) => item.ref === seasonFilter)
      ? seasonFilter
      : "";
  const [show, setShow] = useState<"upcoming" | "past">("upcoming");
  const upcoming = show === "upcoming";
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const logo = useMemo(
    () => new Map(data.teams.map((item) => [item.id, item])),
    [data.teams],
  );
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const rows = data.games.filter((game) => {
      if (team && game.team_id !== team) return false;
      if (
        season &&
        game.season_ref &&
        (game.seasonKey ?? game.season_ref) !== season
      )
        return false;
      const over = game.ends_at < now;
      if (over === upcoming) return false;
      return (
        !needle ||
        game.opponent.toLowerCase().includes(needle) ||
        game.rink.toLowerCase().includes(needle)
      );
    });
    return upcoming ? rows : [...rows].reverse();
  }, [data.games, now, team, season, upcoming, needle]);
  const nextId = shown.find(
    (game) => game.ends_at >= now && game.status === "scheduled",
  )?.id;
  const months = useMemo(() => {
    const groups = new Map<string, Game[]>();
    for (const game of shown) {
      const key = monthLabel(game.starts_at, data.timeZone);
      groups.set(key, [...(groups.get(key) ?? []), game]);
    }
    return [...groups];
  }, [shown, data.timeZone]);
  // Name the team on a row only when several teams are in view.
  const today = gameDateTime(now, data.timeZone).toPlainDate().toString();
  const oneTeam = Boolean(team) || data.teams.length === 1;
  if (data.teams.length === 0)
    return (
      <>
        <PageHeading title="Games" />
        <Empty
          action={
            data.manager && (
              <Link
                className="button"
                to="/teams"
                search={scopedSearch({}, guild)}
              >
                Teams
              </Link>
            )
          }
        >
          No teams.
        </Empty>
      </>
    );
  return (
    <>
      <PageHeading title="Games">
        <PageActions
          primary={
            <Button
              variant="primary"
              data-tour="games-add"
              onClick={() => setAdding(true)}
            >
              <Plus size={16} aria-hidden />
              Add game
            </Button>
          }
        />
      </PageHeading>
      {data.games.length > 0 && (
        <FilterBar
          search={{
            placeholder: "Search opponent or rink",
            value: search,
            onChange: setSearch,
          }}
          selects={[
            ...(data.teams.length > 1
              ? [
                  {
                    label: "Team",
                    value: team,
                    onChange: setTeam,
                    empty: "All teams",
                    options: data.teams.map((item) => ({
                      value: item.id,
                      label: item.name,
                      content: <TeamName team={item} />,
                    })),
                    renderValue: (value: string) => {
                      const picked = logo.get(value);
                      return picked ? (
                        <TeamName team={picked} />
                      ) : (
                        <span>All teams</span>
                      );
                    },
                  },
                ]
              : []),
            ...(chooseSeason
              ? [
                  {
                    label: "Season",
                    value: season,
                    onChange: setSeason,
                    empty: "All seasons",
                    options: data.seasons.map((item) => ({
                      value: item.ref,
                      label: item.name,
                    })),
                  },
                ]
              : []),
          ]}
          segment={{
            label: "Show",
            value: show,
            onChange: (value) => setShow(value as "upcoming" | "past"),
            options: [
              { value: "upcoming", label: "Upcoming" },
              { value: "past", label: "Past" },
            ],
          }}
        />
      )}
      {months.length === 0 ? (
        <Empty
          action={
            (needle || team || season) && data.games.length > 0 ? (
              <Button
                onClick={() => {
                  setSearch("");
                  setTeam("");
                  setSeason("");
                }}
              >
                Clear filters
              </Button>
            ) : undefined
          }
        >
          No games.
        </Empty>
      ) : (
        <Panel className="games-schedule">
          {months.map(([month, games]) => (
            <section key={month}>
              <h2>{month}</h2>
              <RowList
                label={month}
                cells={{ lead: true, badge: true, last: true }}
              >
                {games.map((game) => (
                  <GameRow
                    key={game.id}
                    game={game}
                    next={game.id === nextId}
                    timeZone={data.timeZone}
                    today={today}
                    team={oneTeam ? undefined : logo.get(game.team_id)}
                    opponent={
                      game.opponent_team_id
                        ? logo.get(game.opponent_team_id)
                        : undefined
                    }
                  />
                ))}
              </RowList>
            </section>
          ))}
        </Panel>
      )}
      {adding && (
        <AddGame
          data={data}
          guild={guild}
          initialTeam={team || data.teams[0]?.id || ""}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

function TeamName({ team }: { team: TeamRef }) {
  return (
    <span className="logo-name">
      <Crest team={crestOf(team, team.name)} size={22} decorative />
      {team.name}
    </span>
  );
}

const crestOf = (team: TeamRef | undefined, name: string) => ({
  name,
  colour: team?.label_color,
  logoUrl: team?.logo_emoji_id ? `/team-logos/${team.logo_emoji_id}.png` : null,
});

function GameRow({
  game,
  next,
  timeZone,
  today,
  team,
  opponent,
}: {
  game: Game;
  next: boolean;
  timeZone: string;
  today: string;
  /** Given only on a server with several teams. */
  team?: TeamRef;
  opponent?: TeamRef;
}) {
  const { guild } = useWorkspace();
  const calledOff = calledOffKey(game.status);
  const problem = game.problem ? PROBLEMS[game.problem] : null;
  const note = KIND_NOTE[game.kind];
  const practice = game.kind === "practice";
  const who = practice
    ? "Practice"
    : opponent?.name || game.opponent || OPPONENT_FALLBACK;
  const day = gameDateTime(game.starts_at, timeZone);
  const date = day.toPlainDate().toString();
  const official = game.result_source === "league" || game.kind === "scrimmage";
  const { goals_for: ours, goals_against: theirs } = game;
  const scored = !practice && ours !== null && theirs !== null;
  const meta = [
    clock(game.starts_at, timeZone),
    ...[game.rink.trim(), lockerRoomName(game.locker_room)].filter(Boolean),
    !practice && note ? note : "",
    scored && !calledOff && !official ? "Unofficial" : "",
    team?.name ?? "",
  ].filter(Boolean);
  return (
    <ListRow
      className={[
        next ? "list-row--next" : "",
        calledOff ? "list-row--cancelled" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      name={
        <>
          {!practice && (
            <span className="muted">{game.home === 0 ? "@ " : "vs "}</span>
          )}
          {who}
          <span className="sr-only"> {dayLabel(game.starts_at, timeZone)}</span>
        </>
      }
      meta={meta.join(" · ")}
      open={
        <Link
          to="/games/$gameId"
          params={{ gameId: game.id }}
          search={scopedSearch({}, guild)}
        />
      }
      lead={
        <>
          <time dateTime={date} aria-hidden="true">
            <DayBlock
              weekday={day.toLocaleString("en-US", { weekday: "short" })}
              date={day.day}
              today={today === date}
            />
          </time>
          <Crest
            team={practice ? { name: "" } : crestOf(opponent, who)}
            size={32}
            decorative
          />
        </>
      }
      badge={
        problem ? (
          <StatusBadge status={problem} />
        ) : calledOff ? (
          <StatusBadge status={calledOff} />
        ) : scored ? (
          <span className="game-score">
            {game.result}
            <SegmentScore home={ours} away={theirs} size="compact" />
          </span>
        ) : null
      }
    />
  );
}

function AddGame({
  data,
  guild,
  initialTeam,
  onClose,
}: {
  data: View;
  guild: string;
  initialTeam: string;
  onClose: () => void;
}) {
  const write = useWrite(guild, data.csrf, "team");
  return (
    <Modal
      title="Add game"
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          type="submit"
          form="add-game"
          variant="primary"
          disabled={write.isPending}
        >
          Add game
        </Button>
      }
    >
      <AddGameForm
        id="add-game"
        teams={data.teams.map((item) => ({
          id: item.id,
          name: item.name,
          color: item.label_color,
          logo: item.logo_emoji_id
            ? `/team-logos/${item.logo_emoji_id}.png`
            : null,
        }))}
        chooseTeam={data.teams.length > 1}
        initialTeam={initialTeam}
        timeZone={data.timeZone}
        error={write.error as ScheduleError}
        pending={write.isPending}
        onSubmit={(fields) =>
          write.mutate(
            { action: "game-add", ...fields },
            {
              onSuccess: () => {
                toast("Game added.");
                onClose();
              },
            },
          )
        }
      />
    </Modal>
  );
}
