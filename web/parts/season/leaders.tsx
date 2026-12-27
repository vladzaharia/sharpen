import { type CSSProperties, type ReactNode, useState } from "react";
import {
  Button,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { Sweater } from "../../../packages/ui/src/sweater";
import { LEADERS_GOALIES, LEADERS_SKATERS } from "../../../src/copy";
import type { PlayerGames } from "../../apps/player/api";
import styles from "../../apps/player/leaders.css?url";
import { PlayerLoading, plural } from "../../apps/player/shared";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { type LeaderStat, leaderRows, tieWords } from "./leaders-rows";
import { useSeasonLinks } from "./links";

type Lines = NonNullable<PlayerGames["leaders"]>;
type Goalie = Lines["goalies"][number];

const STATS: { value: LeaderStat; label: string; one: string; head: string }[] =
  [
    { value: "goals", label: "Goals", one: "goal", head: "G" },
    { value: "assists", label: "Assists", one: "assist", head: "A" },
    { value: "points", label: "Points", one: "point", head: "P" },
  ];

const LETTERS = { C: "Captain", A: "Alternate" } as const;

function Goalies({ goalies }: { goalies: Goalie[] }) {
  const { Person } = useSeasonLinks();
  return (
    <Group name={LEADERS_GOALIES}>
      <RowList
        label={LEADERS_GOALIES}
        cells={{ lead: true, fact: true, last: false }}
      >
        {goalies.map((line) => (
          <ListRow
            key={line.personId}
            lead={
              <Plate
                number={line.numeral}
                me={line.mine}
                size={36}
                label={line.numeral && `Jersey ${line.numeral}`}
              />
            }
            name={line.mine ? "You" : line.name}
            meta={[
              plural(line.games, "game"),
              plural(line.saves, "save"),
              line.shutouts !== undefined && plural(line.shutouts, "shutout"),
            ]
              .filter(Boolean)
              .join(", ")}
            fact={
              <>
                <span className="sr-only">Save percentage </span>
                {line.savePct ?? "–"}
              </>
            }
            open={<Person line={line} />}
          />
        ))}
      </RowList>
    </Group>
  );
}

/** The pane keeps its place, so the page does not move while it is read. */
const Beside = ({ children }: { children?: ReactNode }) => (
  <Touches of="leaders" title={LEADERS_GOALIES} paint="black">
    {children}
  </Touches>
);

/** The team's best on the ice: their number, then everyone behind them. */
export function Leaders({
  data,
  field,
  holds,
  colors,
  failed,
  hold,
}: {
  /** Unset while it is read. */
  data?: PlayerGames;
  /** The team's, as under its results. */
  field?: Paint;
  /** The number has its place before it is read. */
  holds?: boolean;
  /** The dark sweater of the team shown. */
  colors?: { primary: string; secondary: string };
  failed?: ReactNode;
  /** A pane stands beside the page this one follows, and keeps its place while this is read. */
  hold: boolean;
}) {
  const [all, setAll] = useState(false);
  const [by, setBy] = useState<LeaderStat>("goals");
  const { Person } = useSeasonLinks();
  const { pane } = useFrame();
  const leaders = data?.leaders;
  const skaters = leaders?.points ?? [];
  const goalies = leaders?.goalies ?? [];
  const stat = STATS.find(({ value }) => value === by) ?? STATS[0];
  const { top, best, tied, rows, more } = leaderRows(skaters, by, all);
  const tie = tieWords(tied);
  if (failed)
    return (
      <>
        <div className="calendar-results__list">{failed}</div>
        {pane && hold && <Beside />}
      </>
    );
  return (
    <>
      <Styles href={styles} />
      {(top || (!data && holds)) && (
        <div
          className="stride-leaders__top"
          aria-busy={!data || undefined}
          {...(field && paintProps(field))}
        >
          <div className="stride-leaders__by" data-volume="calm">
            <Slab
              label="Leaders by"
              options={STATS.map(({ value, label }) => ({ value, label }))}
              value={by}
              onChange={setBy}
            />
          </div>
          <div
            className="stride-leaders__art"
            data-tie={tie && Math.min(tied.length, 3)}
            data-loading={!top || undefined}
          >
            {!top && (
              <div className="stride-leaders__sweaters">
                <Sweater
                  className="stride-leaders__sweater"
                  number=""
                  name=""
                  colors={colors}
                />
              </div>
            )}
            {stat && top && (
              <>
                <p key={by} className="stride-leaders__figure">
                  {tie ? (
                    <strong>{tie} </strong>
                  ) : (
                    <span className="sr-only">
                      {top.mine ? "You" : top.name},{" "}
                    </span>
                  )}
                  <b>{best}</b>
                  <span>
                    {best === 1 ? stat.one : stat.label.toLowerCase()}
                  </span>
                </p>
                <div className="stride-leaders__sweaters">
                  {tied.slice(0, 3).map((line) => (
                    <Sweater
                      key={line.personId}
                      className="stride-leaders__sweater"
                      number={line.numeral ?? ""}
                      name={line.name}
                      colors={colors}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {!data && (
        <div className="calendar-results__list">
          <PlayerLoading hero={false} />
        </div>
      )}
      {rows.length > 0 && (
        <div className="stride-leaders__skaters">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <h2>{LEADERS_SKATERS}</h2>
                </th>
                <th scope="col" title="Games played">
                  GP
                </th>
                {STATS.map(({ value, label, head }) => (
                  <th
                    key={value}
                    scope="col"
                    title={label}
                    data-by={value === by || undefined}
                  >
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((line) => (
                <tr
                  key={line.personId}
                  data-first={(best > 0 && line[by] === best) || undefined}
                  data-mine={line.mine || undefined}
                  style={{ "--v": best ? line[by] / best : 0 } as CSSProperties}
                >
                  <th scope="row">
                    <Person line={line}>
                      <Plate
                        number={line.numeral}
                        me={line.mine}
                        size={34}
                        label={line.numeral && `Jersey ${line.numeral}`}
                      />
                      <span className="stride-leaders__who">
                        {line.mine ? "You" : line.name}
                        {line.letter && (
                          <b title={LETTERS[line.letter]}>
                            <span aria-hidden>{line.letter}</span>
                            <span className="sr-only">
                              , {LETTERS[line.letter]}
                            </span>
                          </b>
                        )}
                        {line.streak && <small>{line.streak} in a row</small>}
                      </span>
                    </Person>
                  </th>
                  <td>{line.games}</td>
                  {STATS.map(({ value }) => (
                    <td key={value} data-by={value === by || undefined}>
                      {line[value]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {more && (
            <Button wide aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Top 5" : `All ${skaters.length} skaters`}
            </Button>
          )}
        </div>
      )}
      {pane
        ? (data || hold || holds) && (
            <Beside>
              {goalies.length > 0 && <Goalies goalies={goalies} />}
            </Beside>
          )
        : goalies.length > 0 && (
            <div className="calendar-results__list">
              <Goalies goalies={goalies} />
            </div>
          )}
    </>
  );
}
