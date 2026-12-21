import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";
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
import { FixtureVenue } from "./venue";

const polls = 8;
function Recent({
  desk,
  opponent,
  count,
}: {
  desk: Desk;
  opponent: string;
  count: number;
}) {
  const {
    guild,
    data: { team },
    busy,
    options,
  } = desk;
  const [picked, pick] = useState<string[]>([]);
  const [selected, review] = useState<ScoutGame[]>([]);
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
    enabled: !selected.length,
  });
  const again = () => {
    attempts.current = 0;
    void query.refetch();
  };
  if (selected.length)
    return (
      <>
        <Button variant="quiet" disabled={busy} onClick={() => review([])}>
          Change games
        </Button>
        <Editor desk={desk} targets={selected.map((recent) => ({ recent }))} />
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
  const choices = games.map((g) => ({
    value: g.key,
    label: `${g.homeName} vs ${g.awayName} · ${stamp(g.startsAt)} PT`,
  }));
  return (
    <>
      {options.livebarn && games.length > 1 && (
        <Button
          variant="quiet"
          onClick={() =>
            pick(chosen.length === games.length ? [] : games.map((g) => g.key))
          }
        >
          {chosen.length === games.length ? "Clear games" : "Select all"}
        </Button>
      )}
      {options.livebarn ? (
        <CheckboxGroup
          label="Games"
          hideLabel
          options={choices}
          value={picked}
          onValueChange={pick}
        />
      ) : (
        <RadioGroup
          label="Games"
          hideLabel
          options={choices}
          value={picked[0] ?? ""}
          onValueChange={(key) => pick([key])}
        />
      )}
      <Button disabled={!chosen.length} onClick={() => review(chosen)}>
        Review {chosen.length ? plural(chosen.length, "game") : "games"}
      </Button>
    </>
  );
}

function Scout({ desk }: { desk: Desk }) {
  const [opponent, choose] = useState("");
  const [count, setCount] = useState(3);
  const { options, busy } = desk;
  return (
    <>
      {!!options.teams.length && (
        <div className="hv-pair">
          <SelectField
            label="Opponent"
            value={opponent}
            empty="Enter teams"
            disabled={busy}
            onValueChange={choose}
            options={options.teams.map((t) => ({ value: t.id, label: t.name }))}
          />
          {opponent && (
            <SelectField
              label="Recent games"
              value={String(count)}
              disabled={busy}
              onValueChange={(s) => setCount(Number(s))}
              options={Array.from({ length: 10 }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              }))}
            />
          )}
        </div>
      )}
      {opponent ? (
        <Recent
          key={JSON.stringify([opponent, count])}
          opponent={opponent}
          count={count}
          desk={desk}
        />
      ) : (
        <Editor desk={desk} targets={[{}]} />
      )}
    </>
  );
}

export function Fixtures({
  desk,
  gameId,
  select,
  camera,
}: {
  desk: Desk;
  gameId?: string;
  select: (id: string) => void;
  camera: (id: string) => void;
}) {
  const { options, data, guild, busy } = desk;
  const search = useSearch({ strict: false });
  const ready = available(options);
  const [first] = useState(options.games[0]?.id);
  // Back can change the requested game while this panel is still mounted.
  const [scoutFor, scout] = useState<{ gameId?: string } | null>(
    gameId === undefined && !options.games.length ? {} : null,
  );
  const scouting = scoutFor !== null && scoutFor.gameId === gameId;
  const game = selectedGame(options.games, gameId ?? first);
  return (
    <section className="hv-stack">
      {ready && (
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
      {ready && scouting ? (
        <Scout desk={desk} />
      ) : (
        <>
          {options.upload && game && cameraGame(game) && (
            <Button disabled={busy} onClick={() => camera(game.id)}>
              {UPLOAD_GOALIE_CLIP}
            </Button>
          )}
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
                label: `${gameTitle(g)} · ${stamp(g.startsAt)} PT`,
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
