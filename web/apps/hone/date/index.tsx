import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  FileText,
  NotebookPen,
  Plus,
  Scissors,
  Send,
  Shirt,
  Swords,
  Target,
  TrendingUp,
  Tv,
  Users,
} from "lucide-react";
import {
  cloneElement,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  ListRow,
  MenuItem,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { GAME_FOCUS, REVIEWS } from "../../../../src/copy";
import { resultWords } from "../../../../src/core/results";
import { clipSources } from "../../../../src/team/coaching/practice-reads";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import { keyOf } from "../../../../src/team/coaching/report-key";
import { scrimmageResources } from "../../../../src/team/coaching/scrimmage-resources";
import {
  type ScrimmageChange,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import { topics } from "../../../../src/team/coaching/topics";
import { filmClock, filmFacts } from "../../../../src/team/film-facts";
import { motion } from "../../../../src/training/motion";
import { EventRink } from "../../../rinks/event";
import { PageBack } from "../../../shell/back";
import { useMedia } from "../../../shell/standing";
import { plural } from "../../../team/format";
import { opponentTeam } from "../../player/shared";
import { scrollerOf } from "../../scroller";
import { clubDay } from "../club-zone";
import { type HubData, opened, type Visit } from "../data";
import {
  DrillReel,
  DrillRuler,
  DrillStill,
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
import { ChooseClips } from "../learn/choose-clips";
import { gameFocus, opportunityFor } from "../learning";
import { References, stopPlayback } from "../lesson";
import { iceStyle } from "../lesson/ice";
import { usePlayback } from "../lesson/playback";
import { reviewLink } from "../links";
import { Choice } from "../one/choice";
import { controlOf } from "../one/control";
import { dateChoice, dateName } from "../one/dates";
import { type Half, HalfSwitch } from "../one/half";
import { Head } from "../one/head";
import { Numbers } from "../one/numbers";
import { atSecond, dateReplay, ownFilm } from "../one/own-film";
import { OwnMoments } from "../one/own-shifts";
import { Row, Rows, Verdict } from "../one/row";
import { SkillWay } from "../one/skill";
import { Start } from "../one/start";
import { askPlan } from "../practice/asked";
import { Rated } from "../rated";
import { answerWords } from "../replay/answer-words";
import { stamps } from "../replay/clock";
import { AngleContext } from "../replay/context";
import { endsPicked } from "../replay/ends";
import type { FilmSide } from "../replay/sides";
import { resultsQuery } from "../results";
import { type Origin, restoreOrigin, saveOrigin } from "../return";
import { Rink } from "../review/band";
import { SendClip } from "../review/clip-send";
import { useRecorded } from "../review/clips";
import frame from "../review/frame.css?url";
import { JerseyDispute } from "../review/jersey-dispute";
import {
  observationTime,
  personalGame,
  type ReviewProps,
  type Surface,
} from "../review/model";
import { sendable, unsent } from "../review/sendable";
import { ReviewMatch } from "../scrimmages/match";
import { scoring } from "../scrimmages/score";
import { coachingSetup, drillFor } from "../training-choice";
import css from "./date.css?url";
import { Figures } from "./figures";
import { Game } from "./game";
import { lengthOf } from "./hour-model";
import { LinkJersey } from "./link";
import {
  benchOf,
  type DateClip,
  type DateModel,
  type DateSubject,
  dateModel,
  dateVisit,
  habitOf,
  isScrimmage,
  jerseyOf,
  playersOn,
  reportKey,
  shownClip,
  subjectKey,
  subjectOf,
  watchVisit,
} from "./model";
import { Play } from "./play";
import { Report } from "./report";
import { Resources, resourceCount } from "./resources";
import {
  ByDate,
  hasStrip,
  Ice,
  IceStrip,
  Jersey,
  jerseyDates,
  ownerOf,
  skaterOf,
  TeamFacts,
} from "./scrimmage";
import { SharedIce } from "./shared-ice";
import { playerReads, readOf, Skating, teamReads } from "./skating";

type Props = {
  data: HubData;
  staff: boolean;
  visit: Visit;
  busy: boolean;
  offline: boolean;
  /** This reader has film as a goalie and as a skater. */
  both: boolean;
  color?: string;
  logo?: string | null;
  origin?: Origin;
  clip: ReviewProps["clip"];
  write: NonNullable<ReviewProps["tell"]> &
    NonNullable<ReviewProps["dispute"]> &
    ((change: {
      action: "film-side";
      game: string;
      side: FilmSide;
    }) => Promise<boolean>) &
    ((change: ScrimmageChange) => Promise<boolean>);
  /** Another date, half or habit: the way back stays where it was. */
  change: (visit: Visit) => void;
  go: (visit: Visit) => void;
  onBack: () => void;
};

const SHOOT = "First period, we shoot";

/** One date of one subject: its film, its clips, its numbers and its drill. */
export function DatePage(props: Props) {
  const { data, staff, visit, busy, change, go, onBack } = props;
  const asked = visit.filters?.subject;
  const subject = useMemo(
    () => subjectOf(data, staff, asked),
    [data, staff, asked],
  );
  const model = useMemo(
    () => dateModel(data, subject, visit.game ?? ""),
    [data, subject, visit.game],
  );
  // A pair goes by the game's own id, by whichever address it was opened.
  const { game } = model;
  const root = useRef<HTMLDivElement>(null);
  const wide = useMedia("(min-width: 75em)");
  const beside = useBeside(root, props.origin);
  const habit = habitOf(model, visit.detail);
  const half: Half = visit.half && habit ? "todo" : "happened";
  // The dark half is the film's: a date without clips stands on the page's own.
  const looks = !!habit && half === "happened";
  const here = (more: Partial<Visit>) =>
    change({
      ...dateVisit(subject, game, {
        detail: visit.detail,
        half: visit.half,
        role: visit.role,
      }),
      // Another date or subject starts on its own jersey and its own lesson.
      ...(!more.game && {
        player: visit.player,
        resource: visit.resource,
        lesson: visit.lesson,
        ...(!more.filters && {
          move: visit.move,
          filters: { ...visit.filters, subject: subjectKey(subject) },
        }),
      }),
      ...more,
    });
  const { session } = model;
  const jersey = jerseyOf(model, visit.player);
  const skater = skaterOf(session, jersey.number);
  const own = skaterOf(session, jersey.own);
  const mine = !!skater && skater.number === session?.myNumber;
  /** The shifts and moments of this subject, where no play was counted. */
  const theirs = useMemo(
    () => ownFilm({ data, staff }, subject).find((f) => f.game === game),
    [data, staff, subject, game],
  );
  const [watched, watch] = useState({
    game,
    id: visit.watch,
    habit: visit.detail,
  });
  const clips = model.clips;
  const clip = shownClip(clips, watched.game === game ? watched : {}, habit);
  const tape = useTape(clip, props.clip);
  const inReplay =
    !!clip && !clip.net && data.replays?.some((r) => r.id === clip.film);
  const pick = (next: DateClip) => {
    watch({ game, id: next.id, habit: next.habit });
    if (next.habit !== habit) here({ detail: next.habit });
  };
  const toTop = () => scrollerOf(root.current)?.scrollTo({ top: 0 });
  const missing =
    !!visit.watch &&
    watched.game === game &&
    watched.id === visit.watch &&
    !clips.some((c) => c.id === visit.watch);

  const results = useQuery(resultsQuery(data.guildId, data.team, staff));
  const row = results.data?.games.find((g) => g.id === game);
  const { goalsFor, goalsAgainst, decidedIn } = row?.result ?? {};
  const scored = session?.goals.length ? scoring(session).goals : undefined;
  const ours = scored?.filter((goal) => goal.forTeam).length ?? 0;
  const result = scored
    ? { us: ours, them: scored.length - ours, decidedIn: undefined }
    : goalsFor != null && goalsAgainst != null
      ? { us: goalsFor, them: goalsAgainst, decidedIn }
      : undefined;
  const ended = result && resultWords(result.us, result.them, { decidedIn });

  const me = data.practice.self?.id;
  const players = staff ? playersOn(data, game) : [];
  const [choosing, choose] = useState(false);
  const [comparing, compare] = useState(false);
  const [reporting, report] = useState<ReturnType<typeof personalGame>>();
  const [reported, setReported] = useState<string>();
  const done = reported === reportKey(subject, game);

  const topic = habit && topics[habit];
  const finding = model.findings.find((f) => f.key === habit);
  const setup = habit && drillFor(habit);
  const drill = topic?.drill;
  const card = habit && opportunityFor(data, subject, habit, game);
  const watchReplay = dateReplay({ data, staff }, game, {
    review: model.review,
    number: skater?.number,
  });
  const leave = (next: Visit) => {
    stopPlayback();
    go(next);
  };
  const topicFilter = { subject: subjectKey(subject), topic: habit };

  const said = clip && answerWords(clip.moment, false);
  // The league's own line outlasts a jersey that was reported.
  const official =
    model.review?.official ??
    (subject.kind === "personal" && data.last?.id === game
      ? data.last.official
      : null);
  // A player's reads belong to the jersey of their review, never to another.
  const reads =
    subject.kind === "team"
      ? session
        ? teamReads(session)
        : []
      : model.review && !done && model.review.number === skater?.number
        ? playerReads({ data, staff }, model.review)
        : [];
  /** What plays where no clip was graded. The team has no shifts of its own. */
  const moments = done
    ? undefined
    : subject.kind === "team"
      ? session && reads.length > 0
        ? { game, session, shifts: [], moments: reads }
        : undefined
      : theirs;
  const words = done
    ? "Jersey reported"
    : missing && half === "happened"
      ? "Clip changed"
      : half === "todo" && topic
        ? topic.right
        : clip
          ? (said?.film ?? "")
          : model.sides
            ? "Which side was yours?"
            : model.findings.length && topic
              ? topic.name
              : (ended ??
                (model.standing === "none" && !session
                  ? isScrimmage(game)
                    ? "Scrimmage unavailable"
                    : "Nothing from this game yet"
                  : theirs
                    ? plural(theirs.shifts.length, "shift")
                    : moments
                      ? plural(moments.moments.length, "clip")
                      : model.standing === "film"
                        ? "Not reviewed"
                        : "No clips yet"));
  const waiting =
    !habit &&
    !ended &&
    !model.sides &&
    !isScrimmage(game) &&
    !model.date?.session &&
    results.isPending &&
    !done;

  const to = sendable(
    data,
    clip
      ? {
          game,
          at: clip.moment.decision,
          ...(clip.film !== clip.id && { reel: clip.film }),
        }
      : { game: "", at: -1 },
  );
  // The team's clip is sent from the replay, where one draws on it and picks who sees it.
  const draw = () => {
    const [first] = to.filter((p) => !p.sent);
    if (!first || !clip || !model.replay) return;
    leave({
      page: "replays",
      game: model.replay.id,
      at: Math.round(clip.moment.decision * 10) / 10,
      draw: { player: first.player, clip: first.clip },
    });
  };
  const watchKey = {
    label: "Watch replay",
    sign: Tv,
    off: !watchReplay,
    press: () => watchReplay && leave(watchReplay),
  };
  const follow = {
    label: "Follow-up",
    sign: TrendingUp,
    off: !habit,
    press: () =>
      leave(opened("follow-up", { page: "coaching", filters: topicFilter })),
  };
  const plan = {
    label: "Add to plan",
    sign: Plus,
    off: !setup || busy || props.offline,
    press: () => {
      if (!setup) return;
      askPlan({ i: setup.i, x: setup.x });
      leave({ page: "plan" });
    },
  };
  const focus = {
    label: staff ? GAME_FOCUS : "Set my focus",
    sign: Target,
    off: !card,
    press: () =>
      card &&
      leave({
        page: "focus",
        detail: staff && data.learning?.team ? "team" : card.id,
      }),
  };
  const acts: Act[] = !habit
    ? []
    : staff
      ? [
          ...(subject.kind === "team"
            ? [
                {
                  label: "Send clip",
                  sign: Send,
                  off: !unsent(to) || !model.replay || busy,
                  press: draw,
                },
              ]
            : []),
          focus,
          plan,
          watchKey,
        ]
      : [watchKey, focus, plan, follow];

  const reports = !staff && !!me && subject.kind === "personal";
  const version = data.reviewVersions?.[game];
  // A scrimmage says which jersey it is.
  // A pair reports the graded jersey, and the archive's where none was graded.
  const graded =
    session && game !== scrimmageKey(session.date)
      ? personalGame(data, game)
      : undefined;
  const pending = graded
    ? graded
    : session?.myNumber !== undefined && version
      ? {
          id: game,
          version,
          at: session.startsAt,
          title: printLabel(printKey(session.myNumber, session.myColor)),
        }
      : personalGame(data, game);
  const mayReport =
    reports &&
    !done &&
    (!!model.review || model.findings.length > 0 || !!own) &&
    !!pending;
  const begin = () => report(pending);
  const surface: Surface = {
    data,
    staff,
    color: props.color,
    logo: props.logo,
    tell: props.write,
    guild: data.guildId,
    busy,
    visit: go,
    learn: (detail) => go({ page: "focus", detail }),
    practice: (page, detail) => go({ page, detail }),
    report: () => (mayReport ? begin : undefined),
    replay: leave,
    open: () => {},
    select: () => {},
  };

  const who = <Who {...{ props, subject, players, here }} />;
  const choices = clipSources(data, staff);
  const date = model.date;
  const dates = jerseyDates(
    data.scrimmages?.sessions ?? [],
    skater?.number,
    mine,
  );
  const nameOf = (number: number) =>
    staff && data.scrimmages && session
      ? ownerOf(data.scrimmages, session, number)
      : undefined;
  const wear = (number?: number) =>
    here({
      player:
        number === jersey.own
          ? undefined
          : number === undefined
            ? "all"
            : String(number),
    });
  const lesson =
    session && visit.lesson
      ? scrimmageResources(session, data.learning).find(
          (r) => keyOf(r.card.id) === visit.lesson,
        )?.card.id
      : visit.resource;
  // One count on a page: the strip, the line and the numbers all speak of the
  // film's own row of that jersey, and of the review where there is none.
  const spent = own ?? model.review;
  const whose = subject.kind === "player" ? subject.id : me;
  // Without a player it would be the whole team's.
  const puck =
    subject.kind === "team"
      ? controlOf(data.evidence?.times, game)
      : whose && !done
        ? controlOf(data.evidence?.times, game, whose)
        : [];
  const [lastRead, setRead] = useState<string>();
  const read = readOf(
    reads,
    {
      move: visit.move,
      spacing: visit.filters?.spacing,
      teamNote: visit.filters?.teamNote,
    },
    lastRead,
  );
  // Without a clip the goals and the shifts are the picture of the date.
  const league = !session && !model.sides && date && (
    <Game
      key={game}
      guild={data.guildId}
      team={data.team}
      staff={staff}
      game={game}
      film={model.replay}
      onWatch={(at) =>
        model.replay && leave({ page: "replays", game: model.replay.id, at })
      }
      shifts={
        model.review?.role === "skater" ? model.review.shiftSeconds : undefined
      }
      session={!!date.session}
      them={date.title}
      result={result}
      part="all"
    />
  );
  const rink = (
    <div className="hone-date__blank">
      <Rink />
    </div>
  );
  const picture =
    session && hasStrip(session) ? (
      <IceStrip session={session} skater={skater} large />
    ) : league ? (
      cloneElement(league, { part: "picture", blank: rink })
    ) : (
      rink
    );
  // The half of what to do, and a date that has no halves.
  const told = !done && (half === "todo" || !habit) && (
    <Report
      {...{ data, staff, habit, busy, leave }}
      team={subject.kind === "team"}
      review={model.review}
      findings={model.findings}
      pick={(detail) => {
        stopPlayback();
        watch({ game, id: undefined, habit: detail });
        here({ detail });
        toTop();
      }}
    />
  );
  // One's own film of a league game. A scrimmage tells it by its jerseys.
  const film =
    !session && !done && model.review ? filmFacts(model.review) : undefined;
  const venue =
    !session &&
    (row ?? [data.next, data.last].find((g) => g?.id === game))?.rink;
  const { met, notes } = benchOf(data, staff, subject, game);
  const rest = (
    <>
      {session && resourceCount(session, data.learning) && (
        <Resources
          staff={staff}
          session={session}
          number={String(skater?.number ?? "")}
          busy={busy}
          guide={data.learning}
          resource={lesson}
          onChoose={(resource) => here({ resource, lesson: undefined })}
          open={leave}
        />
      )}
      <Ways
        ways={[
          ...gameFocus(data, staff, game).map((cue) => ({
            label: cue.name,
            fact: cue.title,
            sign: Target,
            go: () => leave({ page: "focus", detail: cue.detail }),
          })),
          ...(model.dates.length > 1 && habit
            ? [
                {
                  label: "Compare dates",
                  sign: ArrowLeftRight,
                  go: () =>
                    leave(
                      opened("dates", {
                        page: "findings",
                        filters: topicFilter,
                      }),
                    ),
                },
              ]
            : []),
          ...(skater && dates.length > 1
            ? [
                {
                  label: "Ice time by date",
                  sign: CalendarDays,
                  go: () => compare(true),
                },
              ]
            : []),
          ...(!staff && subject.kind === "personal"
            ? [
                {
                  label: `${data.name} review`,
                  sign: Users,
                  go: () => here({ ...dateVisit("team", game) }),
                },
              ]
            : []),
          ...(met
            ? [
                {
                  label: "Lines",
                  fact: met.name,
                  sign: Swords,
                  go: () =>
                    leave(reviewLink({ name: "match", id: met.id, game })),
                },
              ]
            : []),
          ...(mayReport
            ? [{ label: "Report a wrong jersey", sign: Shirt, go: begin }]
            : []),
          ...(film?.source
            ? [{ label: "Open report", sign: FileText, href: film.source }]
            : []),
        ]}
      />
      {notes.length > 0 && (
        <details key={game} className="hone-date__guides">
          <summary>
            <NotebookPen aria-hidden />
            Game notes
            <ChevronDown aria-hidden />
          </summary>
          {notes.map(({ note }) => (
            <p key={note}>{note}</p>
          ))}
        </details>
      )}
      {session && !staff && !mine && data.scrimmages?.reviewRoster && (
        <ReviewMatch guild={data.guildId} />
      )}
      {session?.venue && (
        <EventRink rink={session.venue} surface={session.rink} />
      )}
      {venue && <EventRink rink={venue} />}
      {drill !== undefined && half === "todo" && (
        <details
          key={`${game}.${drill}`}
          className="hone-date__guides"
          onToggle={stopPlayback}
        >
          <summary>
            <BookOpen aria-hidden />
            Videos and guides
            <ChevronDown aria-hidden />
          </summary>
          <References i={drill} x={setup?.x} />
        </details>
      )}
    </>
  );
  return (
    <div
      className="hone-date"
      ref={root}
      tabIndex={-1}
      style={iceStyle}
      data-half={half}
    >
      <FilmStyles href={frame} />
      <FilmStyles href={css} />
      <PageBack onBack={onBack} disabled={busy} />
      <div className="hone-date__head">
        <Head
          id="hone-date"
          title={date ? `${clubDay(date.at)}, ${dateName(date)}` : REVIEWS}
          name={REVIEWS}
          tone={looks ? "happened" : "todo"}
          end={
            <Choice
              label="Dates"
              value={date ? game : null}
              rows={model.dates.map((d) =>
                dateChoice(dressed(d, results.data)),
              )}
              paint={looks ? "steel" : "plus"}
              onChange={(id) => {
                const open = model.dates.find((d) => d.id === id)?.open;
                if (open) leave(open);
                else if (id) here({ game: id, detail: visit.detail });
              }}
            />
          }
          under={who}
        >
          <Film
            {...{ data, model, clip, half, habit }}
            {...tape}
            blank={picture}
            step={(next) => next && pick(next)}
            onReport={mayReport ? begin : undefined}
          />
          <div className="hone-date__poster">
            {waiting ? (
              <span className="hone-date__wait" data-of="poster" />
            ) : (
              <Poster
                key={words}
                lines={wide ? inTwo(words) : [words]}
                as="h2"
              />
            )}
          </div>
          {habit ? (
            <>
              <HalfSwitch
                value={half}
                onChange={(next) => {
                  stopPlayback();
                  here({ half: next === "todo" ? "do" : undefined });
                }}
              />
              <div className="hone-date__say" data-both>
                <div aria-hidden={half === "todo" || undefined}>
                  <p>
                    {clip ? teachingWords(clip, said?.asks) : "No clips left"}
                  </p>
                  <Rated
                    kind="play"
                    subject={clip?.item.rate}
                    own={subject.kind === "personal"}
                  >
                    <p>
                      {topic?.name}, {finding?.hits} of {finding?.seen}
                    </p>
                  </Rated>
                </div>
                <div aria-hidden={half !== "todo" || undefined}>
                  <p>{topic?.action}</p>
                  <p>{setup?.x.title}</p>
                </div>
              </div>
              {setup && drill !== undefined && (
                <Start
                  drill={setup.x}
                  label={staff && card ? "Practice from film" : "Start drill"}
                  disabled={busy}
                  onStart={() =>
                    staff && card
                      ? leave({ page: "focus", detail: card.id })
                      : leave({
                          page: drill,
                          detail: setup.detail ?? coachingSetup(drill),
                          run: true,
                        })
                  }
                />
              )}
            </>
          ) : (
            <>
              <div className="hone-date__say">
                {spent ? (
                  <p>
                    {spent.role === "goalie" ||
                    words === plural(spent.shifts, "shift")
                      ? `${filmClock(spent.seconds)} on the ice`
                      : `${plural(spent.shifts, "shift")}, ${filmClock(spent.seconds)} on the ice`}
                  </p>
                ) : (
                  (session || model.replay) && (
                    <p>
                      {Math.round(
                        (session
                          ? lengthOf(session)
                          : (model.replay?.seconds ?? 0)) / 60,
                      )}{" "}
                      min of film
                    </p>
                  )
                )}
              </div>
              {model.sides && model.replay && (
                <div className="hone-date__sides">
                  <span aria-hidden>{SHOOT}</span>
                  <Slab
                    label={SHOOT}
                    buttons
                    disabled={busy || props.offline}
                    value={null}
                    options={[
                      { value: "left", label: "Left" },
                      { value: "right", label: "Right" },
                    ]}
                    onChange={(shoot) => {
                      if (model.replay)
                        void props.write({
                          action: "film-side",
                          game: model.replay.id,
                          side: endsPicked(shoot as FilmSide),
                        });
                    }}
                  />
                </div>
              )}
              {watchReplay && (
                <Button
                  variant="ink"
                  size="big"
                  wide
                  disabled={busy}
                  onClick={watchKey.press}
                >
                  <Tv aria-hidden /> Watch replay
                </Button>
              )}
            </>
          )}
          {acts.length > 0 && <Acts acts={acts} />}
          {half === "todo" && setup && drill !== undefined && (
            <SkillWay
              drill={setup.i}
              goalie={!!setup.detail?.endsWith("g")}
              leave={leave}
            />
          )}
          {staff && subject.kind === "player" && subject.id !== me && (
            <SendClip
              key={`${subject.id}.${habit}`}
              surface={surface}
              subject={subject}
              player={subject.id}
              name={players.find((p) => p.id === subject.id)?.name ?? ""}
              chosen={clip?.id}
              focus={
                finding && {
                  ...finding,
                  games: finding.games.filter((g) => g.id === game),
                }
              }
            />
          )}
        </Head>
      </div>
      <div className="hone-date__aside">
        {/* Only a clip of a listed replay has the play around it: no file of its own, none from the net. */}
        {beside && clip && setup && inReplay && (
          <Play film={tape.film} clip={clip}>
            <DrillStill drill={setup.x} />
          </Play>
        )}
        {!beside && told}
        {subject.kind !== "team" && (spent || official || puck.length > 0) && (
          <section>
            <h2 className="hone-date__h">On the ice</h2>
            <Numbers
              film={done ? undefined : spent}
              line={official}
              control={puck}
            />
          </section>
        )}
        {subject.kind === "team" && session && (
          <section>
            <h2 className="hone-date__h">On the ice</h2>
            <TeamFacts session={session} />
          </section>
        )}
        {subject.kind === "team" && puck.length > 0 && (
          <section>
            <h2 className="hone-date__h">Puck control</h2>
            <Figures items={puck} />
          </section>
        )}
        <section>
          <h2 className="hone-date__h">Clips</h2>
          {clips.length ? (
            <Rows label="Clips">
              {clips.map((c) => (
                <Row
                  key={`${c.habit}-${c.id}`}
                  item={`${c.habit}-${c.id}`}
                  still={<Still clip={c} />}
                  tab={observationTime(c.item.at)}
                  name={answerWords(c.moment, false).film}
                  fact={topics[c.habit].name}
                  end={<Verdict habit={c.habit} clip={c.item} />}
                  here={c.id === clip?.id && c.habit === clip.habit}
                  onOpen={() => {
                    pick(c);
                    toTop();
                  }}
                />
              ))}
            </Rows>
          ) : model.standing === "expired" ? (
            <p className="hone-date__none">No clips left</p>
          ) : moments ? (
            <OwnMoments
              key={`${subjectKey(subject)}.${game}`}
              label="Clips"
              film={[moments]}
              dated={false}
              busy={busy}
              onWatch={leave}
            />
          ) : (
            <p className="hone-date__none">No clips yet</p>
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
        {beside && rest}
      </div>
      <div className="hone-date__below">
        {beside && told}
        {session && (
          <Ice
            key={game}
            {...{ session, skater, staff, nameOf }}
            strip={!!clip}
            choose={wear}
            watch={(at, shift) =>
              leave(atSecond(session, skater?.number, at, shift))
            }
          />
        )}
        {session && skater && (
          <Jersey
            key={`${game}.${skater.number}`}
            {...{ session, skater, busy, nameOf }}
            own={skater.number === jersey.own}
            choose={wear}
          >
            {staff && data.scrimmages && (
              <LinkJersey
                history={data.scrimmages}
                date={session.date}
                number={skater.number}
                write={props.write}
                busy={busy}
              />
            )}
          </Jersey>
        )}
        {league && cloneElement(league, { part: clip ? "all" : "lists" })}
        {film && (
          <SharedIce key={reportKey(subject, game)} overlaps={film.overlaps} />
        )}
        {read && (
          <Skating
            {...{ reads, read, busy }}
            choose={({ id, pick: { move, ...note } }) => {
              setRead(id);
              here({
                move,
                filters: { subject: subjectKey(subject), ...note },
              });
            }}
            watch={leave}
            practice={(page, detail) => leave({ page, detail })}
          />
        )}
        {!beside && rest}
      </div>
      {choosing && (
        <ChooseClips
          data={data}
          staff={staff}
          choices={choices}
          view={
            subject.kind === "player" ? `player-${subject.id}` : subject.kind
          }
          game={game}
          scored={(id) => scoreOf(id, results.data)}
          onClose={() => choose(false)}
          onChoose={(next) => {
            choose(false);
            const key = next.subject.startsWith("scout-");
            if (next.game && !key)
              here({
                ...dateVisit(subjectOf(data, staff, next.subject), next.game),
              });
            else leave(watchVisit(next.subject, next.game));
          }}
        />
      )}
      {comparing && session && skater && (
        <ByDate
          rows={dates}
          number={skater.number}
          mine={mine}
          current={session.date}
          onClose={() => compare(false)}
          choose={(date, number) => {
            compare(false);
            if (date !== session.date)
              here({
                game: scrimmageKey(date),
                ...(!(mine && subject.kind === "personal") && {
                  player: String(number),
                }),
              });
          }}
        />
      )}
      {reporting && (
        <JerseyDispute
          pending={reporting}
          current={pending}
          send={props.write}
          onClose={() => report(undefined)}
          onSuccess={() => {
            report(undefined);
            setReported(reportKey(subject, game));
          }}
        />
      )}
    </div>
  );
}

type Results = { games: Parameters<typeof opponentTeam>[0][] };

/** A league game in the list wears the other team's crest and how it ended. */
function dressed(date: DateModel["dates"][number], results?: Results) {
  const row = results?.games.find((g) => g.id === date.id);
  if (!row || date.session) return date;
  const { goalsFor, goalsAgainst, decidedIn } = row.result ?? {};
  return {
    ...date,
    crest: opponentTeam(row),
    end:
      goalsFor != null && goalsAgainst != null
        ? resultWords(goalsFor, goalsAgainst, { decidedIn })
        : undefined,
  };
}

function scoreOf(id: string, results?: Results) {
  const { goalsFor, goalsAgainst, decidedIn } =
    results?.games.find((g) => g.id === id)?.result ?? {};
  return goalsFor != null && goalsAgainst != null
    ? resultWords(goalsFor, goalsAgainst, { decidedIn })
    : "";
}

/** Beside its column a longer line stands on two, parted where they come out
 * nearest in length. */
function inTwo(words: string) {
  if (words.length < 13) return [words];
  const all = words.split(" ");
  const cuts = all
    .slice(1)
    .map((_, n) => [all.slice(0, n + 1).join(" "), all.slice(n + 1).join(" ")]);
  const longest = (pair: string[]) => Math.max(...pair.map((p) => p.length));
  return cuts.toSorted((a, b) => longest(a) - longest(b))[0] ?? [words];
}

/** What was seen, in a sentence: what to keep, or what to look at. */
const teachingWords = (clip: DateClip, asks?: string) =>
  clip.matched ? topics[clip.habit].observed : (asks ?? "");

/** Whose film it is, where there is more than one to choose. */
function Who({
  props: { data, staff, visit, busy, both },
  subject,
  players,
  here,
}: {
  props: Props;
  subject: DateSubject;
  players: ReturnType<typeof playersOn>;
  here: (more: Partial<Visit>) => void;
}) {
  const game = visit.game ?? "";
  const move = (to: DateSubject, role?: Visit["role"]) => {
    stopPlayback();
    here({ ...dateVisit(to, game, { half: visit.half, role }) });
  };
  if (staff) {
    if (!players.length && subject.kind !== "player") return null;
  } else if (!data.practice.self || (!both && subject.kind === "personal"))
    return null;
  const role = data.practice.position ?? "skater";
  const mine = both
    ? [
        { value: "skater", label: "Skater" },
        { value: "goalie", label: "Goalie" },
      ]
    : [{ value: "me", label: "Me" }];
  return (
    <>
      <Slab
        label="Whose clips"
        buttons
        views
        disabled={busy}
        value={
          subject.kind === "personal" ? (both ? role : "me") : subject.kind
        }
        options={
          staff
            ? [
                { value: "team", label: "Team" },
                { value: "player", label: "Players" },
              ]
            : [...mine, { value: "team", label: data.name }]
        }
        onChange={(next) => {
          const [first] = players;
          if (next === "team") move({ kind: "team" }, visit.role);
          else if (next !== "player")
            move(
              { kind: "personal" },
              next === "goalie" || next === "skater" ? next : undefined,
            );
          else if (first) move({ kind: "player", id: first.id });
        }}
      />
      {subject.kind === "player" && (
        <Choice
          label="Players"
          value={subject.id}
          rows={players.map((p) => ({
            id: p.id,
            name: p.name,
            end: p.number && `#${p.number}`,
          }))}
          onChange={(id) => id && move({ kind: "player", id })}
        />
      )}
    </>
  );
}

/** Whether the page has its second column. Its style says so, for the width of
 * the page is not the window's. The rows that change columns are built anew, so
 * the control in use, or the one a way back ends on, gets its focus again. */
function useBeside(root: RefObject<HTMLElement | null>, origin?: Origin) {
  const [beside, setBeside] = useState<boolean>();
  const held = useRef<Origin>(undefined);
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    const side = page.querySelector<HTMLElement>(".hone-date__aside");
    const read = () => {
      held.current = saveOrigin(page);
      setBeside(getComputedStyle(page).getPropertyValue("--beside") === "1");
      // One taller than the screen stays with its end in view.
      side?.style.setProperty("--tall", `${side.offsetHeight}px`);
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(page);
    if (side) watch.observe(side);
    return () => watch.disconnect();
  }, [root]);
  const placed = beside !== undefined;
  useLayoutEffect(() => {
    if (placed) restoreOrigin(root.current, origin);
  }, [root, placed, origin]);
  useLayoutEffect(() => {
    const lost = document.activeElement === document.body;
    if (beside !== undefined && lost && held.current?.focus)
      restoreOrigin(root.current, held.current);
  }, [root, beside]);
  return beside;
}

/** The film of one clip, for the picture and for the ice beside it. */
function useTape(clip: DateClip | undefined, load: Props["clip"]) {
  const angles = useContext(AngleContext);
  const plain = usePlainClips(load);
  const { start = 0, decision = 0 } = clip?.moment ?? {};
  const length = clip?.plain ? plain.lengths[clip.id] : undefined;
  const end = length ? start + length : (clip?.moment.end ?? 1);
  const film = useFilm(
    {
      id: clip?.film ?? "",
      start,
      end,
      camera: clip?.plain || clip?.net ? "net" : undefined,
    },
    decision,
  );
  // A file that was asked to play goes on when its length is known.
  const now = clip?.id;
  const last = useRef({ now, film });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { now, film };
    if (before.now === now && before.film !== film && before.film.state.playing)
      film.play();
  }, [now, film]);
  return { film, angles: clip?.plain ? plain.angles : angles };
}

/** The clip on top, with the drill over it in the other half. */
function Film({
  data,
  film,
  angles,
  model,
  clip,
  half,
  habit,
  blank,
  step,
  onReport,
}: {
  data: HubData;
  film: Playhead;
  angles: ReturnType<typeof useTape>["angles"];
  model: DateModel;
  clip?: DateClip;
  half: Half;
  habit?: DateClip["habit"];
  /** What stands in the place of a clip. */
  blank: ReactNode;
  step: (clip?: DateClip) => void;
  onReport?: () => void;
}) {
  const { start, end } = film.source;
  const { decision = 0 } = clip?.moment ?? {};
  const none = useMemo(() => {
    const film = new Playhead({ id: "", start, end }, decision);
    film.fail("gone");
    return film;
  }, [start, end, decision]);
  const recorded = useRecorded(clip, clip?.habit ?? "onTime");
  const { near, pictures } = useStills(clip ? momentStills(clip.item) : {});
  const parts = clip?.moment.sequence && {
    ...clip.moment.sequence,
    decision: clip.moment.decision,
  };
  const scene = habit ? motion[topics[habit].scheme]?.show : undefined;
  const drawn = half === "todo" && scene;
  const playback = usePlayback(scene ?? NO_SCENE, false);
  const pauseDrill = playback.pause;
  useLayoutEffect(() => {
    if (!drawn) pauseDrill();
  }, [drawn, pauseDrill]);
  const label = model.date
    ? `${clubDay(model.date.at)}, ${dateName(model.date)}`
    : REVIEWS;
  const same = model.clips.filter((c) => c.habit === clip?.habit);
  const count = model.clips.length;
  const place = clip ? model.clips.indexOf(clip) : 0;
  const told =
    half === "happened" &&
    model.subject.kind === "personal" &&
    data.cues?.some(
      (c) => c.drawing && c.habit === clip?.habit && c.clip === clip?.id,
    );
  if (!clip && !drawn) return <div className="hone-date__reel">{blank}</div>;
  const cut = (
    <Clip
      film={clip ? film : none}
      label={label}
      picture={pictures.decision ?? pictures.before}
      near={near}
      draws={half === "happened" && clip?.plain}
      step={
        clip && count > 1
          ? {
              index: place,
              count,
              go: (index) => step(model.clips[index]),
            }
          : undefined
      }
      more={
        onReport && (
          <MenuItem onClick={onReport}>Report a wrong jersey</MenuItem>
        )
      }
      recorded={recorded}
      print={clip?.moment.print}
      hidden={!!drawn}
      over={
        drawn && (
          <div className="hone-date__drill">
            <DrillReel key={habit} scene={drawn} playback={playback} plays />
          </div>
        )
      }
      bar={
        drawn && (
          <DrillRuler
            scene={drawn}
            playback={playback}
            label="Time of the play"
            bleed
          />
        )
      }
    >
      {clip && parts && same.length > 0 && (
        <FilmMoments
          film={film}
          moment={parts}
          times={stamps([parts.before, parts.decision, parts.after])}
          plain
        />
      )}
    </Clip>
  );
  return (
    <div className="hone-date__reel">
      <AngleContext value={angles}>
        {told && recorded ? recorded(cut) : cut}
      </AngleContext>
    </div>
  );
}

const NO_SCENE = { duration: 1, decision: 0 };

function Still({ clip }: { clip: DateClip }) {
  const { near, pictures } = useStills(momentStills(clip.item));
  return (
    <span ref={near} className="hone-date__still">
      <FilmStill
        film={{ id: clip.film }}
        at={clip.moment.decision}
        picture={pictures.decision ?? pictures.before}
        follows
      />
    </span>
  );
}

type Act = {
  label: string;
  sign: typeof Tv;
  off?: boolean;
  press: () => void;
};

/** What else can be done with this clip, one word under each sign. */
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
  ways: ({ label: string; fact?: string; sign: typeof Tv } & (
    | { go: () => void; href?: undefined }
    | { href: string; go?: undefined }
  ))[];
}): ReactNode {
  if (!ways.length) return null;
  return (
    <div className="hone-date__ways">
      <RowList label="More" cells={{ lead: true, action: true }}>
        {ways.map(({ label, fact, sign: Sign, go, href }) => (
          <ListRow
            key={label}
            item={label}
            name={label}
            meta={fact}
            lead={<Sign aria-hidden />}
            action={
              href ? <ArrowUpRight aria-hidden /> : <ChevronRight aria-hidden />
            }
            open={
              href ? (
                // biome-ignore lint/a11y/useAnchorContent: the row names the link.
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                />
              ) : (
                <button type="button" aria-label={label} onClick={go} />
              )
            }
          />
        ))}
      </RowList>
    </div>
  );
}
