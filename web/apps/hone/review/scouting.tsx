import {
  Button,
  Empty,
  ListRow,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import {
  comparisonGames,
  goalieCounters,
} from "../../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  type ScoutProfile,
  topics,
} from "../../../../src/team/coaching/topics";
import { motion } from "../../../../src/training/motion";
import { dayLabel, plural } from "../../../team/format";
import { sampleScope } from "../card";
import { DrillPreview } from "../lesson/preview";
import { drillFor } from "../training-choice";
import { Control } from "./control";
import {
  count,
  directGames,
  forGame,
  matchup,
  meetings,
  type Subject,
  type Surface,
  scout,
} from "./model";
import styles from "./scouting.css?url";

export function ScoutStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-scouting" />
  ) : null;
}

export type Read = { finding: Finding; subject: Subject; game?: string };

export function role(key: Metric) {
  return motion[topics[key].scheme]?.show.role.replace(/^[A-Z0-9]+ · /, "");
}

export function DrillLink({
  surface,
  metric,
  goalie = false,
  target = false,
}: {
  surface: Surface;
  metric: Metric;
  goalie?: boolean;
  target?: boolean;
}) {
  const drill = drillFor(metric, goalie);
  if (!drill) return null;
  const { i, x, detail } = drill;
  return (
    <>
      <Button
        variant="quiet"
        className="hs-drill"
        onClick={() => surface.practice(i, detail)}
      >
        <DrillPreview x={x} />
        <span>
          {x.title}
          <span className="hr-meta">
            {x.players} · {x.minutes} min
          </span>
        </span>
      </Button>
      {target && (
        <p>
          <strong>Target</strong> · {x.target}
        </p>
      )}
    </>
  );
}

export function Sample({ finding, game }: Pick<Read, "finding" | "game">) {
  const scope = sampleScope(finding, !game);
  return (
    <p className="hr-meta">
      <strong className="hr-count">{count(finding)}</strong> ·{" "}
      {topics[finding.key].denom}
      {scope && <span className="hr-meta">{scope}</span>}
    </p>
  );
}

export function Plays({
  surface,
  label,
  items,
}: {
  surface: Surface;
  label: string;
  items: Read[];
}) {
  if (!items.length) return null;
  return (
    <>
      <ScoutStyles />
      <RowList label={label} className="hs-plays">
        {items.map(({ finding, subject, game }) => {
          const { key } = finding;
          const topic = topics[key];
          const scouting = subject.kind === "scout";
          const keeper = scouting && goalieCounters[key];
          const games = game
            ? finding.games.filter((g) => g.id === game)
            : comparisonGames(finding);
          const watch = game
            ? games[0]?.clips.find((c) => !scouting || c.matched)?.id
            : undefined;
          const clips = games.reduce((n, g) => n + g.clips.length, 0);
          const link = watch
            ? "Watch clip"
            : clips
              ? plural(clips, "clip")
              : "Examples";
          return (
            <li key={`${subject.kind}-${key}`}>
              <div className="hs-observation">
                <h3>
                  <Button
                    variant="quiet"
                    className="hs-open"
                    aria-label={`${topic.name} · ${link} · ${label}`}
                    onClick={() =>
                      surface.open({ name: "film", key, subject, game, watch })
                    }
                  >
                    <span>{topic.name}</span>
                    <span>{link}</span>
                  </Button>
                </h3>
                <Sample finding={finding} game={game} />
                {finding.hits > 0 && <p>{topic.observed}</p>}
              </div>
              <div className="hs-replies">
                <div className="hs-answer">
                  <strong>{role(key)}</strong>
                  <p>{topic.action}</p>
                  {scouting && topic.more && (
                    <p className="hr-meta">{topic.more}</p>
                  )}
                </div>
                <DrillLink surface={surface} metric={key} />
                {keeper && (
                  <>
                    <div className="hs-answer">
                      <strong>Goalie</strong>
                      <p>{keeper.action}</p>
                    </div>
                    <DrillLink surface={surface} metric={key} goalie />
                  </>
                )}
              </div>
            </li>
          );
        })}
      </RowList>
    </>
  );
}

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
    <section className="hr-tight">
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
  const opponent =
    next && (next.kind === "game" || next.kind === "playoff")
      ? scout(data, next.opponent)
      : undefined;
  const first = opponent?.findings[0];
  const others = first ? scouts.filter((side) => side !== opponent) : scouts;
  if (!scouts.length) return <Empty>No scouting reports yet.</Empty>;
  return (
    <div className="hr-grid">
      <div className="hr-stack">
        {next && opponent && first && (
          <section className="hr-tight">
            <h2>Upcoming opponent</h2>
            <Panel>
              <div className="hr-spread">
                <h3>{opponent.name}</h3>
                <span className="hr-meta">{dayLabel(next.startsAt)}</span>
              </div>
              <Plays
                surface={surface}
                label={opponent.name}
                items={[
                  {
                    finding: first,
                    subject: { kind: "scout", id: opponent.id },
                  },
                ]}
              />
              <Button
                variant="primary"
                onClick={() => open({ name: "opponent", id: opponent.id })}
              >
                Opponent brief
              </Button>
            </Panel>
          </section>
        )}
        {others.length > 0 && (
          <section className="hr-tight">
            <h2>Opponents</h2>
            <RowList label="Opponents" cells={{ last: true }}>
              {others.map((s) => (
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
        )}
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
  const subject = { kind: "scout", id } as const;
  return (
    <>
      <div className="hr-spread">
        <div className="hr-tight">
          <h2>{side.name}</h2>
          <p className="hr-meta">
            {plural(side.played, "game")} · Through {dayLabel(side.last)}
          </p>
        </div>
        {direct && directGames(direct).length > 0 && (
          <Button onClick={() => open({ name: "match", id })}>
            Head to head · {data.name}
          </Button>
        )}
      </div>
      <section className="hr-tight">
        <h2>How to counter</h2>
        <Plays
          surface={surface}
          label="Scouting"
          items={side.findings.map((finding) => ({ finding, subject }))}
        />
      </section>
      <RecentGames surface={surface} side={side} />
    </>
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
      <div className="hr-spread">
        <p className="hr-meta">
          {dayLabel(meeting.at)} · {meeting.sides[0]?.name} vs {meeting.title}
        </p>
        {direct && (
          <Button onClick={() => open({ name: "match", id: direct.id, game })}>
            Head to head
          </Button>
        )}
      </div>
      <Control times={data.evidence?.times} game={game} />
      {meeting.sides.map((side) => {
        const findings = forGame(side.findings, game).filter((f) => f.hits > 0);
        const subject = { kind: "scout", id: side.id } as const;
        return (
          <section key={side.id} className="hr-stack">
            <div className="hr-spread">
              <h2>{side.name}</h2>
              <Button
                aria-label={`Opponent brief · ${side.name}`}
                onClick={() => open({ name: "opponent", id: side.id })}
              >
                Opponent brief
              </Button>
            </div>
            {findings.length ? (
              <Plays
                surface={surface}
                label={side.name}
                items={findings.map((finding) => ({ finding, subject, game }))}
              />
            ) : (
              <Empty>No comparable plays.</Empty>
            )}
          </section>
        );
      })}
      {direct && (
        <section className="hr-stack">
          <h2>{data.name}</h2>
          <Plays
            surface={surface}
            label={data.name}
            items={forGame(direct.findings, game).map((finding) => ({
              finding,
              subject: { kind: "matchup", id: direct.id },
              game,
            }))}
          />
        </section>
      )}
    </>
  );
}
