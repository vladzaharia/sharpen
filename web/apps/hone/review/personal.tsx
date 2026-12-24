import {
  Button,
  Empty,
  Field,
  JerseyDisc,
  ListRow,
  Options,
  Panel,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import { spacingReview } from "../../../../src/team/coaching/position-review";
import { decisionExample } from "../../../../src/team/coaching/practice-reads";
import { count, unitOf } from "../../../../src/team/coaching/reads";
import {
  shirtColors,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import {
  reviewHistory,
  reviewRange,
} from "../../../../src/team/coaching/review-summary";
import {
  linkedSession,
  reviewColor,
  skatingReview,
} from "../../../../src/team/coaching/skating-review";
import {
  type Finding,
  isRisk,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneGame, Recap } from "../../../../src/team/coaching/view";
import { filmFacts } from "../../../../src/team/film-facts";
import { viewerFirst } from "../../../../src/team/viewer-first";
import { previewDrill } from "../../../../src/training/practice";
import {
  GameFigures,
  goalieLine,
  skaterLine,
} from "../../../brand/game-figures";
import { RinkPlace } from "../../../rinks/place";
import { plural, stamp } from "../../../team/format";
import { clubDates, clubDay } from "../club-zone";
import { opportunityFor } from "../learning";
import { PlayerSpacing } from "../observations";
import { coachingSetup, drillFor } from "../training-choice";
import { Control } from "./control";
import { Drill, Examples, Findings, FindingTitle } from "./findings";
import { GameCues } from "./focus";
import { IceDetails, Measured } from "./measurements";
import {
  counter,
  type DateRow,
  forGame,
  gameDates,
  observationTime,
  person,
  playerReplay,
  resolve,
  reviewJersey,
  roleOf,
  type Subject,
  type Surface,
} from "./model";
import { myOpenIce, Overall } from "./overall";
import styles from "./personal.css?url";
import { ScrimmageFilm } from "./scrimmage-film";
import { ReviewShifts, SkatingAdvice, skatingChoice } from "./skating";

function PersonalStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-personal" />
  ) : null;
}

export function GamePicker({
  games,
  game,
  change,
  all,
  overall,
  showLabel,
  disabled,
  zone,
}: {
  zone?: string;
  games: DateRow[];
  game?: string;
  change: (id?: string) => void;
  all?: string;
  overall?: boolean;
  showLabel?: boolean;
  disabled?: boolean;
}) {
  if (!games.length) return null;
  if (games.length === 1 && games[0] && !all && !overall) {
    return (
      <p className="hr-meta">
        {games[0].title} · {stamp(games[0].at, Date.now() / 1000, zone)}
      </p>
    );
  }
  const when = clubDates(games.map((g) => g.at));
  if (!all) {
    return (
      <SelectField
        label="Game"
        hideLabel={!showLabel}
        disabled={disabled}
        options={[
          ...(overall ? [{ value: "", label: "Overall" }] : []),
          ...games.map((g) => ({
            value: g.id,
            label: `${when(g.at, Date.now() / 1000)} · ${g.title}`,
          })),
        ]}
        value={game ?? ""}
        onValueChange={(id) => change(id || undefined)}
      />
    );
  }
  return (
    <Field label="Game">
      <Options
        options={games.map((g) => ({
          id: g.id,
          name: `${when(g.at, Date.now() / 1000)} · ${g.title}`,
        }))}
        value={game ?? ""}
        empty={all}
        onChange={(e) => change(e.currentTarget.value || undefined)}
      />
    </Field>
  );
}

export function GameRink({
  data,
  game,
}: {
  data: Surface["data"];
  game: string;
}) {
  const rink = [data.next, data.last].find((g) => g?.id === game)?.rink;
  return rink ? (
    <span className="hr-meta hr-scope">
      <RinkPlace rink={rink}>{rink}</RinkPlace>
    </span>
  ) : null;
}

function Identity({
  name,
  number,
  self,
  spot,
  detail,
}: {
  name: string;
  number?: string | number;
  self: boolean;
  spot?: string | null;
  detail?: string;
}) {
  return (
    <div className="hr-identity">
      {number != null && (
        <JerseyDisc
          number={number}
          size={48}
          variant={self ? "me" : "default"}
        />
      )}
      <div>
        <div className="hr-name">
          <h2>{name}</h2>
          {spot && <span className="hr-meta">{spot}</span>}
        </div>
        {detail && <p className="hr-meta">{detail}</p>}
      </div>
    </div>
  );
}

function Official({ line }: { line: HoneGame["official"] }) {
  if (!line) return null;
  return (
    <section className="hr-tight">
      <h3>Official stats</h3>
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
  focus,
  game,
  review,
}: {
  surface: Surface;
  subject: Subject;
  focus?: Finding;
  game: string;
  review?: Recap;
}) {
  if (!focus)
    return review ? (
      <Report surface={surface} review={review} />
    ) : (
      <Empty>No confirmed observations yet.</Empty>
    );
  const { key } = focus;
  const topic = topics[key];
  const goalie = counter(key, subject);
  const { action, drill } = goalie ?? topic;
  const setup = drillFor(key, !!goalie);
  const distinct =
    review?.drill === drill && setup?.detail !== coachingSetup(drill);
  const { row, clip } = decisionExample(focus, game) ?? {};
  const card = opportunityFor(surface.data, subject, key, game);
  return (
    <Panel className="hr-lead">
      <div className="hr-tight">
        <FindingTitle finding={focus} />
        <p className="hr-meta">
          {count(focus)} {unitOf(focus.key, focus.seen)}
        </p>
        <p className="hr-cue">{action}</p>
      </div>
      <div className="hr-lesson-actions">
        {row && clip && (
          <Button
            onClick={() =>
              surface.open({
                name: "film",
                subject,
                key,
                game: row.id,
                watch: clip.id,
              })
            }
          >
            Watch {observationTime(clip.at)}
          </Button>
        )}
        {card && surface.learn && (
          <Button onClick={() => surface.learn?.(card.id)}>
            Practice from film
          </Button>
        )}
        <Drill
          practice={surface.practice}
          drill={drill}
          setup={setup}
          group={distinct ? setup?.x.players : undefined}
        />
      </div>
      <div className="hr-tight hr-rule">
        {row && clip && (
          <p className="hr-meta">
            {teaching(key, clip.matched)} ·{" "}
            {clip.angle === "goalie" ? "Goalie view" : "Rink view"}
          </p>
        )}
        <p>
          {!clip?.matched && <strong>What counts · </strong>}
          {topic.observed}
        </p>
        {topic.more && <p className="hr-meta">{topic.more}</p>}
        <Examples
          open={surface.open}
          subject={subject}
          finding={focus}
          game={game}
        />
      </div>
    </Panel>
  );
}

function Report({
  review,
  surface,
  focus,
}: {
  review: Recap;
  surface: Surface;
  focus?: Finding;
}) {
  const { plan, drill } = review;
  const card =
    !surface.staff &&
    surface.data.learning?.cards.find(
      (c) => c.source === "report" && c.samples[0]?.game === review.gameId,
    );
  const repeated = focus && topics[focus.key].drill === drill;
  const same = repeated && drillFor(focus.key)?.detail === coachingSetup(drill);
  return (
    <Panel>
      <div className="hr-tight">
        <h2>Film report</h2>
        {review.focus && <p>{review.focus}</p>}
        <p>{plan.strength}</p>
        <p>
          <strong>On the replay · </strong>
          {plan.after}
        </p>
        <p>{plan.during}</p>
      </div>
      <div className="hr-tight hr-rule">
        <h3>Next practice</h3>
        <p>{plan.drill}</p>
        <p className="hr-meta">{plan.measure}</p>
      </div>
      {card && surface.learn && (
        <Button onClick={() => surface.learn?.(card.id)}>
          Practice this report
        </Button>
      )}
      {!same && (
        <Drill
          practice={surface.practice}
          drill={drill}
          group={repeated ? previewDrill(drill)?.players : undefined}
        />
      )}
    </Panel>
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
      const jersey = reviewJersey(dates, findings, reviews, info.number);
      return [{ id, name: info.name, jersey, latest, games: dates.length }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return <Empty>No player reviews yet.</Empty>;
  return (
    <RowList label="Players" cells={{ lead: true, last: true }}>
      {viewerFirst(list, (p) => p.id === data.practice.self?.id).map((p) => (
        <ListRow
          key={p.id}
          lead={<JerseyDisc number={p.jersey?.number} size={40} />}
          name={p.name}
          meta={
            <>
              {p.jersey && (
                <span className="sr-only">#{p.jersey.number} · </span>
              )}
              {[p.jersey?.color, plural(p.games, "game"), clubDay(p.latest.at)]
                .filter(Boolean)
                .join(" · ")}
            </>
          }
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
  const { data, staff, open, select, report, reports } = surface;
  const id = staff ? player : data.practice.self?.id;
  const self = staff ? (id ? person(data, id) : undefined) : data.practice.self;
  const subject: Subject =
    staff && id ? { kind: "player", id } : { kind: "personal" };
  const reviews =
    reports?.reviews ??
    reviewHistory(data, staff)?.filter((r) => r.personId === id) ??
    [];
  const all =
    reports?.readings ??
    resolve(data, subject).findings?.filter(
      (f) => f.seen > 0 && topics[f.key].kind !== "scout",
    ) ??
    [];
  const last = staff || reports?.goalies ? null : data.last;
  const reviewed = gameDates(all, reviews);
  const dates = [...reviewed];
  if (last && !dates.some((g) => g.id === last.id)) {
    dates.push({ id: last.id, title: last.title, at: last.startsAt });
    dates.sort((a, b) => b.at - a.at);
  }
  if (staff && (!id || !self)) return <Empty>Player review unavailable</Empty>;
  const header = (name: string, detail?: string, date?: DateRow) => {
    const jersey = reviewJersey(
      date ? [date] : reviewed,
      all,
      reviews,
      self?.number,
    );
    const recap = date && reviews.find((r) => r.gameId === date.id);
    const session = recap && linkedSession(surface, recap);
    const sweater = session && recap && reviewColor(surface, session, recap);
    const color =
      jersey?.color ??
      (jersey && validColor(sweater) ? shirtColors[sweater] : undefined);
    const place = date && <GameRink data={data} game={date.id} />;
    return (
      <header className="hr-grid hr-bio">
        {reports?.picker || (
          <div className="hr-spread">
            <Identity
              number={jersey?.number}
              name={name}
              self={!staff}
              detail={[color, detail].filter(Boolean).join(" · ")}
            />
            {place}
          </div>
        )}
        <GamePicker
          showLabel={!!reports?.picker}
          disabled={surface.busy}
          games={dates}
          overall={!!reviewed.length}
          game={date?.id}
          change={(game) => select({ name: "review", player, game })}
        />
        {reports?.picker && (
          <span className="hr-meta hr-scope">
            {[date && jersey && `#${jersey.number}`, color, detail]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {reports?.picker && place}
      </header>
    );
  };
  if (!game && reviewed.length) {
    const range = reviewRange(reviewed);
    return (
      <div className="hr-grid hr-personal">
        <PersonalStyles />
        {header(self?.name ?? reviews[0]?.name ?? "Player", range)}
        <Overall
          subject={subject}
          reviews={reviews}
          findings={all}
          dates={reviewed}
          surface={surface}
        />
      </div>
    );
  }
  const date = game ? dates.find((d) => d.id === game) : dates[0];
  const openIce = !game && !reviewed.length ? myOpenIce(surface) : null;
  if (!date && openIce)
    return (
      <div className="hr-grid hr-personal">
        <PersonalStyles />
        {reports?.picker}
        {openIce}
      </div>
    );
  if (!date)
    return (
      <Empty>
        {game ? "Game review unavailable" : "No games to review yet."}
      </Empty>
    );
  const review = reviews.find((r) => r.gameId === date.id);
  const destination = playerReplay(data, staff, date.id, review);
  const facts = review && filmFacts(review);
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
  const session = review && linkedSession(surface, review);
  const skating =
    session && review && !focus
      ? skatingChoice(skatingReview(surface, [review]), surface)
      : undefined;
  const spacing = session && review && spacingReview(surface, [review]);
  const chart =
    session &&
    review &&
    !focus &&
    surface.visit &&
    session.skaters.some(
      (p) => p.number === review.number && p.shiftStarts.length,
    );
  const onReport =
    !staff && (!!review || findings.length > 0) && report(date.id);

  return (
    <div className="hr-grid hr-personal">
      <PersonalStyles />
      {header(review?.name ?? self?.name ?? "Player", role, date)}
      {!chart && (review || official) && (
        <div className="hr-grid hr-overview">
          {review && facts && (
            <Measured key={review.gameId} review={review} facts={facts} />
          )}
          <Official line={official ?? null} />
        </div>
      )}
      <div className="hr-stack">
        {!staff && <GameCues surface={surface} game={date.id} />}
        {skating && <SkatingAdvice dated skating={skating} surface={surface} />}
        {surface.replay && destination && (
          <div className="hr-lesson-actions">
            <Button onClick={() => surface.replay?.(destination)}>
              Watch replay
            </Button>
            {session && surface.visit && (
              <Button
                onClick={() =>
                  surface.visit?.({
                    page: "scrimmages",
                    game: session.date,
                    detail: String(review?.number),
                    followMine: !staff,
                  })
                }
              >
                Shift chart
              </Button>
            )}
          </div>
        )}
        {!skating && (
          <Coaching
            surface={surface}
            subject={subject}
            focus={focus}
            review={review}
            game={date.id}
          />
        )}
        {spacing && <PlayerSpacing dated report={spacing} surface={surface} />}
        {onReport && (
          <Button variant="quiet" onClick={onReport}>
            Report a wrong jersey
          </Button>
        )}
      </div>
      <div className="hr-stack hr-skating">
        {openIce}
        {chart && review && facts && session && (
          <>
            <Measured review={review} facts={facts} chart />
            <ReviewShifts
              session={session}
              number={review.number}
              examples={skating?.examples ?? []}
              surface={surface}
            />
          </>
        )}
        {session && (
          <ScrimmageFilm
            key={`film-${date.id}`}
            session={session}
            surface={surface}
            linkedNumber={review?.number}
          />
        )}
        {review && facts && (
          <IceDetails key={review.gameId} review={review} facts={facts} />
        )}
        {id && (
          <Control times={data.evidence?.times} game={date.id} player={id} />
        )}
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
        {focus && review && (
          <Report surface={surface} review={review} focus={focus} />
        )}
      </div>
    </div>
  );
}
