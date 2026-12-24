import { Button, Empty, ListRow, RowList } from "../../../../packages/ui/src";
import {
  benchCall,
  goalieCounters,
  sharedCounters,
  staffReads,
} from "../../../../src/team/coaching/reads";
import { scoring } from "../../../../src/team/coaching/scrimmage-review";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { type Metric, topics } from "../../../../src/team/coaching/topics";
import { dayLabel } from "../../../team/format";
import { ToggleGroup } from "../lesson";
import { CompareObservations } from "../observations";
import { Control } from "./control";
import { Findings } from "./findings";
import { GameCues } from "./focus";
import {
  benchReads,
  directGames,
  forGame,
  gameDates,
  matchup,
  type Surface,
  scout,
} from "./model";
import { GamePicker, GameRink } from "./personal";
import { ReviewedPlays, ScrimmageFilm } from "./scrimmage-film";
import { DrillLink, Plays, type Read, role, ScoutStyles } from "./tactics";

function Bench({ surface, items }: { surface: Surface; items: Read[] }) {
  return (
    <RowList
      className="hs-bench"
      label="Bench cues"
      cells={{ last: true, action: true }}
    >
      {items.map(({ finding: { key }, subject }) => {
        const keeper = goalieCounters[key];
        return (
          <ListRow
            key={key}
            item={key}
            name={
              <span className="hs-position">
                <strong>{role(key)}</strong>
                <span className="hr-meta">
                  {subject.kind === "scout" ? "Their" : "Our"}{" "}
                  {topics[key].name.toLowerCase()}
                </span>
              </span>
            }
            meta={<span className="hs-call">{benchCall(key)}</span>}
            action={
              keeper &&
              subject.kind === "scout" && (
                <Button
                  className="hs-keeper"
                  variant="quiet"
                  onClick={() =>
                    surface.open({
                      name: "film",
                      key,
                      subject: { ...subject, goalie: true },
                    })
                  }
                >
                  <span>
                    <strong>Goalie</strong> · {keeper.action}
                  </span>
                </Button>
              )
            }
            open={
              <button
                type="button"
                onClick={() => surface.open({ name: "film", key, subject })}
              />
            }
          />
        );
      })}
    </RowList>
  );
}

const phases = ["Before", "Bench", "After"];

export function Brief({
  surface,
  phase,
  selected,
}: {
  surface: Surface;
  phase?: number;
  selected?: Metric | null;
}) {
  const { data, open, select } = surface;
  const { next, last, evidence } = data;
  const active = phase ?? (!next ? 2 : next.startsAt <= data.now ? 1 : 0);
  const after = active === 2;
  const game = after ? last : next;
  const competitive = game?.kind === "game" || game?.kind === "playoff";
  const opponent = competitive ? scout(data, game.opponent) : undefined;
  const filter = after ? game?.id : undefined;
  const side = opponent && {
    ...opponent,
    group: forGame(sharedCounters(opponent), filter),
  };
  const cues = benchReads(evidence, side, filter).map((row) => ({
    ...row,
    subject:
      row.subject.kind === "team"
        ? { kind: "team" as const, group: true as const }
        : { ...row.subject, group: true as const },
    game: filter,
  }));
  if (after)
    cues.sort(
      (a, b) =>
        Number(a.subject.kind === "scout") - Number(b.subject.kind === "scout"),
    );
  const direct = competitive ? matchup(data, game.opponent) : undefined;
  const headToHead =
    direct && directGames(direct).some((g) => !filter || g.id === filter);
  return (
    <>
      <ScoutStyles />
      <ToggleGroup
        label="Game phase"
        labels={phases}
        active={active}
        set={(phase) => select({ name: "prep", phase })}
      />
      {game ? (
        <section className="hs-brief">
          <h2>
            {game.title} · {dayLabel(game.startsAt, Date.now() / 1000)}
          </h2>
          <GameCues surface={surface} game={game.id} />
          {active === 1 && cues.length > 0 && (
            <Bench surface={surface} items={cues} />
          )}
          <div className="hs-links">
            <GameRink data={data} game={game.id} />
            {after && (
              <Button onClick={() => open({ name: "team", game: game.id })}>
                Team findings
              </Button>
            )}
            {opponent && (
              <Button
                aria-label={`Scouting · ${opponent.name}`}
                onClick={() => open({ name: "opponent", id: opponent.id })}
              >
                Scouting
              </Button>
            )}
            {headToHead && (
              <Button
                onClick={() =>
                  open({ name: "match", id: direct.id, game: filter })
                }
              >
                Head to head
              </Button>
            )}
          </div>
          {cues.length ? (
            active !== 1 && (
              <Plays
                surface={surface}
                label={after ? "After the game" : "Before the game"}
                items={cues}
                selected={selected}
                choose={(key) => select({ name: "prep", phase: active, key })}
              />
            )
          ) : (
            <Empty>No team cues yet.</Empty>
          )}
          {after && <Control times={evidence?.times} game={game.id} />}
        </section>
      ) : (
        <Empty>{after ? "No previous game." : "No upcoming game."}</Empty>
      )}
    </>
  );
}

export function Team({ surface, game }: { surface: Surface; game?: string }) {
  const { data, staff, open, select } = surface;
  const all = data.evidence?.team ?? [];
  const items = forGame(all, game);
  const focus = staff && staffReads(data.evidence, game)[0];
  const notes = staff ? (data.notes ?? []) : [];
  const dates = gameDates(all);
  const sessions = data.scrimmages?.sessions ?? [];
  for (const s of sessions) {
    const id = scrimmageKey(s.date);
    if (!dates.some((d) => d.id === id))
      dates.push({ id, title: "Scrimmage", at: s.startsAt });
  }
  const session = game
    ? sessions.find((s) => scrimmageKey(s.date) === game)
    : !items.length
      ? sessions[0]
      : undefined;
  for (const row of notes)
    if (!dates.some((d) => d.id === row.game))
      dates.push({ id: row.game, title: row.title, at: row.at });
  dates.sort((a, b) => b.at - a.at);
  const available = dates.some((g) => g.id === game);
  const selected = notes.filter((n) => !game || n.game === game);
  const direct = staff
    ? data.evidence?.matchups.find(
        (m) => game && directGames(m).some((g) => g.id === game),
      )
    : undefined;
  const players =
    staff &&
    (data.reviews?.some((r) => !game || r.gameId === game) ||
      data.evidence?.players.some((p) => forGame(p.findings, game).length > 0));
  return (
    <div className="hr-grid hs-team">
      <ScoutStyles />
      <div className="hr-stack hs-date">
        {dates.length > 0 && (!game || available) && (
          <GamePicker
            games={dates}
            game={game}
            all="All games"
            change={(id) => select({ name: "team", game: id })}
          />
        )}
        {game && available && <GameRink data={data} game={game} />}
        {game && <GameCues surface={surface} game={game} />}
        <Control times={data.evidence?.times} game={game} />
      </div>
      {focus && (
        <section className="hr-tight hs-group">
          <div className="hr-spread">
            <h2>Group drill</h2>
            <span className="hr-meta">{topics[focus.key].name}</span>
          </div>
          <DrillLink surface={surface} metric={focus.key} target />
        </section>
      )}
      <div className="hr-stack hs-findings">
        {items.length ? (
          <Findings
            title={data.name}
            subject={{ kind: "team" }}
            findings={items}
            game={game}
            open={open}
          />
        ) : session ? (
          <ScrimmageFilm surface={surface} session={session} showDate={!game} />
        ) : (
          <Empty>No team observations {game ? "for this game." : "yet."}</Empty>
        )}
        {game && dates.length > 0 && !available && (
          <Button onClick={() => select({ name: "team" })}>All games</Button>
        )}
      </div>
      <div className="hr-stack hs-related">
        {game && session && (
          <ReviewedPlays session={session} surface={surface} />
        )}
        {!game && <CompareObservations sessions={sessions} actions={surface} />}
        {!game && sessions.length > 0 && (
          <section className="hr-tight">
            <h2>Scrimmage reviews</h2>
            <RowList
              label="Scrimmage reviews"
              cells={{ lead: true, last: true }}
            >
              {sessions.map((s) => (
                <ListRow
                  key={s.date}
                  item={s.date}
                  name={`${dayLabel(s.startsAt, Date.now() / 1000)} · vs ${s.opponent}`}
                  lead={<strong>{scoring(s).score}</strong>}
                  open={
                    <button
                      type="button"
                      onClick={() =>
                        open({ name: "team", game: scrimmageKey(s.date) })
                      }
                    />
                  }
                />
              ))}
            </RowList>
          </section>
        )}
        {selected.length > 0 && (
          <section className="hr-tight">
            <h2>Game notes</h2>
            <RowList label="Game notes">
              {selected.map((row) => (
                <ListRow
                  key={row.game}
                  item={row.game}
                  name={`${dayLabel(row.at, Date.now() / 1000)} · ${row.title}`}
                  meta={<span className="hr-body">{row.note}</span>}
                />
              ))}
            </RowList>
          </section>
        )}
        {direct && (
          <Button onClick={() => open({ name: "match", id: direct.id, game })}>
            Head to head · {direct.name}
          </Button>
        )}
        {players && (
          <Button onClick={() => open({ name: "players", game })}>
            Player coaching
          </Button>
        )}
        {staff && data.evidence?.scouts.length ? (
          <Button onClick={() => open({ name: "scouting" })}>Scouting</Button>
        ) : null}
      </div>
    </div>
  );
}
