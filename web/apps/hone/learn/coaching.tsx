import {
  ArrowRight,
  Check,
  ChevronRight,
  ListTodo,
  Play,
  Plus,
  ScanLine,
  Target,
  Timer,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Action,
  Actions,
  Button,
  Foot,
  Group,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { MANAGE_FILM, NEXT_STEP, REVIEWS } from "../../../../src/copy";
import type { Opportunity } from "../../../../src/team/coaching/learning-types";
import {
  exampleFor,
  lessons,
  type PracticeSubject,
  type sample,
  trainingPosition,
} from "../../../../src/team/coaching/practice-reads";
import { count } from "../../../../src/team/coaching/reads";
import { stepCard } from "../../../../src/team/coaching/step-card";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { exercise } from "../../../../src/training/away/session";
import { activity, previewDrill } from "../../../../src/training/practice";
import {
  relatedSkill,
  type Skill,
  stages,
} from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { useSignal } from "../../../offline/signal";
import { Touches } from "../../../shell/side";
import { sampleScope } from "../card";
import { clubDates, clubDay } from "../club-zone";
import { iceTime } from "../data";
import { DrillRow, plusPaint } from "../film";
import { ChosenPlay, moments, Still } from "../focus/moments";
import { personalIce } from "../ice/model";
import { opportunityFor } from "../learning";
import { canSave, draftOf, samePlan, toggleDrill } from "../practice/session";
import { broken } from "../replay/answer";
import { useWide } from "../replay/use-wide";
import { type Head, Rink } from "../review/band";
import { coachingSetup } from "../training-choice";
import { COACHING, DrillPlay, Frame } from "./frame";
import {
  PickAction,
  StepActs,
  StepDrills,
  StepPicker,
  StepTwin,
  StepWords,
} from "./step";
import type { Props } from "./types";

export type Selection = ReturnType<typeof sample> & {
  subject: PracticeSubject;
  props: Props;
};
type Page = { root?: Parameters<typeof Frame>[0]["root"]; choices?: ReactNode };

/** The big button of these pages: the drill, and how long it takes. */
export function StartDrill({
  i,
  detail,
  props: { go, busy },
}: {
  i: number;
  detail: string;
  props: Pick<Props, "go" | "busy">;
}) {
  const x = drillOf(i, detail);
  if (!x) return null;
  return (
    <Button
      variant="primary"
      size="big"
      wide
      disabled={busy}
      onClick={() => go(i, detail)}
    >
      <span className="hl-two">
        <span>
          <Timer aria-hidden />
          Start {x.title}
        </span>
        <b>{x.minutes} min</b>
      </span>
    </Button>
  );
}

export const drillOf = (i: number, detail: string) =>
  previewDrill(i, { count: Number(detail[0]), net: detail.endsWith("g") });

function AddToPlan({
  i,
  detail,
  props: { data, staff, send, go, busy },
}: {
  i: number;
  detail: string;
  props: Props;
}) {
  const online = useSignal().on;
  const net = detail.endsWith("g");
  const saved = data.practice.plan;
  const plan = draftOf(saved, staff, net);
  const inPlan = plan.drills.includes(i);
  const next = toggleDrill(
    plan,
    { i, x: activity(i, Number(detail[0]), net) },
    !saved,
  );
  // A drill that would change the plan's own settings is added on its page.
  const fits =
    canSave(next) &&
    (!saved || samePlan({ ...plan, drills: next.drills }, next));
  return (
    <Action
      sign={inPlan ? <Check /> : <Plus />}
      disabled={busy || !online}
      onClick={() => (fits ? void send(next) : go(i, detail))}
    >
      {inPlan ? "In plan" : "Add to plan"}
    </Action>
  );
}

/** The drills of one skill, the chosen one marked, and its move off the ice. */
export function Drills({
  skill,
  current,
  props: { go, staff, data },
  children,
}: {
  skill: Skill;
  current?: string;
  props: Pick<Props, "go" | "staff" | "data">;
  children?: ReactNode;
}) {
  const steps = stages(skill);
  const away = !staff && data.plus && exercise(skill.away);
  return (
    <Group name="Drills" className="hl-drills">
      <DrillRow
        label={skill.title}
        current={current}
        drills={steps.flatMap((s) => {
          const x = previewDrill(s.i, s);
          return x
            ? {
                id: s.i + s.detail,
                drill: x,
                name: x.title,
                note: `${x.minutes} min`,
              }
            : [];
        })}
        onPick={(id) => {
          const step = steps.find((s) => s.i + s.detail === id);
          if (step) go(step.i, step.detail);
        }}
      />
      {children}
      <div className="hf-rows">
        <Row onPress={() => go("path", skill.id)}>{skill.title}</Row>
        {away && (
          <Row onPress={() => go("away", away.id)}>
            TrainAway · {away.title}
          </Row>
        )}
        {!staff && data.plus && (
          <Row onPress={() => go("development")}>Skill plan</Row>
        )}
      </div>
    </Group>
  );
}

export function Row({
  children,
  onPress,
}: {
  children: ReactNode;
  onPress: () => void;
}) {
  return (
    <button type="button" className="hf-row" onClick={onPress}>
      {children}
      <ChevronRight size={20} aria-hidden />
    </button>
  );
}

function EveryTime({
  f,
  card,
  drill,
  selection,
}: {
  f: Finding;
  drill: ReturnType<typeof drillOf>;
  card?: Opportunity;
  selection: Selection;
}) {
  const {
    subject,
    date,
    props: { data, examples, busy },
  } = selection;
  const games = [...f.games].sort((a, b) => b.at - a.at);
  const when = clubDates(games.map((g) => g.at));
  const moment = exampleFor(f);
  const film = { name: "film", subject, key: f.key } as const;
  return (
    <Group
      name="Every time"
      action={
        <Button
          variant="quiet"
          disabled={busy}
          onClick={() => examples({ ...film, game: date?.id, ...moment })}
        >
          {moment && <Play size={16} aria-hidden />}
          {moment ? "Watch clip" : "History"}
        </Button>
      }
    >
      {games.length > 0 && (
        <RowList
          label="Every time"
          cells={{ lead: !!(card || drill), fact: true, last: true }}
        >
          {games.map((g) => {
            const seen = card && moments(data, card, g.id)[0];
            return (
              <ListRow
                key={g.id}
                item={g.id}
                lead={
                  (card || drill) && (
                    <span className="hf-still">
                      <Still card={card} moment={seen} fallback={drill} />
                    </span>
                  )
                }
                name={g.title}
                meta={when(g.at)}
                fact={count(g)}
                open={
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`${when(g.at)} · ${g.title} · ${count(g)}`}
                    onClick={() => examples({ ...film, game: g.id })}
                  />
                }
              />
            );
          })}
        </RowList>
      )}
    </Group>
  );
}

function MoreFilm({
  props: { data, go },
  goalie,
}: {
  props: Props;
  goalie: boolean;
}) {
  const scrimmage = [...(data.scrimmages?.sessions ?? [])].sort(
    (a, b) => b.startsAt - a.startsAt,
  )[0];
  const ice = goalie || personalIce(data.replays).length > 0;
  if (!data.replays?.length && !scrimmage && !ice) return null;
  return (
    <Group name="More film">
      <div className="hf-rows">
        {data.replays?.length ? (
          <Row onPress={() => go("replays")}>Game replays</Row>
        ) : null}
        {scrimmage && (
          <Row onPress={() => go("scrimmages", scrimmage.date)}>
            Scrimmage · {clubDay(scrimmage.startsAt)}
          </Row>
        )}
        {ice && <Row onPress={() => go("ice")}>Open ice</Row>}
      </div>
    </Group>
  );
}

function toReviews({ subject, date, props: { go } }: Selection) {
  if (subject.kind === "team") go("team", date?.id);
  else
    go("review", date?.id, subject.kind === "player" ? subject.id : undefined);
}

/** One habit: its moment on film, what to ask of it, and the drill for it. */
function Habit({
  i,
  detail,
  name,
  cue,
  caption,
  measure,
  selection,
  f,
  habits,
  root,
  choices,
  below,
}: Page & {
  i: number;
  detail: string;
  name: string;
  cue: string;
  caption: string;
  measure?: string;
  selection: Selection;
  f?: Finding;
  habits?: ReactNode;
  below?: ReactNode;
}) {
  const { subject, date, props } = selection;
  const { data, staff, go, busy, jump, onBack } = props;
  const wide = useWide();
  const net = detail.endsWith("g");
  const x = drillOf(i, detail);
  const path = relatedSkill(i, net);
  const card = f
    ? opportunityFor(data, subject, f.key, date?.id)
    : subject.kind === "personal"
      ? data.learning?.cards.find(
          (c) =>
            c.source === "report" &&
            c.samples[0]?.game === selection.recap?.gameId,
        )
      : undefined;
  if (!x) return null;
  const film = card ? moments(data, card, date?.id) : [];
  return (
    <Frame
      root={root}
      head={COACHING}
      name={name}
      fact={f && count(f)}
      busy={busy}
      onBack={onBack}
      below={below}
    >
      {choices}
      {card && film.length > 0 && jump ? (
        <ChosenPlay
          key={`${card.id}:${date?.id}`}
          card={card}
          list={film}
          jump={(to) => jump(to, card.id)}
          busy={busy}
        />
      ) : (
        <DrillPlay key={`${i}${detail}`} x={x} />
      )}
      <div className="hl-ask">
        <span className="hf-meta">{caption}</span>
        <Poster lines={broken(x.pair.show.title)} cap={wide ? 0.05 : 0.09} />
        <p>{cue}</p>
      </div>
      <Foot>
        <div className="hl-stand">
          <StartDrill i={i} detail={detail} props={props} />
          <Actions>
            <Action
              sign={<ListTodo />}
              disabled={busy}
              onClick={() => toReviews(selection)}
            >
              {REVIEWS}
            </Action>
            {card && (
              <Action
                sign={<Target />}
                disabled={busy}
                onClick={() => go("focus", card.id)}
              >
                {staff ? "Game focus" : "My focus"}
              </Action>
            )}
            <AddToPlan i={i} detail={detail} props={props} />
          </Actions>
        </div>
      </Foot>
      {habits}
      <Touches
        of={`hone.coaching:${name}:${date?.id}`}
        title={name}
        paint={plusPaint}
      >
        <div className="hl-side">
          {f && <EveryTime f={f} card={card} drill={x} selection={selection} />}
          {path && (
            <Drills skill={path} current={i + detail} props={props}>
              <p>{measure ?? x.target}</p>
              {net && <span className="hf-meta">{goaliePace(i)}</span>}
            </Drills>
          )}
          <MoreFilm props={props} goalie={net} />
        </div>
      </Touches>
    </Frame>
  );
}

export function RecapHabit({
  recap: r,
  selection,
  ...page
}: Page & { recap: Recap; selection: Selection; below?: ReactNode }) {
  const detail = coachingSetup(r.drill);
  if (!detail) return null;
  return (
    <Habit
      {...page}
      i={r.drill}
      detail={detail}
      selection={selection}
      name={r.title}
      cue={r.plan.strength}
      measure={r.plan.measure}
      caption={`${clubDay(r.startsAt)} · ${iceTime(r)}`}
    />
  );
}

export function Coaching({
  selection,
  ...page
}: Page & { selection: Selection }) {
  const {
    findings,
    recap,
    date,
    subject,
    props: { data, change, filters, busy },
  } = selection;
  const picks = lessons(findings, data.rate?.last.topics);
  const pick = picks.find(({ f }) => f.key === filters.topic) ?? picks[0];
  if (!pick)
    return recap ? (
      <RecapHabit {...page} selection={selection} recap={recap} />
    ) : (
      <Bare
        {...page}
        props={selection.props}
        says={date ? "Nothing from this game yet" : "Nothing yet"}
      />
    );
  const { f, setup, missed } = pick;
  const topic = topics[f.key];
  return (
    <Habit
      {...page}
      i={setup.i}
      detail={setup.detail}
      selection={selection}
      name={topic.name}
      cue={topic.action}
      caption={[
        missed > 0 ? "Next adjustment" : "Repeat",
        sampleScope(f, !date),
      ]
        .filter(Boolean)
        .join(" · ")}
      f={f}
      habits={
        picks.length > 1 && (
          <div className="hf-habits" role="radiogroup" aria-label="Focus">
            {picks.map((item) => {
              const { key } = item.f;
              const own = drillOf(item.setup.i, item.setup.detail);
              const card = opportunityFor(data, subject, key, date?.id);
              return (
                <label
                  className={
                    card || own ? "hf-habit" : "hf-habit hl-habit--bare"
                  }
                  key={key}
                >
                  <input
                    type="radio"
                    name="hone-habit"
                    value={key}
                    checked={key === f.key}
                    disabled={busy}
                    onChange={() => change({ ...filters, topic: key })}
                  />
                  {(card || own) && (
                    <span className="hf-still">
                      <Still
                        card={card}
                        moment={card && moments(data, card, date?.id)[0]}
                        fallback={own}
                      />
                    </span>
                  )}
                  <span className="hf-habit__words">
                    <b>{topics[key].name}</b>
                    {own && (
                      <small>
                        {own.title}, {own.minutes} min
                      </small>
                    )}
                  </span>
                  <em>{count(item.f)}</em>
                </label>
              );
            })}
          </div>
        )
      }
    />
  );
}

/** Nothing to show: what is so, and the way on. */
export function Bare({
  props: { busy, onBack },
  says,
  action,
  root,
  choices,
  below,
  head = COACHING,
}: Page & {
  head?: Head;
  props: Pick<Props, "busy" | "onBack">;
  says: string;
  action?: ReactNode;
  below?: ReactNode;
}) {
  return (
    <Frame root={root} head={head} busy={busy} onBack={onBack} below={below}>
      {choices}
      <Rink />
      <Poster lines={broken(says)} cap={0.11} />
      {action && <Foot>{action}</Foot>}
    </Frame>
  );
}

/** Before the first film: a step to start with. */
export function FirstDrill({
  props,
  goalie,
  ...page
}: Page & { props: Props; goalie: boolean }) {
  const { data, staff, go, busy, onBack } = props;
  const wide = useWide();
  const [picking, setPicking] = useState(false);
  const card = stepCard(
    data,
    goalie ? "goalie" : trainingPosition(data, staff),
  );
  const onward = (
    <>
      <Action
        sign={<ScanLine />}
        disabled={busy}
        onClick={() => go(goalie ? "ice" : "onice")}
      >
        {goalie ? "Open ice" : "OnIce sessions"}
      </Action>
      <Action
        sign={<ArrowRight />}
        disabled={busy}
        onClick={() => go("onice", "skills")}
      >
        All skills
      </Action>
      {data.replays?.length ? (
        <Action sign={<Play />} disabled={busy} onClick={() => go("replays")}>
          Game replays
        </Action>
      ) : null}
    </>
  );
  const none = goalie ? "No goalie footage reviewed" : "No film of you yet";
  if (!card)
    return (
      <Bare
        {...page}
        props={props}
        says={none}
        action={<Actions>{onward}</Actions>}
      />
    );
  const drills = (
    <div className="hl-side">
      <StepDrills data={data} card={card} go={go} />
      <div className="hf-rows">
        <Row onPress={() => go("development")}>Skill plan</Row>
      </div>
    </div>
  );
  return (
    <Frame
      root={page.root}
      head={COACHING}
      name={NEXT_STEP}
      fact={<small>{none}</small>}
      busy={busy}
      onBack={onBack}
      below={
        !wide && (
          <div {...paintProps("black")} className="hl-ground">
            {drills}
          </div>
        )
      }
    >
      {page.choices}
      <div className="hone-step" key={card.step.id}>
        <StepTwin card={card} go={go} />
        <StepWords card={card} cap={wide ? 0.08 : 0.105} />
        <StepActs card={card} go={go} busy={busy} />
      </div>
      <Foot>
        <Actions>
          <PickAction busy={busy} onClick={() => setPicking(true)} />
          {onward}
        </Actions>
      </Foot>
      {wide && (
        <Touches
          beside
          of="hone.coaching:first"
          title={card.step.name}
          paint={plusPaint}
        >
          {drills}
        </Touches>
      )}
      {picking && <StepPicker {...props} onClose={() => setPicking(false)} />}
    </Frame>
  );
}

/** Nothing for this team or player, or the film asked for has gone. */
export function NoFilm({
  props,
  stale,
  goalies,
  ...page
}: Page & {
  head?: Head;
  props: Props;
  stale: boolean;
  goalies: boolean;
}) {
  const { staff, go, change, busy } = props;
  if (!stale && !staff)
    return <FirstDrill {...page} props={props} goalie={goalies} />;
  return (
    <Bare
      {...page}
      props={props}
      says={
        stale
          ? "Film not found"
          : goalies
            ? "No goalie footage reviewed"
            : "No observations yet"
      }
      action={
        stale ? (
          <Button
            variant="primary"
            size="big"
            className="hone-frame__act"
            disabled={busy}
            onClick={() => change({})}
          >
            Show reviews
          </Button>
        ) : (
          <Button
            variant="primary"
            size="big"
            className="hone-frame__act"
            disabled={busy}
            onClick={() => go(goalies ? "goalies" : "video")}
          >
            {goalies ? "Goalies" : MANAGE_FILM}
          </Button>
        )
      }
    />
  );
}
