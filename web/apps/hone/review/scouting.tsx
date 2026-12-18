import {
  Button,
  Empty,
  ListRow,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import {
  type ScoutProfile,
  topics,
} from "../../../../src/team/coaching/topics";
import { dayLabel, plural } from "../../../team/format";
import { Control } from "./control";
import { Examples, Findings } from "./findings";
import {
  directGames,
  forGame,
  matchup,
  meetings,
  type Surface,
  scout,
} from "./model";

function RecentGames({
  surface,
  side,
}: {
  surface: Surface;
  side?: ScoutProfile;
}) {
  const { data, open } = surface;
  const games = meetings(data.evidence?.scouts ?? []).filter(
    (g) => !side || g.sides.some((s) => s.id === side.id),
  );
  if (!games.length) return null;
  return (
    <section className="hr-stack">
      <h2>Recent games</h2>
      <RowList label="Recent games" cells={{ last: true }}>
        {games.map((g) => (
          <ListRow
            key={g.id}
            name={`${g.sides[0]?.name} vs ${g.title}`}
            meta={dayLabel(g.at)}
            open={
              <button
                type="button"
                onClick={() => open({ name: "meeting", game: g.id })}
              />
            }
          />
        ))}
      </RowList>
    </section>
  );
}

export function Scouting({ surface }: { surface: Surface }) {
  const { data, open } = surface;
  const scouts = data.evidence?.scouts ?? [];
  const next = data.next;
  const opponent = next && scout(data, next.opponent);
  const first = opponent?.findings[0];
  if (!scouts.length) return <Empty>No scouting reports yet.</Empty>;
  return (
    <div className="hr-grid">
      <div className="hr-stack">
        {next && opponent && first && (
          <section className="hr-stack">
            <h2>Upcoming opponent</h2>
            <Panel>
              <div className="hr-spread">
                <h3>{opponent.name}</h3>
                <span className="hr-meta">{dayLabel(next.startsAt)}</span>
              </div>
              <p>{topics[first.key].action}</p>
              <Button
                variant="primary"
                onClick={() => open({ name: "opponent", id: opponent.id })}
              >
                Opponent brief
              </Button>
            </Panel>
          </section>
        )}
        <section className="hr-stack">
          <h2>Opponents</h2>
          <RowList label="Opponents" cells={{ last: true }}>
            {scouts.map((s) => (
              <ListRow
                key={s.id}
                name={s.name}
                meta={`${plural(s.played, "game")} · Through ${dayLabel(s.last)}`}
                open={
                  <button
                    type="button"
                    onClick={() => open({ name: "opponent", id: s.id })}
                  />
                }
              />
            ))}
          </RowList>
        </section>
      </div>
      <RecentGames surface={surface} />
    </div>
  );
}

export function Opponent({ surface, id }: { surface: Surface; id: string }) {
  const { data, open } = surface;
  const side = scout(data, id);
  if (!side) return <Empty>Scouting report unavailable</Empty>;
  const direct = matchup(data, id);
  const findings = side.findings.slice(0, 10);
  const subject = { kind: "scout", id } as const;
  return (
    <div className="hr-grid">
      <div className="hr-stack">
        <div className="hr-tight">
          <h2>{side.name}</h2>
          <p className="hr-meta">
            {plural(side.played, "game")} · Through {dayLabel(side.last)}
          </p>
        </div>
        <Findings
          title="Scouting"
          subject={subject}
          findings={findings.slice(0, 5)}
          observed
          open={open}
        />
      </div>
      <div className="hr-stack">
        <Findings
          title="How to counter"
          subject={subject}
          findings={findings.slice(5)}
          open={open}
        />
        {direct && (
          <Button onClick={() => open({ name: "match", id })}>
            Head to head · {data.name}
          </Button>
        )}
        <RecentGames surface={surface} side={side} />
      </div>
    </div>
  );
}

export function Meeting({ surface, game }: { surface: Surface; game: string }) {
  const { data, open } = surface;
  const meeting = meetings(data.evidence?.scouts ?? []).find(
    (g) => g.id === game,
  );
  if (!meeting) return <Empty>Game unavailable</Empty>;
  const direct = data.evidence?.matchups.find((m) =>
    directGames(m).some((g) => g.id === game),
  );
  return (
    <>
      <p className="hr-meta">
        {dayLabel(meeting.at)} · {meeting.sides[0]?.name} vs {meeting.title}
      </p>
      <Control times={data.evidence?.times} game={game} />
      <div className="hr-grid">
        {meeting.sides.map((side) => {
          const findings = forGame(side.findings, game).filter(
            (f) => f.hits > 0,
          );
          const first = findings[0];
          const subject = { kind: "scout", id: side.id } as const;
          return (
            <section key={side.id} className="hr-stack">
              <h2>{side.name}</h2>
              {first ? (
                <Panel>
                  <h3>{topics[first.key].name}</h3>
                  <p className="hr-meta">
                    {first.hits} of {first.seen} {topics[first.key].denom}
                  </p>
                  <p>{topics[first.key].observed}</p>
                  <Examples
                    open={open}
                    finding={first}
                    subject={subject}
                    game={game}
                  />
                </Panel>
              ) : (
                <Empty>No comparable plays.</Empty>
              )}
              <Findings
                title="Other plays"
                subject={subject}
                findings={findings.slice(1)}
                observed
                game={game}
                open={open}
              />
              <Button onClick={() => open({ name: "opponent", id: side.id })}>
                Opponent brief · {side.name}
              </Button>
            </section>
          );
        })}
        {direct && (
          <div className="hr-stack">
            <Findings
              title={data.name}
              subject={{ kind: "matchup", id: direct.id }}
              findings={forGame(direct.findings, game)}
              game={game}
              open={open}
            />
            <Button
              onClick={() => open({ name: "match", id: direct.id, game })}
            >
              Head to head
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
