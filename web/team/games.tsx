import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DoorOpen, Shirt } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { lockerRoomName } from "../../src/copy";
import type { gamesView } from "../../src/team/games";
import { Crest, FactsRow, GameHero } from "../brand";
import { SegmentTime } from "../brand/data";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { TeamLogo } from "../teams";
import {
  Button,
  Empty,
  Failure,
  Field,
  Modal,
  PageHeading,
  Panel,
  SelectField,
  StatusBadge,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { calledOffKey, clock, dayLabel, monthLabel, plural } from "./format";
import { AddGameForm, type ScheduleError } from "./game-form";
import { Segmented } from "./segmented";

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
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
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
  const nextGame = shown.find((game) => game.id === nextId);
  const nextTeam = nextGame && logo.get(nextGame.team_id);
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
      ?.querySelector(".row--next")
      ?.scrollIntoView({ block: "center" });
  }, [nextId]);
  const oneTeam = Boolean(team);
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
        <Button
          variant="primary"
          disabled={data.teams.length === 0}
          onClick={() => setAdding(true)}
        >
          Add game
        </Button>
      </PageHeading>
      <div className="game-filters">
        <SelectField
          label="Team"
          value={team}
          onValueChange={setTeam}
          empty="All teams"
          options={data.teams.map((item) => ({
            value: item.id,
            label: item.name,
            content: <TeamName team={item} />,
          }))}
          renderValue={(value) => {
            const picked = logo.get(value);
            return picked ? <TeamName team={picked} /> : <span>All teams</span>;
          }}
        />
        <SelectField
          label="Season"
          value={season}
          onValueChange={setSeason}
          empty="All seasons"
          options={data.seasons.map((item) => ({
            value: item.ref,
            label: item.name,
          }))}
        />
        <Segmented label="Show">
          <Button aria-pressed={upcoming} onClick={() => setShow("upcoming")}>
            Upcoming
          </Button>
          <Button aria-pressed={!upcoming} onClick={() => setShow("past")}>
            Past
          </Button>
        </Segmented>
        <Field label="Search">
          <input
            type="search"
            placeholder="Opponent or rink"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
      </div>
      <div className="stack" ref={root}>
        {upcoming && nextGame && nextTeam && (
          <NextGame
            game={nextGame}
            team={nextTeam}
            opponent={
              nextGame.opponent_team_id
                ? logo.get(nextGame.opponent_team_id)
                : undefined
            }
            timeZone={data.timeZone}
          />
        )}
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
            <Panel
              key={month}
              title={`${month} · ${plural(games.length, "game")}`}
            >
              <ul className="game-list" aria-label={month}>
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
              </ul>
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

function GameLink({ game, children }: { game: Game; children: ReactNode }) {
  const { guild } = useWorkspace();
  return (
    <Link
      to="/games/$gameId"
      params={{ gameId: game.id }}
      search={scopedSearch({}, guild)}
      className="game-row__link"
    >
      {children}
    </Link>
  );
}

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
  team?: TeamRef;
  opponent?: TeamRef;
}) {
  const calledOff = calledOffKey(game.status);
  const problem = !calledOff && game.problem ? PROBLEMS[game.problem] : null;
  const place = [game.rink.trim(), lockerRoomName(game.locker_room)].filter(
    Boolean,
  );
  return (
    <li
      className={[
        "game-row",
        next ? "row--next" : "",
        calledOff ? "row--cancelled" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <GameLink game={game}>
        <span className="game-when">
          <span>{dayLabel(game.starts_at, timeZone)}</span>
          <strong>{clock(game.starts_at, timeZone)}</strong>
        </span>
        <span className="game-row__teams">
          {team && (
            <span className="game-row__team muted">
              <Crest team={crestOf(team, team.name)} size={22} decorative />
              {team.name}
            </span>
          )}
          <Opponent game={game} opponent={opponent} crest />
          {place.length > 0 && (
            <span className="muted game-row__place">{place.join(" · ")}</span>
          )}
        </span>
        <span className="game-row__state">
          {problem && <StatusBadge status={problem} />}
          <Outcome game={game} />
        </span>
      </GameLink>
    </li>
  );
}

function NextGame({
  game,
  team,
  opponent,
  timeZone,
}: {
  game: Game;
  team: TeamRef;
  opponent?: TeamRef;
  timeZone: string;
}) {
  const { guild } = useWorkspace();
  const [time = "", period] = clock(game.starts_at, timeZone).split("\u00a0");
  const home = game.home !== 0;
  const us = { ...crestOf(team, team.name), name: team.name };
  const themName =
    game.opponent ||
    KIND_NOTE[game.kind] ||
    game.kind.charAt(0).toUpperCase() + game.kind.slice(1);
  const them = crestOf(opponent, themName);
  const [left, right] = home ? [us, them] : [them, us];
  const facts = [
    ...(game.locker_room.trim()
      ? [{ icon: DoorOpen, text: lockerRoomName(game.locker_room) }]
      : []),
    ...(game.jersey
      ? [
          {
            icon: Shirt,
            text: `${game.jersey === "dark" ? "Dark" : "Light"} jersey`,
          },
        ]
      : []),
  ];
  return (
    <Panel title="Next game" className="next-game">
      <GameHero
        left={left}
        right={right}
        top={{ text: dayLabel(game.starts_at, timeZone) }}
        rink={game.rink.trim() || undefined}
      >
        <SegmentTime
          time={time}
          period={period === "AM" || period === "PM" ? period : undefined}
        />
      </GameHero>
      {facts.length > 0 && <FactsRow items={facts} />}
      <div className="actions">
        <Link
          className="button button--primary"
          to="/games/$gameId"
          params={{ gameId: game.id }}
          search={scopedSearch({}, guild)}
        >
          Open game
        </Link>
      </div>
    </Panel>
  );
}

function Opponent({
  game,
  opponent,
  crest = false,
}: {
  game: Pick<Game, "home" | "opponent" | "kind">;
  opponent?: TeamRef | null;
  crest?: boolean;
}) {
  const note = KIND_NOTE[game.kind];
  return (
    <span className="logo-name">
      {game.kind !== "practice" && (
        <span className="muted">{game.home === 0 ? "@" : "vs"}</span>
      )}
      {crest ? (
        <Crest
          team={crestOf(opponent ?? undefined, game.opponent || (note ?? ""))}
          size={22}
          decorative
        />
      ) : (
        opponent && <TeamLogo id={opponent.logo_emoji_id} size={20} />
      )}
      <strong>{game.opponent || (note ?? "")}</strong>
      {note && game.opponent && <span className="muted">{note}</span>}
    </span>
  );
}

function Outcome({ game }: { game: Game }) {
  const calledOff = calledOffKey(game.status);
  if (calledOff) return <StatusBadge status={calledOff} />;
  if (game.goals_for === null || game.goals_against === null) return null;
  return (
    <span className="result">
      <span>
        {game.result ?? ""} {game.goals_for}–{game.goals_against}
      </span>
      {game.result_source !== "league" && game.kind !== "scrimmage" && (
        <span className="muted">Unofficial</span>
      )}
    </span>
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
