import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarPlus,
  ChevronDown,
  ClipboardList,
  Eye,
  Film,
  Users,
} from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  AddAction,
  type BlockProps,
  Button,
  CheckboxGroup,
  Crest,
  DayBlock,
  Empty,
  InFlight,
  ListRow,
  RadioGroup,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { UPLOAD_GOALIE_CLIP } from "../../../../src/copy";
import {
  blockWeekday,
  clock,
  dayLabel,
  gameDateTime,
} from "../../../../src/core/game-clock";
import type {
  ScoutGame,
  ScoutSchedule,
} from "../../../../src/team/coaching/scout";
import { outcome } from "../../../../src/team/coaching/video-status";
import { clubCrest } from "../../../brand/crest";
import { get } from "../../../client";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import { Failure, when } from "../../../ui";
import { scopedSearch } from "../../../workspace";
import { GoalieMask } from "../../calendar/signs";
import { calendarLink } from "../../gameday/calendar-search";
import { gameLink } from "../../gameday/game-links";
import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import { type Desk, failure, path, videoKey } from "./api";
import { Editor } from "./editor";
import { DeskStack, Field, Say } from "./frame";
import {
  available,
  cameraGame,
  type Game,
  gameTitle,
  selectedGame,
} from "./model";
import { type Depth, SavedReports, ScoutDepth } from "./scout-depth";
import { Reel, Table } from "./table";
import { FixtureVenue } from "./venue";

const polls = 8;
const count = 10;

/** The name of what is open, with the sign that it can be changed. */
const change = (name: string) => (
  <>
    {name}
    <ChevronDown aria-hidden />
  </>
);

/** The opponent's recent games. Read by the desk that stays, so that hiding the
 * list for Quick or for the film does not ask for them again. */
function useRecent(desk: Desk, opponent: string, active: boolean) {
  const {
    guild,
    data: { team },
  } = desk;
  const attempts = useRef(0);
  const query = useQuery({
    queryKey: [...videoKey(guild, team), "opponent", opponent, count],
    queryFn: async ({ signal }) => {
      const result = await get<ScoutSchedule>(path, {
        guild,
        values: { team, opponent, count },
        signal,
      });
      signal.throwIfAborted();
      return { ...result, attempt: ++attempts.current };
    },
    refetchInterval: ({ state }) =>
      state.data?.pending && !state.error && state.data.attempt < polls
        ? 3000
        : false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    gcTime: 0,
    staleTime: 60_000,
    enabled: active,
  });
  const again = () => {
    attempts.current = 0;
    void query.refetch();
  };
  return { query, again };
}

/** Their games, or what stands in their place until they are known. */
function Recent({
  desk,
  team,
  recent: { query, again },
  games,
  picked,
  pick,
}: {
  desk: Desk;
  /** The opponent, whose own crest would say the same on every line. */
  team?: string;
  recent: ReturnType<typeof useRecent>;
  games?: ScoutGame[];
  picked: string[];
  pick: (keys: string[]) => void;
}) {
  const { busy, options } = desk;
  if (query.error)
    return (
      <Failure
        error={failure(query.error, "Couldn’t load games")}
        retry={again}
      />
    );
  if (!games)
    return query.data && query.data.attempt >= polls && !query.isFetching ? (
      <Empty action={<Button onClick={again}>Check again</Button>}>
        Recent games are still unavailable
      </Empty>
    ) : (
      <div className="hone-scout__wait">
        <InFlight>Finding games</InFlight>
        {[0, 1, 2].map((i) => (
          <span key={i} className="hv-ghost" aria-hidden />
        ))}
      </div>
    );
  if (!games.length) return <Empty>No recent games</Empty>;
  const choices = games.map((g) => {
    const match = `${g.homeName} vs ${g.awayName}`;
    const facts = [
      when(g.startsAt),
      [g.rink, g.surface].filter(Boolean).join(",\u00a0"),
      `${g.minutes} min`,
    ]
      .filter(Boolean)
      .join(", ");
    return {
      value: g.key,
      label: `${match}, ${facts}`,
      content: (
        <span className="hone-scout__game">
          <Crest
            team={clubCrest({
              name: g.homeName === team ? g.awayName : g.homeName,
            })}
            size={34}
            decorative
          />
          <span>
            <b>{match}</b>
            <small>{facts}</small>
          </span>
        </span>
      ),
    };
  });
  const all = games.every((g) => picked.includes(g.key));
  return (
    <section>
      <div className="hone-scout__head">
        <h2>Recent games</h2>
        {options.livebarn && games.length > 1 && (
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => pick(all ? [] : games.map((g) => g.key))}
          >
            {all ? "Clear games" : "Select all"}
          </Button>
        )}
      </div>
      {options.livebarn ? (
        <CheckboxGroup
          className="hv-games hone-scout__games"
          label="Games"
          hideLabel
          disabled={busy}
          options={choices}
          value={picked}
          onValueChange={pick}
        />
      ) : (
        <RadioGroup
          className="hv-games hone-scout__games"
          label="Games"
          hideLabel
          disabled={busy}
          options={choices}
          value={picked[0] ?? ""}
          onValueChange={(key) => pick([key])}
        />
      )}
    </section>
  );
}

function Scout({
  desk,
  change: other,
  land,
}: {
  desk: Desk;
  change: () => void;
  land?: () => void;
}) {
  const { options, busy } = desk;
  const ready = available(options);
  const [depth, setDepth] = useState<Exclude<Depth, "quick">>("medium");
  const [quick, saved] = useState(!ready);
  const chooseDepth = (level: Depth) => {
    if (level !== "quick") setDepth(level);
    saved(level === "quick");
  };
  const [opponent, choose] = useState("");
  const [manual, enter] = useState(false);
  const [picked, pick] = useState<string[]>([]);
  const [selected, review] = useState<ScoutGame[]>([]);
  const action = useRef<HTMLButtonElement>(null);
  const previous = useRef(selected);
  useLayoutEffect(() => {
    if (previous.current === selected) return;
    previous.current = selected;
    // Back at the list, the keyboard is on the button that leaves it.
    if (!selected.length && action.current) action.current.focus();
    else land?.();
  }, [selected, land]);
  const team = options.teams.find((t) => t.id === opponent)?.name;
  const typed = manual || !options.teams.length;
  const recent = useRecent(
    desk,
    opponent,
    ready && !quick && !typed && !!opponent && !selected.length,
  );
  const games =
    recent.query.error || recent.query.data?.pending
      ? undefined
      : recent.query.data?.games;
  const chosen = selected.length
    ? selected
    : (games?.filter((g) => picked.includes(g.key)) ?? []);
  const minutes = chosen.reduce((sum, game) => sum + game.minutes, 0);
  const block: BlockProps = {
    id: "scout",
    paint: "black",
    shut: { sign: <Eye />, name: "Scouting", fact: team },
    opened: { sign: <PlusMark />, name: change("Scouting"), fact: team },
    children: (
      <>
        <Reel
          games={(quick || typed ? [] : chosen).map((g) => ({
            key: g.key,
            name: dayLabel(g.startsAt, Date.now() / 1000),
            seconds: g.minutes * 60,
          }))}
        />
        <Field>
          <div className="hv-form hone-scout">
            <ScoutDepth
              desk={desk}
              value={quick ? "quick" : depth}
              change={chooseDepth}
            />
            {!ready && (
              <p className="hv-meta">New video analysis is unavailable.</p>
            )}
            {ready && !quick && (
              <>
                {!typed && (
                  <SelectField
                    label="Opponent"
                    hideLabel
                    className="hone-scout__team"
                    value={opponent}
                    empty="Choose an opponent"
                    disabled={busy}
                    onValueChange={(id) => {
                      choose(id);
                      pick([]);
                      review([]);
                    }}
                    options={options.teams.map((t) => ({
                      value: t.id,
                      label: t.name,
                    }))}
                  />
                )}
                {!typed && opponent && !selected.length && (
                  <Recent
                    key={opponent}
                    desk={desk}
                    team={team}
                    recent={recent}
                    games={games}
                    picked={picked}
                    pick={pick}
                  />
                )}
                {!!options.teams.length && (
                  <Button
                    className="hone-scout__other"
                    disabled={busy}
                    onClick={() => enter(!manual)}
                  >
                    {manual ? "Use recent games" : "Enter a game"}
                  </Button>
                )}
              </>
            )}
          </div>
          {quick && <SavedReports desk={desk} choose={chooseDepth} />}
          {ready && !quick && !typed && (
            <div className="hv-go">
              {(!!games?.length || !!selected.length) && (
                <p className="hone-scout__count" role="status">
                  {chosen.length
                    ? `${plural(chosen.length, "game")}, ${minutes} min`
                    : "No games selected"}
                </p>
              )}
              {selected.length ? (
                <Button size="big" disabled={busy} onClick={() => review([])}>
                  Change games
                </Button>
              ) : (
                <Button
                  ref={action}
                  variant="primary"
                  size="big"
                  disabled={busy || !chosen.length}
                  onClick={() => review(chosen)}
                >
                  Review{" "}
                  {chosen.length ? plural(chosen.length, "game") : "games"}
                </Button>
              )}
            </div>
          )}
        </Field>
      </>
    ),
  };
  if (!ready || (!typed && !selected.length))
    return <DeskStack alone blocks={[block]} open="scout" onOpen={other} />;
  const name = typed ? "Film" : (team ?? "Film");
  return (
    <Editor
      key={typed ? "manual" : selected.map((g) => g.key).join()}
      desk={desk}
      targets={
        typed ? [{ depth }] : selected.map((recent) => ({ recent, depth }))
      }
      name={name}
      title={name}
      fact={
        typed
          ? undefined
          : selected.length === 1 && selected[0]
            ? dayLabel(selected[0].startsAt, Date.now() / 1000)
            : plural(selected.length, "game")
      }
      onTitle={other}
      lead={block}
      only={quick}
    />
  );
}

/** Which game, or a team to scout. */
function GamesTask({
  desk,
  game,
  scouting,
  canScout,
  select,
  mode,
  onClose,
}: {
  desk: Desk;
  game?: Game;
  scouting: boolean;
  canScout: boolean;
  select: (id: string) => void;
  mode: (scout: boolean) => void;
  onClose: () => void;
}) {
  const { options, busy } = desk;
  const now = Date.now() / 1000;
  return (
    <Task
      title="Game film"
      paint={plusPaint}
      sign={<PlusMark />}
      onClose={onClose}
      className="hone-desk hv-pick-game"
    >
      {canScout && (
        <Slab
          label="Analysis"
          views
          value={scouting ? "scout" : "own"}
          disabled={busy}
          options={[
            { label: "Team film", value: "own" },
            { label: "Scouting", value: "scout" },
          ]}
          onChange={(value) => {
            mode(value === "scout");
            if (value === "scout") onClose();
          }}
        />
      )}
      {/* The chosen game's rink, with the way to its guide. */}
      {!scouting && game?.rink && <FixtureVenue game={game} />}
      {options.games.length ? (
        <RowList label="Games" cells={{ lead: true, fact: true }}>
          {options.games.map((g) => {
            const job = options.jobs.find(
              (j) => j.gameId === g.id && !j.goalieCamera,
            );
            return (
              <ListRow
                key={g.id}
                lead={
                  <DayBlock
                    weekday={blockWeekday(g.startsAt, now)}
                    date={gameDateTime(g.startsAt).day}
                  />
                }
                name={gameTitle(g)}
                meta={[
                  clock(g.startsAt),
                  g.rink,
                  `${Math.ceil((g.endsAt - g.startsAt) / 60)} min`,
                ]
                  .filter(Boolean)
                  .join(", ")}
                fact={job && outcome(job.state, job)}
                open={
                  <button
                    type="button"
                    disabled={busy}
                    aria-current={
                      !scouting && g.id === game?.id ? "true" : undefined
                    }
                    onClick={() => {
                      select(g.id);
                      mode(false);
                      onClose();
                    }}
                  />
                }
              />
            );
          })}
        </RowList>
      ) : (
        <Empty>No games to review</Empty>
      )}
    </Task>
  );
}

/** A desk with nothing to set up, in the drawn place. */
function Bare({
  word,
  note,
  name,
  title,
  fact,
  when,
  main,
  onTitle,
}: {
  word: string;
  note?: string;
  name: string;
  title: ReactNode;
  fact?: string;
  when?: Game;
  main: ReactNode;
  onTitle: () => void;
}) {
  return (
    <DeskStack
      alone
      open="film"
      onOpen={onTitle}
      blocks={[
        {
          id: "film",
          paint: "black",
          shut: { sign: <Film />, name, fact },
          opened: { sign: <PlusMark />, name: title, fact },
          children: (
            <>
              <Table
                startsAt={when?.startsAt}
                seconds={when && when.endsAt - when.startsAt}
              />
              <Field>
                <Say lines={[word]} />
                <div className="hv-go">
                  {note && <p className="hv-note">{note}</p>}
                  {main}
                </div>
              </Field>
            </>
          ),
        },
      ]}
    />
  );
}

export function Fixtures({
  desk,
  scouting: initialScout,
  gameId,
  select,
  camera,
  land,
}: {
  desk: Desk;
  scouting?: boolean;
  gameId?: string;
  select: (id: string) => void;
  camera: (id: string) => void;
  /** Puts the keyboard back at the top of the desk. */
  land?: () => void;
}) {
  const { options, data, guild, busy } = desk;
  const search = useSearch({ strict: false });
  const ready = available(options);
  // A direct Scouting visit still explains the levels when the team has
  // neither a saved report nor an available video source.
  const canScout =
    ready ||
    !!data.evidence?.scouts.length ||
    (initialScout && gameId === undefined);
  const [first] = useState(options.games[0]?.id);
  // Back can change the requested game while this panel is still mounted.
  const [scoutFor, scout] = useState<{ gameId?: string } | null>(
    gameId === undefined && initialScout ? {} : null,
  );
  const scouting = scoutFor !== null && scoutFor.gameId === gameId;
  const game = selectedGame(options.games, gameId ?? first);
  const [choosing, chooseGame] = useState(false);
  const other = () => chooseGame(true);
  const acts = game && (
    <>
      <AddAction disabled={busy} aria-haspopup="dialog" onClick={other}>
        Add game
      </AddAction>
      {options.upload && cameraGame(game) && (
        <Action
          sign={<GoalieMask />}
          aria-label={UPLOAD_GOALIE_CLIP}
          disabled={busy}
          onClick={() => camera(game.id)}
        >
          Goalie clip
        </Action>
      )}
      <Link
        className="ui-actions-row__item"
        aria-label="Import reports"
        {...gameLink(search, guild, { id: game.id, teamId: data.team }, "game")}
      >
        <ClipboardList aria-hidden />
        <span>Reports</span>
      </Link>
    </>
  );
  const choose = (word: string) => (
    <Button variant="primary" size="big" disabled={busy} onClick={other}>
      <Users aria-hidden />
      {word}
    </Button>
  );
  return (
    <>
      {canScout && scouting ? (
        <Scout desk={desk} change={other} land={land} />
      ) : !game ? (
        <Bare
          word={
            // A game that was asked for and is gone is said, also in an empty calendar.
            gameId !== undefined || options.games.length
              ? "Game unavailable"
              : "No games yet"
          }
          name="Game film"
          title="Game film"
          onTitle={other}
          note={ready ? undefined : "Video analysis is unavailable."}
          main={
            options.games.length ? (
              choose("Choose a game")
            ) : (
              <>
                <Link
                  className="button button--primary button--big"
                  {...calendarLink(search, guild, data.team)}
                >
                  <CalendarPlus aria-hidden />
                  Add a game
                </Link>
                <Actions>
                  {canScout && (
                    <Action sign={<Eye />} onClick={() => scout({ gameId })}>
                      Scout a team
                    </Action>
                  )}
                  <Link
                    className="ui-actions-row__item"
                    to="/apps/gameday/team/$view"
                    params={{ view: "hone" }}
                    search={scopedSearch(search, guild, {
                      team: data.team,
                      section: "plan",
                    })}
                  >
                    <ClipboardList aria-hidden />
                    <span>Practice plan</span>
                  </Link>
                </Actions>
              </>
            )
          }
        />
      ) : !ready ? (
        <Bare
          word="No video source"
          note="Video analysis is unavailable."
          name={gameTitle(game)}
          title={change(gameTitle(game))}
          fact={dayLabel(game.startsAt, Date.now() / 1000)}
          when={game}
          onTitle={other}
          main={<Actions>{acts}</Actions>}
        />
      ) : (
        <Editor
          key={JSON.stringify([game, options.colors, data.practice.roster])}
          desk={desk}
          targets={[{ game }]}
          name={gameTitle(game)}
          title={change(gameTitle(game))}
          fact={dayLabel(game.startsAt, Date.now() / 1000)}
          onTitle={other}
          acts={acts}
        />
      )}
      {choosing && (
        <GamesTask
          desk={desk}
          game={game}
          scouting={!!canScout && scouting}
          canScout={!!canScout}
          select={select}
          mode={(on) => scout(on ? { gameId } : null)}
          onClose={() => chooseGame(false)}
        />
      )}
    </>
  );
}
