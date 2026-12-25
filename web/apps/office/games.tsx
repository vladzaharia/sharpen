import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AddButton, Button, Empty, Pagination } from "../../../packages/ui/src";
import { counted } from "../../../src/copy";
import { ApiError, get, workspaceKey } from "../../client";
import { QueryContent } from "../../dashboard";
import { personalLink, useOwnProfilePath } from "../../own-profile";
import { accessRefused } from "../../query-client";
import type { Search } from "../../router";
import {
  type ServerClock,
  useSessionClock,
  withServerClock,
} from "../../session-clock";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { gamePage, gameSearch } from "../../team/schedule";
import { useTourPlan } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AddGame } from "./game-forms";
import { GamePanel } from "./game-panel";
import css from "./games.css?url";
import { GameFilters } from "./games-filters";
import type { GamesView } from "./games-list";
import { GamesTable } from "./games-table";
import { useSwap } from "./parts/office-pane";
import { lacksGoalie } from "./short";
import { EmptyPage, FailedRead, LoadingRows } from "./states";

function Frame({
  fact,
  action,
  children,
}: {
  fact?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Place
      id="office-games"
      title="Games"
      paint="snow"
      low
      sign={<Sign of="games" />}
      fact={fact}
      action={action && <div className="office-games__do">{action}</div>}
      wide
    >
      <Styles href={css} />
      <div className="office-games">{children}</div>
    </Place>
  );
}

export function GamesPage() {
  const { guild, manager } = useWorkspace();
  const { gameId } = useParams({ strict: false });
  const { swap, Held } = useSwap();
  if (!manager)
    return (
      <Frame>
        <Refused guild={guild} />
      </Frame>
    );
  return (
    <Held>
      <Calendar key={guild} guild={guild} swap={swap} />
      {gameId && <GamePanel key={`${guild}:${gameId}`} id={gameId} />}
    </Held>
  );
}

function Refused({ guild }: { guild: string }) {
  const search = useSearch({ strict: false });
  const mine = useOwnProfilePath(guild);
  const { pathname } = useLocation();
  return (
    <EmptyPage
      sign={<Sign of="games" />}
      action={
        <Link
          className="button button--primary"
          {...personalLink(guild, pathname, {
            to: mine,
            search: scopedSearch(search, guild),
          })}
        >
          My profile
        </Link>
      }
    >
      Only a manager can view games
    </EmptyPage>
  );
}

type Read = GamesView & { serverClock: ServerClock };
/** Asks about the typed words of the open pane before another takes its place. */
type Swap = ReturnType<typeof useSwap>["swap"];

function Calendar({ guild, swap }: { guild: string; swap: Swap }) {
  const { gameId } = useParams({ strict: false });
  const search = useSearch({ strict: false });
  const requested = {
    calendar: 1,
    when: search.range === "past" ? "past" : "upcoming",
    team: search.team,
    season: search.season === "" ? "all" : search.season,
    page: gamePage(search.page),
    q: search.q?.trim(),
    goalie: search.goalie === "none" ? "none" : undefined,
  };
  // A small server returns the whole list. Keep one cache entry and local
  // filtering until a read indicates we need an individual page per filter.
  const [initial] = useState(requested);
  const [paged, setPaged] = useState(false);
  const values = paged ? requested : initial;
  const query = useQuery<Read>({
    queryKey: [...workspaceKey(guild), "team-games", values],
    queryFn: ({ signal }) =>
      get<GamesView>("/api/team/games", { guild, signal, values }).then(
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
  if (query.data?.manager === false)
    return (
      <Frame>
        <Refused guild={guild} />
      </Frame>
    );
  // In its place from the first moment, dimmed until the list is there. Who is refused has none.
  const add = (
    <AddButton disabled variant={gameId ? "secondary" : "primary"}>
      Add game
    </AddButton>
  );
  if (query.isPending)
    return (
      <Frame action={add}>
        <LoadingRows what="games" />
      </Frame>
    );
  if (query.isError && query.data === undefined)
    return (
      <Frame action={!accessRefused(query.error) && add}>
        <FailedRead
          what="games"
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
      </Frame>
    );
  return (
    <QueryContent query={query}>
      {(data) =>
        data.guildId === guild ? (
          <Games
            data={data}
            fetching={query.isPlaceholderData}
            refresh={query.refetch}
            swap={swap}
          />
        ) : (
          <Frame>
            <FailedRead what="games" retry={() => void query.refetch()} />
          </Frame>
        )
      }
    </QueryContent>
  );
}

function Games({
  data,
  fetching,
  refresh,
  swap,
}: {
  data: Read;
  fetching: boolean;
  refresh: () => void;
  swap: Swap;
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
  const { gameId } = useParams({ strict: false });
  const query = useSearch({ strict: false });
  const navigate = useNavigate();
  const seasonFilter = query.season ?? data.season ?? "";
  const team = data.teams.some((item) => item.id === query.team)
    ? (query.team ?? "")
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
  // A game stays open beside the list while the list is narrowed.
  const at = gameId
    ? ({ to: "/games/$gameId", params: { gameId } } as const)
    : ({ to: "/games" } as const);
  const apply = (changes: Search) =>
    void navigate({
      ...at,
      search: gameSearch({ ...filters, page: undefined, ...changes }, guild),
      resetScroll: Boolean(changes.page),
    });
  // Commit one URL after typing and keep team and period changes in history.
  useEffect(() => {
    if (term === q.trim()) return;
    const timer = setTimeout(
      () =>
        void navigate({
          ...(gameId
            ? ({ to: "/games/$gameId", params: { gameId } } as const)
            : ({ to: "/games" } as const)),
          search: gameSearch({ ...query, page: undefined, q: term }, guild),
          replace: true,
          resetScroll: false,
        }),
      200,
    );
    return () => clearTimeout(timer);
  }, [term, q, navigate, guild, query, gameId]);
  const [adding, setAdding] = useState(false);
  // One pane stands at a time.
  if (adding && gameId) setAdding(false);
  const needle = term.toLowerCase();
  const goalie = filters.goalie;
  const dates = useMemo(() => {
    if (page)
      return {
        upcoming: page.upcoming,
        past: page.past,
        shown: data.games,
        counts: undefined,
        lacking: page.lacking,
      };
    const rows = data.games.filter(
      (game) =>
        !(
          season &&
          game.season_ref &&
          (game.seasonKey ?? game.season_ref) !== season
        ) &&
        (!needle ||
          game.opponent.toLowerCase().includes(needle) ||
          game.rink.toLowerCase().includes(needle)),
    );
    const inTime = rows.filter((game) => game.ends_at >= now === upcoming);
    const mine = (game: (typeof rows)[number]) =>
      !team || game.team_id === team;
    const lacking = upcoming ? inTime.filter(mine).filter(lacksGoalie) : [];
    const listed =
      upcoming && goalie === "none" ? inTime.filter(lacksGoalie) : inTime;
    const counts = new Map<string, number>([["", listed.length]]);
    for (const game of listed)
      counts.set(game.team_id, (counts.get(game.team_id) ?? 0) + 1);
    const shown = listed.filter(mine);
    const other = rows.filter(mine).length - inTime.filter(mine).length;
    return {
      upcoming: upcoming ? shown.length : other,
      past: upcoming ? other : shown.length,
      shown: upcoming ? shown : shown.reverse(),
      counts,
      lacking: lacking.length,
    };
  }, [data.games, page, now, team, season, needle, upcoming, goalie]);
  const shown = dates.shown;
  const nextId =
    (!page || page.number === 1) &&
    shown.find((game) => game.ends_at >= now && game.status === "scheduled")
      ?.id;
  const list = useRef<HTMLDivElement>(null);
  const focusPage = useRef(false);
  useLayoutEffect(() => {
    if (focusPage.current && !pending && page) {
      focusPage.current = false;
      list.current?.focus({ preventScroll: true });
    }
  }, [pending, page]);
  useTourPlan(
    "officeGames",
    pending || gameId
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
      <Frame>
        <EmptyPage
          sign={<Sign of="games" />}
          action={
            data.manager && (
              <Link
                className="button button--primary"
                to="/teams"
                data-tour="office-no-team"
                search={scopedSearch({}, guild)}
              >
                Teams
              </Link>
            )
          }
        >
          No teams yet
        </EmptyPage>
      </Frame>
    );
  const total = upcoming ? dates.upcoming : dates.past;
  const add = () => {
    if (adding) return;
    swap(async () => {
      if (gameId) await navigate({ to: "/games", search: filters });
      setAdding(true);
    });
  };
  const addGame = (
    <AddButton
      variant={adding || gameId ? "secondary" : "primary"}
      data-tour="games-add"
      onClick={add}
    >
      Add game
    </AddButton>
  );
  return (
    <Frame
      fact={pending || !total ? undefined : total.toLocaleString("en-US")}
      action={pending || hasGames || adding || gameId ? addGame : undefined}
    >
      <span className="sr-only" aria-live="polite">
        {!pending && counted(total, "game")}
      </span>
      {hasGames && (
        <GameFilters
          data={data}
          text={draft.text}
          onText={(text) => setDraft({ q, text })}
          upcoming={upcoming}
          team={team}
          season={season}
          chooseSeason={chooseSeason}
          counts={dates.counts}
          lacking={dates.lacking}
          goalie={goalie === "none"}
          busy={pending}
          apply={apply}
        />
      )}
      {pending ? (
        <LoadingRows what="games" />
      ) : shown.length === 0 && !hasGames ? (
        <EmptyPage
          sign={<Sign of="games" />}
          action={adding ? undefined : addGame}
        >
          No games yet
        </EmptyPage>
      ) : shown.length === 0 ? (
        <Empty
          action={
            needle || team || season || goalie ? (
              <Button
                onClick={() => {
                  setDraft({ q, text: "" });
                  apply({
                    team: undefined,
                    season: "",
                    q: undefined,
                    goalie: undefined,
                  });
                }}
              >
                Clear filters
              </Button>
            ) : undefined
          }
        >
          No games
        </Empty>
      ) : (
        <div ref={list} tabIndex={-1} className="office-games__list">
          <GamesTable
            data={data}
            games={shown}
            now={now}
            upcoming={upcoming}
            nextId={nextId || undefined}
            current={gameId}
            filters={filters}
            oneTeam={Boolean(team) || data.teams.length === 1}
            onOpen={(id) => {
              if (id === gameId) return;
              swap(() =>
                navigate({
                  to: "/games/$gameId",
                  params: { gameId: id },
                  search: filters,
                  resetScroll: false,
                }),
              );
            }}
          />
        </div>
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
      {adding && !gameId && (
        <AddGame
          data={data}
          initialTeam={team || data.teams[0]?.id || ""}
          onClose={() => setAdding(false)}
        />
      )}
    </Frame>
  );
}
