import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ChartColumn,
  Check,
  ChevronRight,
  Dumbbell,
  LayoutGrid,
  Plus,
  Scissors,
  Target,
  TrendingUp,
  Users,
  Waypoints,
  X,
} from "lucide-react";
import {
  type ReactNode,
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
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  DISC_GAMES,
  OPEN_ICE,
  REVIEWS,
  SCRIMMAGES,
  SKILL_PLAN,
} from "../../../../src/copy";
import { resultWords } from "../../../../src/core/results";
import { clipSources } from "../../../../src/team/coaching/practice-reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { exercise } from "../../../../src/training/away/session";
import { activity } from "../../../../src/training/practice";
import { relatedSkill } from "../../../../src/training/skills";
import { PageBack } from "../../../shell/back";
import { plural } from "../../../team/format";
import { gamesQuery } from "../../player/api";
import { opponentTeam } from "../../player/shared";
import { clubDay } from "../club-zone";
import type { HubData, Visit } from "../data";
import date from "../date/date.css?url";
import { type DateSubject, subjectKey, subjectOf } from "../date/model";
import { FilmStyles } from "../film/styles";
import type { HomeProps } from "../hub";
import { ChooseClips } from "../learn/choose-clips";
import { useStep } from "../learn/step";
import { opportunityFor } from "../learning";
import { References, stopPlayback } from "../lesson";
import { iceStyle } from "../lesson/ice";
import { Choice, EVERY_DATE } from "../one/choice";
import { type Dated, dateChoice, dateName } from "../one/dates";
import { Head } from "../one/head";
import { Marks, Rail } from "../one/marks";
import { Row, Rows, Verdict } from "../one/row";
import { Start } from "../one/start";
import { canSave, draftOf, samePlan, toggleDrill } from "../practice/session";
import { answerWords } from "../replay/answer-words";
import { type Origin, useOrigin } from "../return";
import { Cues } from "../review/clip-send";
import { clipsOf, type Seen } from "../review/clips";
import frame from "../review/frame.css?url";
import { observationTime, type ReviewProps } from "../review/model";
import { coachingSetup, drillFor } from "../training-choice";
import { Film, Still } from "./film";
import {
  columnsOf,
  type FilmDate,
  habitDates,
  type List,
  openDate,
  reviewsModel,
  reviewsVisit,
} from "./model";
import css from "./reviews.css?url";

type Props = {
  data: HubData;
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

/** Every date of one subject at once: a habit, its clips and its drill. */
export function Reviews(props: Props) {
  const { data, visit, busy, change, go, onBack } = props;
  const asked = visit.filters?.subject;
  const subject = useMemo(() => subjectOf(data, false, asked), [data, asked]);
  const { findings, reviews, film } = useMemo(
    () => reviewsModel(data, subject),
    [data, subject],
  );
  const root = useOrigin(props.origin);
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
  const top = () =>
    root.current?.closest(".shell-place")?.scrollTo?.({ top: 0 });
  const pick = (next: Seen) => {
    watch(next.id);
    if (todo) here({ half: undefined });
    top();
  };
  const leave = (next: Visit) => {
    stopPlayback();
    go(next);
  };

  const results = useQuery(
    gamesQuery(data.guildId, { team: data.team, segment: "results" }),
  );
  const own = { name: data.name, logoUrl: props.logo };
  const [choosing, choose] = useState(false);
  const choices = clipSources(data, false);
  const topic = habit && topics[habit];
  const goalie = data.practice.position === "goalie";
  const mine = subject.kind === "personal";
  const inside = (next: Visit) => leave({ ...next, inside: true });
  const filters = { subject: subjectKey(subject), topic: habit };
  const drill = habit && drillFor(habit);
  const skill = drill && relatedSkill(drill.i, goalie);
  const away = skill && data.plus ? exercise(skill.away) : undefined;
  const others = findings.filter((f) => f.key !== habit);
  const session = data.scrimmages?.sessions.at(0);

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
              rows={film.map((d) => dateChoice(dressed(d, results.data, own)))}
              paint={paint}
              onChange={(id) => {
                const next = film.find((d) => d.id === id);
                if (next) leave(next.open);
              }}
            />
          }
          under={<Who {...{ props, subject }} />}
        >
          {habit && finding ? (
            <>
              <Film
                {...{ clips, clip, habit, todo }}
                load={props.clip}
                step={(next) => watch(next.id)}
              />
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
              <Slab
                label={REVIEWS}
                buttons
                views
                value={todo ? "todo" : "happened"}
                options={[
                  { value: "happened", label: "What happened" },
                  { value: "todo", label: "What to do" },
                ]}
                onChange={(next) => {
                  stopPlayback();
                  here({ half: next === "todo" ? "do" : undefined });
                }}
              />
              <div className="hone-reviews__halves">
                <div inert={todo} data-off={todo || undefined}>
                  <Table
                    key={`${subject.kind}.${habit}`}
                    {...{ finding, clip, pick }}
                    results={results.data}
                    own={own}
                    open={(game) =>
                      leave(
                        openDate(subject, game, {
                          detail: habit,
                          role: visit.role,
                        }),
                      )
                    }
                  />
                </div>
                <div inert={!todo} data-off={!todo || undefined}>
                  <Drill
                    key={goalie ? "goalie" : "skater"}
                    {...{ props, subject, habit, goalie, leave }}
                  />
                </div>
              </div>
            </>
          ) : (
            <None {...{ props, subject, goalie, leave }} />
          )}
        </Head>
      </div>
      <div className="hone-date__aside">
        {mine && (
          <Cues
            surface={{ data, guild: data.guildId }}
            findings={findings}
            watch={(cue) => {
              watch(cue.clip);
              here({ detail: cue.habit, half: undefined });
              top();
            }}
          />
        )}
        {(clips.length > 0 || choices.length > 0) && (
          <section>
            <h2 className="hone-date__h">Every time</h2>
            {habit && <Clips key={habit} {...{ clips, clip, habit, pick }} />}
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
        {others.length > 0 && (
          <section>
            <h2 className="hone-date__h">Other habits</h2>
            <RowList label="Other habits" cells={{ fact: true }}>
              {others.slice(0, FEW).map((f) => (
                <ListRow
                  key={f.key}
                  item={f.key}
                  name={topics[f.key].name}
                  fact={<Marks hits={f.hits} seen={f.seen} />}
                  open={
                    <button
                      type="button"
                      aria-label={`${topics[f.key].name}, ${f.hits} of ${f.seen}`}
                      onClick={() => {
                        here({ detail: f.key });
                        top();
                      }}
                    />
                  }
                />
              ))}
            </RowList>
          </section>
        )}
        <section>
          <h2 className="hone-date__h">More from film</h2>
          <Ways
            ways={[
              (habit || reviews.length > 0) && {
                label: "Numbers",
                fact:
                  mine && reviews.length
                    ? plural(reviews.length, "game")
                    : undefined,
                sign: ChartColumn,
                go: () =>
                  inside(
                    mine
                      ? { page: "findings", filters }
                      : { page: "team", detail: habit },
                  ),
              },
              (habit || reviews.length > 0) && {
                label: "Follow-up",
                sign: TrendingUp,
                go: () => inside({ page: "coaching", filters }),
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
              {
                label: SKILL_PLAN,
                sign: Waypoints,
                go: () => leave({ page: "development" }),
              },
            ].filter((way) => !!way)}
          />
        </section>
      </div>
      <div className="hone-date__below">
        <FilmList
          film={film}
          results={results.data}
          own={own}
          start={visit.list}
          open={leave}
        />
        {topic && topic.drill !== undefined && (
          <details className="hone-date__guides" onToggle={stopPlayback}>
            <summary>
              <BookOpen aria-hidden />
              Videos and guides
            </summary>
            <References i={topic.drill} x={drill?.x} />
          </details>
        )}
      </div>
      {choosing && (
        <ChooseClips
          data={data}
          staff={false}
          choices={choices}
          view={subject.kind}
          game={undefined}
          scored={(id) => endOf(id, results.data) ?? ""}
          onClose={() => choose(false)}
          onChoose={(next) => {
            choose(false);
            if (next.subject.startsWith("scout-"))
              leave({ page: "watch", filters: { subject: next.subject } });
            else if (next.game)
              leave(openDate(subjectOf(data, false, next.subject), next.game));
            else change(reviewsVisit(subjectOf(data, false, next.subject)));
          }}
        />
      )}
    </div>
  );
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
      views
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
  pick: (clip: Seen) => void;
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
              <span className="hone-reviews__crest">
                {crest && <Crest team={crest} size={36} decorative />}
              </span>
              <button
                type="button"
                aria-label={`${name}, ${day}, ${row.hits} of ${row.seen}`}
                onClick={() => open(row.id)}
              >
                <b>{name}</b>
                <small>{day}</small>
              </button>
              {row.clips.map((seen, n) => (
                <span className="hone-reviews__cell" key={columns[n]}>
                  {seen && (
                    <button
                      type="button"
                      data-good={seen.matched || undefined}
                      aria-current={seen.id === clip?.id ? "true" : undefined}
                      aria-label={`${columns[n]}, ${observationTime(seen.item.at)}`}
                      onClick={() => pick(seen)}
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

/** The drill for the habit. Done stands beside it where it is their step. */
function Drill({
  props,
  subject,
  habit,
  goalie,
  leave,
}: Part & { habit: Findings[number]["key"] }) {
  const { data, send, busy, offline } = props;
  const topic = topics[habit];
  const setup = drillFor(habit);
  const at = useStep({ data, send }, goalie ? "goalie" : "skater");
  const step =
    subject.kind === "personal" && at.card && at.card.drill.i === setup?.i
      ? at.card.step
      : undefined;
  const steps = (step && at.steps.find(step.id)?.stream.steps) || [];
  const card = opportunityFor(data, subject, habit);
  const saved = data.practice.plan;
  if (!setup)
    return (
      <div className="hone-reviews__drill">
        <p>{topic.action}</p>
      </div>
    );
  const detail = setup.detail ?? coachingSetup(setup.i);
  const net = !!detail?.endsWith("g");
  const plan = draftOf(saved, false, net);
  const inPlan = plan.drills.includes(setup.i);
  const next = toggleDrill(
    plan,
    { i: setup.i, x: activity(setup.i, Number(detail?.[0] ?? 0), net) },
    !saved,
  );
  // A drill that would change the plan's own settings is added on its page.
  const fits =
    canSave(next) &&
    (!saved || samePlan({ ...plan, drills: next.drills }, next));
  const skill = relatedSkill(setup.i, goalie);
  return (
    <div className="hone-reviews__drill">
      <h3>{setup.x.title}</h3>
      <p>{topic.action}</p>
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
      <Start
        drill={setup.x}
        disabled={busy}
        onStart={() => leave({ page: setup.i, detail, run: true })}
        done={
          step && {
            on: at.kept === step.id,
            disabled: busy || offline,
            press: () => void at.finish(step.id),
          }
        }
      />
      <Acts
        acts={[
          {
            label: "Set my focus",
            sign: Target,
            off: !card,
            press: () => card && leave({ page: "focus", detail: card.id }),
          },
          {
            label: inPlan ? "In plan" : "Add to plan",
            sign: inPlan ? Check : Plus,
            off: busy || offline,
            press: () =>
              fits ? void send(next) : leave({ page: setup.i, detail }),
          },
          {
            label: "All drills",
            sign: LayoutGrid,
            press: () =>
              leave(
                skill
                  ? { page: "path", detail: skill.id }
                  : { page: goalie ? "goalies" : "onice" },
              ),
          },
        ]}
      />
    </div>
  );
}

/** Nothing to count yet: the fact, and the drill to begin with. */
function None({ props, subject, goalie, leave }: Part) {
  const { data, send, busy, offline } = props;
  const mine = subject.kind === "personal";
  const { card, kept, finish } = useStep(
    { data, send },
    goalie ? "goalie" : "skater",
  );
  const reviewed =
    mine && data.reviews?.some((r) => r.personId === data.practice.self?.id);
  return (
    <>
      <Film clips={[]} todo={false} load={props.clip} step={() => {}} />
      <div className="hone-date__poster">
        <Poster
          lines={[mine && !reviewed ? "No film of you yet" : "No clips yet"]}
          as="h2"
        />
      </div>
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

/** Every clip of the habit, the ones to improve first. */
function Clips({
  clips,
  clip,
  habit,
  pick,
}: {
  clips: Seen[];
  clip?: Seen;
  habit: Findings[number]["key"];
  pick: (clip: Seen) => void;
}) {
  const [whole, show] = useState(false);
  if (!clips.length) return <p className="hone-date__none">No clips left</p>;
  return (
    <>
      <Rows label="Every time">
        {clips.slice(0, whole ? undefined : FEW).map((c) => (
          <Row
            key={c.id}
            item={c.id}
            still={<Still clip={c} />}
            tab={observationTime(c.item.at)}
            name={
              answerWords(c.moment, false).film || teaching(habit, c.matched)
            }
            fact={`${dateName(c.row)}, ${clubDay(c.row.at).replaceAll(" ", "\u00a0")}`}
            end={<Verdict habit={habit} clip={c.item} />}
            here={c.id === clip?.id}
            onOpen={() => pick(c)}
          />
        ))}
      </Rows>
      {!whole && clips.length > FEW && (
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
  const top = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (start) top.current?.scrollIntoView({ block: "start" });
  }, [start]);
  const options = LISTS.map((option) => ({
    ...option,
    count: film.filter((d) => option.value === "all" || d.list === option.value)
      .length,
  })).filter(({ count }) => count > 0);
  const kind = options.some((o) => o.value === picked) ? picked : "all";
  const rows = film.filter((d) => kind === "all" || d.list === kind);
  if (!film.length) return null;
  return (
    <section ref={top} className="hone-reviews__film">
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
        {rows.slice(0, whole ? undefined : 2 * FEW).map((d) => {
          const row = dressed(d, results, own);
          return (
            <Row
              key={d.id}
              item={d.id}
              still={
                row.crest && <Crest team={row.crest} size={44} decorative />
              }
              name={d.list === "ice" ? d.title || OPEN_ICE : dateName(row)}
              fact={clubDay(d.at)}
              end={row.end}
              note={row.note}
              onOpen={() => open(d.open)}
            />
          );
        })}
      </Rows>
      {!whole && rows.length > 2 * FEW && (
        <Button variant="quiet" onClick={() => show(true)}>
          All {rows.length} dates
        </Button>
      )}
    </section>
  );
}

type Sign = typeof Target;

/** What else can be done with this drill, one word under each sign. */
function Acts({
  acts,
}: {
  acts: { label: string; sign: Sign; off?: boolean; press: () => void }[];
}) {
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
  ways: { label: string; fact?: string; sign: Sign; go: () => void }[];
}): ReactNode {
  return (
    <div className="hone-date__ways">
      <RowList label="More" cells={{ lead: true, action: true }}>
        {ways.map(({ label, fact, sign: Sign, go }) => (
          <ListRow
            key={label}
            item={label}
            name={label}
            meta={fact}
            lead={<Sign aria-hidden />}
            action={<ChevronRight aria-hidden />}
            open={<button type="button" aria-label={label} onClick={go} />}
          />
        ))}
      </RowList>
    </div>
  );
}
