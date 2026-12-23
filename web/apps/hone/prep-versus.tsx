import { ArrowLeftRight, ChevronDown, Crosshair, Film } from "lucide-react";
import { useState } from "react";
import {
  Block,
  Button,
  Climb,
  Crest,
  Empty,
  ListRow,
  RowList,
  Strip,
  Sweater,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { count, directGames, forGame } from "../../../src/team/coaching/reads";
import { Task } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { dayLabel, plural } from "../../team/format";
import { PlusMark } from "./mark";
import { Board, Seen } from "./prep-board";
import { paintOf } from "./prep-paint";
import { HabitSign, Nothing } from "./prep-rink";
import { Games, Reports } from "./prep-scout";
import {
  chosen,
  firstOpponent,
  type Read,
  sweaters,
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
  const [unit, setUnit] = useState("0");
  const [menu, setMenu] = useState(false);
  const match = matchup(data, id);
  const dates = match ? directGames(match) : [];
  const gone = !match || (game && !dates.some((d) => d.id === game));
  const own = paintOf(color);
  useTop(gone ? "steel" : own);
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
          All games
        </Button>
      </Nothing>
    );
  const team = forGame(match.findings, game);
  const units = match.units.flatMap((u) => {
    const name = unitName(data, u.players);
    const findings = forGame(u.findings, game);
    return name && findings.length ? [{ ...u, name, findings }] : [];
  });
  const line = units[Number(unit)] ?? units[0];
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
  const shown = chosen(items, page.counter ?? page.key);
  const others = metIn(surface);
  const theirs = [data.next, data.last].find((g) => g?.opponent === id)?.color;
  return (
    <>
      <div className="hone-prep__board">
        <Block
          id="clash"
          paint={own}
          shut={{ sign: <PlusMark label="Hone+" />, name: "Head to head" }}
        >
          <div className="hone-prep__clash">
            <div className="hone-prep__us">
              <Line surface={surface} players={line?.players ?? []} />
              <strong>{line?.name ?? data.name}</strong>
            </div>
            <div {...paintProps(paintOf(theirs))} className="hone-prep__them">
              <Crest
                team={{ name: match.name, colour: theirs }}
                size={96}
                decorative
              />
              <strong>{match.name}</strong>
            </div>
          </div>
          {data.next?.home && data.next.opponent === id && (
            <p className="hone-prep__last">
              <ArrowLeftRight aria-hidden /> Home team changes last. That’s you.
            </p>
          )}
        </Block>
      </div>
      <section {...paintProps("snow")} className="hone-prep__list">
        <div className="hone-prep__pick">
          <Games
            games={dates}
            game={game}
            all="All meetings"
            change={(to) => select({ ...page, game: to })}
          />
          {others.length > 1 && (
            <Button onClick={() => setMenu(true)}>
              Opponents <ChevronDown aria-hidden />
            </Button>
          )}
        </div>
        {units.length > 1 && (
          <Slab
            label="Unit"
            value={String(Math.max(0, line ? units.indexOf(line) : 0))}
            options={units.map((u, at) => ({
              value: String(at),
              label: u.name,
            }))}
            onChange={setUnit}
          />
        )}
        {line && (
          <>
            <Climb as="h2" wide>
              <span>{line.name}</span>
              <small>Whole team</small>
            </Climb>
            <ul className="hone-prep__weigh">
              {rows.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    aria-label={`${row.name}: ${line.name} ${count(row.ours)}, whole team ${count(row.team)}. Watch`}
                    onClick={() =>
                      open({
                        name: "film",
                        subject: { kind: "matchup", id, unit: line.players },
                        key: row.key,
                        game,
                      })
                    }
                  >
                    <b data-lead={row.lead === "ours" || undefined}>
                      {count(row.ours)}
                    </b>
                    <span>
                      <HabitSign of={row.key} />
                      {row.name}
                    </span>
                    <b data-lead={row.lead === "team" || undefined}>
                      {count(row.team)}
                    </b>
                    <Film aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {!team.length && !units.length && (
          <Empty>No team observations for this matchup.</Empty>
        )}
      </section>
      {items.length > 0 && (
        <Board
          empty={["No clear", "observations"]}
          surface={surface}
          paint={paintOf(theirs)}
          start="rink"
          name={`Against ${match.name}`}
          fact={!game && plural(dates.length, "game")}
          items={items}
          selected={page.counter ?? page.key}
          choose={(counter) => select({ ...page, counter })}
          label="How to counter"
          seen={shown && <Seen read={shown} own={data.name} />}
        />
      )}
      {opponent && (
        <Strip
          paint="black"
          sign={<Crosshair />}
          name="Scouting report"
          fact={plural(opponent.findings.length, "habit")}
          onPress={() => open({ name: "opponent", id, game })}
        />
      )}
      {menu && (
        <Task title="Opponents" onClose={() => setMenu(false)}>
          <RowList label="Head to head">
            {others.map((m) => (
              <ListRow
                key={m.id}
                name={m.name}
                meta={`${plural(m.played, "meeting")} · ${dayLabel(m.at)}`}
                open={
                  <button
                    type="button"
                    aria-current={m.id === id || undefined}
                    onClick={() => {
                      setMenu(false);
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

/** The line in its own sweaters, back to us, as they go over the boards. */
function Line({ surface, players }: { surface: Surface; players: string[] }) {
  return (
    <div className="hone-prep__sweaters">
      {sweaters(surface.data, players).map((p) => (
        <Sweater
          key={p.id}
          number={p.number}
          name={p.name}
          colors={
            surface.color
              ? { primary: surface.color, secondary: "#ffffff" }
              : undefined
          }
          label={`${p.name}, ${p.number}`}
        />
      ))}
    </div>
  );
}
