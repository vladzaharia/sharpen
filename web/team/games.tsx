import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { lockerRoomName } from "../../src/copy";
import type { gamesView } from "../../src/team/games";
import { Crest } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { FilterBar, ListRow, PageActions, RowList } from "../list";
import { TeamLogo } from "../teams";
import {
  Button,
  Empty,
  Failure,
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
    queryFn: ({ signal }) => get<View>("/api/team/games", { guild, signal }),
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
        <Failure error={query.error} retry={() => void query.refetch()} />
      </>
    );
  return (
    <QueryContent query={query}>{(data) => <Games data={data} />}</QueryContent>
  );
}

function Games({ data }: { data: View }) {
  const { guild } = useWorkspace();
  const [team, setTeam] = useState("");
  const [season, setSeason] = useState(data.season ?? "");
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
      if (season && game.season_ref && game.season_ref !== season) return false;
      const over = game.ends_at < data.now;
      if (over === upcoming) return false;
      return (
        !needle ||
        game.opponent.toLowerCase().includes(needle) ||
        game.rink.toLowerCase().includes(needle)
      );
    });
    return upcoming ? rows : [...rows].reverse();
  }, [data.games, data.now, team, season, upcoming, needle]);
  const nextId = shown.find(
    (game) =>
      game.ends_at >= data.now &&
      (game.status === "scheduled" || game.status === "postponed"),
  )?.id;
  const months = useMemo(() => {
    const groups = new Map<string, Game[]>();
    for (const game of shown) {
      const key = monthLabel(game.starts_at, data.timeZone);
      groups.set(key, [...(groups.get(key) ?? []), game]);
    }
    return [...groups];
  }, [shown, data.timeZone]);
  const root = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  // Open on the next game once, not on every refresh.
  useEffect(() => {
    if (scrolled.current || !nextId) return;
    scrolled.current = true;
    root.current
      ?.querySelector(".list-row--next")
      ?.scrollIntoView({ block: "center" });
  }, [nextId]);
  // Name the team on a row only when several teams are in view.
  const oneTeam = Boolean(team) || data.teams.length === 1;
  if (data.teams.length === 0)
    return (
      <>
        <PageHeading title="Games" />
        <Panel>
          <Empty>No games.</Empty>
        </Panel>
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
              Add game
            </Button>
          }
        />
      </PageHeading>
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
      <div className="stack" ref={root}>
        {months.length === 0 ? (
          <Panel>
            <Empty
              action={
                data.teams.length > 0 && (
                  <Button onClick={() => setAdding(true)}>Add game</Button>
                )
              }
            >
              No games.
            </Empty>
          </Panel>
        ) : (
          months.map(([month, games]) => (
            <Panel key={month} title={month}>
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
                    team={oneTeam ? undefined : logo.get(game.team_id)}
                    opponent={
                      game.opponent_team_id
                        ? logo.get(game.opponent_team_id)
                        : undefined
                    }
                  />
                ))}
              </RowList>
            </Panel>
          ))
        )}
      </div>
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
      <TeamLogo id={team.logo_emoji_id} size={20} />
      {team.name}
    </span>
  );
}

const crestOf = (team: TeamRef | undefined, name: string) => ({
  name,
  logoUrl: team?.logo_emoji_id ? `/team-logos/${team.logo_emoji_id}.png` : null,
});

function GameRow({
  game,
  next,
  timeZone,
  team,
  opponent,
}: {
  game: Game;
  next: boolean;
  timeZone: string;
  /** Given only on a server with several teams. */
  team?: TeamRef;
  opponent?: TeamRef;
}) {
  const { guild } = useWorkspace();
  const calledOff = calledOffKey(game.status);
  const problem = game.problem ? PROBLEMS[game.problem] : null;
  const note = KIND_NOTE[game.kind];
  const practice = game.kind === "practice";
  const who = game.opponent || (note ?? "");
  const official = game.result_source === "league" || game.kind === "scrimmage";
  const scored = game.goals_for !== null && game.goals_against !== null;
  const meta = [
    `${dayLabel(game.starts_at, timeZone)} ${clock(game.starts_at, timeZone)}`,
    ...[game.rink.trim(), lockerRoomName(game.locker_room)].filter(Boolean),
    note && game.opponent ? note : "",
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
        practice ? null : (
          <Crest team={crestOf(opponent, who)} size={32} decorative />
        )
      }
      badge={
        <>
          {problem ? (
            <StatusBadge status={problem} />
          ) : calledOff ? (
            <StatusBadge status={calledOff} />
          ) : scored ? (
            <span className="result">
              {game.result ?? ""} {game.goals_for}–{game.goals_against}
            </span>
          ) : null}
        </>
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
          logo: item.logo_emoji_id
            ? `/team-logos/${item.logo_emoji_id}.png`
            : null,
        }))}
        chooseTeam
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
