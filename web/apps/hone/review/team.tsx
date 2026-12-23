import { Button, Empty, ListRow, RowList } from "../../../../packages/ui/src";
import { staffReads } from "../../../../src/team/coaching/reads";
import { scoring } from "../../../../src/team/coaching/scrimmage-review";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { topics } from "../../../../src/team/coaching/topics";
import { dayLabel } from "../../../team/format";
import { CompareObservations } from "../observations";
import { Control } from "./control";
import { Findings } from "./findings";
import { GameCues } from "./focus";
import { directGames, forGame, gameDates, type Surface } from "./model";
import { GamePicker, GameRink } from "./personal";
import { ReviewedPlays, ScrimmageFilm } from "./scrimmage-film";
import { DrillLink, ScoutStyles } from "./tactics";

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
                  name={`${dayLabel(s.startsAt)} · vs ${s.opponent}`}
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
                  name={`${dayLabel(row.at)} · ${row.title}`}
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
