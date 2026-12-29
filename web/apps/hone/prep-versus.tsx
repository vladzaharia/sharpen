import { Play, Rows3 } from "lucide-react";
import { Action, Button, Crest, Sweater } from "../../../packages/ui/src";
import { ALL_DATES } from "../../../src/copy";
import {
  count,
  directGames,
  forGame,
  gameDates,
  unitOf,
} from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { Row, Rows } from "./one/row";
import { Start } from "./one/start";
import { Does, Links } from "./prep-board";
import { Bare, idOf, Part, Place, rivalsOf } from "./prep-place";
import { BareIce } from "./prep-rink";
import { Dates, Reports, scoutGames } from "./prep-scout";
import {
  chosen,
  filmless,
  firstOpponent,
  out,
  type Read,
  type Weigh,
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
import { drillFor } from "./training-choice";

type Finding = Read["finding"];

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
  const match = matchup(data, id);
  const dates = match ? directGames(match) : [];
  const at = { surface, tab: "lines", id, game } as const;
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
  const picks = (
    <Dates
      zone={data.timeZone}
      games={dates}
      game={game}
      change={(to) => select({ ...page, game: to })}
    />
  );
  // Their other games have no line of ours in them.
  const other =
    game && !dates.some((d) => d.id === game) && scout(data, id)?.findings;
  if (game && !dates.some((d) => d.id === game))
    return (
      <Bare
        {...at}
        lines={
          other && gameDates(other).some((d) => d.id === game)
            ? ["No line", "in this game"]
            : ["Meeting", "unavailable"]
        }
        aside={dates.length > 1 && <Part name="Lines">{picks}</Part>}
      >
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
  const both = line ? weigh(line.findings, team) : [];
  // What this line has no clip of still stands with the whole team's count.
  const rows: (Omit<Weigh, "ours"> & { ours?: Finding })[] = [
    ...both,
    ...team
      .filter((f) => f.seen && !both.some((row) => row.key === f.key))
      .map((f) => ({ key: f.key, name: topics[f.key].name, team: f })),
  ];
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
  const film = (unit: readonly string[], key: Metric) =>
    open({
      name: "film",
      subject: { kind: "matchup", id, unit: [...unit] },
      key,
      game,
    });
  const shown = chosen(items, pressed ?? rows[0]?.key);
  const drill = shown && drillFor(shown.finding.key);
  const best = answersOf(units, team);
  const colors = color ? { primary: color, secondary: "#ffffff" } : undefined;
  const said =
    units.length || line
      ? undefined
      : !game && !match.units.length
        ? ["No line has", "met them yet"]
        : game && !match.units.some((u) => forGame(u.findings, game).length)
          ? ["No line", "in this game"]
          : ["No line", "named"];
  const key = shown?.finding.key;
  const last = data.next?.home && data.next.opponent === id;
  return (
    <Place
      {...at}
      aside={
        (units.length > 0 || dates.length > 1) && (
          <div className="hone-scout__lines">
            <Part name="Lines">
              {picks}
              {units.length > 0 && (
                <Rows label="Lines" small>
                  {units.map((u) => {
                    const own = u.findings.find((f) => f.key === key);
                    return (
                      <Row
                        key={u.players.join()}
                        item={u.players.join()}
                        still={<Rows3 aria-hidden />}
                        name={u.name}
                        fact={u.at.map((s) => s.player.number).join(", ")}
                        end={own?.seen ? count(own) : undefined}
                        here={u === line}
                        onOpen={() => select({ ...page, line: u.players })}
                      />
                    );
                  })}
                </Rows>
              )}
            </Part>
            {(best.length > 0 || last) && (
              <Part name="Who goes out against them?">
                {best.length > 0 && (
                  <Rows label="Who goes out against them?" small>
                    {best.map(({ unit, row }) => (
                      <Row
                        key={row.key}
                        item={row.key}
                        still={
                          <span className="hone-scout__numbers">
                            {unit.at.map((s) => (
                              <b key={s.player.id}>{s.player.number}</b>
                            ))}
                          </span>
                        }
                        name={unit.name}
                        fact={`${row.name}, ${count(row.ours).replaceAll(" ", "\u00a0")}`}
                        onOpen={() => film(unit.players, row.key)}
                      />
                    ))}
                  </Rows>
                )}
                {last && (
                  <p className="hone-scout__fact">
                    Home team changes last. That’s you.
                  </p>
                )}
              </Part>
            )}
          </div>
        )
      }
    >
      {said && <BareIce lines={said} />}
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
      {rows.length > 0 && (
        <section className="hone-scout__weigh">
          <h2 className="sr-only">How we do against them</h2>
          <p>
            <span>{line && "This line"}</span>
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
                  aria-current={row.key === key ? "true" : undefined}
                  aria-label={`${row.name}: ${line && row.ours ? `${line.full} ${count(row.ours)}, ` : ""}whole team ${count(row.team)}`}
                  onClick={() => select({ ...page, counter: row.key })}
                >
                  <b data-lead={row.lead === "ours" || undefined}>
                    {row.ours && count(row.ours)}
                  </b>
                  <span>{row.name}</span>
                  <b data-lead={row.lead === "team" || undefined}>
                    {count(row.team)}
                  </b>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {shown && !rows.some((row) => row.key === key) && (
        <p className="hone-prep__sample">
          <strong>{topics[shown.finding.key].name}</strong>{" "}
          <b>{count(shown.finding)}</b>{" "}
          <span className="hone-prep__of">
            {unitOf(shown.finding.key, shown.finding.seen)}
          </span>
        </p>
      )}
      {drill && shown && !filmless(shown) && (
        <Start
          drill={drill.x}
          label="Practice from film"
          onStart={() => surface.practice(drill.i, drill.detail)}
        />
      )}
      {shown && (
        <Links
          surface={surface}
          read={shown}
          first={
            line &&
            rows.some((row) => row.ours && row.key === key) && (
              <Action
                sign={<Play />}
                aria-label={`Watch, ${line.full}, ${topics[shown.finding.key].name}`}
                onClick={() => film(line.players, shown.finding.key)}
              >
                Watch
              </Action>
            )
          }
        >
          {scoutGames(surface)}
        </Links>
      )}
      {shown && pressed && <Does read={shown} />}
    </Place>
  );
}

/** For each play the line that does it better than the whole team, the widest
 * lead first. One line alone has nobody to go out before. */
function answersOf<T extends { findings: Finding[] }>(
  units: T[],
  team: Finding[],
) {
  if (units.length < 2) return [];
  const rate = (f: Finding) => f.hits / f.seen;
  const ahead = (row: Weigh) => Math.abs(rate(row.ours) - rate(row.team));
  const best = new Map<Metric, { unit: T; row: Weigh }>();
  for (const unit of units)
    for (const row of weigh(unit.findings, team)) {
      const held = best.get(row.key);
      if (row.lead === "ours" && (!held || ahead(row) > ahead(held.row)))
        best.set(row.key, { unit, row });
    }
  return [...best.values()]
    .toSorted((a, b) => ahead(b.row) - ahead(a.row))
    .slice(0, 3);
}
