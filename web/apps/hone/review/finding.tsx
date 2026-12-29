import {
  Check,
  ChevronDown,
  Film as FilmSign,
  Layers,
  Milestone,
  Play as PlaySign,
  Users,
  X,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Menu, MenuItem, Poster } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { Slab } from "../../../../packages/ui/src/slab";
import { Sweater } from "../../../../packages/ui/src/sweater";
import { ALL_DATES, REVIEWS } from "../../../../src/copy";
import { comparisonGames } from "../../../../src/team/coaching/reads";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import {
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { filmClock } from "../../../../src/team/film-facts";
import { motion, type Scene } from "../../../../src/training/motion";
import { relatedSkill } from "../../../../src/training/skills";
import { PaneContext } from "../../../shell/frame";
import { plural } from "../../../team/format";
import { scrollerOf } from "../../scroller";
import {
  DrillReel,
  DrillRuler,
  FilmMoments,
  FilmStill,
  momentStills,
  Playhead,
  useFilm,
  useStills,
} from "../film";
import { Clip } from "../film/clip";
import { usePlainClips } from "../film/plain";
import { FilmStyles } from "../film/styles";
import { opportunityFor } from "../learning";
import { References, stopPlayback } from "../lesson";
import { iceStyle } from "../lesson/ice";
import { usePlayback } from "../lesson/playback";
import { shownOf } from "../prep-words";
import { Answer, TaughtAnswer } from "../replay/answer";
import { type AnswerWords, answerWords } from "../replay/answer-words";
import { stamps } from "../replay/clock";
import { AngleContext } from "../replay/context";
import { readOptions } from "../runner-options";
import { wakeWhistle } from "../runner-whistle";
import { coachingSetup, drillFor } from "../training-choice";
import { Band, type Head, MINE, Rink, TEAM } from "./band";
import { clipsOf, Games, type Seen, useRecorded } from "./clips";
import css from "./finding.css?url";
import { sidesOf } from "./frame";
import {
  count,
  counter,
  forGame,
  gameDates,
  gameDays,
  observationTime,
  type Page,
  person,
  type ReviewProps,
  resolve,
  reviewJersey,
  type Subject,
  type Surface,
} from "./model";
import { Quiet, type Way, Ways } from "./players";
import { Slats } from "./slats";
import { Beside } from "./units";

type FilmPage = Extract<Page, { name: "film" }>;
type Side = "film" | "do";
type Play = NonNullable<AnswerWords["play"]>;

const mine = ({ kind }: Subject) => kind === "personal" || kind === "player";
const headOf = (subject: Subject): Head => ({
  id: mine(subject) ? MINE.id : TEAM.id,
  title: REVIEWS,
});

/** The play that is taught here, whether the clip on the stage needs it or not. */
const playOf = (key: Metric, goalie: boolean) =>
  answerWords({ key, matched: false }, goalie).play ??
  answerWords({ key, matched: true }, goalie).play;

/** The play as a page without a fault on film teaches it. */
function taught(play: Play, focus: string, decision: number): ReplayPlay {
  return {
    start: decision,
    end: decision,
    title: play.title,
    focus,
    cue: `${play.title}. ${play.action}`,
    counter: "",
    limit: "",
    drill: 0,
    count: 0,
    rep: "",
    steps: play.steps.map((title, i) => ({
      title,
      read: "",
      action: "",
      marks: [],
      seconds: decision + i - 1,
    })),
  };
}

/** A stage without film never asks for any. */
function useNoFilm(start: number, end: number, at: number) {
  return useMemo(() => {
    const film = new Playhead({ id: "", start, end }, at);
    film.fail("gone");
    return film;
  }, [start, end, at]);
}

/** What not to do, drawn, where no film shows it. */
function Avoided({
  scene,
  hidden,
  over,
}: {
  scene: Scene;
  hidden: boolean;
  over: ReactNode;
}) {
  const playback = usePlayback(scene, false);
  return (
    <>
      <div className="hone-finding__cut">
        <div className="hone-finding__reel" inert={hidden}>
          <DrillReel scene={scene} playback={playback} bleed />
        </div>
        {over}
      </div>
      {!hidden && (
        <DrillRuler
          scene={scene}
          playback={playback}
          label="Time of the play"
          bleed
        />
      )}
    </>
  );
}

/** One clip of the count. It goes on the stage. */
function Frame({
  clip: { film, moment, at, vs, matched, item },
  finding,
  day,
  current,
  pick,
}: {
  clip: Seen;
  finding: Finding;
  day: (at: number) => string;
  current: boolean;
  pick: () => void;
}) {
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  const { missed, made, judged } = sidesOf(finding.key);
  const Sign = matched ? Check : X;
  return (
    <li>
      <button
        type="button"
        ref={near as Ref<HTMLButtonElement>}
        aria-pressed={current}
        onClick={pick}
      >
        <FilmStill
          film={{ id: film }}
          at={moment.decision}
          picture={pictures.decision}
          follows
        />
        <span
          className="hone-finding__cuts-time"
          data-missed={(judged && !matched) || undefined}
        >
          {judged && <Sign aria-hidden />}
          {observationTime(item.at)}
          {judged && <b aria-hidden>{matched ? made : missed}</b>}
        </span>
        <span className="sr-only">
          , {matched ? made : missed}, {day(at)}, {vs}
        </span>
      </button>
    </li>
  );
}

/** Their shifts in one game, each as wide as it was long. */
function Night({ review }: { review: Recap }) {
  const lengths = review.shiftSeconds ?? [];
  if (review.role !== "skater" || lengths.length < 2) return null;
  return (
    <section className="hone-finding__night">
      <h2>
        {plural(review.shifts, "shift")} <em>{filmClock(review.seconds)}</em>
      </h2>
      <ol aria-label="Shift lengths">
        {lengths.map((seconds, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: A shift is known by its place in the game.
            key={i}
            style={{ flexGrow: seconds }}
          >
            <span>{filmClock(seconds)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The game in numbers, beside its film. */
function Times({ review }: { review: Recap }) {
  const { role, official, seconds, shifts } = review;
  const goalie = role === "goalie";
  const facts = [
    [goalie ? "In net" : "Ice time", filmClock(seconds)],
    ...(goalie ? [] : [[shifts === 1 ? "Shift" : "Shifts", shifts]]),
    ...(!official
      ? []
      : official.goalie
        ? [
            ["Saves", official.saves],
            ["Against", official.goalsAgainst],
          ]
        : [["Goals, assists", `${official.goals}\u2013${official.assists}`]]),
  ];
  return (
    <dl className="hone-finding__times">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Whose page it is. A Captain goes from one player to the next here. */
function Whose({
  title,
  page: { key, subject, game },
  surface: { data, open, busy },
}: {
  title: string;
  page: FilmPage;
  surface: Surface;
}) {
  const others =
    subject.kind === "player"
      ? (data.evidence?.players ?? []).flatMap(({ id, findings }) => {
          const name = person(data, id)?.name;
          const seen = findings.some((f) => f.key === key && f.seen > 0);
          return name && seen ? [{ id, name }] : [];
        })
      : [];
  if (subject.kind !== "player" || others.length < 2) return title;
  return (
    <Menu
      label="Players"
      disabled={busy}
      trigger={
        <button type="button" className="hone-finding__whose" disabled={busy}>
          {title}
          <ChevronDown size={20} strokeWidth={2.6} aria-hidden />
        </button>
      }
    >
      {others.map(({ id, name }) => (
        <MenuItem
          key={id}
          disabled={id === subject.id}
          onClick={() =>
            open({ name: "film", subject: { kind: "player", id }, key, game })
          }
        >
          {name}
        </MenuItem>
      ))}
    </Menu>
  );
}

function Gone({ surface, subject }: { surface: Surface; subject: Subject }) {
  const own = subject.kind === "personal";
  return (
    <Quiet
      head={headOf(subject)}
      surface={surface}
      lines={["Play", "unavailable"]}
      act={{
        label: own ? REVIEWS : TEAM.title,
        sign: own ? FilmSign : Users,
        go: () => surface.open({ name: own ? "review" : "team" }),
      }}
    />
  );
}

export function Film(props: {
  page: FilmPage;
  surface: Surface;
  clip: ReviewProps["clip"];
}) {
  const { page, surface } = props;
  const { key, subject, game } = page;
  const { title, findings } = resolve(surface.data, subject);
  const history = findings?.find((f) => f.key === key);
  const finding = history && forGame([history], game)[0];
  if (!title || !history || !finding)
    return <Gone surface={surface} subject={subject} />;
  const who = "id" in subject ? subject.id : "";
  return (
    <Room
      {...props}
      key={`${subject.kind}-${who}-${key}-${game}-${page.watch}`}
      title={title}
      history={history}
      finding={finding}
    />
  );
}

/** The number they wore in the games of this finding. */
function numberOf(data: Surface["data"], subject: Subject, finding: Finding) {
  const id =
    subject.kind === "player"
      ? subject.id
      : subject.kind === "personal"
        ? data.practice.self?.id
        : undefined;
  if (!id) return;
  const reviews = data.reviews?.filter((r) => r.personId === id) ?? [];
  const ids = new Set(finding.games.map((g) => g.id));
  const dates = gameDates([finding], reviews).filter((d) => ids.has(d.id));
  return reviewJersey(dates, [finding], reviews, person(data, id)?.number)
    ?.number;
}

function Room({
  page,
  surface,
  clip,
  title,
  history,
  finding,
}: {
  page: FilmPage;
  surface: Surface;
  clip: ReviewProps["clip"];
  title: string;
  history: Finding;
  finding: Finding;
}) {
  const { data, staff, report, practice, visit, learn, open, busy } = surface;
  const { key, subject, game } = page;
  const own = subject.kind === "personal";
  // A clip with a drawing opens as it was sent, also from its message.
  const watch =
    page.watch ??
    (own
      ? data.cues?.findLast(
          (c) => c.drawing && c.game === game && c.habit === key,
        )?.clip
      : undefined);
  const wide = !!useContext(PaneContext)?.pane;
  const root = useRef<HTMLDivElement>(null);
  const topic = topics[key];
  const scouting = subject.kind === "scout";
  const absent = scouting && !finding.hits;
  const goalie = counter(key, subject);
  const { action, drill } = goalie ?? topic;
  const setup = drillFor(key, !!goalie);
  const about = setup?.x;
  const skill = mine(subject) && relatedSkill(drill, topic.kind === "goalie");
  const card = opportunityFor(data, subject, key, game);
  const pair = motion[topic.scheme];

  const clips = useMemo(() => clipsOf(finding), [finding]);
  const [picked, pick] = useState(watch);
  const [side, turn] = useState<Side>(watch ? "film" : "do");
  const best = useMemo(() => shownOf({ finding, subject }), [finding, subject]);
  const chosen = clips.find((c) => c.id === picked);
  // The clip a link names was taken away: the words stay.
  const missing = !!page.watch && picked === page.watch && !chosen;
  const shown =
    chosen ??
    (absent || missing
      ? undefined
      : (clips.find((c) => c.id === best?.moment.clip) ?? clips[0]));
  const now = shown?.id;
  const angles = useContext(AngleContext);
  const plain = usePlainClips(clip);
  const { start = 0, decision = 0 } = shown?.moment ?? {};
  const length = shown?.plain ? plain.lengths[shown.id] : undefined;
  const end = length ? start + length : (shown?.moment.end ?? 1);
  const none = useNoFilm(start, end, decision);
  const tape = useFilm(
    {
      id: shown?.film ?? "",
      start,
      end,
      camera: shown?.plain || shown?.net ? "net" : undefined,
    },
    decision,
  );
  // A file that was asked to play goes on when its length is known.
  const last = useRef({ now, tape });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { now, tape };
    if (before.now === now && before.tape !== tape && before.tape.state.playing)
      tape.play();
  }, [now, tape]);
  const recorded = useRecorded(shown, key);
  const frame = useRef<HTMLElement>(null);
  const { near, pictures } = useStills(shown ? momentStills(shown.item) : {});

  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);

  const play = useMemo(() => playOf(key, !!goalie), [key, goalie]);
  const said = shown && answerWords(shown.moment, !!goalie);
  const drawn = play ? side : "film";
  const paint = drawn === "do" || !shown ? "accent" : "steel";
  // A drawing asks for no film of its own.
  const film = shown && !(shown.plain && drawn === "do") ? tape : none;
  const at = headOf(subject);
  const number = numberOf(data, subject, finding);
  const day = gameDays(history.games.map((g) => g.at));
  const date = game && finding.games[0] ? day(finding.games[0].at) : "";
  const whose = date ? `${title}, ${date}` : title;
  const self =
    subject.kind === "player"
      ? subject.id
      : own
        ? data.practice.self?.id
        : undefined;
  const night =
    game && self
      ? data.reviews?.find((r) => r.gameId === game && r.personId === self)
      : undefined;
  const response = goalie
    ? "In net"
    : scouting
      ? "How to counter"
      : subject.kind === "matchup"
        ? "Next matchup"
        : subject.kind === "team"
          ? "Team adjustment"
          : undefined;
  const lede = absent
    ? game
      ? "No matching plays in this game"
      : "No matching plays in these games"
    : topic.name;
  /** Beneath the habit: which game it was in, or whose turn it is. */
  const under =
    drawn === "do"
      ? subject.kind === "player"
        ? `Tell ${title}`
        : response
      : shown && !game
        ? `${day(shown.at)}, ${shown.vs}`
        : undefined;

  const same = {
    film,
    side,
    onSide: turn,
    stage,
    strip,
    row,
    self: number,
    under: true,
    stacked: true,
  };
  const focus = said?.film ?? topic.wrong;
  const lesson = useMemo(
    () => play && taught(play, focus, decision),
    [play, focus, decision],
  );
  const words = (
    <div className="hone-finding__tell" data-man={number ? "" : undefined}>
      <p className="hone-finding__tell-to">
        {lede}
        {!absent && under && <em>{under}</em>}
      </p>
      {number && (
        <Sweater
          className="hone-finding__tell-man"
          number={number}
          name={title.toUpperCase()}
        />
      )}
      {said?.play && shown ? (
        <Answer {...same} moment={shown.moment} goalie={!!goalie} />
      ) : play && lesson ? (
        <TaughtAnswer {...same} play={lesson} scene={play.scene} />
      ) : (
        <div className="hone-finding__tell-plain">
          <Poster lines={[topic.right]} as="h2" cap={0.13} />
          <p>{action}</p>
          <p>Teaching example unavailable</p>
        </div>
      )}
    </div>
  );

  const go = () => {
    stopPlayback();
    if (readOptions().whistle) void wakeWhistle();
    practice(drill, setup?.detail ?? coachingSetup(drill), true);
  };
  const ways: Way[] = [
    ...(!absent && card && learn
      ? [
          {
            label: "Practice from film",
            sign: Layers,
            go: () => learn(card.id),
          },
        ]
      : []),
    ...(skill && visit
      ? [
          {
            label: skill.title,
            sign: Milestone,
            go: () => visit({ page: "path", detail: skill.id }),
          },
        ]
      : []),
  ];
  const next = pair?.drill === drill ? pair.transfer : undefined;
  const judged = !scouting && subject.kind !== "matchup" && !isRisk(key);
  const newest = history.games.slice(0, 3);
  const games = newest.some((g) => g.id === game)
    ? newest
    : [...newest.slice(0, 2), ...history.games.filter((g) => g.id === game)];
  const more = (
    <>
      <div className="hone-finding__go">
        {about && (
          <>
            <p className="hone-finding__drill">{about.title}</p>
            <Button variant="primary" size="big" onClick={go}>
              <PlaySign aria-hidden />
              <span>Start drill</span>
              <em>{about.minutes} min</em>
            </Button>
          </>
        )}
        {ways.length > 0 && <Ways ways={ways} />}
      </div>
      {history.games.length > 1 && (
        <Slab
          label="Game"
          buttons
          views
          disabled={busy}
          value={game ?? ""}
          options={[
            { value: "", label: ALL_DATES },
            ...games.map((g) => ({ value: g.id, label: day(g.at) })),
          ]}
          onChange={(id) =>
            open({ name: "film", subject, key, game: id || undefined })
          }
        />
      )}
      {night && <Times review={night} />}
      <dl className="hone-finding__say">
        <div>
          <dt>{judged ? "Keep doing" : "What counts"}</dt>
          <dd>{topic.observed}</dd>
          {topic.more && <dd>{topic.more}</dd>}
        </div>
        {goalie && (
          <div>
            <dt>Skater response</dt>
            <dd>{topic.action}</dd>
          </div>
        )}
        {next && (
          <div>
            <dt>Next game</dt>
            <dd>{next}</dd>
          </div>
        )}
      </dl>
      <div className="hone-frame__also">
        <details onToggle={stopPlayback}>
          <summary>
            <FilmSign size={20} aria-hidden />
            Videos and guides
            <ChevronDown size={18} aria-hidden />
          </summary>
          <div className="hone-frame__also-body hr-references">
            <References i={drill} x={about} />
          </div>
        </details>
      </div>
    </>
  );

  const over = (
    <div
      className="hone-finding__stage"
      data-side={drawn}
      ref={setStage}
      aria-hidden={drawn === "film" || undefined}
    />
  );
  /** Another clip opens where the first one does, at the top. */
  const show = (id: string) => {
    pick(id);
    turn("film");
    if (scrollerOf(root.current)?.scrollTop)
      scrollerOf(root.current)?.scrollTo(0, 0);
    frame.current?.focus({ preventScroll: true });
  };
  const parts = shown?.moment.sequence && {
    ...shown.moment.sequence,
    decision,
  };
  const wrong =
    !staff && own && shown?.row.seen ? report?.(shown.row.id) : undefined;
  const place = clips.findIndex((c) => c.id === now);
  const cut = (
    <Clip
      film={shown ? tape : none}
      label={shown ? `${day(shown.at)}, ${shown.vs}` : topic.name}
      picture={pictures.decision ?? pictures.before}
      near={near}
      stand={frame}
      draws={drawn === "film" && (!!picked || shown?.plain)}
      step={
        shown && {
          index: place,
          count: clips.length,
          go: (index) => pick(clips[index]?.id),
        }
      }
      more={wrong && <MenuItem onClick={wrong}>Report a wrong jersey</MenuItem>}
      recorded={recorded}
      print={shown?.moment.print}
      hidden={drawn === "do"}
      over={over}
    >
      {shown && parts && (
        <FilmMoments
          film={tape}
          moment={parts}
          times={stamps([parts.before, parts.decision, parts.after])}
          plain
        />
      )}
    </Clip>
  );
  // What was drawn on a clip is seen at once, on its own player.
  const told =
    own &&
    drawn === "film" &&
    data.cues?.some((c) => c.drawing && c.habit === key && c.clip === now);
  return (
    <div
      className="hone-frame hone-finding"
      ref={root}
      style={iceStyle}
      data-side={drawn}
    >
      <FilmStyles href={css} />
      <Band
        head={at}
        name={<Whose title={whose} page={page} surface={surface} />}
        paint={paint}
        fact={
          <span className="hone-finding__fact">
            <Slats hits={finding.hits} seen={finding.seen} />
            <span className="hr-count">{count(finding)}</span>
          </span>
        }
      >
        <section className="hone-finding__teaching" {...paintProps("black")}>
          <h2 className="sr-only">Teaching example</h2>
          <div className="hone-finding__ink" {...paintProps(paint)}>
            {shown || missing ? (
              <AngleContext value={shown?.plain ? plain.angles : angles}>
                {told && recorded ? (
                  <div className="hone-finding__told">{recorded(cut)}</div>
                ) : (
                  cut
                )}
              </AngleContext>
            ) : pair ? (
              <Avoided scene={pair.avoid} hidden={drawn === "do"} over={over} />
            ) : (
              <Rink />
            )}
            <div className="hone-finding__strip" ref={setStrip} />
            <div ref={setRow} />
          </div>
        </section>
        {!wide && (
          <div className="hone-finding__words">
            {words}
            {more}
          </div>
        )}
      </Band>
      <div className="hone-finding__below" {...paintProps("black")}>
        {night && <Night review={night} />}
        {!clips.length && (
          <p className="hr-meta">
            {finding.seen ? "No clips left" : "No clips yet"}
          </p>
        )}
        {clips.length > 1 && (
          <section className="hone-finding__topic">
            <h2>Clips</h2>
            <ul
              className="hone-finding__cuts"
              data-count={Math.min(clips.length, 7)}
            >
              {clips.map((c) => (
                <Frame
                  key={`${c.id}-${c.at}`}
                  clip={c}
                  finding={finding}
                  day={day}
                  current={c.id === now}
                  pick={() => show(c.id)}
                />
              ))}
            </ul>
          </section>
        )}
        <Games
          games={comparisonGames(history, game).filter((g) => g.id !== game)}
          busy={busy}
          open={(row) =>
            open({
              name: "film",
              subject,
              key,
              game: row.id,
              watch: row.clips[0]?.id,
            })
          }
        />
      </div>
      {wide && (
        <Beside of={at} paint={paint}>
          <div
            className="hone-finding__wing"
            data-dress="flush"
            {...paintProps(paint)}
          >
            <div className="hone-finding__words">
              {words}
              {more}
            </div>
          </div>
        </Beside>
      )}
    </div>
  );
}
