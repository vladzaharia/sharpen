import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { counted, lockerRoomName, OPPONENT_FALLBACK } from "../../src/copy";
import { gameDateTime } from "../../src/core/game-clock";
import type { gamesView } from "../../src/team/games";
import { Crest, DayBlock, SegmentScore, useChangeMotion } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { FilterBar, ListRow, PageActions, RowList } from "../list";
import type { Search } from "../router";
import {
  type ServerClock,
  useSessionClock,
  withServerClock,
} from "../session-clock";
import { useTourPlan } from "../tour/context";
import {
  Button,
  Empty,
  Modal,
  PageHeading,
  Pagination,
  Panel,
  Pending,
  StatusBadge,
  toast,
} from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { calledOffKey, clock, dayLabel, monthLabel } from "./format";
import { AddGameForm, type ScheduleError } from "./game-form";
import {
  gamePage,
  gameSearch,
  ScheduleStyles,
  useScheduleWrite,
} from "./schedule";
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
  const { guild, manager } = useWorkspace();
  return manager ? <Calendar key={guild} guild={guild} /> : <NoSchedule />;
}

function NoSchedule() {
  return (
    <QueryFailure error={new ApiError("Only a manager can view games.", 403)} />
  );
}

function Calendar({ guild }: { guild: string }) {
  const search = useSearch({ strict: false });
  const requested = {
    calendar: 1,
    when: search.range === "past" ? "past" : "upcoming",
    team: search.team,
    season: search.season === "" ? "all" : search.season,
    page: gamePage(search.page),
    q: search.q?.trim(),
  };
  // A small server returns the whole list. Keep one cache entry and local
  // filtering until a read indicates we need an individual page per filter.
  const [initial] = useState(requested);
  const [paged, setPaged] = useState(false);
  const values = paged ? requested : initial;
  const query = useQuery<View & { serverClock: ServerClock }>({
    queryKey: [...workspaceKey(guild), "team-games", values],
    queryFn: ({ signal }) =>
      get<View>("/api/team/games", { guild, signal, values }).then(
        withServerClock,
      ),
    placeholderData: keepPreviousData,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const invalidTeam =
    values.team &&
    query.error instanceof ApiError &&
    query.error.status === 400;
  if ((query.data?.page || invalidTeam) && !paged) setPaged(true);
  if (query.data?.manager === false) return <NoSchedule />;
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
        <QueryFailure
          error={query.error}
          retry={() => void query.refetch()}
          action={
            invalidTeam ? (
              <Link
                className="button"
                to="/games"
                search={scopedSearch(search, guild)}
              >
                Clear filters
              </Link>
            ) : undefined
          }
        />
      </>
    );
  return (
    <QueryContent query={query}>
      {(data) =>
        data.guildId === guild ? (
          <Games
            data={data}
            fetching={query.isPlaceholderData}
            refresh={query.refetch}
          />
        ) : (
          <QueryFailure
            error={new Error("Server changed.")}
            retry={() => void query.refetch()}
          />
        )
      }
    </QueryContent>
  );
}

function Games({
  data,
  fetching,
  refresh,
}: {
  data: View & { serverClock: ServerClock };
  fetching: boolean;
  refresh: () => void;
}) {
  const page = data.page;
  // The Worker uses whole seconds and counts the end second as upcoming.
  const now = Math.floor(
    useSessionClock(
      page
        ? page.boundary
          ? [{ startsAt: page.boundary }]
          : []
        : data.games.map((game) => ({ startsAt: game.ends_at + 1 })),
      data.timeZone,
      data.serverClock,
    ),
  );
  const expired = page?.boundary != null && now >= page.boundary;
  useEffect(() => {
    if (expired && !fetching) refresh();
  }, [expired, fetching, refresh]);
  const { guild } = useWorkspace();
  const query = useSearch({ strict: false });
  const navigate = useNavigate();
  const teamFilter = query.team ?? "";
  const seasonFilter = query.season ?? data.season ?? "";
  const team = data.teams.some((item) => item.id === teamFilter)
    ? teamFilter
    : "";
  const chooseSeason =
    page?.chooseSeason ??
    (data.seasons.length > 1 ||
      (data.seasons.length === 1 &&
        data.games.some(
          (game) =>
            game.season_ref &&
            (game.seasonKey ?? game.season_ref) !== data.seasons[0]?.ref,
        )));
  const season =
    chooseSeason && data.seasons.some((item) => item.ref === seasonFilter)
      ? seasonFilter
      : "";
  const upcoming = query.range !== "past";
  const q = query.q ?? "";
  const [draft, setDraft] = useState({ q, text: q });
  if (draft.q !== q)
    setDraft({ q, text: draft.text.trim() === q ? draft.text : q });
  const term = draft.text.trim();
  const pending = fetching || Boolean(page && term !== q.trim());
  const hasGames = Boolean(page || data.games.length);
  const filters = gameSearch(
    {
      ...query,
      team,
      season: chooseSeason ? season : undefined,
      q: term,
      page: page ? String(page.number) : undefined,
    },
    guild,
  );
  const apply = (changes: Search) =>
    void navigate({
      to: "/games",
      search: gameSearch({ ...filters, page: undefined, ...changes }, guild),
      resetScroll: Boolean(changes.page),
    });
  // Commit one URL after typing and keep team and period changes in history.
  useEffect(() => {
    if (term === q.trim()) return;
    const timer = setTimeout(
      () =>
        void navigate({
          to: "/games",
          search: gameSearch({ ...query, page: undefined, q: term }, guild),
          replace: true,
          resetScroll: false,
        }),
      200,
    );
    return () => clearTimeout(timer);
  }, [term, q, navigate, guild, query]);
  const [adding, setAdding] = useState(false);
  const logo = useMemo(
    () => new Map(data.teams.map((item) => [item.id, item])),
    [data.teams],
  );
  const needle = term.toLowerCase();
  const dates = useMemo(() => {
    if (page)
      return { upcoming: page.upcoming, past: page.past, shown: data.games };
    const rows = data.games.filter((game) => {
      if (team && game.team_id !== team) return false;
      if (
        season &&
        game.season_ref &&
        (game.seasonKey ?? game.season_ref) !== season
      )
        return false;
      return (
        !needle ||
        game.opponent.toLowerCase().includes(needle) ||
        game.rink.toLowerCase().includes(needle)
      );
    });
    const ahead = rows.filter((game) => game.ends_at >= now);
    const past = rows.filter((game) => game.ends_at < now);
    return {
      upcoming: ahead.length,
      past: past.length,
      shown: upcoming ? ahead : past.reverse(),
    };
  }, [data.games, page, now, team, season, needle, upcoming]);
  const shown = dates.shown;
  const nextId =
    (!page || page.number === 1) &&
    shown.find((game) => game.ends_at >= now && game.status === "scheduled")
      ?.id;
  const firstMonth = useRef<HTMLHeadingElement>(null);
  const focusPage = useRef(false);
  useLayoutEffect(() => {
    if (focusPage.current && !pending && page) {
      focusPage.current = false;
      firstMonth.current?.focus({ preventScroll: true });
    }
  }, [pending, page]);
  const months = useMemo(() => {
    const groups = new Map<string, Game[]>();
    for (const game of shown) {
      const key = monthLabel(game.starts_at, data.timeZone);
      const group = groups.get(key);
      if (group) group.push(game);
      else groups.set(key, [game]);
    }
    return [...groups];
  }, [shown, data.timeZone]);
  // Name the team on a row only when several teams are in view.
  const today = gameDateTime(now, data.timeZone).toPlainDate().toString();
  const oneTeam = Boolean(team) || data.teams.length === 1;
  useTourPlan(
    "officeGames",
    pending
      ? undefined
      : {
          subject: nextId || "calendar",
          steps: !data.teams.length
            ? ["office-no-team"]
            : !hasGames
              ? ["games-add"]
              : nextId
                ? ["office-game-dates", "office-next-game", "office-game-facts"]
                : ["office-game-dates"],
        },
  );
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
                data-tour="office-no-team"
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
    <div className="office-games">
      <ScheduleStyles />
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
      {hasGames && (
        <div
          className="game-pickers"
          data-filters={Number(data.teams.length > 1) + Number(chooseSeason)}
        >
          <FilterBar
            search={{
              placeholder: "Opponent or rink",
              value: draft.text,
              onChange: (text) => setDraft({ q, text }),
            }}
            selects={[
              ...(data.teams.length > 1
                ? [
                    {
                      label: "Team",
                      value: team,
                      onChange: (team: string) => apply({ team }),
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
                          <span>All</span>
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
                      onChange: (season: string) => apply({ season }),
                      empty: "All seasons",
                      renderValue: (value: string) => (
                        <span>
                          {data.seasons.find((item) => item.ref === value)
                            ?.name ?? "All"}
                        </span>
                      ),
                      options: data.seasons.map((item) => ({
                        value: item.ref,
                        label: item.name,
                      })),
                    },
                  ]
                : []),
            ]}
          />
          <div
            className="game-days"
            data-tour="office-game-dates"
            aria-busy={pending || undefined}
          >
            <Segmented label="Game dates" hideLabel fill>
              <Range
                label="Upcoming"
                value={dates.upcoming}
                pending={pending}
                active={upcoming}
                onSelect={() => apply({ range: undefined })}
              />
              <Range
                label="Past"
                value={dates.past}
                pending={pending}
                active={!upcoming}
                onSelect={() => apply({ range: "past" })}
              />
            </Segmented>
          </div>
        </div>
      )}
      {pending ? (
        <Pending page />
      ) : months.length === 0 ? (
        <Empty
          action={
            (needle || team || season) && hasGames ? (
              <Button
                onClick={() => {
                  setDraft({ q, text: "" });
                  apply({ team: undefined, season: "", q: undefined });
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
          {months.map(([month, games], index) => (
            <section key={month}>
              <h2
                tabIndex={page && index === 0 ? -1 : undefined}
                ref={index === 0 ? firstMonth : undefined}
              >
                {month}
              </h2>
              <RowList
                label={month}
                cells={{ lead: true, badge: true, last: true }}
              >
                {games.map((game) => (
                  <GameRow
                    key={game.id}
                    game={game}
                    next={game.id === nextId}
                    filters={filters}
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
      {!pending && page && page.pages > 1 && (
        <Pagination
          label="Game pages"
          page={page.number}
          pageCount={page.pages}
          onPageChange={(number) => {
            focusPage.current = true;
            apply({ page: String(number) });
          }}
        />
      )}
      {adding && (
        <AddGame
          data={data}
          guild={guild}
          initialTeam={team || data.teams[0]?.id || ""}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}

function Range({
  label,
  value,
  pending,
  active,
  onSelect,
}: {
  label: string;
  value: number;
  pending: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const id = useId();
  const ref = useChangeMotion<HTMLSpanElement>(value, "count");
  return (
    <Button
      aria-label={label}
      aria-describedby={pending ? undefined : id}
      aria-pressed={active}
      onClick={onSelect}
    >
      {label}
      <span className="game-total" ref={ref} aria-hidden>
        {value.toLocaleString("en-US")}
      </span>
      <span id={id} className="sr-only">
        {counted(value, "game")}
      </span>
    </Button>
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
  filters,
  game,
  next,
  timeZone,
  today,
  team,
  opponent,
}: {
  filters: Search;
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
  const rink = game.rink.trim();
  const meta = [
    clock(game.starts_at, timeZone),
    !practice && note ? note : "",
    scored && !calledOff && !official ? "Unofficial" : "",
  ].filter(Boolean);
  const room = lockerRoomName(game.locker_room);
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
      meta={
        <>
          {team && (
            <span className="game-club">
              {team.name}
              <span> · </span>
            </span>
          )}
          <span className="game-place">
            {meta.join(" · ")}
            {rink && (
              <span className="game-venue">
                <span> · </span>
                {rink}
              </span>
            )}
            {room && (
              <span className="game-room">
                <span> · </span>
                {room}
              </span>
            )}
          </span>
        </>
      }
      open={
        <Link
          data-tour={next ? "office-next-game" : undefined}
          to="/games/$gameId"
          params={{ gameId: game.id }}
          search={gameSearch(filters, guild)}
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
  const write = useScheduleWrite(guild, data.csrf, "team-games");
  return (
    <Modal
      title="Add game"
      className="office-game-dialog"
      onClose={onClose}
      busy={write.isPending}
      footer={
        <>
          <Button disabled={write.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="add-game"
            variant="primary"
            disabled={write.isPending}
          >
            Add game
          </Button>
        </>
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
