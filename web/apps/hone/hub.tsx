import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, ListRow, Panel, RowList } from "../../../packages/ui/src";
import { MANAGE_FILM, UPLOAD_GOALIE_CLIP } from "../../../src/copy";
import type { LearningJump } from "../../../src/team/coaching/learning-types";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import {
  clipSources,
  profiles,
  trainingPosition,
} from "../../../src/team/coaching/practice-reads";
import { count, gameDates } from "../../../src/team/coaching/reads";
import {
  personalSession,
  reviewHistory,
  reviewRange,
} from "../../../src/team/coaching/review-summary";
import {
  scrimmageKey,
  sessionJersey,
} from "../../../src/team/coaching/scrimmage-types";
import { topics } from "../../../src/team/coaching/topics";
import { draftSummary } from "../../../src/team/smartmatch/reasons";
import { workouts } from "../../../src/training/away/presets";
import { quickSessions } from "../../../src/training/sessions";
import { goaliePace } from "../../../src/training/summary";
import { GameFigures } from "../../brand/game-figures";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { reviewedUnit, sampleScope } from "./card";
import {
  clock,
  type HubData,
  iceTime,
  type Screen,
  type Visit,
  when,
} from "./data";
import { Development, PositionPicker } from "./development";
import { DraftSheet } from "./draft";
import { sources } from "./focus/model";
import { DrillPreview } from "./lesson/preview";
import { Drills, Feature, PracticeLinks } from "./onice";
import { type Origin, useOrigin } from "./return";
import type { FilmExample } from "./review/model";
import { ReviewMatch } from "./scrimmages/match";
import { scoring } from "./scrimmages/score";
import { choices, setupCode } from "./training-choice";

export type HomeProps = {
  data: HubData;
  staff: boolean;
  go: (page: Screen, detail?: string, player?: string) => void;
  examples: (example: FilmExample) => void;
  jump?: (jump: LearningJump, study?: string) => void;
  visit?: (target: Visit) => void;
  send: (change: PracticeChange) => Promise<boolean>;
  busy: boolean;
  picker?: ReactNode;
  origin?: Origin;
};
type Selected = HomeProps & { selection: ReturnType<typeof choices> };
function GameFocus({ selection, go, staff, data, examples, jump }: Selected) {
  const { coach, lead, paired } = selection;
  if (!coach || !lead || !paired) return null;
  const { focus: f, example, study, suggested } = coach;
  const shared =
    study &&
    !suggested &&
    study.id === data.learning?.team?.id &&
    (staff || study.id !== data.learning?.personal?.id);
  const progress =
    !staff && !suggested && !shared && data.learning?.personal?.practice;
  const reading = study?.samples[0];
  const moment = reading?.jump;
  const reviewFirst = !!(suggested && moment && jump);
  const drill = (
    <Button
      variant={reviewFirst ? "secondary" : "primary"}
      onClick={() => go(lead.i, setupCode(lead.x))}
    >
      Open drill
    </Button>
  );
  const prep = coach.page === "prep";
  const game = prep
    ? data.next
    : study
      ? shared
        ? data.next
        : undefined
      : data.last;
  const { i, x } = lead;
  const subject = example?.subject.kind;
  const scope = [
    subject === "scout" ? "Opponent" : subject === "team" ? "Team" : undefined,
    f && sampleScope(f),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Panel className="hone-today">
      {game && (
        <p className="hone-meta">
          {[when(game.startsAt), game.title, !staff && game.spot]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {study && (
        <Button
          variant="quiet"
          className="hone-read"
          onClick={() => go("focus", shared ? "team" : study.id)}
        >
          <span>
            <strong>{study.title}</strong>
            <span className="hone-meta">
              {[
                suggested
                  ? study.source === "play" || study.source === "highlight"
                    ? `Team · ${sources[study.source]}`
                    : sources[study.source]
                  : shared
                    ? "Game focus"
                    : "My focus",
                !staff && reading?.shift && `During shift ${reading.shift}`,
                progress && (progress.ice || progress.solo || progress.away)
                  ? [
                      progress.ice && `${progress.ice} OnIce`,
                      progress.solo && `${progress.solo} solo`,
                      progress.away && `${progress.away} TrainAway`,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : reading && !shared && when(reading.startsAt),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </Button>
      )}
      {f && example && (
        <Button
          variant="quiet"
          className="hone-read"
          aria-label={[
            "History and examples",
            topics[f.key].name,
            scope,
            `${count(f)} ${reviewedUnit(f)}`,
            topics[f.key].denom,
          ]
            .filter(Boolean)
            .join(" · ")}
          onClick={() => examples(example)}
        >
          <span>
            <strong>{topics[f.key].name}</strong>{" "}
            <span className="hone-meta">{scope}</span>
          </span>{" "}
          <span className="hone-rate">
            <strong>{count(f)}</strong>{" "}
            <span className="hone-meta">{reviewedUnit(f)}</span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </Button>
      )}
      <p>{coach.cue}</p>
      <div className="hone-exercise">
        <DrillPreview x={x} className="hone-rink-map" />
        <div>
          <h2>{x.title}</h2>
          <span className="hone-meta">
            {x.minutes} min · {x.players}
            {x.selectedGoalie && ` · ${goaliePace(i)}`}
          </span>
        </div>
      </div>
      <div className="hone-feature-actions">
        {!reviewFirst && drill}
        {study ? (
          moment && jump ? (
            <Button
              variant={reviewFirst ? "primary" : "secondary"}
              onClick={() => jump(moment, study.id)}
            >
              {moment.kind === "report"
                ? "My review"
                : moment.kind === "replay"
                  ? "Watch play"
                  : "Watch clip"}
            </Button>
          ) : (
            <Button onClick={() => go("focus", study.id)}>View progress</Button>
          )
        ) : (
          <Button onClick={() => go(coach.page, prep ? undefined : game?.id)}>
            {prep
              ? staff
                ? "Opponent brief"
                : "Game prep"
              : staff
                ? "Game review"
                : "My review"}
          </Button>
        )}
        {reviewFirst && drill}
      </div>
    </Panel>
  );
}

export function ScrimmageList({
  data,
  go,
  staff,
  extended,
  featured,
}: HomeProps & { extended?: boolean; featured?: boolean }) {
  const sessions = data.scrimmages?.sessions;
  if (!sessions?.length) return null;
  const mine = staff
    ? []
    : sessions.flatMap((session) => {
        const skater = session.skaters.find(
          (s) => s.number === session.myNumber,
        );
        return skater ? [{ session, skater }] : [];
      });
  const linked = mine.length > 0;
  const visible = linked ? mine.map(({ session }) => session) : sessions;
  const seconds = mine.reduce((n, m) => n + m.skater.seconds, 0);
  const shifts = mine.reduce((n, m) => n + m.skater.shifts, 0);
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Scrimmages</h2>
        <Button
          variant="quiet"
          aria-label={staff ? "Scrimmages" : undefined}
          onClick={() => go("scrimmages")}
        >
          View all {sessions.length}
          <ArrowUpRight size={16} aria-hidden />
        </Button>
      </div>
      {!staff && data.scrimmages?.reviewRoster && (
        <ReviewMatch guild={data.guildId} />
      )}
      {featured && shifts > 0 ? (
        <GameFigures
          items={[
            { value: clock(seconds), label: "Total ice" },
            { value: shifts, label: shifts === 1 ? "Shift" : "Shifts" },
            { value: clock(Math.round(seconds / shifts)), label: "Avg shift" },
          ]}
        />
      ) : (
        mine.length >= 2 && (
          <div className="hone-ice-time">
            <strong>{clock(seconds)} on ice</strong>
            <span>
              {plural(shifts, "shift")} · {plural(mine.length, "scrimmage")}
            </span>
          </div>
        )
      )}
      <RowList
        className={linked ? undefined : "hone-scrimmage-list"}
        label={linked ? "My scrimmages" : "Recent scrimmages"}
        cells={{ lead: true, last: true }}
      >
        {visible.slice(0, linked ? 3 : extended ? 6 : 2).map((s) => {
          const me = !staff && s.skaters.find((p) => p.number === s.myNumber);
          const review =
            featured &&
            me &&
            reviewHistory(data, false)?.find(
              (r) => r.gameId === scrimmageKey(s.date),
            );
          return (
            <ListRow
              key={s.date}
              lead={<strong className="hone-score">{scoring(s).score}</strong>}
              name={`${when(s.startsAt)} · vs ${s.opponent}`}
              meta={
                me
                  ? `${sessionJersey(s, me.number)} · ${clock(me.seconds)} on ice · ${plural(me.shifts, "shift")}`
                  : `${clock(s.endsAt - s.startsAt)} of play · ${plural(s.skaters.length, "skater")}`
              }
              open={
                <button
                  type="button"
                  onClick={() =>
                    review
                      ? go("review", review.gameId)
                      : go("scrimmages", s.date)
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

function ReviewLinks({
  data,
  staff,
  go,
  visit,
  selection,
  featured,
}: Selected & { featured?: boolean }) {
  const { evidence: e } = data;
  const reviews = reviewHistory(data, staff);
  const games = gameDates(
    (staff ? e?.team : e?.personal) ?? [],
    staff ? [] : reviews,
  );
  const recent = games[0];
  const recap = !staff && reviews?.find((r) => r.gameId === recent?.id);
  const players = new Set([
    ...(reviews ?? []).map((r) => r.personId),
    ...(e?.players ?? []).map((p) => p.id),
  ]);
  const scouts = e?.scouts ?? [];
  const shown =
    !featured && selection.paired && !data.practice.plan?.drills.length
      ? selection.coach?.page
      : undefined;
  const prep =
    data.next &&
    (staff ||
      !data.practice.position ||
      !data.next.role ||
      data.next.role === data.practice.position) &&
    shown !== "prep" &&
    (selection.coach?.page === "prep" ||
      shown === "focus" ||
      data.next.spot ||
      staff);
  const personal =
    recent && (staff || !(shown === "review" && data.last?.id === recent.id));
  const reviewed = clipSources(data, staff).length > 0;
  const archive = data.scrimmages?.sessions;
  const summary = !!archive?.length && visit;
  const available = data.learning;
  const mine = staff ? undefined : available?.personal;
  const cue = available?.team;
  const current = staff ? cue : mine;
  const active = available?.cards.find((c) => c.id === current?.id);
  const more =
    !!available?.cards.length &&
    !(shown === "focus" && selection.coach?.study?.id === active?.id);
  const team =
    !staff &&
    cue &&
    available?.cards.find(
      (c) =>
        c.id === cue.id &&
        !(shown === "focus" && c.id === selection.coach?.study?.id),
    );
  if (
    !staff &&
    !prep &&
    !personal &&
    !reviewed &&
    !summary &&
    !data.replays?.length &&
    !more &&
    !team &&
    !available?.recap
  )
    return null;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>{staff ? "Team review" : "Film room"}</h2>
        {featured && personal && (
          <Button variant="primary" onClick={() => go("findings")}>
            My review
          </Button>
        )}
        {staff && <Button onClick={() => go("video")}>{MANAGE_FILM}</Button>}
      </div>
      <RowList
        label={staff ? "Team review" : "Film room"}
        cells={{ last: true }}
      >
        {more && available && (
          <ListRow
            name={
              active
                ? staff
                  ? "Game focus"
                  : "My focus"
                : staff
                  ? "Choose game focus"
                  : "Choose my focus"
            }
            meta={active?.title ?? plural(available.cards.length, "lesson")}
            open={
              <button
                type="button"
                onClick={() =>
                  go("focus", active?.id ?? available.cards[0]?.id)
                }
              />
            }
          />
        )}
        {team && (
          <ListRow
            name="Game focus"
            meta={team.title}
            open={<button type="button" onClick={() => go("focus", "team")} />}
          />
        )}
        {available?.recap && (
          <ListRow
            name="Last game’s focus"
            meta={available.recap.card.title}
            open={<button type="button" onClick={() => go("focus", "recap")} />}
          />
        )}
        {prep && data.next && (
          <ListRow
            name={staff ? "Opponent brief" : "Game prep"}
            meta={`${when(data.next.startsAt)} · ${data.next.title}`}
            open={<button type="button" onClick={() => go("prep")} />}
          />
        )}
        {!featured && recent && personal && (
          <ListRow
            name={staff ? "Team findings" : "My review"}
            meta={
              !staff && games.length > 1
                ? reviewRange(games)
                : [
                    when(recent.at),
                    recent.title,
                    recap && iceTime(recap),
                    recap &&
                      recap.role === "skater" &&
                      plural(recap.shifts, "shift"),
                  ]
                    .filter(Boolean)
                    .join(" · ")
            }
            open={
              <button
                type="button"
                onClick={() => (staff ? go("team") : go("findings"))}
              />
            }
          />
        )}
        {reviewed && (
          <ListRow
            name="Reviewed clips"
            open={<button type="button" onClick={() => go("watch")} />}
          />
        )}
        {summary && (
          <ListRow
            name="Scrimmage reviews"
            meta={reviewRange(
              archive.map((s) => ({
                id: scrimmageKey(s.date),
                at: s.startsAt,
                title: s.opponent,
              })),
            )}
            open={
              <button
                type="button"
                onClick={() =>
                  visit({
                    page: "findings",
                    filters: { subject: "recordings" },
                  })
                }
              />
            }
          />
        )}
        {data.replays?.[0] && (
          <ListRow
            name="Game replays"
            meta={`${plural(data.replays.length, "game")} · Latest ${when(data.replays[0].startsAt)}`}
            open={<button type="button" onClick={() => go("replays")} />}
          />
        )}
        <ListRow
          name="Open ice"
          meta="Stick and Puck · Drop-ins"
          open={<button type="button" onClick={() => go("ice")} />}
        />
        {staff && players.size > 0 && (
          <ListRow
            name="Player coaching"
            meta={plural(players.size, "player")}
            open={<button type="button" onClick={() => go("players")} />}
          />
        )}
        {staff && (
          <ListRow
            name="Scouting"
            meta={
              scouts.length === 1 && scouts[0]
                ? `${scouts[0].name} · ${plural(scouts[0].played, "game")}`
                : scouts.length
                  ? plural(scouts.length, "opponent")
                  : "No reports yet"
            }
            open={
              <button
                type="button"
                onClick={() =>
                  scouts.length ? go("scouting") : go("video", "scouting")
                }
              />
            }
          />
        )}
        {staff && !!e?.matchups.length && (
          <ListRow
            name="Head to head"
            meta={
              e.matchups.length === 1
                ? e.matchups[0]?.name
                : plural(e.matchups.length, "matchup")
            }
            open={<button type="button" onClick={() => go("matchups")} />}
          />
        )}
      </RowList>
    </section>
  );
}

function Games({ data, staff }: HomeProps) {
  const { next, last, draft } = data;
  const [opened, setOpened] = useState<string>();
  const review =
    staff && data.hone && next && draft
      ? JSON.stringify([next.id, draft.revision, draft.evidenceVersion])
      : undefined;
  const scope = useSearch({ strict: false });
  const params = scopedSearch(scope, data.guildId, { team: data.team });
  if (!next && !last) return null;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Games</h2>
        {staff ? (
          <Link
            className="button button--quiet"
            to="/apps/gameday/team/$view"
            params={{ view: "calendar" }}
            search={params}
          >
            Calendar
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        ) : (
          <Link
            className="button button--quiet"
            to={playerPaths.schedule}
            search={params}
          >
            Calendar
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        )}
      </div>
      <RowList label="Games" cells={{ last: true }}>
        {review && draft && (
          <ListRow
            name="Why these lines"
            meta={draftSummary(draft)}
            open={
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setOpened(review)}
              />
            }
          />
        )}
        {[next, last].map((g) =>
          g ? (
            <ListRow
              key={g.id}
              name={
                g === last
                  ? "Game report"
                  : (!staff && g.spot) || "Game details"
              }
              meta={`${when(g.startsAt)} · ${g.title}`}
              open={
                staff ? (
                  <Link
                    to="/apps/gameday/$gameId"
                    params={{ gameId: g.id }}
                    search={params}
                  />
                ) : (
                  <Link
                    to={playerPaths.game}
                    params={{ gameId: g.id }}
                    search={params}
                  />
                )
              }
            />
          ) : null,
        )}
      </RowList>
      {review && opened === review && next && draft && (
        <DraftSheet
          draft={draft}
          team={data.plus ? data.team : undefined}
          opponent={next.title}
          next={next.id}
          roster={data.draftRoster}
          onClose={() => setOpened(undefined)}
        >
          <Link
            className="button button--primary"
            to="/apps/gameday/$gameId"
            params={{ gameId: next.id }}
            search={scopedSearch(scope, data.guildId, {
              team: data.team,
              tab: "lineup",
            })}
          >
            Open lineup
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        </DraftSheet>
      )}
    </section>
  );
}

function Practice({
  data,
  staff,
  go,
  withPlan,
  shortcuts,
  starter,
}: HomeProps & { withPlan: boolean; shortcuts?: boolean; starter?: boolean }) {
  const { plan, shared, log } = data.practice;
  const strength = staff ? undefined : data.practice.strength;
  const role = !staff && data.practice.position;
  const sessions = role
    ? quickSessions.filter((q) => q.setup.goalie === (role === "goalie"))
    : quickSessions;
  const routines = role ? workouts.filter((w) => w.role === role) : workouts;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Practice</h2>
        <Button variant="quiet" onClick={() => go("basics")}>
          Basics
          <ArrowUpRight size={16} aria-hidden />
        </Button>
      </div>
      <RowList label="Practice" cells={{ last: true }}>
        {withPlan && (
          <ListRow
            name={staff ? "Group plan" : "My plan"}
            meta={plan ? `${plan.minutes} min` : "Solo, pairs or trios"}
            open={<button type="button" onClick={() => go("plan")} />}
          />
        )}
        {!staff && data.hone && data.plus && !starter && (
          <ListRow
            name="Skill plan"
            open={<button type="button" onClick={() => go("development")} />}
          />
        )}
        {shared.length > 0 && (
          <ListRow
            name="Shared plans"
            meta={plural(shared.length, "plan")}
            open={<button type="button" onClick={() => go("shared")} />}
          />
        )}
        {(shortcuts || staff) && (
          <ListRow
            name="OnIce sessions"
            meta={plural(sessions.length, "session")}
            open={<button type="button" onClick={() => go("sessions")} />}
          />
        )}
        {staff ? (
          <ListRow
            name="Drills"
            open={<button type="button" onClick={() => go("library")} />}
          />
        ) : (
          <ListRow
            name="Training log"
            meta={log[0] && `${when(log[0].at)} · ${log[0].minutes} min`}
            open={<button type="button" onClick={() => go("log")} />}
          />
        )}
        {shortcuts && !staff && (
          <ListRow
            name="TrainAway workouts"
            meta={plural(routines.length, "workout")}
            open={<button type="button" onClick={() => go("away")} />}
          />
        )}
        {!!strength?.plan?.length && (
          <ListRow
            name="Workout plan"
            meta={plural(strength.plan.length, "exercise")}
            open={<button type="button" onClick={() => go("away", "plan")} />}
          />
        )}
        {strength?.log[0] && (
          <ListRow
            name="Workout log"
            meta={`${when(strength.log[0].at)} · ${plural(strength.log.length, "workout")}`}
            open={<button type="button" onClick={() => go("away", "log")} />}
          />
        )}
      </RowList>
    </section>
  );
}

export function Hub(props: HomeProps) {
  const { data, staff, picker, go } = props;
  const selection = choices(data, staff);
  const plus = data.plus && data.hone;
  const plan = !!data.practice.plan?.drills.length;
  const focus = selection.paired && !plan;
  const archive = !!data.scrimmages?.sessions.length;
  const feature = plan || !plus || (!focus && !archive);
  const archiveFirst = archive && !feature && !focus;
  const start = plus && !staff && !plan && feature;
  const goalie = trainingPosition(data, staff) === "goalie";
  // Personal recordings belong together. The detailed analysis lives in My review.
  const personalArchive =
    plus &&
    !staff &&
    archive &&
    !plan &&
    (!focus || selection.coach?.suggested) &&
    reviewHistory(data, false)?.some(
      (r) => personalSession(props, r)?.routes?.length,
    );
  const practice = (
    <Practice
      {...props}
      withPlan={start || !feature}
      shortcuts={start || archiveFirst}
      starter={start}
    />
  );
  // With two blocks at left and no games at right, keep Practice beside Scrimmages.
  const besideArchive = archive && !archiveFirst && !data.next && !data.last;
  const root = useOrigin(props.origin);
  return (
    <div ref={root} className="app-content hone-hub" tabIndex={-1}>
      <header className="hone-heading">
        <h1>
          {plus
            ? staff
              ? "Team coaching"
              : "My coaching"
            : staff
              ? "Team practice"
              : "Training"}
        </h1>
        {picker}
        {plus && !staff && <PositionPicker {...props} />}
        {plus && !staff && data.practice.strength?.active && (
          <Button variant="primary" onClick={() => go("away", "active")}>
            Resume workout
          </Button>
        )}
      </header>
      {!plus && (
        <div className="hone-feature-actions">
          <Button onClick={() => go("onice")}>OnIce</Button>
          <Button onClick={() => go("goalies")}>Goalies</Button>
        </div>
      )}
      {personalArchive ? (
        <div className="hone-grid hone-dashboard hone-review-home">
          <div className="hone-column">
            <ReviewLinks {...props} selection={selection} featured />
            <Practice {...props} withPlan shortcuts />
          </div>
          <div className="hone-column">
            <ScrimmageList {...props} featured />
            <Games {...props} />
          </div>
        </div>
      ) : plus ? (
        <div className="hone-grid hone-dashboard">
          <div className="hone-column">
            {start ? (
              <Development {...props} />
            ) : feature ? (
              <Feature {...props} selection={selection} />
            ) : (
              focus && <GameFocus {...props} selection={selection} />
            )}
            {archive && <ScrimmageList {...props} extended={archiveFirst} />}
          </div>
          <div className="hone-column hone-film-links">
            {(staff || goalie) && (
              <div className="hone-feature-actions">
                <Button onClick={() => go("camera")}>
                  {UPLOAD_GOALIE_CLIP}
                </Button>
                {profiles(data, staff, true).length > 0 && (
                  <Button onClick={() => go("goalies", "findings")}>
                    Goalie review
                  </Button>
                )}
              </div>
            )}
            {start && practice}
            <ReviewLinks {...props} selection={selection} />
            <Games {...props} />
            {!start && besideArchive && practice}
          </div>
          {!start && !besideArchive && practice}
        </div>
      ) : (
        <>
          <Feature {...props} selection={selection} />
          <div className="hone-grid">
            <Drills {...props} selection={selection} />
            <PracticeLinks {...props} selection={selection} />
            <Games {...props} />
          </div>
        </>
      )}
    </div>
  );
}
