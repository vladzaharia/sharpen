import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronRight,
  Dumbbell,
  LayoutGrid,
  Plus,
  Scissors,
  Send,
  Target,
  TrafficCone,
  TrendingUp,
  Tv,
  Upload,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  Chips,
  Crest,
  type CrestTeam,
  IconButton,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  DISC_GAMES,
  GAME_FOCUS,
  MANAGE_FILM,
  OPEN_ICE,
  REVIEWS,
  SCRIMMAGES,
  SKILL_PLAN,
  STRENGTH,
} from "../../../../src/copy";
import { resultWords } from "../../../../src/core/results";
import { evenings } from "../../../../src/team/coaching/evening";
import { clipSources } from "../../../../src/team/coaching/practice-reads";
import { keyOf } from "../../../../src/team/coaching/report-key";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { exercise } from "../../../../src/training/away/session";
import { activity } from "../../../../src/training/practice";
import { relatedSkill } from "../../../../src/training/skills";
import { PageBack } from "../../../shell/back";
import { plural } from "../../../team/format";
import { opponentTeam } from "../../player/shared";
import { clubDay, clubZone } from "../club-zone";
import { type HubData, type Opened, opened, type Visit } from "../data";
import date from "../date/date.css?url";
import {
  type DateSubject,
  dateVisit,
  subjectKey,
  subjectOf,
  watchVisit,
} from "../date/model";
import { DrillStill } from "../film";
import { FilmStyles } from "../film/styles";
import type { HomeProps } from "../hub";
import { ChooseClips } from "../learn/choose-clips";
import { useStep } from "../learn/step";
import { opportunityFor } from "../learning";
import { References, stopPlayback } from "../lesson";
import { iceStyle } from "../lesson/ice";
import { Choice, EVERY_DATE } from "../one/choice";
import { type Dated, dateChoice, dateName } from "../one/dates";
import { HalfSwitch } from "../one/half";
import { Head } from "../one/head";
import { Marks, Rail } from "../one/marks";
import { ownFilm, teamFilm } from "../one/own-film";
import { OwnMoments, OwnShifts } from "../one/own-shifts";
import { Row, Rows, Verdict } from "../one/row";
import { SkillWay } from "../one/skill";
import { Start } from "../one/start";
import { askPlan } from "../practice/asked";
import { canSave, draftOf, samePlan, toggleDrill } from "../practice/session";
import { answerWords } from "../replay/answer-words";
import { resultsQuery } from "../results";
import { type Origin, useOrigin } from "../return";
import { Cues } from "../review/clip-send";
import { clipsOf, type Seen } from "../review/clips";
import frame from "../review/frame.css?url";
import { observationTime, type ReviewProps } from "../review/model";
import { sendable, unsent } from "../review/sendable";
import { Strength, workOn } from "../strength";
import { coachingSetup, drillFor } from "../training-choice";
import { DateStill, DrillFilm, Film, Still } from "./film";
import {
  columnsOf,
  type FilmDate,
  habitDates,
  type List,
  reviewsModel,
  reviewsVisit,
} from "./model";
import css from "./reviews.css?url";
import { ReviewsWaiting } from "./waiting";

type Props = {
  data: HubData;
  /** A Captain or Alternate in Rally: the team, and its players beside it. */
  staff: boolean;
  visit: Visit;
  busy: boolean;
  offline: boolean;
  /** This reader has film as a goalie and as a skater. */
  both: boolean;
  /** The team's own crest, for a session among ourselves. */
  logo?: string;
  origin?: Origin;
  clip: ReviewProps["clip"];
  send: HomeProps["send"];
  /** Another side, half or habit: the way back stays where it was. */
  change: (visit: Visit) => void;
  go: (visit: Visit) => void;
  onBack: () => void;
};

type Findings = ReturnType<typeof reviewsModel>["findings"];
type Results = { games: Parameters<typeof opponentTeam>[0][] };

/** So many dates and clips stand open; the rest is one press away. */
const FEW = 4;

/** Drawn once the games are read: a date in the list wears their crests. */
export function Reviews(props: Props) {
  const { data, staff, visit, onBack } = props;
  const results = useQuery(resultsQuery(data.guildId, data.team, staff));
  // Neither a read held back without a signal nor one that failed is waited for.
  if (results.isLoading && !results.failureCount)
    return <ReviewsWaiting visit={visit} staff={staff} onBack={onBack} />;
  return <EveryDate {...props} results={results.data} />;
}

/** Every date of one subject at once: a habit, its clips and its drill. */
function EveryDate(props: Props & { results?: Results }) {
  const { results, data, staff, visit, busy, change, go, onBack } = props;
  const asked = visit.filters?.subject;
  const subject = useMemo(
    () => subjectOf(data, staff, asked),
    [data, staff, asked],
  );
  const { findings, reviews, counted, film } = useMemo(
    () => reviewsModel(data, subject),
    [data, subject],
  );
  const root = useOrigin(props.origin, visit.list && ".hone-reviews__film");
  const finding =
    findings.find((f) => f.key === visit.detail) ?? findings.at(0);
  const habit = finding?.key;
  const clips = useMemo(() => (finding ? clipsOf(finding) : []), [finding]);
  const [watched, watch] = useState<string>();
  const clip = clips.find((c) => c.id === watched) ?? clips.at(0);
  const todo = !!visit.half && !!habit;
  const paint = todo ? "plus" : "steel";
  const here = (more: Pick<Visit, "detail" | "half" | "role">) =>
    change(
      reviewsVisit(subject, {
        detail: visit.detail,
        half: visit.half,
        role: visit.role,
        ...more,
      }),
    );
  // A clip chosen in the table is shown where the clips are.
  const stage = useRef<HTMLElement>(null);
  const [shown, show] = useState(0);
  const pick = (id: string) => {
    watch(id);
    show((n) => n + 1);
  };
  useLayoutEffect(() => {
    if (shown) toStage(stage.current);
  }, [shown]);
  const leave = (next: Visit) => {
    stopPlayback();
    go(next);
  };

  const club = { name: data.name, logoUrl: props.logo };
  const [choosing, choose] = useState(false);
  const choices = clipSources(data, staff);
  const topic = habit && topics[habit];
  const goalie = data.practice.position === "goalie";
  const mine = subject.kind === "personal";
  // The shifts are a skater's. Who plays both sees them on that side.
  const shifts = useMemo(
    () =>
      props.both && goalie && mine ? [] : ownFilm({ data, staff }, subject),
    [data, staff, subject, props.both, goalie, mine],
  );
  /** With no play counted the shifts are the page. */
  const own = finding ? [] : shifts;
  /** The same for the team, which has no shifts of its own. */
  const ours = useMemo(
    () =>
      subject.kind === "team" && !finding && film.length
        ? teamFilm({ data, staff }, film)
        : undefined,
    [data, staff, subject, finding, film],
  );
  const played = ours?.moments ?? own;
  const other = own.length
    ? film.filter((d) => !own.some(({ game }) => game === d.id))
    : film;
  const inside = (view: Opened, next: Visit) => leave(opened(view, next));
  const filters = { subject: subjectKey(subject), topic: habit };
  const drill = habit && drillFor(habit);
  const skill = drill && relatedSkill(drill.i, goalie);
  const away = !staff && skill && data.plus ? exercise(skill.away) : undefined;
  const session = data.scrimmages?.sessions.at(0);
  const card = habit && opportunityFor(data, subject, habit);
  const plan = drill && planned(props, drill);
  /** The drills of the other habits, each once. */
  const strength =
    staff && subject.kind === "team"
      ? data.evidence?.strength?.ours
      : undefined;
  const others = [
    ...new Map(
      findings.flatMap(({ key }) => {
        const other = drillFor(key);
        return other && other.i !== drill?.i ? [[other.i, other] as const] : [];
      }),
    ).values(),
  ].slice(0, FEW - 1);

  return (
    <div
      className="hone-date hone-reviews"
      ref={root}
      tabIndex={-1}
      style={iceStyle}
      data-half={todo ? "todo" : "happened"}
    >
      <FilmStyles href={frame} />
      <FilmStyles href={date} />
      <FilmStyles href={css} />
      <PageBack onBack={onBack} disabled={busy} />
      <div className="hone-date__head">
        <Head
          id="hone-reviews"
          title={REVIEWS}
          name={REVIEWS}
          tone={todo ? "todo" : "happened"}
          end={
            <Choice
              label="Dates"
              value={null}
              all={EVERY_DATE}
              rows={film.map((d) => dateChoice(dressed(d, results, club)))}
              paint={paint}
              onChange={(id) => {
                const next = film.find((d) => d.id === id);
                if (next) leave(next.open);
              }}
            />
          }
          under={!staff && <Who {...{ props, subject }} />}
          bar={staff && <Sides change={change} busy={busy} />}
        >
          {habit && finding ? (
            <>
              <div className="hone-date__poster">
                <Poster
                  key={`${subject.kind}.${habit}`}
                  lines={[`${finding.hits} of ${finding.seen}`]}
                  as="h2"
                />
              </div>
              <div className="hone-reviews__habit">
                <Choice
                  label="Habits"
                  value={habit}
                  rows={findings.map((f) => ({
                    id: f.key,
                    name: topics[f.key].name,
                    end: `${f.hits} of ${f.seen}`,
                    fact: plural(f.games.filter((g) => g.seen).length, "date"),
                  }))}
                  paint={paint}
                  onChange={(id) => id && here({ detail: id })}
                />
                <Marks bare hits={finding.hits} seen={finding.seen} />
              </div>
              <HalfSwitch
                value={todo ? "todo" : "happened"}
                onChange={(next) => {
                  stopPlayback();
                  here({ half: next === "todo" ? "do" : undefined });
                }}
              />
              {todo ? (
                <Drill
                  key={goalie ? "goalie" : "skater"}
                  {...{ props, subject, habit, goalie, clip, leave }}
                />
              ) : (
                <Table
                  key={`${subject.kind}.${habit}`}
                  {...{ finding, clip, pick }}
                  results={results}
                  own={club}
                  open={(game) =>
                    leave(
                      dateVisit(subject, game, {
                        detail: habit,
                        role: visit.role,
                      }),
                    )
                  }
                />
              )}
            </>
          ) : own.length > 0 ? (
            <OwnShifts
              key={subjectKey(subject)}
              film={own}
              watch={mine ? "Watch my shifts" : "Watch shifts"}
              busy={busy}
              onWatch={leave}
              onDate={(game) => leave(dateVisit(subject, game))}
            />
          ) : ours ? (
            <TeamFilm {...{ staff, busy, leave }} film={ours} />
          ) : (
            <None {...{ props, subject, goalie, leave }} />
          )}
        </Head>
      </div>
      <div className="hone-date__below">
        {own.length > 0 && mine && <First {...{ props, goalie, leave }} />}
        <FilmList
          film={other}
          results={results}
          own={club}
          start={visit.list}
          open={leave}
        />
        {staff && (film.length > 0 || topic) && (
          <div>
            <Button onClick={() => leave({ page: "video" })}>
              <Upload aria-hidden /> {MANAGE_FILM}
            </Button>
          </div>
        )}
        {topic && topic.drill !== undefined && (
          <details className="hone-date__guides" onToggle={stopPlayback}>
            <summary>
              <BookOpen aria-hidden />
              Videos and guides
              <ChevronDown aria-hidden />
            </summary>
            <References i={topic.drill} x={drill?.x} />
          </details>
        )}
      </div>
      <div className="hone-date__aside">
        {mine && (
          <Cues
            surface={{ data, guild: data.guildId }}
            findings={findings}
            watch={(cue) => {
              here({ detail: cue.habit });
              pick(cue.clip);
            }}
          />
        )}
        {(clips.length > 0 || choices.length > 0 || played.length > 0) && (
          <section>
            <h2 className="hone-date__h">{finding ? "Every time" : "Clips"}</h2>
            {played.length > 0 && (
              <OwnMoments
                key={subjectKey(subject)}
                label="Clips"
                film={played}
                busy={busy}
                onWatch={leave}
              />
            )}
            {habit && (
              <Clips
                key={habit}
                {...{ clips, clip, habit, pick, stage }}
                load={props.clip}
                step={(next) => watch(next.id)}
              />
            )}
            {choices.length > 0 && (
              <Ways
                ways={[
                  {
                    label: "Choose clips",
                    sign: Scissors,
                    go: () => choose(true),
                  },
                ]}
              />
            )}
          </section>
        )}
        {finding && shifts.length > 0 && (
          <section>
            <h2 className="hone-date__h">Shifts</h2>
            <OwnMoments
              key={subjectKey(subject)}
              label="Shifts"
              film={shifts}
              busy={busy}
              onWatch={leave}
            />
          </section>
        )}
        {staff && todo && others.length > 0 && (
          <Drills {...{ props, leave }} drills={others} />
        )}
        {strength && (
          <section>
            <h2 className="hone-date__h">{STRENGTH.heading}</h2>
            <Strength block={strength} work={workOn(leave)} />
          </section>
        )}
        <section>
          <h2 className="hone-date__h">More from film</h2>
          <Ways
            ways={[
              // Beside the drill these stand under its button.
              staff &&
                !todo &&
                card && {
                  label: "Practice from film",
                  fact: drill && `${drill.x.minutes} min`,
                  sign: TrafficCone,
                  go: () => leave({ page: "focus", detail: card.id }),
                },
              staff &&
                !todo &&
                data.learning && {
                  label: GAME_FOCUS,
                  sign: Target,
                  go: () => leave(gameFocus(data, card?.id)),
                },
              staff &&
                !todo &&
                plan && {
                  label: plan.on ? "In group plan" : "Add to plan",
                  fact: drill?.x.title,
                  sign: plan.on ? Check : Plus,
                  off: busy || props.offline,
                  go: () => plan.press(leave),
                },
              (habit || reviews.length > 0) && {
                label: "Numbers",
                fact: mine && counted ? plural(counted, "game") : undefined,
                sign: ChartColumn,
                go: () =>
                  inside(
                    "numbers",
                    mine
                      ? { page: "findings", filters }
                      : { page: "team", detail: habit },
                  ),
              },
              (habit || reviews.length > 0) && {
                label: "Follow-up",
                sign: TrendingUp,
                go: () => inside("follow-up", { page: "coaching", filters }),
              },
              !goalie &&
                session && {
                  label: "Skaters and goals",
                  fact: clubDay(session.startsAt),
                  sign: Users,
                  go: () => leave({ page: "scrimmages", game: session.date }),
                },
              away && {
                label: away.title,
                fact: "TrainAway",
                sign: Dumbbell,
                go: () => leave({ page: "away", detail: away.id }),
              },
              !staff && {
                label: SKILL_PLAN,
                sign: Waypoints,
                go: () => leave({ page: "development" }),
              },
            ].filter((way) => !!way)}
          />
        </section>
      </div>
      {choosing && (
        <ChooseClips
          data={data}
          staff={staff}
          choices={choices}
          view={subject.kind}
          game={undefined}
          scored={(id) => endOf(id, results) ?? ""}
          onClose={() => choose(false)}
          onChoose={(next) => {
            choose(false);
            const whose = subjectOf(data, staff, next.subject);
            if (next.subject.startsWith("scout-"))
              leave(watchVisit(next.subject, next.game));
            else if (next.game) leave(dateVisit(whose, next.game));
            else if (whose.kind === "player")
              leave({ page: "players", player: keyOf(whose.id) });
            else change(reviewsVisit(whose));
          }}
        />
      )}
    </div>
  );
}

/** Into sight where it is not, and the next press of a key belongs to it. */
function toStage(stage: HTMLElement | null) {
  if (!stage) return;
  stage.focus({ preventScroll: true });
  const { top, bottom } = stage.getBoundingClientRect();
  if (top < 0 || bottom > window.innerHeight)
    stage.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
}

function endOf(id: string, results?: Results) {
  const { goalsFor, goalsAgainst, decidedIn } =
    results?.games.find((g) => g.id === id)?.result ?? {};
  return goalsFor != null && goalsAgainst != null
    ? resultWords(goalsFor, goalsAgainst, { decidedIn })
    : undefined;
}

/** A league game wears the other team's crest and how it ended, a session
 * among ourselves our own. */
function dressed(row: Dated, results: Results | undefined, own: CrestTeam) {
  if (row.session) return { ...row, crest: own };
  if (!results) return row;
  const game = results.games.find((g) => g.id === row.id);
  return {
    ...row,
    crest: game ? opponentTeam(game) : { name: dateName(row) },
    end: endOf(row.id, results),
  };
}

/** The team, or its players one by one: a place of its own. */
function Sides({ change, busy }: Pick<Props, "change" | "busy">) {
  return (
    <Slab
      label="Whose clips"
      buttons
      views
      disabled={busy}
      value="team"
      options={[
        { value: "team", label: "Team" },
        { value: "players", label: "Players" },
      ]}
      onChange={(next) => {
        if (next !== "players") return;
        stopPlayback();
        change({ page: "players" });
      }}
    />
  );
}

/** Whose film it is, where there is more than one to choose. */
function Who({
  props: { data, visit, busy, both, change },
  subject,
}: {
  props: Props;
  subject: DateSubject;
}) {
  if (!data.practice.self) return null;
  const role = data.practice.position ?? "skater";
  return (
    <Slab
      label="Whose clips"
      buttons
      disabled={busy}
      value={subject.kind === "team" ? "team" : both ? role : "me"}
      options={[
        ...(both
          ? [
              { value: "skater", label: "Skater" },
              { value: "goalie", label: "Goalie" },
            ]
          : [{ value: "me", label: "Me" }]),
        { value: "team", label: data.name },
      ]}
      onChange={(next) => {
        stopPlayback();
        change(
          reviewsVisit(
            next === "team" ? { kind: "team" } : { kind: "personal" },
            {
              half: visit.half,
              role: next === "goalie" || next === "skater" ? next : visit.role,
            },
          ),
        );
      }}
    />
  );
}

/** The habit date by date, with a clip to improve and one to repeat. */
function Table({
  finding,
  clip,
  results,
  own,
  pick,
  open,
}: {
  finding: Findings[number];
  clip?: Seen;
  results?: Results;
  own: CrestTeam;
  pick: (id: string) => void;
  open: (game: string) => void;
}) {
  const [whole, show] = useState(false);
  const rows = habitDates(finding);
  const columns = columnsOf(finding.key);
  return (
    <div className="hone-reviews__table" data-columns={columns.length}>
      <div className="hone-reviews__heads" aria-hidden>
        {columns.map((word) => (
          <span key={word}>{word}</span>
        ))}
      </div>
      <ul>
        {rows.slice(0, whole ? undefined : FEW).map((row) => {
          const { crest } = dressed(row, results, own);
          const name = dateName(row);
          const day = clubDay(row.at);
          return (
            <li key={row.id}>
              <button
                type="button"
                aria-label={`${name}, ${day}, ${row.hits} of ${row.seen}`}
                onClick={() => open(row.id)}
              >
                <span className="hone-reviews__crest">
                  {crest && <Crest team={crest} size={30} decorative />}
                </span>
                <span>
                  <b>{name}</b>
                  <small>{day}</small>
                </span>
              </button>
              {row.clips.map((seen, n) => (
                <span className="hone-reviews__cell" key={columns[n]}>
                  {seen && (
                    <button
                      type="button"
                      data-good={seen.matched || undefined}
                      aria-current={seen.id === clip?.id ? "true" : undefined}
                      aria-label={`${columns[n]}, ${observationTime(seen.item.at)}`}
                      onClick={() => pick(seen.id)}
                    >
                      <i aria-hidden>{seen.matched ? <Check /> : <X />}</i>
                      {observationTime(seen.item.at)}
                    </button>
                  )}
                </span>
              ))}
              <strong aria-hidden>
                {row.hits} of {row.seen}
              </strong>
            </li>
          );
        })}
      </ul>
      {!whole && rows.length > FEW && (
        <Button variant="quiet" onClick={() => show(true)}>
          All {rows.length} dates
        </Button>
      )}
    </div>
  );
}

type Part = {
  props: Props;
  subject: DateSubject;
  goalie: boolean;
  leave: (visit: Visit) => void;
};

type Setup = NonNullable<ReturnType<typeof drillFor>>;

const setupOf = ({ i, detail }: Setup) => ({
  page: i,
  detail: detail ?? coachingSetup(i),
});

/** Whether the plan has a drill, and the press that adds or takes it. */
function planned(
  { data, staff, send }: Pick<Props, "data" | "staff" | "send">,
  drill: Setup,
) {
  const { page: i, detail } = setupOf(drill);
  const saved = data.practice.plan;
  const net = !!detail?.endsWith("g");
  const plan = draftOf(saved, staff, net);
  const x = activity(i, Number(detail?.[0] ?? 0), net);
  const next = toggleDrill(plan, { i, x }, !saved);
  // A drill that would change the plan's own settings is added on its page.
  const fits =
    canSave(next) &&
    (!saved || samePlan({ ...plan, drills: next.drills }, next));
  return {
    on: plan.drills.includes(i),
    press: (leave: (visit: Visit) => void) => {
      if (fits) return void send(next);
      if (!staff) return leave({ page: i, detail });
      askPlan({ i, x: drill.x });
      leave({ page: "plan" });
    },
  };
}

/** The drill for the habit. Done stands beside it where it is their step. */
function Drill({
  props,
  subject,
  habit,
  goalie,
  clip,
  leave,
}: Part & { habit: Findings[number]["key"]; clip?: Seen }) {
  const { data, staff, send, busy, offline } = props;
  const topic = topics[habit];
  const setup = drillFor(habit);
  const at = useStep({ data, send }, goalie ? "goalie" : "skater");
  const step =
    subject.kind === "personal" && at.card && at.card.drill.i === setup?.i
      ? at.card.step
      : undefined;
  const steps = (step && at.steps.find(step.id)?.stream.steps) || [];
  const card = opportunityFor(data, subject, habit);
  if (!setup)
    return (
      <div className="hone-reviews__drill">
        <p>{topic.action}</p>
      </div>
    );
  const drill = setupOf(setup);
  const plan = planned(props, setup);
  const focus = card && (() => leave({ page: "focus", detail: card.id }));
  return (
    <div className="hone-reviews__drill">
      <DrillFilm key={habit} habit={habit} title={setup.x.title} />
      <div className="hone-reviews__do">
        <div>
          <h3>{setup.x.title}</h3>
          <p>{topic.action}</p>
        </div>
        <Start
          drill={setup.x}
          label={staff && focus ? "Practice from film" : "Start drill"}
          disabled={busy}
          onStart={() =>
            staff && focus ? focus() : leave({ ...drill, run: true })
          }
          done={
            step && {
              on: at.kept === step.id,
              disabled: busy || offline,
              press: () => void at.finish(step.id),
            }
          }
        />
      </div>
      {step && steps.length > 0 && (
        <Rail
          steps={steps.map((s) => ({
            id: s.step.id,
            name: s.step.name,
            done: s.state === "done",
          }))}
          at={Math.max(
            0,
            steps.findIndex((s) => s.step.id === step.id),
          )}
          onOpen={() => leave({ page: "development" })}
        />
      )}
      <Acts
        acts={[
          ...(staff ? [sending(props, clip, leave)] : []),
          {
            label: staff ? GAME_FOCUS : "Set my focus",
            sign: Target,
            off: !focus,
            press: () => (staff ? leave(gameFocus(data, card?.id)) : focus?.()),
          },
          {
            label: plan.on
              ? staff
                ? "In group plan"
                : "In my plan"
              : "Add to plan",
            sign: plan.on ? Check : Plus,
            off: busy || offline,
            press: () => plan.press(leave),
          },
          staff
            ? watching(data, clip, leave)
            : {
                label: "All drills",
                sign: LayoutGrid,
                press: () => leave({ page: goalie ? "goalies" : "onice" }),
              },
        ]}
      />
      <SkillWay
        drill={setup.i}
        goalie={!!drill.detail?.endsWith("g")}
        leave={leave}
      />
    </div>
  );
}

/** The focus the team has for its next game, or this habit to set as one. */
const gameFocus = ({ learning }: HubData, detail?: string): Visit => ({
  page: "focus",
  detail: learning?.team ? "team" : detail,
});

const second = (clip: Seen) => Math.round(clip.moment.decision * 10) / 10;

/** The clip on top goes to a teammate from its replay, where one draws on it
 * and picks who sees it. */
function sending(
  { data, busy, offline }: Props,
  clip: Seen | undefined,
  leave: (visit: Visit) => void,
): Act {
  const replay = clip && data.replays?.find((r) => r.game === clip.row.id);
  const to =
    clip && replay
      ? sendable(data, {
          game: clip.row.id,
          at: clip.moment.decision,
          ...(clip.film !== clip.id && { reel: clip.film }),
        })
      : [];
  return {
    label: "Send clip",
    sign: Send,
    off: !unsent(to) || busy || offline,
    press: () => {
      const first = to.find((p) => !p.sent);
      if (clip && replay && first)
        leave({
          page: "replays",
          game: replay.id,
          at: second(clip),
          draw: { player: first.player, clip: first.clip },
        });
    },
  };
}

/** The game around the clip on top. */
function watching(
  data: HubData,
  clip: Seen | undefined,
  leave: (visit: Visit) => void,
): Act {
  const id = clip?.row.id;
  const session = id ? evenings(data, clubZone()).session(id) : undefined;
  const archive = session && scrimmageKey(session.date);
  const replay =
    data.replays?.find((r) => r.game === id) ??
    data.replays?.find((r) => r.game === archive);
  const at = clip && !clip.plain ? second(clip) : 0;
  return {
    label: "Watch replay",
    sign: Tv,
    off: !replay && !session,
    press: () => {
      if (replay) leave({ page: "replays", game: replay.id, at });
      else if (session)
        leave({ page: "scrimmages", game: session.date, detail: "", at });
    },
  };
}

/** What else the film asks for, each with its way into the plan. */
function Drills({
  props,
  drills,
  leave,
}: {
  props: Props;
  drills: Setup[];
  leave: (visit: Visit) => void;
}) {
  const { busy, offline } = props;
  return (
    <section>
      <h2 className="hone-date__h">Drills</h2>
      <Rows label="Drills" action>
        {drills.map((drill) => {
          const plan = planned(props, drill);
          const { title, minutes, players } = drill.x;
          return (
            <Row
              key={drill.i}
              still={<DrillStill drill={drill.x} cut />}
              name={title}
              fact={`${minutes} min, ${players}`}
              action={
                <IconButton
                  variant="quiet"
                  label={
                    plan.on
                      ? `Take ${title} out of the plan`
                      : `Add ${title} to the plan`
                  }
                  disabled={busy || offline}
                  onClick={() => plan.press(leave)}
                >
                  {plan.on ? <Check aria-hidden /> : <Plus aria-hidden />}
                </IconButton>
              }
              onOpen={() => leave(setupOf(drill))}
            />
          );
        })}
      </Rows>
    </section>
  );
}

/** Nothing to count yet: the fact, and the drill to begin with. */
function None({ props, subject, goalie, leave }: Part) {
  const { data, staff, send, busy, offline } = props;
  const mine = subject.kind === "personal";
  const { card, kept, finish } = useStep(
    { data, send },
    goalie ? "goalie" : "skater",
  );
  const reviewed =
    mine && data.reviews?.some((r) => r.personId === data.practice.self?.id);
  return (
    <>
      <div className="hone-date__poster" data-empty>
        <Poster
          lines={[mine && !reviewed ? "No film of you yet" : "No clips yet"]}
          as="h2"
        />
      </div>
      {staff && (
        <Button
          variant="ink"
          size="big"
          wide
          onClick={() => leave({ page: "video" })}
        >
          <Upload aria-hidden /> Add film
        </Button>
      )}
      {mine && card && (
        <div className="hone-reviews__drill">
          <h3>{card.x.title}</h3>
          <p>{card.step.cue}</p>
          <Start
            drill={card.x}
            disabled={busy}
            onStart={() =>
              leave({ page: card.drill.i, detail: card.detail, run: true })
            }
            done={{
              on: kept === card.step.id,
              disabled: busy || offline,
              press: () => void finish(card.step.id),
            }}
          />
        </div>
      )}
    </>
  );
}

/** The team's film without a graded play: how much, and the newest of it. */
function TeamFilm({
  film: { words, watch },
  staff,
  busy,
  leave,
}: Pick<Props, "staff" | "busy"> &
  Pick<Part, "leave"> & { film: ReturnType<typeof teamFilm> }) {
  return (
    <>
      <div className="hone-date__poster" data-empty>
        <Poster lines={[words]} as="h2" />
      </div>
      {watch && (
        <Button
          variant="ink"
          size="big"
          wide
          disabled={busy}
          onClick={() => leave(watch)}
        >
          <Tv aria-hidden /> Watch replay
        </Button>
      )}
      {staff && (
        <Button variant="quiet" wide onClick={() => leave({ page: "video" })}>
          <Upload aria-hidden /> Add film
        </Button>
      )}
    </>
  );
}

/** The drill to begin with, where the shifts have the page. */
function First({ props, goalie, leave }: Omit<Part, "subject">) {
  const { data, send, busy, offline } = props;
  const { card, kept, finish } = useStep(
    { data, send },
    goalie ? "goalie" : "skater",
  );
  if (!card) return null;
  const { title, minutes } = card.x;
  const on = kept === card.step.id;
  return (
    <section>
      <h2 className="hone-date__h">Drill</h2>
      <Rows label="Drill" action>
        <Row
          still={<DrillStill drill={card.x} cut />}
          name={title}
          says={`Start ${title}`}
          fact={card.step.cue}
          end={`${minutes} min`}
          action={
            <IconButton
              variant="quiet"
              label="Done"
              aria-pressed={on}
              disabled={busy || offline}
              onClick={() => void finish(card.step.id)}
            >
              <Check aria-hidden />
            </IconButton>
          }
          onOpen={() =>
            leave({ page: card.drill.i, detail: card.detail, run: true })
          }
        />
      </Rows>
    </section>
  );
}

/** Every clip of the habit, the ones to improve first: one large, the others
 * under it. */
function Clips({
  clips,
  clip,
  habit,
  pick,
  stage,
  load,
  step,
}: {
  clips: Seen[];
  clip?: Seen;
  habit: Findings[number]["key"];
  pick: (id: string) => void;
  stage: Ref<HTMLElement>;
  load: ReviewProps["clip"];
  step: (clip: Seen) => void;
}) {
  const [whole, show] = useState(false);
  if (!clip) return <p className="hone-date__none">No clips left</p>;
  const nameOf = (c: Seen) =>
    answerWords(c.moment, false).film || teaching(habit, c.matched);
  const dayOf = (c: Seen) => clubDay(c.row.at).replaceAll(" ", "\u00a0");
  const word = teaching(habit, clip.matched);
  const others = clips.filter((c) => c !== clip);
  return (
    <>
      <figure className="hone-reviews__clip">
        <Film {...{ clips, clip, habit, stage, load, step }} />
        <figcaption>
          <b>{nameOf(clip)}</b>
          <span>
            {nameOf(clip) === word ? dateName(clip.row) : word}, {dayOf(clip)}
          </span>
        </figcaption>
      </figure>
      {others.length > 0 && (
        <Rows label="Every time">
          {others.slice(0, whole ? undefined : FEW).map((c) => (
            <Row
              key={c.id}
              item={c.id}
              still={<Still clip={c} />}
              tab={observationTime(c.item.at)}
              name={nameOf(c)}
              fact={`${dayOf(c)}, ${dateName(c.row)}`}
              end={<Verdict habit={habit} clip={c.item} />}
              onOpen={() => pick(c.id)}
            />
          ))}
        </Rows>
      )}
      {!whole && others.length > FEW && (
        <Button variant="quiet" onClick={() => show(true)}>
          All {clips.length} clips
        </Button>
      )}
    </>
  );
}

const LISTS: { value: List; label: string }[] = [
  { value: "all", label: "All" },
  { value: "games", label: DISC_GAMES },
  { value: "scrimmages", label: SCRIMMAGES },
  { value: "ice", label: OPEN_ICE },
];

/** Every date with film, the newest first. */
function FilmList({
  film,
  results,
  own,
  start,
  open,
}: {
  film: FilmDate[];
  results?: Results;
  own: CrestTeam;
  start?: List;
  open: (visit: Visit) => void;
}) {
  const [picked, choose] = useState(start ?? "all");
  const [whole, show] = useState(false);
  const options = LISTS.map((option) => ({
    ...option,
    count: film.filter((d) => option.value === "all" || d.list === option.value)
      .length,
  })).filter(({ count }) => count > 0);
  const kind = options.some((o) => o.value === picked) ? picked : "all";
  const rows = film.filter((d) => kind === "all" || d.list === kind);
  if (!film.length) return null;
  return (
    <section className="hone-reviews__film">
      <h2 className="hone-date__h">Film</h2>
      {options.length > 2 && (
        <Chips
          single
          label="Show"
          options={options}
          value={[kind]}
          onChange={([next]) => choose((next as List) ?? "all")}
        />
      )}
      <Rows label="Film">
        {rows.slice(0, whole ? undefined : FEW).map((d) => {
          const row = dressed(d, results, own);
          return (
            <Row
              key={d.id}
              item={d.id}
              still={<DateStill date={d} crest={row.crest} />}
              name={d.list === "ice" ? d.title || OPEN_ICE : dateName(row)}
              fact={clubDay(d.at)}
              end={row.end ?? d.end}
              note={row.note}
              onOpen={() => open(d.open)}
            />
          );
        })}
      </Rows>
      {!whole && rows.length > FEW && (
        <Button variant="quiet" onClick={() => show(true)}>
          All {rows.length} dates
        </Button>
      )}
    </section>
  );
}

type Sign = typeof Target;
type Act = { label: string; sign: Sign; off?: boolean; press: () => void };

/** What else can be done with this drill, one word under each sign. */
function Acts({ acts }: { acts: Act[] }) {
  return (
    <div className="hone-date__acts">
      {acts.map(({ label, sign: Sign, off, press }) => (
        <button key={label} type="button" disabled={off} onClick={press}>
          <Sign aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

function Ways({
  ways,
}: {
  ways: {
    label: string;
    fact?: string;
    sign: Sign;
    off?: boolean;
    go: () => void;
  }[];
}): ReactNode {
  return (
    <div className="hone-date__ways">
      <RowList label="More" cells={{ lead: true, fact: true }}>
        {ways.map(({ label, fact, sign: Sign, off, go }) => (
          <ListRow
            key={label}
            item={label}
            name={label}
            fact={
              <span className="hone-reviews__way">
                {fact}
                <ChevronRight aria-hidden />
              </span>
            }
            lead={<Sign aria-hidden />}
            open={
              <button
                type="button"
                aria-label={label}
                disabled={off}
                onClick={go}
              />
            }
          />
        ))}
      </RowList>
    </div>
  );
}
