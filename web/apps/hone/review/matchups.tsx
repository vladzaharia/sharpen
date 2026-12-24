import {
  Button,
  Empty,
  Field,
  ListRow,
  Options,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import { type Metric, topics } from "../../../../src/team/coaching/topics";
import { dayLabel, plural } from "../../../team/format";
import { ToggleGroup } from "../lesson";
import { Examples } from "./findings";
import {
  count,
  counterFindings,
  directGames,
  forGame,
  matchup,
  type Page,
  type Surface,
  scout,
  unitName,
} from "./model";
import { GamePicker } from "./personal";
import { DrillLink, Plays, role, Sample, ScoutStyles } from "./tactics";

export function Matchups({
  surface,
  game,
}: {
  surface: Surface;
  game?: string;
}) {
  const { data, open } = surface;
  const matches = (data.evidence?.matchups ?? []).flatMap((m) => {
    const dates = directGames(m).filter((g) => !game || g.id === game);
    const latest = dates[0];
    return latest
      ? [{ id: m.id, name: m.name, at: latest.at, played: dates.length }]
      : [];
  });
  if (!matches.length) return <Empty>No head-to-head observations yet.</Empty>;
  return (
    <RowList label="Head to head" cells={{ last: true }}>
      {matches.map((m) => (
        <ListRow
          key={m.id}
          item={m.id}
          name={`${data.name} vs ${m.name}`}
          meta={`${plural(m.played, "meeting")} · ${dayLabel(m.at, Date.now() / 1000)}`}
          open={
            <button
              type="button"
              onClick={() => open({ name: "match", id: m.id, game })}
            />
          }
        />
      ))}
    </RowList>
  );
}

const pressure = (key: Metric): boolean => key === "press2" || key === "press1";
export function Match({
  surface,
  page,
}: {
  surface: Surface;
  page: Extract<Page, { name: "match" }>;
}) {
  const { data, open, select } = surface;
  const { id, game } = page;
  const match = matchup(data, id);
  if (!match) return <Empty>Matchup unavailable</Empty>;
  const dates = directGames(match);
  if (game && !dates.some((d) => d.id === game))
    return <Empty>Meeting unavailable</Empty>;
  const findings = forGame(match.findings, game);
  const units = match.units.flatMap((unit) => {
    const name = unitName(data, unit.players);
    const findings = forGame(unit.findings, game);
    return name && findings.length ? [{ ...unit, name, findings }] : [];
  });
  const keys = [...new Set(units.flatMap((u) => u.findings.map((f) => f.key)))];
  for (const f of findings)
    if (pressure(f.key) && !keys.includes(f.key)) keys.push(f.key);
  const key =
    keys.find((k) => k === page.key) ??
    keys.find(pressure) ??
    keys[0] ??
    findings[0]?.key;
  const active = findings.find((f) => f.key === key);
  const subject = { kind: "matchup", id } as const;
  const opponent = scout(data, id);
  const comparative = units.flatMap((u) => {
    const f = u.findings.find((f) => f.key === key);
    return f ? [{ name: u.name, players: u.players, f }] : [];
  });
  const counters = forGame(counterFindings(data, id), game).sort(
    (a, b) => Number(b.hits > 0) - Number(a.hits > 0),
  );
  const others = findings.filter((f) => f !== active && !keys.includes(f.key));
  return (
    <>
      <ScoutStyles />
      <div className="hs-heading">
        <h2>
          {data.name} vs {match.name}
        </h2>
        <GamePicker
          games={dates}
          game={game}
          all="All meetings"
          change={(game) => select({ ...page, game })}
        />
      </div>
      {key ? (
        <Panel>
          {keys.length > 1 &&
            (keys.every(pressure) ? (
              <ToggleGroup
                label="Forecheckers"
                labels={keys.map((k) =>
                  k === "press2" ? "Two forecheckers" : "One forechecker",
                )}
                active={keys.indexOf(key)}
                set={(index) => select({ ...page, key: keys[index] })}
              />
            ) : (
              <Field label="Compare units">
                <Options
                  value={key}
                  options={keys.map((k) => ({ id: k, name: topics[k].name }))}
                  onChange={(e) =>
                    select({
                      ...page,
                      key: keys.find((k) => k === e.currentTarget.value),
                    })
                  }
                />
              </Field>
            ))}
          <div className={comparative.length ? "hr-grid" : "hr-tight"}>
            <div className="hr-tight">
              <h3>{pressure(key) ? "Controlled exits" : topics[key].name}</h3>
              {active ? (
                <Sample finding={active} game={game} />
              ) : (
                <p className="hr-meta">{topics[key].denom}</p>
              )}
              <p>
                <strong>{role(key)}</strong> · {topics[key].action}
              </p>
              <DrillLink surface={surface} metric={key} />
              {active && (
                <Examples
                  subject={subject}
                  finding={active}
                  game={game}
                  open={open}
                />
              )}
            </div>
            {comparative.length > 0 && (
              <RowList label="Observed units" cells={{ last: true }}>
                {comparative.map((u) => (
                  <ListRow
                    key={JSON.stringify(u.players)}
                    item={JSON.stringify(u.players)}
                    name={
                      <span className="hr-spread">
                        <strong>{u.name}</strong>
                        <span className="hr-count">{count(u.f)}</span>
                      </span>
                    }
                    meta={
                      <>
                        {topics[key].denom}
                        {u.f.unclear > 0 &&
                          ` · ${u.f.unclear} unclear, excluded`}
                        <meter
                          aria-hidden="true"
                          min={0}
                          max={u.f.seen}
                          value={u.f.hits}
                        />
                      </>
                    }
                    open={
                      <button
                        type="button"
                        onClick={() =>
                          open({
                            name: "film",
                            subject: { ...subject, unit: u.players },
                            key,
                            game,
                          })
                        }
                      />
                    }
                  />
                ))}
              </RowList>
            )}
          </div>
        </Panel>
      ) : (
        <Empty>No team observations for this matchup.</Empty>
      )}
      {opponent && (
        <div className="hr-spread">
          {counters.length > 0 && <h2>Against {opponent.name}</h2>}
          <Button
            onClick={() =>
              open({
                name: "opponent",
                id,
                game,
                key: page.counter ?? undefined,
              })
            }
          >
            Scouting report · {opponent.name}
          </Button>
        </div>
      )}
      <Plays
        surface={surface}
        label="How to counter"
        selected={page.counter}
        choose={(counter) => select({ ...page, counter })}
        items={counters.map((finding) => ({
          finding,
          subject: { kind: "scout", id, direct: true },
          game,
        }))}
      />
      {others.length > 0 && <h2>Other plays</h2>}
      <Plays
        surface={surface}
        label="Other plays"
        selected={page.other}
        choose={(other) => select({ ...page, other })}
        items={others.map((finding) => ({ finding, subject, game }))}
      />
    </>
  );
}
