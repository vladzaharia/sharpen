import { Button, Empty, ListRow, RowList } from "../../../../packages/ui/src";
import { topics } from "../../../../src/team/coaching/topics";
import { dayLabel } from "../../../team/format";
import { ToggleGroup } from "../lesson";
import { Control } from "./control";
import { Drill, Findings, ReadRows } from "./findings";
import {
  benchReads,
  directGames,
  forGame,
  gameDates,
  matchup,
  type Surface,
  scout,
} from "./model";
import { GamePicker } from "./personal";

const phases = ["Before", "Bench", "After"];

export function Brief({
  surface,
  phase,
}: {
  surface: Surface;
  phase?: number;
}) {
  const { data, open, select } = surface;
  const { next, last, evidence } = data;
  const active = phase ?? (!next ? 2 : next.startsAt <= data.now ? 1 : 0);
  const after = active === 2;
  const game = after ? last : next;
  const opponent = game ? scout(data, game.opponent) : undefined;
  const team = forGame(evidence?.team ?? [], after ? game?.id : undefined);
  const side =
    opponent && after
      ? { ...opponent, findings: forGame(opponent.findings, game?.id) }
      : opponent;
  const cues = benchReads(team, side).map((row) => ({
    ...row,
    game: after ? game?.id : undefined,
  }));
  const direct = game && matchup(data, game.opponent);
  const name = after
    ? "After the game"
    : active === 1
      ? "Bench cues"
      : "Before the game";
  const first = cues[0]?.finding;
  return (
    <>
      <ToggleGroup
        label="Game phase"
        labels={phases}
        active={active}
        set={(phase) => select({ name: "prep", phase })}
      />
      {game ? (
        <div className="hr-grid">
          <section className="hr-stack">
            <h2>
              {game.title} · {dayLabel(game.startsAt)}
            </h2>
            {cues.length ? (
              <ReadRows
                label={name}
                items={cues}
                open={open}
                mode={after ? "after" : active === 1 ? "bench" : "before"}
              />
            ) : (
              <Empty>No team cues yet.</Empty>
            )}
          </section>
          <div className="hr-stack">
            {after && (
              <Button onClick={() => open({ name: "team", game: game.id })}>
                Team findings
              </Button>
            )}
            {opponent && (
              <Button
                onClick={() => open({ name: "opponent", id: opponent.id })}
              >
                Scouting · {opponent.name}
              </Button>
            )}
            {direct && (
              <Button onClick={() => open({ name: "match", id: direct.id })}>
                Head to head
              </Button>
            )}
            {first && after && (
              <Drill
                drill={topics[first.key].drill}
                practice={surface.practice}
              />
            )}
          </div>
        </div>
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
  const notes = staff ? (data.notes ?? []) : [];
  const dates = gameDates(all);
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
    <div className="hr-grid">
      <div className="hr-stack">
        {dates.length > 0 && (!game || available) && (
          <GamePicker
            games={dates}
            game={game}
            all="All games"
            change={(id) => select({ name: "team", game: id })}
          />
        )}
        <Control times={data.evidence?.times} game={game} />
        {items.length ? (
          <Findings
            title={data.name}
            subject={{ kind: "team" }}
            findings={items}
            game={game}
            open={open}
          />
        ) : (
          <Empty>No team observations {game ? "for this game." : "yet."}</Empty>
        )}
        {game && dates.length > 0 && !available && (
          <Button onClick={() => select({ name: "team" })}>All games</Button>
        )}
      </div>
      <div className="hr-stack">
        {selected.length > 0 && (
          <section className="hr-stack">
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
