import { ArrowLeftRight, Binoculars, ChevronDown } from "lucide-react";
import { type CSSProperties, useState } from "react";
import {
  Block,
  Button,
  Crest,
  ListRow,
  Poster,
  RowList,
  Strip,
  Sweater,
} from "../../../packages/ui/src";
import { ICE } from "../../../packages/ui/src/ice";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { ALL_DATES } from "../../../src/copy";
import {
  count,
  directGames,
  forGame,
  unitOf,
} from "../../../src/team/coaching/reads";
import { topics } from "../../../src/team/coaching/topics";
import { Task } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { dayLabel, plural } from "../../team/format";
import { PlusMark } from "./mark";
import { Board, Seen } from "./prep-board";
import { paintOf } from "./prep-paint";
import { Nothing } from "./prep-rink";
import { Games, Reports } from "./prep-scout";
import {
  chosen,
  firstOpponent,
  type Out,
  out,
  type Read,
  weigh,
} from "./prep-words";
import {
  counterFindings,
  matchup,
  type Page,
  type Surface,
  scout,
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
      <Nothing name="Head to head" lines={["No games", "against them yet"]}>
        <Reports surface={surface} />
      </Nothing>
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
  const { data, open, select, color } = surface;
  const { id, game } = page;
  const [menu, setMenu] = useState<"clubs" | "lines">();
  const match = matchup(data, id);
  const dates = match ? directGames(match) : [];
  const gone = !match || (game && !dates.some((d) => d.id === game));
  const own = paintOf(color);
  const theirs = [data.next, data.last].find((g) => g?.opponent === id)?.color;
  useTop(gone ? "steel" : own, false, gone ? undefined : paintOf(theirs));
  if (!match)
    return (
      <Nothing name="Head to head" lines={["Matchup", "unavailable"]}>
        <Reports surface={surface} />
      </Nothing>
    );
  if (gone)
    return (
      <Nothing name="Head to head" lines={["Meeting", "unavailable"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ name: "match", id })}
        >
          {ALL_DATES}
        </Button>
      </Nothing>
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
  const opponent = scout(data, id);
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
      <Nothing lines={["No observations", "in this game"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ ...page, game: undefined })}
        >
          {ALL_DATES}
        </Button>
      </Nothing>
    );
  const shown = chosen(items, pressed);
  const others = metIn(surface);
  return (
    <>
      <div className="hone-prep__board hone-prep__versus">
        <Block
          id="clash"
          paint={own}
          shut={{ sign: <PlusMark label="Hone+" />, name: "Head to head" }}
        >
          <Clash
            surface={surface}
            line={line}
            them={{ name: match.name, colour: theirs }}
          />
          <div className="hone-prep__odds">
            <Poster
              as="h2"
              lines={
                units.length > 1
                  ? ["Who goes out", "against them?"]
                  : line
                    ? ["How we do", "against them"]
                    : !game && !match.units.length
                      ? ["No line has", "met them yet"]
                      : game &&
                          !match.units.some(
                            (u) => forGame(u.findings, game).length,
                          )
                        ? ["No line", "in this game"]
                        : ["No line", "named"]
              }
            />
            {units.length > 3 ? (
              <Button onClick={() => setMenu("lines")}>
                {line?.name} <ChevronDown aria-hidden />
              </Button>
            ) : (
              units.length > 1 && (
                <Slab
                  label="Line"
                  value={String(line ? units.indexOf(line) : 0)}
                  options={units.map((u, at) => ({
                    value: String(at),
                    label: u.name,
                    say: u.full,
                  }))}
                  onChange={(to) => pickLine(Number(to))}
                />
              )
            )}
            {data.next?.home && data.next.opponent === id && (
              <p className="hone-prep__last">
                <ArrowLeftRight aria-hidden /> Home team changes last. That’s
                you.
              </p>
            )}
            {line && rows.length > 0 && (
              <div className="hone-prep__weigh">
                <p>
                  <span>This line</span>
                  <span>
                    <strong>{data.name}</strong> Whole team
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
                        <span className="hone-prep__of">
                          {unitOf(row.key, 2)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="hone-prep__pick">
              {dates.length > 1 && (
                <Games
                  zone={data.timeZone}
                  games={dates}
                  game={game}
                  all={ALL_DATES}
                  change={(to) => select({ ...page, game: to })}
                />
              )}
              {others.length > 1 && (
                <Button onClick={() => setMenu("clubs")}>
                  Opponents <ChevronDown aria-hidden />
                </Button>
              )}
            </div>
          </div>
        </Block>
      </div>
      {items.length > 0 && (
        <Board
          empty={["Nothing yet"]}
          surface={surface}
          paint={paintOf(theirs)}
          start="rink"
          name={`Against ${match.name}`}
          fact={!game && plural(dates.length, "game")}
          items={items}
          selected={pressed}
          choose={(counter) => select({ ...page, counter })}
          label="Habits"
          seen={
            shown && <Seen read={shown} own={data.name} zone={data.timeZone} />
          }
        />
      )}
      {opponent && (
        <Strip
          paint="black"
          sign={<Binoculars />}
          name="Scouting report"
          fact={plural(opponent.findings.length, "habit")}
          onPress={() => open({ name: "opponent", id, game })}
        />
      )}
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
      {menu === "clubs" && (
        <Task title="Opponents" onClose={() => setMenu(undefined)}>
          <RowList label="Head to head">
            {others.map((m) => (
              <ListRow
                key={m.id}
                item={m.id}
                name={m.name}
                meta={`${plural(m.played, "meeting")}, ${dayLabel(m.at, Date.now() / 1000, data.timeZone)}`}
                open={
                  <button
                    type="button"
                    aria-current={m.id === id || undefined}
                    onClick={() => {
                      setMenu(undefined);
                      open({ name: "match", id: m.id });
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

/** Both clubs over the seam, from edge to edge. Our line stands where it does
 * for the faceoff; of theirs only the club is known. */
function Clash({
  surface,
  line,
  them,
}: {
  surface: Surface;
  line?: Out;
  them: { name: string; colour?: string };
}) {
  const { data, color, logo } = surface;
  const colors = color ? { primary: color, secondary: "#ffffff" } : undefined;
  return (
    <div
      className="hone-prep__clash"
      style={{ "--seam": ICE.red } as CSSProperties}
    >
      <div className="hone-prep__halves">
        <i className="hone-prep__dot" />
        {line ? (
          <ul className="hone-prep__us" data-out={Math.min(line.at.length, 6)}>
            {line.at.slice(0, 6).map(({ player, short, spot }) => (
              <li key={player.id} data-spot={spot}>
                <Sweater number={player.number} colors={colors} />
                <span>{short}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="hone-prep__club-side">
            <Crest
              team={{ name: data.name, colour: color, logoUrl: logo }}
              size={200}
              decorative
            />
            <strong>{data.name}</strong>
          </div>
        )}
        <div {...paintProps(paintOf(them.colour))} className="hone-prep__them">
          <i className="hone-prep__dot" />
          <div className="hone-prep__club-side">
            <Crest team={them} size={200} decorative />
            <strong>{them.name}</strong>
          </div>
        </div>
      </div>
    </div>
  );
}
