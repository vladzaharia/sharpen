import {
  ArrowRight,
  ChartColumn,
  CirclePlay,
  Clapperboard,
  ClipboardList,
  Shirt,
  Snowflake,
  TrendingUp,
  Users,
  Waypoints,
} from "lucide-react";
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
import {
  decisionExample,
  recordingDates,
} from "../../../../src/team/coaching/practice-reads";
import { briefing, sampleLabel } from "../../../../src/team/coaching/reads";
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
import { dayLabel, plural, stamp } from "../../../team/format";
import { opportunityFor } from "../learning";
import { PlayerSpacing } from "../observations";
import { coachingSetup, drillFor } from "../training-choice";
import { Control } from "./control";
import { Drill, Examples, Findings, FindingTitle } from "./findings";
import { GameCues } from "./focus";
import { type Also, ReviewFrame } from "./frame";
import { IceDetails, Measured } from "./measurements";
import {
  counter,
  type DateRow,
  forGame,
  gameDates,
  gameDays,
  observationTime,
  person,
  playerReplay,
  resolve,
  reviewJersey,
  roleOf,
  type Subject,
  type Surface,
  scout,
} from "./model";
import { myOpenIce, overallParts } from "./overall";
import styles from "./personal.css?url";
import { opponentCues } from "./preparation";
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
}: {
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
        {games[0].title} · {stamp(games[0].at, Date.now() / 1000)}
      </p>
    );
  }
  const when = recordingDates(games.map((g) => g.at));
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
            label: `${when(g.at)} · ${g.title}`,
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
          name: `${when(g.at)} · ${g.title}`,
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
  game?: string;
  review?: Recap;
}) {
  if (!focus)
    return review ? (
      <Report surface={surface} review={review} prep={!game} />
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
  // The prep count can cover multiple games, but never mix a practice clip
  // into that sample. A review has already been narrowed to its selected game.
  const { row, clip } = decisionExample(focus, game) ?? {};
  const card = opportunityFor(surface.data, subject, key, game);
  const cue =
    subject.kind === "team"
      ? "Team cue"
      : subject.kind === "scout"
        ? "Opponent cue"
        : topic.kind === "goalie"
          ? "In net"
          : "First shift";
  return (
    <Panel className="hr-lead">
      <div className="hr-tight">
        <FindingTitle finding={focus} />
        <p className="hr-meta">
          Reviewed {topic.denom}
          {!game && ` · ${sampleLabel(focus)}`}
          {focus.unclear > 0 && ` · ${focus.unclear} unclear, excluded`}
        </p>
        <p className="hr-cue">
          {!game && <strong>{cue} · </strong>}
          {action}
        </p>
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
            {!game &&
              ` · ${dayLabel(row.at, Date.now() / 1000)} · ${row.title}`}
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
  prep,
  focus,
}: {
  review: Recap;
  surface: Surface;
  prep?: boolean;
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
        {prep && (
          <p className="hr-meta">
            {dayLabel(review.startsAt, Date.now() / 1000)} · {review.title}
          </p>
        )}
        {!prep && review.focus && <p>{review.focus}</p>}
        {!prep && <p>{plan.strength}</p>}
        <p>
          <strong>{prep ? "Warm-up" : "On the replay"} · </strong>
          {prep ? plan.before : plan.after}
        </p>
        <p>{plan.during}</p>
      </div>
      {!prep && (
        <div className="hr-tight hr-rule">
          <h3>Next practice</h3>
          <p>{plan.drill}</p>
          <p className="hr-meta">{plan.measure}</p>
        </div>
      )}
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

export function Preparation({ surface }: { surface: Surface }) {
  const { data, open } = surface;
  const game = data.next;
  if (!game) return <Empty>No upcoming game.</Empty>;
  const me = data.practice.self;
  const mine = game.unit.find((p) => p.self);
  const brief = briefing(data, false);
  const goalie = brief?.role === "goalie";
  const focus = brief?.source === "personal" ? brief.focus : undefined;
  const review = brief?.recap;
  const opponent =
    brief?.counter &&
    opponentCues({
      surface,
      name: scout(data, game.opponent)?.name ?? game.title,
      subject: { kind: "scout", id: game.opponent, goalie, group: true },
      brief,
    });
  const alongside = brief?.source !== "scout" && opponent?.first;
  const unit = game.unit.length > 1 && (
    <section className="hr-tight">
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
  );

  return (
    <div className="hr-grid hr-personal">
      <PersonalStyles />
      <div className="hr-stack">
        <div className="hr-spread">
          <Identity
            self
            name={mine?.name ?? me?.name ?? data.name}
            number={mine?.number ?? me?.number}
            spot={game.kind === "scrimmage" ? null : game.spot}
            detail={`${game.title} · ${stamp(game.startsAt, Date.now() / 1000)}`}
          />
          <GameRink data={data} game={game.id} />
        </div>
        <GameCues surface={surface} game={game.id} />
        {brief?.source === "scout" ? (
          opponent?.first
        ) : (
          <Coaching
            surface={surface}
            subject={
              brief?.source === "team"
                ? { kind: "team", group: true }
                : { kind: "personal" }
            }
            focus={brief?.focus}
            review={review}
          />
        )}
        {!alongside && unit}
      </div>
      {alongside && unit && (
        <>
          {alongside}
          {unit}
        </>
      )}
      <div className="hr-stack">
        {!unit && alongside}
        {opponent?.rest}
        {!goalie && (
          <Findings
            title="Team cues"
            subject={{ kind: "team", group: true }}
            findings={(brief?.team ?? [])
              .filter((f) => f !== brief?.focus)
              .slice(0, 3)}
            open={open}
          />
        )}
        {focus && review && (
          <Report surface={surface} review={review} focus={focus} prep />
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
              {[
                p.jersey?.color,
                plural(p.games, "game"),
                dayLabel(p.latest.at, Date.now() / 1000),
              ]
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
  const missing = staff && (!id || !self);
  const overview = !game && reviewed.length > 0;
  const date = missing || overview ? undefined : dateOf(dates, game);
  const gone = missing || reports?.gone || (!!game && !date);
  const review = date && reviews.find((r) => r.gameId === date.id);
  const { visit } = surface;
  const links = (gone ? [] : (reports?.links ?? [])).map(
    (link): Also => ({ ...link, sign: link.coaching ? ClipboardList : Users }),
  );
  const openIce = myOpenIce(surface);
  const ice = openIce && {
    name: "My open ice",
    sign: Snowflake,
    body: openIce,
  };
  const day = gameDays(dates.map((d) => d.at));
  const frame = {
    positions: reports?.positions,
    picker:
      reports?.picker ||
      (staff && !gone && self && <strong>{self.name}</strong>),
    dates,
    overall: reviewed.length > 0,
    game: gone ? undefined : (date?.id ?? ""),
    day,
    busy: surface.busy,
    choose: (next?: string) => select({ name: "review", player, game: next }),
    watch: (key: Finding["key"], at: string, watch: string) =>
      open({ name: "film", subject, key, game: at, watch }),
    drill: reports?.drill,
  };
  const present = (rows: (Also | null | undefined | false)[]) =>
    rows.filter((row): row is Also => !!row);

  if (overview && !gone) {
    const parts = overallParts({
      subject,
      reviews,
      findings: all,
      dates: reviewed,
      surface,
    });
    const recent = reviewed[0];
    const replay = recent && playerReplay(data, staff, recent.id);
    return (
      <>
        <PersonalStyles />
        <ReviewFrame
          {...frame}
          fact={reviewRange(reviewed)}
          findings={all}
          empty={["No clear", "observations"]}
          act={
            surface.replay && replay
              ? { label: "Watch replay", go: () => surface.replay?.(replay) }
              : undefined
          }
          also={present([
            parts.skating && {
              name: "Skating",
              sign: Waypoints,
              fact: parts.shifts && plural(parts.shifts, "shift"),
              body: parts.skating,
            },
            {
              name: "Numbers",
              sign: ChartColumn,
              fact: plural(reviewed.length, "game"),
              body: parts.numbers,
            },
            parts.next && {
              name: "Follow-up",
              sign: TrendingUp,
              body: parts.next,
            },
            ice,
            ...links,
          ])}
        />
      </>
    );
  }
  if (!date || gone) {
    const replays =
      (!staff && !gone && visit && data.replays?.length) || undefined;
    return (
      <>
        <PersonalStyles />
        <ReviewFrame
          {...frame}
          findings={[]}
          empty={gone ? ["Recording", "unavailable"] : ["No film", "yet"]}
          act={
            gone
              ? missing
                ? undefined
                : { label: "Show reviews", go: () => frame.choose() }
              : visit &&
                (reports?.goalies
                  ? { label: "Open ice", go: () => visit({ page: "ice" }) }
                  : {
                      label: "OnIce sessions",
                      go: () => visit({ page: "onice" }),
                    })
          }
          also={present([
            !gone && ice,
            replays !== undefined && {
              name: "Game replays",
              sign: Clapperboard,
              fact: plural(replays, "game"),
              go: () => visit?.({ page: "replays" }),
            },
            ...links,
          ])}
        />
      </>
    );
  }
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
  const reads = findings.filter((f) => roleOf(f) === confirmed);
  const [focus, ...rest] = reads;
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
    visit &&
    session.skaters.some(
      (p) => p.number === review.number && p.shiftStarts.length,
    );
  const onReport =
    !staff && (!!review || findings.length > 0) && report(date.id);
  const jersey = reviewJersey([date], all, reviews, self?.number);
  const sweater = session && review && reviewColor(surface, session, review);
  const color =
    jersey?.color ??
    (jersey && validColor(sweater) ? shirtColors[sweater] : undefined);
  const watchReplay =
    surface.replay && destination
      ? { label: "Watch replay", go: () => surface.replay?.(destination) }
      : undefined;

  return (
    <>
      <PersonalStyles />
      <ReviewFrame
        {...frame}
        fact={dayLabel(date.at, Date.now() / 1000)}
        findings={reads}
        empty={["No clear", "observations"]}
        act={watchReplay}
        also={present([
          focus &&
            watchReplay && {
              name: watchReplay.label,
              sign: CirclePlay,
              go: watchReplay.go,
            },
          session &&
            visit &&
            destination &&
            surface.replay && {
              name: "Shift chart",
              sign: ArrowRight,
              go: () =>
                visit({
                  page: "scrimmages",
                  game: session.date,
                  detail: String(review?.number),
                  followMine: !staff,
                }),
            },
          (skating || spacing || chart) && {
            name: "Skating",
            sign: Waypoints,
            fact: skating && plural(skating.matches.length, "shift"),
            body: (
              <>
                {skating && (
                  <SkatingAdvice dated skating={skating} surface={surface} />
                )}
                {spacing && (
                  <PlayerSpacing dated report={spacing} surface={surface} />
                )}
                {chart && review && (
                  <ReviewShifts
                    session={session}
                    number={review.number}
                    examples={skating?.examples ?? []}
                    surface={surface}
                  />
                )}
              </>
            ),
          },
          {
            name: "Numbers",
            sign: ChartColumn,
            fact: jersey && `#${jersey.number}`,
            body: (
              <>
                <div className="hr-spread hr-bio">
                  <Identity
                    number={jersey?.number}
                    name={review?.name ?? self?.name ?? "Player"}
                    self={!staff}
                    detail={[color, role].filter(Boolean).join(" · ")}
                  />
                  <GameRink data={data} game={date.id} />
                </div>
                {review && facts && (
                  <Measured
                    key={review.gameId}
                    review={review}
                    facts={facts}
                    chart={!!chart}
                  />
                )}
                <Official line={official ?? null} />
                {review && facts && (
                  <IceDetails
                    key={`ice-${review.gameId}`}
                    review={review}
                    facts={facts}
                  />
                )}
                {id && (
                  <Control
                    times={data.evidence?.times}
                    game={date.id}
                    player={id}
                  />
                )}
              </>
            ),
          },
          (focus || review) && {
            name: "Follow-up",
            sign: TrendingUp,
            body: (
              <>
                {!staff && <GameCues surface={surface} game={date.id} />}
                {!skating && (
                  <Coaching
                    surface={surface}
                    subject={subject}
                    focus={focus}
                    review={review}
                    game={date.id}
                  />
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
              </>
            ),
          },
          session && {
            name: "Scrimmage film",
            sign: Clapperboard,
            body: (
              <ScrimmageFilm
                key={`film-${date.id}`}
                session={session}
                surface={surface}
                linkedNumber={review?.number}
              />
            ),
          },
          !game && !reviewed.length && ice,
          onReport && {
            name: "Report a wrong jersey",
            sign: Shirt,
            go: onReport,
          },
          ...links,
        ])}
      />
    </>
  );
}

const dateOf = (dates: DateRow[], game?: string) =>
  game ? dates.find((d) => d.id === game) : dates[0];
