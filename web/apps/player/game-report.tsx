import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { assistsOf, counted, goalsOf, pointsOf } from "../../../src/copy";
import { Crest, JerseyDisc } from "../../brand";
import { GameFigures, goalieLine, skaterLine } from "../../brand/game-figures";
import { GoalTimeline } from "../../brand/goal-timeline";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";
import type { PlayerGame, PlayerMe } from "./api";
import {
  NoShowBadge,
  opponentTeam,
  playerSearch,
  plural,
  profileTeams,
} from "./shared";

type Person = {
  personId?: string | null;
  name: string;
  numeral?: string | null;
  position?: string | null;
};
function Player({ person, mine = false }: { person: Person; mine?: boolean }) {
  const { guild } = useWorkspace();
  const content = (
    <>
      <JerseyDisc number={person.numeral} variant={mine ? "me" : "default"} />
      <span className="pgame-person__text">
        <b>{person.name}</b>
        {person.position && person.position !== "S" && <i>{person.position}</i>}
      </span>
    </>
  );
  return person.personId ? (
    <Link
      className="pgame-person__who"
      to={playerPaths.person}
      params={{ personId: person.personId }}
      search={playerSearch(guild)}
    >
      {content}
    </Link>
  ) : (
    <span className="pgame-person__who">{content}</span>
  );
}

type Played = NonNullable<PlayerGame["played"]>;
type Skater = Played["skaters"][number] & { games?: number };

/** A sparse sheet can have names without IDs, including duplicate names. */
function keyed<T extends Person>(rows: readonly T[]) {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = row.personId ?? row.name;
    const repeat = (seen.get(base) ?? 0) + 1;
    seen.set(base, repeat);
    return { row, key: `${base}-${repeat}` };
  });
}

function ScoringTable({
  rows,
  meId,
  opponent = false,
}: {
  rows: Skater[];
  meId?: string | null;
  opponent?: boolean;
}) {
  return (
    <table
      className="pgame-table"
      aria-label={opponent ? "Opponent scoring leaders" : "Skater stats"}
    >
      <thead>
        <tr>
          <th scope="col">Player</th>
          {opponent && (
            <th scope="col">
              <abbr title="Games played">GP</abbr>
            </th>
          )}
          <th scope="col">
            <abbr title="Goals">G</abbr>
          </th>
          <th scope="col">
            <abbr title="Assists">A</abbr>
          </th>
          <th scope="col">
            <abbr title="Points">PTS</abbr>
          </th>
        </tr>
      </thead>
      <tbody>
        {keyed(rows).map(({ row, key }) => (
          <tr key={key}>
            <th scope="row">
              {opponent ? (
                row.name
              ) : (
                <Player person={row} mine={!!meId && row.personId === meId} />
              )}
            </th>
            {row.games != null && (
              <td data-label="GP" aria-label={counted(row.games, "game")}>
                {row.games}
              </td>
            )}
            <td data-label="G" aria-label={goalsOf(row.g)}>
              {row.g}
            </td>
            <td data-label="A" aria-label={assistsOf(row.a)}>
              {row.a}
            </td>
            <td data-label="PTS" aria-label={pointsOf(row.p)}>
              <b>{row.p}</b>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OpponentLines({ data }: { data: PlayerGame }) {
  const opponent = data.opponent;
  if (!opponent?.skaters.length) return null;
  return (
    <section className="pgame-opponent">
      <h2>
        {opponent.name} leaders{" "}
        <Crest team={opponentTeam(data.game)} size={32} decorative />
      </h2>
      <ScoringTable
        opponent
        rows={opponent.skaters.map((p) => ({
          personId: null,
          name: p.name,
          g: p.goals,
          a: p.assists,
          p: p.points,
          games: p.games,
        }))}
      />
    </section>
  );
}

function ownGame(data: PlayerGame, me: PlayerMe | undefined) {
  const meId = me?.personId;
  const line = data.game.myLine;
  const goalie = meId && data.played?.goalies.find((p) => p.personId === meId);
  const skater = meId && data.played?.skaters.find((p) => p.personId === meId);
  const fallback = me && {
    name: me.name,
    numeral:
      profileTeams(me).find((t) => t.id === data.game.teamId)?.numeral ||
      me.numeral,
  };
  if (goalie)
    return {
      person: goalie,
      stats: goalieLine(
        goalie.saves,
        goalie.savePct,
        line?.goalie ? line.goalsAgainst : undefined,
      ),
    };
  if (line?.goalie)
    return {
      person: fallback,
      stats: goalieLine(line.saves, null, line.goalsAgainst),
    };
  if (skater)
    return {
      person: skater,
      stats: skaterLine(skater.g, skater.a, skater.p, skater.pim ?? line?.pim),
    };
  if (line)
    return {
      person: fallback,
      stats: skaterLine(line.goals, line.assists, line.points, line.pim),
    };
  return null;
}

function Awards({ data, meId }: { data: PlayerGame; meId?: string | null }) {
  const result = data.game.result;
  const goalies = data.played?.goalies ?? [];
  const mvpId = result?.mvpPersonId;
  const goalieMvp = mvpId && goalies.some((g) => g.personId === mvpId);
  if (!goalies.length && !result?.mvp) return null;
  return (
    <div className="pgame-awards">
      {!goalieMvp && result?.mvp && (
        <div className="pgame-award">
          <Trophy aria-hidden />
          <Player
            person={{
              personId: mvpId,
              name: result.mvp,
              numeral: result.mvpNumeral,
            }}
            mine={!!meId && meId === mvpId}
          />
          <b>MVP</b>
        </div>
      )}
      {keyed(goalies).map(({ row, key }) => {
        const mvp = !!mvpId && row.personId === mvpId;
        return (
          <div key={key} className="pgame-award">
            {mvp && <Trophy aria-hidden />}
            <Player
              person={{
                personId: row.personId,
                name: row.name,
                numeral: row.numeral,
              }}
              mine={!!meId && row.personId === meId}
            />
            <span>
              <b>
                {plural(row.saves, "save")}
                {row.savePct && ` · ${row.savePct}`}
              </b>
              <small>Goalie{mvp && " · MVP"}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function GameReport({ data, me }: { data: PlayerGame; me?: PlayerMe }) {
  const { game, played } = data;
  const own = ownGame(data, me);
  const skaters = played?.skaters.toSorted(
    (a, b) => b.p - a.p || b.g - a.g || a.name.localeCompare(b.name),
  );
  const goals = played?.goalRows?.length || played?.goals?.length;
  const highlights =
    own || goals || game.mark || game.result?.mvp || played?.goalies.length;
  return (
    <>
      {!!highlights && (
        <div className="pgame-stack">
          {!own && !goals && <h2>Game recap</h2>}
          {own && (
            <section className="pgame-own">
              <div className="pgame-head">
                <h2>Your game</h2>
                {own.person && (
                  <Player
                    person={{
                      name: own.person.name,
                      numeral: own.person.numeral,
                    }}
                    mine
                  />
                )}
              </div>
              <GameFigures items={own.stats} />
            </section>
          )}
          {game.mark && <NoShowBadge />}
          <GoalTimeline
            team={game.teamName}
            goals={played?.goalRows}
            plain={played?.goals}
          />
          <Awards data={data} meId={me?.personId} />
        </div>
      )}
      {!!skaters?.length && (
        <section className="pgame-skaters">
          <div className="pgame-head">
            <h2>Skaters</h2>
            <span>{game.teamName}</span>
          </div>
          <ScoringTable rows={skaters} meId={me?.personId} />
        </section>
      )}
    </>
  );
}
