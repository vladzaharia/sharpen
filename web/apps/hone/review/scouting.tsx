import { Button, Empty, ListRow, RowList } from "../../../../packages/ui/src";
import { recordingDates } from "../../../../src/team/coaching/practice-reads";
import { benchCall } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  type ScoutProfile,
  topics,
} from "../../../../src/team/coaching/topics";
import { GameFigures } from "../../../brand/game-figures";
import { dayLabel, plural, stamp } from "../../../team/format";
import { sampleScope } from "../card";
import { Control } from "./control";
import {
  count,
  directGames,
  forGame,
  gameDates,
  matchup,
  meetings,
  type Surface,
  scout,
} from "./model";
import { GamePicker } from "./personal";
import { retained, tendencies } from "./report-model";
import { Plays, role, ScoutStyles } from "./tactics";

function RecentGames({ surface }: { surface: Surface }) {
  const games = meetings(surface.data.evidence?.scouts ?? []);
  if (!games.length) return null;
  const when = recordingDates(games.map((g) => g.at));
  return (
    <section className="hr-tight">
      <h2>Recent games</h2>
      <RowList label="Recent games" cells={{ last: true }}>
        {games.map((g) => {
          const clips = retained(g.sides.flatMap((s) => tendencies(s, g.id)));
          return (
            <ListRow
              key={g.id}
              item={g.id}
              name={`${g.sides[0]?.name} vs ${g.title}`}
              meta={[when(g.at), clips ? plural(clips, "clip") : undefined]
                .filter(Boolean)
                .join(" · ")}
              open={
                <button
                  type="button"
                  onClick={() => surface.open({ name: "meeting", game: g.id })}
                />
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}

function Figures({ games, findings }: { games: number; findings: Finding[] }) {
  const looks = findings.filter((f) => f.hits > 0).length;
  const clips = retained(findings);
  return (
    <GameFigures
      items={[
        { label: games === 1 ? "Game" : "Games", value: games },
        { label: looks === 1 ? "Finding" : "Findings", value: looks },
        { label: clips === 1 ? "Clip" : "Clips", value: clips },
      ]}
    />
  );
}

function NextOpponent({
  surface,
  side,
  at,
}: {
  surface: Surface;
  side: ScoutProfile;
  at: number;
}) {
  const { open } = surface;
  const report = { name: "opponent", id: side.id } as const;
  return (
    <section className="hr-tight">
      <h2>Upcoming opponent</h2>
      <div className="hr-spread">
        <h3>{side.name}</h3>
        <span className="hr-meta">{dayLabel(at, Date.now() / 1000)}</span>
      </div>
      <Figures games={side.played} findings={side.findings} />
      <Button variant="primary" onClick={() => open(report)}>
        Scouting report
      </Button>
      <RowList label={side.name} cells={{ last: true }}>
        {side.findings.slice(0, 3).map((f) => {
          const topic = topics[f.key];
          return (
            <ListRow
              key={f.key}
              item={f.key}
              name={
                <span className="hr-spread">
                  {topic.name}
                  <strong className="hr-count">{count(f)}</strong>
                </span>
              }
              meta={
                <>
                  <span className="hr-meta">
                    {topic.denom} · {sampleScope(f)}
                  </span>
                  <span className="hr-body">{topic.observed}</span>
                  <span className="hr-body">
                    <strong>{role(f.key)} · </strong>
                    {benchCall(f.key)}
                  </span>
                </>
              }
              open={
                <button
                  type="button"
                  onClick={() => open({ ...report, key: f.key })}
                />
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}

export function Scouting({ surface }: { surface: Surface }) {
  const { data, open } = surface;
  const scouts = data.evidence?.scouts ?? [];
  const next = data.next;
  const upcoming =
    next && (next.kind === "game" || next.kind === "playoff")
      ? scout(data, next.opponent)
      : undefined;
  const others = scouts.filter((s) => s !== upcoming);
  if (!scouts.length) return <Empty>No scouting reports yet.</Empty>;
  return (
    <div className="hr-grid">
      <ScoutStyles />
      {next && upcoming && (
        <NextOpponent surface={surface} side={upcoming} at={next.startsAt} />
      )}
      <div className="hr-stack">
        {others.length > 0 && (
          <section className="hr-tight">
            <h2>Opponents</h2>
            <RowList label="Opponents" cells={{ last: true }}>
              {others.map((s) => (
                <ListRow
                  key={s.id}
                  item={s.id}
                  name={s.name}
                  meta={`${plural(s.played, "game")} · ${plural(s.findings.length, "finding")} · ${dayLabel(s.last, Date.now() / 1000)}`}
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
        )}
        {upcoming && <RecentGames surface={surface} />}
      </div>
      {!upcoming && <RecentGames surface={surface} />}
    </div>
  );
}

function ByGame({
  surface,
  side,
  focus,
}: {
  surface: Surface;
  side: ScoutProfile;
  focus?: Finding;
}) {
  const dates = gameDates(side.findings);
  const when = recordingDates(dates.map((d) => d.at));
  return (
    <section className="hr-tight">
      <h2>By game</h2>
      {focus && <h3>{topics[focus.key].name}</h3>}
      <RowList label="By game" cells={{ last: true }}>
        {dates.map((date) => {
          const row = focus?.games.find((g) => g.id === date.id);
          const others = tendencies(side, date.id);
          const clips = focus ? (row?.clips.length ?? 0) : retained(others);
          return (
            <ListRow
              key={date.id}
              item={date.id}
              name={
                <span className="hr-spread">
                  <span>
                    {when(date.at)} · vs {date.title}
                  </span>
                  {row && row.seen > 0 && (
                    <strong className="hr-count">{count(row)}</strong>
                  )}
                </span>
              }
              meta={
                <>
                  {row?.seen ? (
                    <meter
                      aria-hidden="true"
                      min={0}
                      max={row.seen}
                      value={row.hits}
                    />
                  ) : null}
                  <span className="hr-meta">
                    {[
                      focus &&
                        (!row
                          ? "No observations"
                          : row.unclear
                            ? `${row.unclear} unclear${row.seen ? ", excluded" : ""}`
                            : ""),
                      !focus &&
                        plural(
                          others.filter((f) => f.hits > 0).length,
                          "finding",
                        ),
                      clips ? plural(clips, "clip") : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </>
              }
              open={
                <button
                  type="button"
                  onClick={() =>
                    surface.open({
                      name: "opponent",
                      id: side.id,
                      game: date.id,
                      key: row?.seen ? focus?.key : undefined,
                    })
                  }
                />
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}

export function Opponent({
  surface,
  id,
  game,
  selected,
  lead,
}: {
  surface: Surface;
  id: string;
  game?: string;
  selected?: Metric | null;
  lead?: Metric;
}) {
  const { data, open, select } = surface;
  const side = scout(data, id);
  if (!side) return <Empty>Scouting report unavailable</Empty>;
  const dates = gameDates(side.findings);
  const subject = { kind: "scout", id } as const;
  const direct = matchup(data, id);
  const headToHead =
    direct && directGames(direct).some((g) => !game || g.id === game);
  const rows = tendencies(side, game, lead);
  const focus =
    selected === undefined ? rows[0] : rows.find((f) => f.key === selected);
  const bench =
    !game &&
    data.next?.opponent === id &&
    (data.next.kind === "game" || data.next.kind === "playoff");
  const change = (game?: string) => {
    const carry =
      focus && tendencies(side, game).some((f) => f.key === focus.key);
    const key = carry ? focus?.key : undefined;
    select({ name: "opponent", id, game, key, lead: key });
  };
  if (game && !dates.some((d) => d.id === game))
    return (
      <>
        <Empty>Game unavailable</Empty>
        <Button onClick={() => change()}>All games</Button>
      </>
    );
  return (
    <>
      <ScoutStyles />
      <div className="hs-heading">
        <div className="hr-spread">
          <div className="hr-tight">
            <h2>{side.name}</h2>
            {!game && (
              <span className="hr-meta">
                Through {dayLabel(side.last, Date.now() / 1000)}
              </span>
            )}
          </div>
          {bench && (
            <Button onClick={() => open({ name: "prep", phase: 1 })}>
              Bench cues
            </Button>
          )}
        </div>
        <GamePicker games={dates} all="All games" game={game} change={change} />
      </div>
      <div className="hr-grid hs-report">
        <div className="hr-stack">
          <section className="hr-tight">
            <h2>How to counter</h2>
            {selected && !focus && <Empty>Finding unavailable</Empty>}
            {rows.length ? (
              <Plays
                key={game}
                surface={surface}
                label={side.name}
                items={rows.map((finding) => ({ finding, subject, game }))}
                selected={focus?.key ?? null}
                choose={(key) =>
                  select({ name: "opponent", id, game, key, lead })
                }
              />
            ) : (
              <Empty>No clear observations in this game.</Empty>
            )}
          </section>
        </div>
        <div className="hr-stack">
          <Figures games={game ? 1 : side.played} findings={rows} />
          <div className="hs-links">
            {game && (
              <Button onClick={() => open({ name: "meeting", game })}>
                Game review
              </Button>
            )}
            {headToHead && (
              <Button onClick={() => open({ name: "match", id, game })}>
                Head to head · {data.name}
              </Button>
            )}
          </div>
          {!game && <ByGame surface={surface} side={side} focus={focus} />}
        </div>
      </div>
    </>
  );
}
export function Meeting({
  surface,
  game,
  reads,
}: {
  surface: Surface;
  game: string;
  reads?: Record<string, Metric | null>;
}) {
  const { data, open, select } = surface;
  const meeting = meetings(data.evidence?.scouts ?? []).find(
    (g) => g.id === game,
  );
  if (!meeting) return <Empty>Game unavailable</Empty>;
  const direct = data.evidence?.matchups.find(
    (m) =>
      meeting.sides.some((side) => side.id === m.id) &&
      directGames(m).some((g) => g.id === game),
  );
  const ours = forGame(direct?.findings ?? [], game);
  const selectFor = (id: string) => (key: Metric | null) =>
    select({ name: "meeting", game, reads: { ...reads, [id]: key } });
  const two = meeting.sides.length > 1 || ours.length > 0;
  return (
    <>
      <ScoutStyles />
      <div className="hr-spread">
        <span className="hr-meta">
          {stamp(meeting.at, Date.now() / 1000)}
          {!two && ` · vs ${meeting.title}`}
        </span>
        {direct && (
          <Button onClick={() => open({ name: "match", id: direct.id, game })}>
            Head to head
          </Button>
        )}
      </div>
      <Control times={data.evidence?.times} game={game} />
      <div className={two ? "hr-grid hs-sides" : "hr-stack"}>
        {meeting.sides.map((side) => {
          const findings = tendencies(side, game);
          const subject = { kind: "scout", id: side.id } as const;
          return (
            <section key={side.id} className="hr-tight">
              <div className="hr-spread hs-side">
                <h2>{side.name}</h2>
                <Button
                  aria-label={`Scouting report · ${side.name}`}
                  onClick={() =>
                    open({
                      name: "opponent",
                      id: side.id,
                      game,
                      key: reads?.[side.id] ?? undefined,
                    })
                  }
                >
                  Scouting report
                </Button>
              </div>
              {findings.length ? (
                <Plays
                  surface={surface}
                  label={side.name}
                  selected={reads?.[side.id]}
                  choose={selectFor(side.id)}
                  items={findings.map((finding) => ({
                    finding,
                    subject,
                    game,
                  }))}
                />
              ) : (
                <Empty>No clear observations in this game.</Empty>
              )}
            </section>
          );
        })}
        {direct && ours.length > 0 && (
          <section className="hr-tight">
            <h2 className="hs-side">{data.name}</h2>
            <Plays
              surface={surface}
              label={data.name}
              selected={reads?.ours}
              choose={selectFor("ours")}
              items={ours.map((finding) => ({
                finding,
                subject: { kind: "matchup", id: direct.id },
                game,
              }))}
            />
          </section>
        )}
      </div>
    </>
  );
}
