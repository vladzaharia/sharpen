import { ArrowLeftRight, ChevronDown } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Crest,
  ListRow,
  RowList,
  Sweater,
} from "../../../packages/ui/src";
import { ALL_DATES } from "../../../src/copy";
import { count, directGames, forGame } from "../../../src/team/coaching/reads";
import { Task } from "../../shell/side";
import { plural } from "../../team/format";
import { Board, Seen } from "./prep-board";
import { Bare, idOf, Part, Place, rivalsOf } from "./prep-place";
import { BareIce } from "./prep-rink";
import { Games, Reports } from "./prep-scout";
import { chosen, firstOpponent, out, type Read, weigh } from "./prep-words";
import {
  counterFindings,
  matchup,
  type Page,
  type Surface,
  unitName,
} from "./review/model";

const metIn = (surface: Surface, game?: string) =>
  (surface.data.evidence?.matchups ?? []).flatMap((m) => {
    const dates = directGames(m).filter((g) => !game || g.id === game);
    const latest = dates[0];
    return latest
      ? [{ id: m.id, name: m.name, at: latest.at, played: dates.length }]
      : [];
  });

export function Matchups({
  surface,
  game,
}: {
  surface: Surface;
  game?: string;
}) {
  const id = firstOpponent(
    surface.data,
    metIn(surface, game).map((m) => m.id),
  );
  if (!id)
    return (
      <Bare
        surface={surface}
        tab="lines"
        id={surface.data.next ? idOf(surface.data.next) : undefined}
        lines={["No games", "against them yet"]}
      >
        <Reports surface={surface} />
      </Bare>
    );
  return <Match surface={surface} page={{ name: "match", id, game }} />;
}

/** Our lines against one club: who does what better, and the answer to theirs. */
export function Match({
  surface,
  page,
}: {
  surface: Surface;
  page: Extract<Page, { name: "match" }>;
}) {
  const { data, open, select, color, logo } = surface;
  const { id, game } = page;
  const [menu, setMenu] = useState<"lines">();
  const match = matchup(data, id);
  const dates = match ? directGames(match) : [];
  const gone = !match || (game && !dates.some((d) => d.id === game));
  const at = { surface, tab: "lines", id } as const;
  if (!match)
    return (
      <Bare
        {...at}
        lines={
          rivalsOf(data).some((r) => r.id === id)
            ? ["No games", "against them yet"]
            : ["Matchup", "unavailable"]
        }
      >
        <Reports surface={surface} />
      </Bare>
    );
  if (gone)
    return (
      <Bare {...at} lines={["Meeting", "unavailable"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ name: "match", id })}
        >
          {ALL_DATES}
        </Button>
      </Bare>
    );
  const team = forGame(match.findings, game);
  const units = match.units.flatMap((u) => {
    const findings = forGame(u.findings, game);
    return unitName(data, u.players) && findings.length
      ? [{ ...u, ...out(data, u.players), findings }]
      : [];
  });
  // By its skaters: another game may put another line in the same place.
  const line =
    units.find((u) => u.players.join() === page.line?.join()) ?? units[0];
  const pickLine = (at: number) =>
    select({ ...page, line: units[at]?.players });
  const rows = line ? weigh(line.findings, team) : [];
  const counters = forGame(counterFindings(data, id), game).toSorted(
    (a, b) => Number(b.hits > 0) - Number(a.hits > 0),
  );
  const items = [
    ...team.map(
      (finding): Read => ({ finding, game, subject: { kind: "matchup", id } }),
    ),
    ...counters.map(
      (finding): Read => ({
        finding,
        game,
        subject: { kind: "scout", id, direct: true },
      }),
    ),
  ];
  const pressed = page.counter ?? page.key;
  if (pressed && game && !items.some((item) => item.finding.key === pressed))
    return (
      <Bare {...at} lines={["No clips", "in this game"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ ...page, game: undefined })}
        >
          {ALL_DATES}
        </Button>
      </Bare>
    );
  const shown = chosen(items, pressed);
  const colors = color ? { primary: color, secondary: "#ffffff" } : undefined;
  const said =
    units.length || line
      ? undefined
      : !game && !match.units.length
        ? ["No line has", "met them yet"]
        : game && !match.units.some((u) => forGame(u.findings, game).length)
          ? ["No line", "in this game"]
          : ["No line", "named"];
  return (
    <>
      <Place
        {...at}
        aside={
          <Part name={units.length > 1 ? "Who goes out?" : "Lines"}>
            {dates.length > 1 && (
              <Games
                zone={data.timeZone}
                games={dates}
                game={game}
                all={ALL_DATES}
                change={(to) => select({ ...page, game: to })}
              />
            )}
            {units.length > 3 ? (
              <Button onClick={() => setMenu("lines")}>
                {line?.name} <ChevronDown aria-hidden />
              </Button>
            ) : (
              units.length > 0 && (
                <ul className="hone-scout__rows" aria-label="Lines">
                  {units.map((u, n) => {
                    const best = weigh(u.findings, team).find(
                      (row) => row.lead === "ours",
                    );
                    return (
                      <li key={u.players.join()}>
                        <button
                          type="button"
                          aria-label={u.full}
                          aria-pressed={u === line}
                          onClick={() => pickLine(n)}
                        >
                          <span>{u.name}</span>
                          <b>{best && count(best.ours)}</b>
                          {best && <small>{best.name}</small>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )
            )}
            {data.next?.home && data.next.opponent === id && (
              <p className="hone-prep__last">
                <ArrowLeftRight aria-hidden /> Home team changes last. That’s
                you.
              </p>
            )}
          </Part>
        }
        below={
          items.length > 0 && (
            <Board
              empty={["No clips yet"]}
              surface={surface}
              paint="black"
              start="rink"
              name={`Against ${match.name}`}
              fact={!game && plural(dates.length, "game")}
              items={items}
              selected={pressed}
              choose={(counter) => select({ ...page, counter })}
              label="Habits"
              seen={
                shown && (
                  <Seen read={shown} own={data.name} zone={data.timeZone} />
                )
              }
            />
          )
        }
      >
        {said ? (
          <BareIce lines={said} />
        ) : (
          <>
            <h2 className="sr-only">How we do against them</h2>
            {line && (
              <ul className="hone-scout__line">
                {line.at.slice(0, 6).map(({ player, short }) => (
                  <li key={player.id}>
                    <Sweater number={player.number} colors={colors} />
                    <span>{short}</span>
                  </li>
                ))}
              </ul>
            )}
            {line && rows.length > 0 && (
              <div className="hone-prep__weigh">
                <p>
                  <span>This line</span>
                  <span>
                    <Crest
                      team={{ name: data.name, colour: color, logoUrl: logo }}
                      size={24}
                      decorative
                    />
                    Whole team
                  </span>
                </p>
                <ul>
                  {rows.map((row) => (
                    <li key={row.key}>
                      <button
                        type="button"
                        aria-label={`${row.name}: ${line.full} ${count(row.ours)}, whole team ${count(row.team)}. Watch`}
                        onClick={() =>
                          open({
                            name: "film",
                            subject: {
                              kind: "matchup",
                              id,
                              unit: line.players,
                            },
                            key: row.key,
                            game,
                          })
                        }
                      >
                        <b data-lead={row.lead === "ours" || undefined}>
                          {count(row.ours)}
                        </b>
                        <span>{row.name}</span>
                        <b data-lead={row.lead === "team" || undefined}>
                          {count(row.team)}
                        </b>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Place>
      {menu === "lines" && (
        <Task title="Lines" onClose={() => setMenu(undefined)}>
          <RowList label="Lines">
            {units.map((u, at) => (
              <ListRow
                key={u.players.join()}
                item={u.players.join()}
                name={u.name}
                open={
                  <button
                    type="button"
                    aria-current={u === line || undefined}
                    onClick={() => {
                      setMenu(undefined);
                      pickLine(at);
                    }}
                  />
                }
              />
            ))}
          </RowList>
        </Task>
      )}
    </>
  );
}
