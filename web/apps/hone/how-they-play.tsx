import { type ReactNode, useEffect, useRef } from "react";
import { Crest, type CrestTeam, Group } from "../../../packages/ui/src";
import { SCOUT_FIGURES } from "../../../src/copy";
import type { Figure } from "../../../src/team/coaching/record/scout";
import { dayLabel } from "../../team/format";
import { type Surface, scout, shownSkating } from "./review/model";

/** Fewer told figures of theirs than this and there is no table. */
const enough = 3;
const zones = ["Their end", "Neutral", "Our end"];
const facts = {
  no_film: "No film of their games",
  sides: "Couldn't tell the teams apart",
} as const;

const measure = (id: Figure["id"], value: number) =>
  id === "shift"
    ? value < 60
      ? `${value} s`
      : `${Math.floor(value / 60)} min${value % 60 ? ` ${value % 60} s` : ""}`
    : `${value} ft`;
// The number stays on the line of its unit.
const minutesOf = (minutes: number) => `${minutes}\u00a0min`;
const film = (minutes: number) => `From ${minutesOf(minutes)} of film`;
const short = "Not enough film";
/** The minutes most figures of one side rest on. */
const usual = (figures: Figure[]) => {
  const of = (m: number) => figures.filter((f) => f.minutes === m).length;
  return figures.map((f) => f.minutes).sort((a, b) => of(b) - of(a))[0];
};

/** How a whole team skates, theirs beside ours. */
export function HowTheyPlay({
  surface: { data, color, logo },
  id,
  arrive,
  action,
}: {
  surface: Surface;
  id: string;
  /** The page was opened for this section. */
  arrive?: boolean;
  /** What to press where there are no figures. */
  action?: ReactNode;
}) {
  const report = shownSkating(data, id);
  const node = useRef<HTMLElement>(null);
  // After the page has put itself at its top.
  useEffect(() => {
    if (arrive) node.current?.scrollIntoView({ block: "start" });
  }, [arrive]);
  // There is a report, and it is of their habits alone.
  if (!report && scout(data, id)) return null;
  const figures =
    report?.state === "figures" && report.theirs.length >= enough
      ? report
      : undefined;
  return (
    <Group
      ref={node}
      name="How they play"
      className="hone-prep__how"
      fact={
        report?.state === "figures" &&
        `${dayLabel(report.game.at, Date.now() / 1000, data.timeZone)} vs ${report.game.vs}`
      }
      none={
        !figures && (
          <>
            {!report
              ? "No scouting report yet"
              : report.state === "figures"
                ? short
                : facts[report.state]}
            {action}
          </>
        )
      }
    >
      {figures && (
        <Table
          theirs={{
            team: {
              name: figures.name,
              colour: [data.next, data.last].find((g) => g?.opponent === id)
                ?.color,
            },
            figures: figures.theirs,
          }}
          ours={
            figures.ours?.some((o) => figures.theirs.some((t) => t.id === o.id))
              ? {
                  team: { name: data.name, colour: color, logoUrl: logo },
                  figures: figures.ours,
                }
              : undefined
          }
        />
      )}
    </Group>
  );
}

type Side = { team: CrestTeam; figures: Figure[] };

function Table({ theirs, ours }: { theirs: Side; ours?: Side }) {
  // Only what is told of them has a row, and only that counts for ours.
  const sides = [theirs, ours]
    .filter((side) => side !== undefined)
    .map(({ team, figures }) => {
      const shown = figures.filter((f) =>
        theirs.figures.some((t) => t.id === f.id),
      );
      return { team, figures: shown, usual: usual(shown) };
    });
  // A cell left empty beside a figure looks like a fault.
  const untold = <small className="hone-prep__how-untold">{short}</small>;
  // Said once where it is the same for both, else under each crest.
  const shared = sides.every((s) => s.usual === sides[0]?.usual)
    ? sides[0]?.usual
    : undefined;
  const differs = (side: (typeof sides)[number], id: Figure["id"]) => {
    const minutes = side.figures.find((f) => f.id === id)?.minutes;
    return (
      minutes !== undefined &&
      minutes !== side.usual && <small>{minutesOf(minutes)}</small>
    );
  };
  const rows = theirs.figures.filter((f) => f.id !== "faceoffs");
  const faceoffs = theirs.figures.some((f) => f.id === "faceoffs");
  return (
    <>
      <table data-sides={sides.length}>
        <thead>
          <tr>
            <td />
            {sides.map((side, at) => (
              <th key={at === 0 ? "theirs" : "ours"} scope="col">
                <Crest team={side.team} size={40} decorative />
                <span title={side.team.name}>{side.team.name}</span>
                {shared === undefined && side.usual !== undefined && (
                  <small>{film(side.usual)}</small>
                )}
              </th>
            ))}
          </tr>
        </thead>
        {rows.length > 0 && (
          <tbody>
            {rows.map(({ id }) => (
              <tr key={id}>
                <th scope="row">{SCOUT_FIGURES[id]}</th>
                {sides.map((side, at) => {
                  const value = side.figures.find((f) => f.id === id)?.value;
                  return (
                    <td key={at === 0 ? "theirs" : "ours"}>
                      {typeof value === "number" ? (
                        <b>{measure(id, value)}</b>
                      ) : (
                        untold
                      )}
                      {differs(side, id)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        )}
        {faceoffs && (
          <tbody>
            <tr>
              <th scope="rowgroup">{SCOUT_FIGURES.faceoffs}</th>
              {sides.map((side, at) => (
                <td key={at === 0 ? "theirs" : "ours"}>
                  {side.figures.some((f) => f.id === "faceoffs")
                    ? differs(side, "faceoffs")
                    : untold}
                </td>
              ))}
            </tr>
            {zones.map((zone, i) => (
              <tr key={zone} className="hone-prep__how-zone">
                <th scope="row">{zone}</th>
                {sides.map((side, at) => {
                  const value = side.figures.find(
                    (f) => f.id === "faceoffs",
                  )?.value;
                  return (
                    <td key={at === 0 ? "theirs" : "ours"}>
                      {Array.isArray(value) && (
                        <b>{Math.round((value[i] ?? 0) * 100)}%</b>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        )}
      </table>
      {shared !== undefined && (
        <p className="hone-prep__how-film">{film(shared)}</p>
      )}
    </>
  );
}
