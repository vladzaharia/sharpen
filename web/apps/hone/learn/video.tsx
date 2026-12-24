import {
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  FastForward,
  Film,
  History,
  ListVideo,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  ScanLine,
  Tv,
  Users,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Climb,
  Foot,
  IconButton,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import {
  MANAGE_FILM,
  REVIEWS,
  TEAM_FINDINGS,
  WATCH_REPLAY,
} from "../../../../src/copy";
import { development } from "../../../../src/team/coaching/development";
import {
  clipSources,
  lessons,
  trainingPosition,
} from "../../../../src/team/coaching/practice-reads";
import { forGame } from "../../../../src/team/coaching/reads";
import {
  type ClipMarker,
  type EvidenceGame,
  type Metric,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { previewDrill } from "../../../../src/training/practice";
import { stages } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { PageBack } from "../../../shell/back";
import { PaneContext } from "../../../shell/frame";
import { useArrival } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { StageContext, useTop } from "../../../shell/stage";
import { plural } from "../../../team/format";
import { clubDates } from "../club-zone";
import { clock } from "../data";
import {
  clipStill,
  DrillStill,
  FilmRuler,
  momentStills,
  type Playhead,
  plusPaint,
  Reel,
  useFilm,
  useFilmValue,
  useStills,
} from "../film";
import { FilmStyles } from "../film/styles";
import { iceStyle } from "../lesson/ice";
import { posterLines } from "../library-words";
import { PlusMark } from "../mark";
import { result } from "../prep-words";
import { Answer } from "../replay/answer";
import answerStyle from "../replay/answer.css?url";
import { answerWords } from "../replay/answer-words";
import { ClipIce } from "../replay/clip-ice";
import { moments as filmed, type Moment } from "../replay/moments";
import { replayClock } from "../replay/timeline";
import { CLIPS, Rink } from "../review/band";
import frame from "../review/frame.css?url";
import { observationTime } from "../review/model";
import { drillFor } from "../training-choice";
import { ChooseClips } from "./choose-clips";
import style from "./clips.css?url";
import type { Props } from "./types";

type Cut = {
  id: string;
  key: Metric;
  c: ClipMarker;
  game: EvidenceGame;
  /** Where it stands on the film of the game, when that is kept. */
  moment?: Moment;
};

/** Done as it should be, not done, or only something to look at. */
function Mark({ cut: { key, c } }: { cut: Pick<Cut, "key" | "c"> }) {
  const word = teaching(key, c.matched);
  if (word === "Repeat") return <Check aria-hidden />;
  if (word === "Improve") return <X data-bad="" aria-hidden />;
  return <Play aria-hidden />;
}

function Told({ paint }: { paint: "plus" | "steel" }) {
  useTop(paint);
  const heading = useArrival(CLIPS.id, CLIPS.title);
  return (
    <h1 className="sr-only" data-spoken ref={heading}>
      {CLIPS.title}
    </h1>
  );
}

/** The one field of the page, and what stands beside it. */
function Page({
  paint,
  quiet,
  name,
  onName,
  fact,
  side,
  root,
  busy,
  onBack,
  children,
}: {
  paint: "plus" | "steel";
  quiet?: boolean;
  name: string;
  /** Opens the choice of clips. */
  onName?: () => void;
  fact?: string;
  side: (wide: boolean) => ReactNode;
  root?: RefObject<HTMLDivElement | null>;
  busy?: boolean;
  onBack: () => void;
  children: ReactNode;
}) {
  const wide = !!useContext(PaneContext)?.pane;
  const staged = !!useContext(StageContext);
  const beside = side(wide);
  const sign = <PlusMark label="Hone+" tag />;
  return (
    <div
      className="hone-frame hone-clips"
      style={iceStyle}
      ref={root}
      tabIndex={-1}
    >
      <FilmStyles href={frame} />
      <FilmStyles href={style} />
      <PageBack onBack={onBack} disabled={busy}>
        <IconButton
          label="Back"
          variant="quiet"
          disabled={busy}
          onClick={onBack}
        >
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
      </PageBack>
      {staged ? (
        <Told paint={paint} />
      ) : (
        <h1 className="sr-only">{CLIPS.title}</h1>
      )}
      <Block
        id="clips"
        paint={paint === "plus" ? plusPaint : paint}
        quiet={quiet}
        dress={paint === "steel"}
        shut={{ sign, name, fact }}
        opened={{
          sign,
          name: onName ? (
            <button
              type="button"
              className="hone-clips__name"
              disabled={busy}
              onClick={onName}
            >
              <span className="sr-only">Choose clips: </span>
              {name}
              <ChevronDown strokeWidth={3} aria-hidden />
            </button>
          ) : (
            name
          ),
          fact,
        }}
      >
        {children}
      </Block>
      {wide ? (
        <Touches of={CLIPS.id} title={CLIPS.title} paint="plus" beside>
          <div className="hone-frame__side hone-clips__side" style={iceStyle}>
            {beside}
          </div>
        </Touches>
      ) : (
        beside && (
          <div className="hone-frame__below" {...paintProps("black")}>
            <div className="hone-frame__side hone-clips__side">{beside}</div>
          </div>
        )
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <Climb as="h2">{title}</Climb>
      {children}
    </section>
  );
}

/** How far the film of the chosen clip has come, along the foot of its picture. */
function Along({ film }: { film: Playhead }) {
  const { start, end } = film.source;
  const at = useFilmValue(film, ({ seconds }) =>
    end > start
      ? Math.round(
          Math.min(1, Math.max(0, (seconds - start) / (end - start))) * 100,
        )
      : 0,
  );
  return <i style={{ "--at": `${at}%` } as CSSProperties} aria-hidden />;
}

/** A second back, play, a second on, and half speed: where the drawn play has its own. */
function Keys({ film }: { film: Playhead }) {
  const playing = useFilmValue(film, (state) => state.playing);
  const ended = useFilmValue(film, (state) => state.ended);
  const off = useFilmValue(film, (state) => !!state.trouble);
  const [slow, setSlow] = useState(film.rate < 1);
  const Sign = playing ? Pause : ended ? RotateCcw : Play;
  return (
    <div className="hone-answer__row">
      <button
        type="button"
        aria-label="Back 1 second"
        disabled={off}
        onClick={() => film.seek(film.state.seconds - 1)}
      >
        <Rewind fill="currentColor" aria-hidden />
      </button>
      <button
        type="button"
        className="hone-answer__go"
        aria-label={playing ? "Pause" : ended ? "Play again" : "Play"}
        onClick={() => film.toggle()}
      >
        <Sign aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Forward 1 second"
        disabled={off}
        onClick={() => film.seek(film.state.seconds + 1)}
      >
        <FastForward fill="currentColor" aria-hidden />
      </button>
      <button
        type="button"
        className="hone-answer__half"
        aria-label="Half speed"
        aria-pressed={slow}
        onClick={() => {
          film.speed(slow ? 1 : 0.5);
          setSlow(!slow);
        }}
      >
        ½×
      </button>
    </div>
  );
}

/** Every clip of the recording, in the order they were played. */
function Sheet({
  cuts,
  shown,
  film,
  pick,
}: {
  cuts: Cut[];
  shown: Cut;
  film: Playhead;
  pick: (cut: Cut) => void;
}) {
  const { near, pictures } = useStills(
    Object.fromEntries(cuts.map(({ id, c }) => [id, clipStill(c).picture])),
  );
  const bare = !cuts.some(({ moment }) => moment);
  return (
    <ol
      className="hone-clips__cuts"
      ref={near}
      aria-label="Frames"
      data-count={cuts.length > 6 ? "many" : cuts.length}
      data-bare={bare || undefined}
    >
      {cuts.map((cut) => (
        <li key={cut.id}>
          <button
            type="button"
            aria-pressed={cut === shown}
            aria-label={`Show ${observationTime(cut.c.at)} · ${topics[cut.key].name}`}
            onClick={() => pick(cut)}
          >
            {pictures[cut.id] && <img src={pictures[cut.id]} alt="" />}
            <b>
              <Mark cut={cut} />
              {observationTime(cut.c.at)}
            </b>
            {cut === shown && cut.moment && <Along film={film} />}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The night in figures. A figure that nobody keeps has no place. */
function Night({ review }: { review: Recap }) {
  const line = review.official;
  const goalie = review.role === "goalie";
  const facts: [string, ReactNode][] = [
    [goalie ? "In net" : "Ice time", clock(review.seconds)],
  ];
  if (!goalie) facts.push(["Shifts", review.shifts]);
  if (!goalie && line)
    facts.push(["Goals, assists", `${line.goals}–${line.assists}`]);
  if (goalie && line?.saves != null && line.goalsAgainst != null)
    facts.push(["Saves", `${line.saves} of ${line.saves + line.goalsAgainst}`]);
  return (
    <dl className="hone-clips__night">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Drills({
  title,
  drills,
  go,
}: {
  title: string;
  drills: ReturnType<typeof lessons>;
  go: Props["go"];
}) {
  const rows = drills.flatMap(({ setup, f }) => {
    const x = previewDrill(setup.i, setup);
    return x ? [{ setup, f, x }] : [];
  });
  if (!rows.length) return null;
  return (
    <Section title="Drills">
      <RowList label={title} cells={{ lead: true }}>
        {rows.map(({ setup, f, x }) => (
          <ListRow
            key={setup.i + setup.detail}
            item={setup.i + setup.detail}
            lead={<DrillStill drill={x} cut />}
            name={x.title}
            meta={[
              topics[f.key].name,
              `${x.minutes} min`,
              x.players,
              setup.net && goaliePace(setup.i),
            ]
              .filter(Boolean)
              .join(" · ")}
            open={
              <button type="button" onClick={() => go(setup.i, setup.detail)} />
            }
          />
        ))}
      </RowList>
    </Section>
  );
}

/** Three drills to go on with, large, where there is no film to look at. */
function Suggested({
  data,
  staff,
  picks,
  go,
}: Pick<Props, "data" | "staff" | "go"> & {
  picks: ReturnType<typeof lessons>;
}) {
  const setups = picks.length
    ? picks.map(({ setup }) => setup)
    : (
        development(data.practice, trainingPosition(data, staff))?.options ?? []
      ).flatMap(({ skill }) => stages(skill).slice(0, 1));
  const rows = [...new Map(setups.map((setup) => [setup.i, setup])).values()]
    .flatMap((setup) => {
      const x = previewDrill(setup.i, setup);
      return x ? [{ setup, x }] : [];
    })
    .slice(0, 3);
  if (!rows.length) return null;
  return (
    <Section title="Drills">
      <ul className="hone-clips__drills" aria-label="Drills">
        {rows.map(({ setup, x }) => (
          <li key={setup.i}>
            <button type="button" onClick={() => go(setup.i, setup.detail)}>
              <DrillStill drill={x} cut />
              <strong>
                {x.title} <small>{x.minutes} min</small>
              </strong>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** One of each drill that these findings ask for. */
function drillsOf(findings: Parameters<typeof lessons>[0]) {
  const found = new Map<string, ReturnType<typeof lessons>[number]>();
  for (const pick of lessons(findings)) {
    const id = pick.setup.i + pick.setup.detail;
    if (!found.has(id)) found.set(id, pick);
  }
  return [...found.values()];
}

export function Video(
  props: Props & { root?: RefObject<HTMLDivElement | null> },
) {
  const { data, staff, go, examples, filters, change, root, busy, onBack } =
    props;
  const choices = clipSources(data, staff);
  const selected = filters.subject
    ? choices.find((p) => p.id === filters.subject)
    : choices[0];
  const all =
    selected?.findings
      .flatMap((f) =>
        f.games.flatMap((game) =>
          game.clips.map((c) => ({ game, c, key: f.key })),
        ),
      )
      .sort((a, b) => b.game.at - a.game.at || a.c.at - b.c.at) ?? [];
  const dates = [...new Map(all.map(({ game }) => [game.id, game])).values()];
  const current = filters.game
    ? dates.find((d) => d.id === filters.game)
    : dates[0];
  const scout = selected?.subject.kind === "scout";
  const findings =
    selected && current && !scout ? forGame(selected.findings, current.id) : [];
  const replay =
    current && !scout
      ? data.replays?.find((g) => g.game === current.id)
      : undefined;
  // The clips that can be shown on the game's own film.
  const onFilm = new Map<string, Moment>();
  if (replay)
    for (const { moment } of filmed(data, replay, staff))
      if (moment?.clip) onFilm.set(moment.clip + moment.key, moment);
  const cuts: Cut[] = all.flatMap((m) =>
    m.game.id === current?.id
      ? [{ ...m, id: m.c.id + m.key, moment: onFilm.get(m.c.id + m.key) }]
      : [],
  );
  const [chosen, choose] = useState<{ id: string; side: "film" | "do" }>();
  const shown = cuts.find((cut) => cut.id === chosen?.id) ?? cuts[0];
  const moment = shown?.moment;
  const side =
    (moment && chosen && chosen.id === shown?.id && chosen.side) || "film";
  const film = useFilm(
    {
      id: replay?.id ?? "",
      start: moment?.start ?? 0,
      end: moment?.end ?? 0,
    },
    moment?.decision,
  );
  useEffect(() => () => film.pause(), [film]);
  const large = useStills(
    moment?.clip
      ? momentStills({ id: moment.clip, stills: moment.stills })
      : {},
  );
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [choosing, setChoosing] = useState(false);

  const scored = (id: string) =>
    data.last?.id === id && data.last.score ? result(data.last.score) : "";
  const sheet = choosing && (
    <ChooseClips
      data={data}
      choices={choices}
      staff={staff}
      view={selected?.id}
      game={current?.id}
      scored={scored}
      onClose={() => setChoosing(false)}
      onChoose={(next) => {
        setChoosing(false);
        choose(undefined);
        change(next);
      }}
    />
  );
  const open = choices.length > 0 ? () => setChoosing(true) : undefined;
  const manage = staff && (
    <Action sign={<ScanLine />} onClick={() => go("video")}>
      {MANAGE_FILM}
    </Action>
  );

  if (!selected || !current || !shown) {
    // A game that is on film, where nothing was clear enough to become a clip.
    const plain =
      filters.game && (selected ? !scout : !filters.subject)
        ? data.replays?.find((g) => g.game === filters.game)
        : undefined;
    const none = !choices.length && !filters.game;
    const day = clubDates((data.replays ?? []).map((g) => g.startsAt));
    const picks = drillsOf(
      (selected ?? choices.find((p) => p.subject.kind !== "scout"))?.findings ??
        [],
    );
    return (
      <>
        <Page
          root={root}
          busy={busy}
          onBack={onBack}
          paint="steel"
          name={
            plain ? `${plain.opponent}, ${day(plain.startsAt)}` : CLIPS.title
          }
          onName={plain && open}
          side={() => (
            <Suggested data={data} staff={staff} picks={picks} go={go} />
          )}
        >
          <Rink />
          <Poster
            lines={
              plain
                ? ["No clear", "observations"]
                : none
                  ? ["No clips yet"]
                  : ["Recording", "unavailable"]
            }
            cap={0.16}
          />
          <Foot>
            {plain ? (
              <Button
                variant="primary"
                size="big"
                className="hone-frame__act"
                onClick={() => go("replays", plain.id)}
              >
                <Play aria-hidden />
                {WATCH_REPLAY}
              </Button>
            ) : none ? (
              staff ? (
                <Button
                  variant="primary"
                  size="big"
                  className="hone-frame__act"
                  onClick={() => go("video")}
                >
                  <ScanLine aria-hidden />
                  {MANAGE_FILM}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="big"
                  className="hone-frame__act"
                  onClick={() => go("library")}
                >
                  Drills
                </Button>
              )
            ) : (
              <Button
                variant="primary"
                size="big"
                className="hone-frame__act"
                onClick={() => (open ? open() : change({}))}
              >
                <Film aria-hidden />
                Show recordings
              </Button>
            )}
            <Actions>
              {plain && open && (
                <Action sign={<Film />} onClick={open}>
                  Recordings
                </Action>
              )}
              {!plain && (
                <Action sign={<Tv />} onClick={() => go("replays")}>
                  Replays
                </Action>
              )}
              {!(none && staff) && manage}
              {!staff && (
                <Action
                  sign={<ChartNoAxesColumn />}
                  onClick={() => go("findings")}
                >
                  {REVIEWS}
                </Action>
              )}
            </Actions>
          </Foot>
        </Page>
        {sheet}
      </>
    );
  }

  const personal = selected.subject.kind === "personal";
  const goalie = !staff && data.practice?.position === "goalie";
  const at = cuts.indexOf(shown);
  const other = cuts[at + 1] ?? cuts[at - 1];
  const words = (cut: Cut) =>
    answerWords(cut.moment ?? { key: cut.key, matched: cut.c.matched }, goalie);
  const said = words(shown);
  const when = clubDates(dates.map((d) => d.at));
  const review = selected.reviews?.find((r) => r.gameId === current.id);
  const reads = findings.filter((f) => cuts.some((cut) => cut.key === f.key));
  const team = staff ? data.learning?.team : data.learning?.personal;
  const follow = team?.id ?? data.learning?.cards[0]?.id;
  const own = drillFor(shown.key, goalie);
  const score = scored(current.id);
  const pick = (cut: Cut, from?: Element) => {
    film.pause();
    choose({ id: cut.id, side: "film" });
    // On a phone the list stands under the film that it changes.
    const top = from?.closest(".hone-clips")?.querySelector(".ui-stack__block");
    if (top && from?.closest(".hone-frame__below"))
      top.scrollIntoView({ block: "start" });
  };
  const example = () =>
    examples({
      name: "film",
      subject:
        selected.subject.kind === "team"
          ? { kind: "team", group: true }
          : selected.subject,
      key: shown.key,
      game: current.id,
      watch: shown.c.id,
    });
  const mine = review && (
    <Action
      sign={<ChartNoAxesColumn />}
      onClick={() =>
        go("review", review.gameId, staff ? review.personId : undefined)
      }
    >
      {personal ? "My review" : REVIEWS}
    </Action>
  );
  const watchGame = replay && (() => go("replays", replay.id));
  const replayName =
    replay &&
    `Watch the game · ${when(current.at)} · ${replay.opponent}${score && ` · ${score}`}`;
  const name = `${replay?.opponent ?? current.title}, ${when(current.at)}`;
  return (
    <>
      <Page
        root={root}
        busy={busy}
        onBack={onBack}
        paint="plus"
        quiet={side === "film" && !said.good}
        name={name}
        onName={open}
        fact={
          selected.subject.kind === "team"
            ? "Team"
            : plural(cuts.length, "clip")
        }
        side={(wide) => (
          <>
            {wide && moment && (
              <ClipIce
                film={film}
                own={moment.print}
                label={`On the ice at ${replayClock(moment.decision)}`}
              >
                {own && <DrillStill drill={own.x} />}
              </ClipIce>
            )}
            {review && (
              <Section title={personal ? "Your night" : selected.label}>
                <Night review={review} />
                {wide && (
                  <RowList
                    label={personal ? "Your night" : selected.label}
                    cells={{ lead: true }}
                  >
                    <ListRow
                      item="review"
                      lead={<ChartNoAxesColumn size={22} aria-hidden />}
                      name={personal ? "My review" : REVIEWS}
                      open={
                        <button
                          type="button"
                          onClick={() =>
                            go(
                              "review",
                              review.gameId,
                              staff ? review.personId : undefined,
                            )
                          }
                        />
                      }
                    />
                  </RowList>
                )}
              </Section>
            )}
            {selected.subject.kind === "team" && findings.length > 0 && (
              <Section title={TEAM_FINDINGS}>
                <RowList label={TEAM_FINDINGS} cells={{ fact: true }}>
                  {findings.map((f) => {
                    const game = f.games.find((g) => g.id === current.id);
                    const seen = game?.seen ?? f.seen;
                    const hits = game?.hits ?? f.hits;
                    return (
                      <ListRow
                        key={f.key}
                        item={f.key}
                        name={topics[f.key].name}
                        fact={
                          <span className="hone-clips__tally">
                            {seen <= 6 && (
                              <span aria-hidden>
                                {Array.from({ length: seen }, (_, i) => (
                                  <i
                                    // biome-ignore lint/suspicious/noArrayIndexKey: a tally has no names
                                    key={i}
                                    data-done={i < hits || undefined}
                                  />
                                ))}
                              </span>
                            )}
                            {hits} of {seen}
                          </span>
                        }
                        open={
                          <button
                            type="button"
                            onClick={() => go("team", current.id)}
                          />
                        }
                      />
                    );
                  })}
                </RowList>
              </Section>
            )}
            <Section title="Clips">
              <RowList
                label={plural(cuts.length, "clip")}
                cells={{ lead: true, action: true }}
              >
                {cuts.map((cut) => {
                  const { film: told } = words(cut);
                  const topic = topics[cut.key].name;
                  return (
                    <ListRow
                      key={cut.id}
                      item={cut.id}
                      className="hone-clips__row"
                      aria-current={cut === shown || undefined}
                      lead={
                        <strong className="hone-clips__at">
                          {observationTime(cut.c.at)}
                        </strong>
                      }
                      name={topic}
                      meta={
                        cut.c.angle === "goalie"
                          ? `${told} · Goalie view`
                          : told
                      }
                      action={
                        <span className="hone-clips__ok">
                          <Mark cut={cut} />
                        </span>
                      }
                      open={
                        <button
                          type="button"
                          aria-label={`Watch ${observationTime(cut.c.at)} · ${topic} · ${told}`}
                          onClick={(e) => pick(cut, e.currentTarget)}
                        />
                      }
                    />
                  );
                })}
              </RowList>
              {moment && (
                <Button wide onClick={example}>
                  <ListVideo aria-hidden />
                  More like this
                </Button>
              )}
            </Section>
            <Drills
              title="Drills from this game"
              drills={drillsOf(reads)}
              go={go}
            />
          </>
        )}
      >
        {moment ? (
          <>
            <div className="hone-clips__film" ref={large.near}>
              <Reel
                film={film}
                label={name}
                picture={large.pictures.decision ?? large.pictures.before}
                bleed
                out={
                  other && (
                    <button type="button" onClick={() => pick(other)}>
                      {other === cuts[at + 1] ? "Next clip" : "Clip before"}
                    </button>
                  )
                }
              />
              <div
                className="hone-clips__stage"
                data-side={side}
                ref={setStage}
                aria-hidden={side === "film" || undefined}
              />
            </div>
            <div className="hone-clips__strip" ref={setStrip} />
            {side === "film" && (
              <FilmRuler film={film} label="Time of the clip" bare bleed />
            )}
            <div className="hone-clips__keys" ref={setRow}>
              {side === "film" && <Keys key={shown.id} film={film} />}
            </div>
          </>
        ) : (
          <div className="hone-clips__rink">
            {own ? <DrillStill drill={own.x} /> : <Rink />}
          </div>
        )}
        {cuts.length > 1 && (
          <Sheet cuts={cuts} shown={shown} film={film} pick={pick} />
        )}
        <div className="hone-clips__say">
          <p className="hone-clips__said">
            <strong>
              <Mark cut={shown} />
              {topics[shown.key].name}
            </strong>
            {cuts.length > 1 && (
              <span>
                {at + 1} of {cuts.length}
              </span>
            )}
          </p>
          {moment ? (
            <Answer
              key={shown.id}
              moment={moment}
              film={film}
              goalie={moment.goalie}
              side={side}
              onSide={(next) => choose({ id: shown.id, side: next })}
              stage={stage}
              strip={strip}
              row={row}
              under
              self={
                personal ? (data.practice?.self?.number ?? "You") : undefined
              }
            />
          ) : (
            <div className="hone-answer">
              <FilmStyles href={answerStyle} />
              <Poster
                lines={
                  said.film.length > 30 ? posterLines(said.film) : [said.film]
                }
                as="h2"
                cap={0.105}
              />
              <p className="hone-answer__line">{said.asks}</p>
            </div>
          )}
        </div>
        <Foot>
          {!moment ? (
            <Button
              variant="primary"
              size="big"
              className="hone-clips__watch"
              onClick={example}
            >
              <Play aria-hidden />
              Watch clip
            </Button>
          ) : (
            watchGame && (
              <Button
                variant="primary"
                size="big"
                className="hone-clips__watch"
                aria-label={replayName}
                onClick={watchGame}
              >
                <Play aria-hidden />
                Watch the game
                {score && <em>{score}</em>}
              </Button>
            )
          )}
          <Actions>
            {!moment && watchGame && (
              <Action sign={<Tv />} onClick={watchGame}>
                Watch the game
              </Action>
            )}
            {mine}
            {follow && !scout && (
              <Action sign={<History />} onClick={() => go("focus", follow)}>
                Follow-up
              </Action>
            )}
            {!scout && choices.some((p) => p.subject.kind === "team") && (
              <Action
                sign={staff ? <ClipboardList /> : <Users />}
                onClick={() => go("team", current.id)}
              >
                {TEAM_FINDINGS}
              </Action>
            )}
            {manage}
          </Actions>
        </Foot>
      </Page>
      {sheet}
    </>
  );
}
