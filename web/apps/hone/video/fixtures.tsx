import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  CheckboxGroup,
  Empty,
  InFlight,
  RadioGroup,
  Segmented,
  SelectField,
} from "../../../../packages/ui/src";
import { UPLOAD_GOALIE_CLIP } from "../../../../src/copy";
import type {
  ScoutGame,
  ScoutSchedule,
} from "../../../../src/team/coaching/scout";
import { get } from "../../../client";
import { plural, stamp } from "../../../team/format";
import { Failure } from "../../../ui";
import { gameLink } from "../../gameday/game-links";
import { type Desk, failure, path, videoKey } from "./api";
import { Editor } from "./editor";
import { available, cameraGame, gameTitle, selectedGame } from "./model";
import { type Depth, SavedReports, ScoutDepth } from "./scout-depth";
import { FixtureVenue } from "./venue";

const polls = 8;
const count = 10;
function Recent({
  desk,
  opponent,
  depth,
  active,
}: {
  desk: Desk;
  opponent: string;
  depth: Exclude<Depth, "quick">;
  active: boolean;
}) {
  const {
    guild,
    data: { team },
    busy,
    options,
  } = desk;
  const [picked, pick] = useState<string[]>([]);
  const [selected, review] = useState<ScoutGame[]>([]);
  const action = useRef<HTMLButtonElement>(null);
  const previous = useRef(selected);
  useLayoutEffect(() => {
    if (previous.current === selected) return;
    previous.current = selected;
    action.current?.focus({ preventScroll: true });
    action.current?.scrollIntoView({ block: "center" });
  }, [selected]);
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
    enabled: active && !selected.length,
  });
  const again = () => {
    attempts.current = 0;
    void query.refetch();
  };
  if (selected.length)
    return (
      <>
        <Button
          ref={action}
          variant="quiet"
          disabled={busy}
          onClick={() => review([])}
        >
          Change games
        </Button>
        <Editor
          desk={desk}
          targets={selected.map((recent) => ({ recent, depth }))}
        />
      </>
    );
  if (query.error)
    return (
      <Failure
        error={failure(query.error, "Couldn’t find recent games.")}
        retry={again}
      />
    );
  if (!query.data || query.data.pending) {
    return query.data && query.data.attempt >= polls && !query.isFetching ? (
      <Empty action={<Button onClick={again}>Check again</Button>}>
        Recent games are still unavailable.
      </Empty>
    ) : (
      <InFlight>Finding games</InFlight>
    );
  }
  const games = query.data.games;
  if (!games.length) return <Empty>No recent games.</Empty>;
  const chosen = games.filter((g) => picked.includes(g.key));
  const total = chosen.reduce((sum, game) => sum + game.minutes, 0);
  const choices = games.map((g) => {
    const match = `${g.homeName} vs ${g.awayName}`;
    const when = `${stamp(g.startsAt, Date.now() / 1000)} PT`;
    const where = [g.rink, g.surface].filter(Boolean).join(" · ");
    return {
      value: g.key,
      label: [match, when, where, `${g.minutes} min`]
        .filter(Boolean)
        .join(", "),
      content: (
        <span className="hv-game">
          <strong>{match}</strong>
          <span>
            {when} · {g.minutes} min
          </span>
          {where && <span>{where}</span>}
        </span>
      ),
    };
  });
  const all = chosen.length === games.length;
  return (
    <section className="hv-stack">
      <div className="hv-line">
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
          className="hv-games"
          label="Games"
          hideLabel
          disabled={busy}
          options={choices}
          value={picked}
          onValueChange={pick}
        />
      ) : (
        <RadioGroup
          className="hv-games"
          label="Games"
          hideLabel
          disabled={busy}
          options={choices}
          value={picked[0] ?? ""}
          onValueChange={(key) => pick([key])}
        />
      )}
      <div className="hv-line">
        <span className="hv-meta" role="status">
          {chosen.length
            ? `${plural(chosen.length, "game")} · ${total} min`
            : "No games selected"}
        </span>
        <Button
          ref={action}
          variant="primary"
          disabled={busy || !chosen.length}
          onClick={() => review(chosen)}
        >
          Review {chosen.length ? plural(chosen.length, "game") : "games"}
        </Button>
      </div>
    </section>
  );
}

function Scout({ desk }: { desk: Desk }) {
  const { options, busy } = desk;
  const [depth, setDepth] = useState<Exclude<Depth, "quick">>("medium");
  const [quick, saved] = useState(!available(options));
  const chooseDepth = (level: Depth) => {
    if (level !== "quick") setDepth(level);
    saved(level === "quick");
  };
  const [opponent, choose] = useState("");
  const [manual, enter] = useState(false);
  return (
    <>
      <ScoutDepth
        desk={desk}
        value={quick ? "quick" : depth}
        change={chooseDepth}
      />
      {!available(options) && (
        <p className="hv-meta">New video analysis is unavailable.</p>
      )}
      {quick && <SavedReports desk={desk} choose={chooseDepth} />}
      {available(options) && (
        <div hidden={quick}>
          <div className="hv-stack">
            {!!options.teams.length && (
              <div className="hv-opponent">
                {!manual && (
                  <SelectField
                    label="Opponent"
                    value={opponent}
                    empty="Choose an opponent"
                    disabled={busy}
                    onValueChange={choose}
                    options={options.teams.map((t) => ({
                      value: t.id,
                      label: t.name,
                    }))}
                  />
                )}
                <Button
                  disabled={busy}
                  variant="quiet"
                  onClick={() => enter(!manual)}
                >
                  {manual ? "Use recent games" : "Enter a game"}
                </Button>
              </div>
            )}
            {manual || !options.teams.length ? (
              <Editor desk={desk} targets={[{ depth }]} />
            ) : (
              opponent && (
                <Recent
                  key={opponent}
                  depth={depth}
                  active={!quick}
                  opponent={opponent}
                  desk={desk}
                />
              )
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function Fixtures({
  desk,
  scouting: initialScout,
  gameId,
  select,
  camera,
}: {
  desk: Desk;
  scouting?: boolean;
  gameId?: string;
  select: (id: string) => void;
  camera: (id: string) => void;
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
    gameId === undefined && (initialScout || !options.games.length) ? {} : null,
  );
  const scouting = scoutFor !== null && scoutFor.gameId === gameId;
  const game = selectedGame(options.games, gameId ?? first);
  return (
    <section className="hv-stack">
      {canScout && (
        <Segmented
          label="Analysis"
          hideLabel
          value={scouting ? "scout" : "own"}
          disabled={busy}
          options={[
            { label: "Team film", value: "own" },
            { label: "Scouting", value: "scout" },
          ]}
          onValueChange={(v) => scout(v === "scout" ? { gameId } : null)}
        />
      )}
      {canScout && scouting ? (
        <Scout desk={desk} />
      ) : (
        <>
          {!ready && <Empty>Video analysis is unavailable.</Empty>}
          {options.games.length ? (
            <SelectField
              label="Game"
              value={game?.id ?? ""}
              required
              empty="Game unavailable"
              disabled={busy}
              onValueChange={select}
              options={options.games.map((g) => ({
                value: g.id,
                label: `${gameTitle(g)} · ${stamp(g.startsAt, Date.now() / 1000)} PT`,
              }))}
            />
          ) : (
            <Empty>
              {gameId === undefined
                ? "No games to review."
                : "Game unavailable."}
            </Empty>
          )}
          {game && (
            <>
              <div className="hv-line">
                <FixtureVenue game={game} />
                {options.upload && cameraGame(game) && (
                  <Button disabled={busy} onClick={() => camera(game.id)}>
                    {UPLOAD_GOALIE_CLIP}
                  </Button>
                )}
                <Link
                  className="button button--quiet"
                  {...gameLink(
                    search,
                    guild,
                    { id: game.id, teamId: data.team },
                    "game",
                  )}
                >
                  Import reports
                </Link>
              </div>
              {ready && (
                <Editor
                  key={JSON.stringify([
                    game,
                    options.colors,
                    data.practice.roster,
                  ])}
                  desk={desk}
                  targets={[{ game }]}
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
