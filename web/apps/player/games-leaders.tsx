import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  LEADERS_EMPTY,
  LEADERS_GOALIES,
  LEADERS_SKATERS,
} from "../../../src/copy";
import { JerseyDisc } from "../../brand";
import { playerPaths } from "../../routes";
import { Button, Empty, Panel } from "../../ui";
import { useWorkspace } from "../../workspace";
import type { PlayerGames } from "./api";
import { playerSearch, plural } from "./shared";

const SHOWN = 5;

function Who({
  personId,
  name,
  numeral,
  mine,
}: {
  personId: string;
  name: string;
  numeral?: string;
  mine: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="player-who"
      to={playerPaths.person}
      params={{ personId }}
      search={playerSearch(guild)}
    >
      <JerseyDisc
        number={numeral}
        size={32}
        variant={mine ? "me" : "default"}
      />
      <span className="player-who__name">{name}</span>
    </Link>
  );
}

export function Leaders({ data }: { data: PlayerGames }) {
  const [all, setAll] = useState(false);
  const leaders = data.leaders;
  if (!leaders || (!leaders.points.length && !leaders.goalies.length))
    return <Empty>{LEADERS_EMPTY}.</Empty>;
  const skaters = leaders.points;
  const shown = all ? skaters : skaters.slice(0, SHOWN);
  const top = [...skaters].sort((a, b) => b.goals - a.goals)[0];
  const goalLeader =
    top && top.goals > 1
      ? `${top.name.split(" ")[0]} leads with ${plural(top.goals, "goal")}.`
      : null;
  const goalies = leaders.goalies;
  const shutouts = goalies.some((line) => line.shutouts !== undefined);
  const best = [...goalies].sort(
    (a, b) => (b.shutouts ?? 0) - (a.shutouts ?? 0),
  )[0];
  const shutoutLeader = best?.shutouts
    ? `${best.name.split(" ")[0]} has ${plural(best.shutouts, "shutout")}.`
    : null;
  return (
    <div className="player-leaders">
      {skaters.length ? (
        <Panel>
          <table className="player-table">
            <thead>
              <tr>
                <th scope="col" className="player-table__title">
                  <h2>{LEADERS_SKATERS}</h2>
                </th>
                <th scope="col" title="Games played">
                  GP
                </th>
                <th scope="col" title="Goals">
                  G
                </th>
                <th scope="col" title="Assists">
                  A
                </th>
                <th scope="col" title="Points">
                  P
                </th>
              </tr>
              {goalLeader ? (
                <tr className="player-table__summary">
                  <td colSpan={5}>
                    <p className="player-note">
                      <b>{goalLeader}</b>
                    </p>
                  </td>
                </tr>
              ) : null}
            </thead>
            <tbody>
              {shown.map((line) => (
                <tr
                  key={line.personId}
                  className={line.mine ? "player-table__me" : undefined}
                >
                  <th scope="row">
                    <Who
                      personId={line.personId}
                      name={line.name}
                      numeral={line.numeral}
                      mine={line.mine === true}
                    />
                  </th>
                  <td>{line.games}</td>
                  <td>{line.goals}</td>
                  <td>{line.assists}</td>
                  <td>
                    <b>{line.points}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {skaters.length > SHOWN ? (
            <Button
              variant="quiet"
              className="player-more"
              aria-expanded={all}
              onClick={() => setAll((was) => !was)}
            >
              {all ? "Top 5" : `All ${skaters.length} skaters`}
            </Button>
          ) : null}
        </Panel>
      ) : null}
      {goalies.length ? (
        <Panel>
          <table className="player-table player-table--goalies">
            <thead>
              <tr>
                <th scope="col" className="player-table__title">
                  <h2>{LEADERS_GOALIES}</h2>
                </th>
                <th scope="col" title="Games played">
                  GP
                </th>
                <th scope="col" title="Save percentage">
                  Sv%
                </th>
                {shutouts ? (
                  <th scope="col" title="Shutouts">
                    SO
                  </th>
                ) : null}
              </tr>
              {shutoutLeader ? (
                <tr className="player-table__summary">
                  <td colSpan={shutouts ? 4 : 3}>
                    <p className="player-note">
                      <b>{shutoutLeader}</b>
                    </p>
                  </td>
                </tr>
              ) : null}
            </thead>
            <tbody>
              {goalies.map((line) => (
                <tr
                  key={line.personId}
                  className={line.mine ? "player-table__me" : undefined}
                >
                  <th scope="row">
                    <Who
                      personId={line.personId}
                      name={line.name}
                      numeral={line.numeral}
                      mine={line.mine === true}
                    />
                  </th>
                  <td>{line.games}</td>
                  <td>{line.savePct ?? "–"}</td>
                  {shutouts ? (
                    <td>
                      <b>{line.shutouts ?? 0}</b>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}
    </div>
  );
}
