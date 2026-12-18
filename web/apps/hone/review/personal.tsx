import {
  Button,
  Empty,
  Field,
  JerseyDisc,
  ListRow,
  Options,
  Panel,
  RowList,
} from "../../../../packages/ui/src";
import {
  type Finding,
  isRisk,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneGame, Recap } from "../../../../src/team/coaching/view";
import {
  GameFigures,
  goalieLine,
  skaterLine,
} from "../../../brand/game-figures";
import { dayLabel, plural } from "../../../team/format";
import { HoneMark } from "../mark";
import { Control } from "./control";
import { Drill, Examples, Findings } from "./findings";
import {
  count,
  counter,
  type DateRow,
  firstShift,
  forGame,
  gameDates,
  observationTime,
  person,
  resolve,
  roleOf,
  type Subject,
  type Surface,
  scout,
} from "./model";

export function GamePicker({
  games,
  game,
  change,
  all,
}: {
  games: DateRow[];
  game?: string;
  change: (id?: string) => void;
  all?: string;
}) {
  if (!games.length) return null;
  if (games.length === 1 && games[0] && !all) {
    return (
      <p className="hr-meta">
        {games[0].title} · {dayLabel(games[0].at)}
      </p>
    );
  }
  return (
    <Field label="Game">
      <Options
        options={games.map((g) => ({
          id: g.id,
          name: `${dayLabel(g.at)} · ${g.title}`,
        }))}
        value={game ?? ""}
        empty={all}
        onChange={(e) => change(e.currentTarget.value || undefined)}
      />
    </Field>
  );
}

function Identity({
  name,
  number,
  self,
  detail,
}: {
  name: string;
  number?: string | number;
  self: boolean;
  detail?: string;
}) {
  return (
    <div className="hr-identity">
      {number != null && (
        <JerseyDisc
          number={number}
          size={40}
          variant={self ? "me" : "default"}
        />
      )}
      <div>
        <h2>{name}</h2>
        {detail && <p className="hr-meta">{detail}</p>}
      </div>
    </div>
  );
}

function Measured({ review }: { review: Recap }) {
  const net = review.role === "goalie";
  return (
    <section className="hr-tight">
      <h3>Video estimates</h3>
      <GameFigures
        items={[
          {
            label: net ? "In net" : "Ice time",
            value: observationTime(review.seconds),
          },
          ...(net
            ? []
            : [
                {
                  label: review.shifts === 1 ? "Shift" : "Shifts",
                  value: review.shifts,
                },
                { label: "Longest", value: observationTime(review.longest) },
              ]),
        ]}
      />
      <p>{review.plan.strength}</p>
    </section>
  );
}

function Official({ line }: { line: HoneGame["official"] }) {
  if (!line) return null;
  return (
    <section className="hr-tight">
      <h2>Official stats</h2>
      <GameFigures
        items={
          line.goalie
            ? goalieLine(line.saves, null, line.goalsAgainst)
            : skaterLine(line.goals, line.assists, line.points, line.pim)
        }
      />
    </section>
  );
}

function Coaching({
  surface,
  subject,
  prep = false,
  review,
  focus,
  game,
}: {
  surface: Surface;
  subject: Subject;
  prep?: boolean;
  review?: Recap;
  focus?: Finding;
  game?: string;
}) {
  const topic = focus && topics[focus.key];
  const plan = review?.plan;
  const heading = prep ? "First shift" : "Personal coaching";
  if (!plan && !topic) return <Empty>No confirmed observations yet.</Empty>;
  const drill = topic?.drill ?? review?.drill;
  return (
    <Panel>
      <h2 className="hr-identity">
        <HoneMark plus size={28} />
        {heading}
      </h2>
      {topic && focus && (
        <div className="hr-tight">
          <h3>{topic.name}</h3>
          <p>{topic.action}</p>
          <p className="hr-meta">
            {count(focus)} {topic.denom}
            {prep && " · Reviewed film"}
          </p>
        </div>
      )}
      {review && !prep && <Measured review={review} />}
      {plan && (
        <div className="hr-tight">
          {topic && <h3>{prep ? "Warm-up" : "On the replay"}</h3>}
          <p>{prep ? plan.before : plan.after}</p>
          {!topic && <p>{plan.during}</p>}
        </div>
      )}
      {focus && (
        <Examples
          open={surface.open}
          subject={subject}
          finding={focus}
          game={game}
        />
      )}
      {drill !== undefined && (
        <Drill practice={surface.practice} drill={drill} />
      )}
    </Panel>
  );
}

export function Preparation({ surface }: { surface: Surface }) {
  const { data, open } = surface;
  const game = data.next;
  if (!game) return <Empty>No upcoming game.</Empty>;
  const me = data.practice.self;
  const mine = game.unit.find((p) => p.self);
  const {
    role: eligible,
    goalie,
    focus,
    recap: review,
  } = firstShift(
    game,
    data.evidence?.personal ?? [],
    data.reviews?.filter((r) => r.personId === me?.id) ?? [],
  );
  const side = scout(data, game.opponent);
  const subject: Subject = { kind: "scout", id: game.opponent, goalie };
  const against =
    side?.findings.filter((f) => !goalie || counter(f.key, subject)) ?? [];
  const team = data.evidence?.team ?? [];
  const fallback =
    !focus && !review && !goalie && eligible === "skater" ? team[0] : undefined;

  return (
    <div className="hr-grid">
      <div className="hr-stack">
        <Identity
          self
          name={mine?.name ?? me?.name ?? data.name}
          number={mine?.number ?? me?.number}
          detail={[
            game.kind === "scrimmage" ? null : game.spot,
            game.title,
            dayLabel(game.startsAt),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        {game.unit.length > 1 && (
          <section className="hr-stack">
            <h2>Your unit</h2>
            <Panel className="hr-unit">
              {game.unit.map((p) => (
                <div key={`${p.position}-${p.number}-${p.name}`}>
                  <span className="hr-meta">{p.position}</span>
                  <JerseyDisc
                    size={40}
                    number={p.number}
                    variant={p.self ? "me" : "default"}
                  />
                  <strong>{p.name}</strong>
                </div>
              ))}
            </Panel>
          </section>
        )}
        <Coaching
          surface={surface}
          prep
          subject={{ kind: fallback ? "team" : "personal" }}
          review={review}
          focus={focus ?? fallback}
        />
      </div>
      <div className="hr-stack">
        {side && (
          <Findings
            title={`Against ${side.name}`}
            subject={subject}
            findings={against}
            open={open}
          />
        )}
        {!goalie && (
          <Findings
            title="Team cues"
            subject={{ kind: "team" }}
            findings={team.filter((f) => f !== fallback).slice(0, 3)}
            open={open}
          />
        )}
      </div>
    </div>
  );
}

export function Players({
  surface,
  game,
}: {
  surface: Surface;
  game?: string;
}) {
  const { data, open } = surface;
  const ids = new Set([
    ...(data.evidence?.players ?? []).map((p) => p.id),
    ...(data.reviews ?? []).map((r) => r.personId),
  ]);
  const list = [...ids]
    .flatMap((id) => {
      const info = person(data, id);
      const reviews = data.reviews?.filter((r) => r.personId === id) ?? [];
      const findings = resolve(data, { kind: "player", id }).findings ?? [];
      const dates = gameDates(findings, reviews).filter(
        (g) => !game || g.id === game,
      );
      const latest = dates[0];
      if (!info || !latest) return [];
      return [{ ...info, latest, games: dates.length }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return <Empty>No player reviews yet.</Empty>;
  return (
    <RowList label="Players" cells={{ lead: true, last: true }}>
      {list.map((p) => (
        <ListRow
          key={p.id}
          lead={<JerseyDisc number={p.number} size={40} />}
          name={p.name}
          meta={`${plural(p.games, "game")} · ${dayLabel(p.latest.at)}`}
          open={
            <button
              type="button"
              onClick={() => open({ name: "review", player: p.id, game })}
            />
          }
        />
      ))}
    </RowList>
  );
}

export function PlayerReview({
  surface,
  player,
  game,
}: {
  surface: Surface;
  player?: string;
  game?: string;
}) {
  const { data, staff, open, select, report } = surface;
  const id = staff ? player : data.practice.self?.id;
  const self = staff ? (id ? person(data, id) : undefined) : data.practice.self;
  const subject: Subject =
    staff && id ? { kind: "player", id } : { kind: "personal" };
  const reviews = data.reviews?.filter((r) => r.personId === id) ?? [];
  const all = resolve(data, subject).findings ?? [];
  const last = staff ? null : data.last;
  const dates = gameDates(all, reviews);
  const reviewed = dates[0];
  if (last && !dates.some((g) => g.id === last.id)) {
    dates.push({ id: last.id, title: last.title, at: last.startsAt });
    dates.sort((a, b) => b.at - a.at);
  }
  const date = game ? dates.find((d) => d.id === game) : (reviewed ?? dates[0]);
  if (staff && (!id || !self)) return <Empty>Player review unavailable</Empty>;
  if (!date)
    return (
      <Empty>
        {game ? "Game review unavailable" : "No games to review yet."}
      </Empty>
    );
  const review = reviews.find((r) => r.gameId === date.id);
  const recent = date.id === last?.id ? last : null;
  const findings = forGame(all, date.id);
  const confirmed = review?.role ?? (findings[0] && roleOf(findings[0]));
  const role =
    confirmed === "goalie"
      ? "Goalie"
      : confirmed === "skater"
        ? "Skater"
        : undefined;
  const focus = findings.find((f) => roleOf(f) === confirmed);
  const rest = findings.filter((f) => f !== focus && roleOf(f) === confirmed);
  const improve = (f: Finding) =>
    isRisk(f.key) ? f.hits > 0 : f.hits < f.seen;
  const official = review ? review.official : recent?.official;
  const personal = !staff && (!!review || findings.length > 0);

  return (
    <div className="hr-grid">
      <div className="hr-stack">
        <Identity
          number={review?.number ?? self?.number}
          name={review?.name ?? self?.name ?? "My review"}
          self={!staff}
          detail={role}
        />
        <GamePicker
          games={dates}
          game={date.id}
          change={(game) => select({ name: "review", player, game })}
        />
        <Coaching
          surface={surface}
          subject={subject}
          review={review}
          focus={focus}
          game={date.id}
        />
        {id && (
          <Control times={data.evidence?.times} game={date.id} player={id} />
        )}
        <Official line={official ?? null} />
        {personal && (
          <Button onClick={() => report(date.id)}>Report a wrong jersey</Button>
        )}
      </div>
      <div className="hr-stack">
        <Findings
          title="Keep doing"
          subject={subject}
          game={date.id}
          findings={rest.filter((f) => !improve(f))}
          open={open}
        />
        <Findings
          title="Next game"
          subject={subject}
          game={date.id}
          findings={rest.filter(improve)}
          open={open}
        />
        {review && (
          <Panel title="Next practice">
            <p>{review.plan.drill}</p>
            <p className="hr-meta">{review.plan.measure}</p>
            {focus && topics[focus.key].drill !== review.drill && (
              <Drill practice={surface.practice} drill={review.drill} />
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}
