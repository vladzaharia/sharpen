import {
  ArrowLeftRight,
  Check,
  Gauge,
  Layers,
  Link2,
  Plus,
  TrendingUp,
  Tv,
} from "lucide-react";
import { useState } from "react";
import { Button, Poster } from "../../../../packages/ui/src";
import { REVIEWS } from "../../../../src/copy";
import { evenings } from "../../../../src/team/coaching/evening";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { topics } from "../../../../src/team/coaching/topics";
import { filmClock } from "../../../../src/team/film-facts";
import { Task } from "../../../shell/side";
import { useMedia } from "../../../shell/standing";
import { plural } from "../../../team/format";
import { clubDay, clubZone } from "../club-zone";
import { opened } from "../data";
import {
  type DateClip,
  type DateSubject,
  dateVisit,
  subjectKey,
} from "../date/model";
import { plusPaint } from "../film";
import { stopPlayback } from "../lesson";
import { dateName } from "../one/dates";
import { type Half, HalfSwitch } from "../one/half";
import { ownFilm } from "../one/own-film";
import { OwnMoments, OwnShifts } from "../one/own-shifts";
import { Row, Rows, Verdict } from "../one/row";
import { askPlan } from "../practice/asked";
import { Rated } from "../rated";
import { answerWords } from "../replay/answer-words";
import { SendClip } from "../review/clip-send";
import {
  counter,
  observationTime,
  playerReplay,
  type Surface,
} from "../review/model";
import { drillFor } from "../training-choice";
import { PlayerFilm } from "./film";
import { Still, type Way, Ways } from "./list";
import { datesOf, habitsOf, inTwo, linkable, newest } from "./model";
import type { PlayersProps } from "./types";

/** Clips before the list asks for the rest. */
const FEW = 6;

/** All there is of one player: what needs work first, the newest first. */
export function usePlayer(data: PlayersProps["data"], id: string) {
  const known = data.evidence?.players.find((p) => p.id === id);
  const evening = evenings(data, clubZone());
  const reviews = (data.reviews ?? [])
    .filter((r) => r.personId === id)
    .map((r) => ({ ...r, gameId: evening.id(r.gameId) }))
    .toSorted((a, b) => b.startsAt - a.startsAt)
    // Both halves of a pair can have counted them.
    .filter(
      (r, i, all) =>
        all.findIndex((o) => o.gameId === r.gameId && o.role === r.role) === i,
    );
  const all = known?.findings ?? [];
  const habits = habitsOf(all);
  const [first] = habits;
  const clips = newest(habits).toSorted(
    (a, b) => +(b.habit === first?.key) - +(a.habit === first?.key),
  );
  /** With no play counted the shifts are the page. */
  const own = habits.length
    ? []
    : ownFilm({ data, staff: true }, { kind: "player", id });
  return { habits, clips, reviews, dates: datesOf(all, reviews, evening), own };
}

type Of = {
  props: PlayersProps;
  surface: Surface;
  player: { id: string; name: string; number?: string };
  of: ReturnType<typeof usePlayer>;
  clip?: DateClip;
  pick: (clip: DateClip) => void;
};

/** The clip, what it shows and what to do about it. */
export function PlayerBody({
  props,
  surface,
  player,
  of: { habits, clips, reviews, own },
  clip,
  pick,
  half,
  turn,
}: Of & { half: Half; turn: (half: Half) => void }) {
  const { data, staff, busy, offline, go } = props;
  const wide = useMedia("(min-width: 75em)");
  const finding = habits.find((f) => f.key === clip?.habit) ?? habits[0];
  const habit = finding?.key;
  const topic = habit && topics[habit];
  const subject = { kind: "player", id: player.id } as const;
  const setup = habit && drillFor(habit, !!counter(habit, subject));
  const said = clip && answerWords(clip.moment, false);
  const words =
    half === "todo" && topic
      ? topic.right
      : (said?.film ?? topic?.name ?? "No clips yet");
  const leave = (visit: Parameters<typeof go>[0]) => {
    stopPlayback();
    go(visit);
  };
  const [latest] = reviews;
  const game = clip?.row.id ?? latest?.gameId;
  const replay =
    game &&
    playerReplay(
      data,
      staff,
      game,
      reviews.find((r) => r.gameId === game),
    );
  const planned = !!setup && !!data.practice.plan?.drills.includes(setup.i);
  return (
    <>
      {own.length > 0 ? (
        <OwnShifts
          film={own}
          watch="Watch shifts"
          busy={busy}
          onWatch={leave}
          onDate={(date) => leave(dateVisit(subject, date))}
        />
      ) : (
        <>
          <PlayerFilm
            clip={clip}
            clips={clips}
            habit={habit}
            half={half}
            label={
              clip ? `${clubDay(clip.row.at)}, ${clip.row.title}` : REVIEWS
            }
            load={props.clip}
            step={pick}
          />
          <div className="hone-date__poster">
            <Poster key={words} lines={wide ? inTwo(words) : [words]} as="h2" />
          </div>
        </>
      )}
      {habit && (
        <>
          <HalfSwitch
            value={half}
            onChange={(next) => {
              stopPlayback();
              turn(next);
            }}
          />
          <div className="hone-date__say" data-both>
            <div aria-hidden={half === "todo" || undefined}>
              <p>
                {clip
                  ? clip.matched
                    ? topic?.observed
                    : (said?.asks ?? "")
                  : "No clips left"}
              </p>
              <Rated kind="play" subject={clip?.item.rate} own={false}>
                <p>
                  {topic?.name}, {finding.hits} of {finding.seen}
                </p>
              </Rated>
            </div>
            <div aria-hidden={half !== "todo" || undefined}>
              <p>{topic?.action}</p>
              <p>{setup?.x.title}</p>
            </div>
          </div>
        </>
      )}
      {finding && (
        <SendClip
          key={`${player.id}.${habit}`}
          surface={surface}
          subject={subject}
          player={player.id}
          name={player.name}
          focus={finding}
          chosen={clip?.id}
        />
      )}
      {(setup || replay) && (
        <div className="hone-date__acts">
          {setup && (
            <>
              <button
                type="button"
                disabled={busy || offline || planned}
                data-done={planned ? "" : undefined}
                onClick={() => {
                  askPlan({ i: setup.i, x: setup.x });
                  leave({ page: "plan" });
                }}
              >
                {planned ? <Check aria-hidden /> : <Plus aria-hidden />}
                {planned ? "In group plan" : "Add to plan"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => leave({ page: setup.i, detail: setup.detail })}
              >
                <Layers aria-hidden />
                Open drill
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy || !replay}
            onClick={() => replay && leave(replay)}
          >
            <Tv aria-hidden />
            Watch replay
          </button>
        </div>
      )}
    </>
  );
}

/** Every clip of a player, the numbers of their games and what comes next. */
export function PlayerAside({
  props,
  player,
  of: { habits, clips, reviews, dates, own },
  clip,
  pick,
}: Of) {
  const { data, go } = props;
  const [every, showEvery] = useState(false);
  const [numbers, showNumbers] = useState(false);
  const subject: DateSubject = { kind: "player", id: player.id };
  const habit = clip?.habit ?? habits[0]?.key;
  const filters = { subject: subjectKey(subject), topic: habit };
  const sent = new Set(data.sent);
  const film = linkable(data, player);
  const open = (visit: Parameters<typeof go>[0]) => {
    stopPlayback();
    go(visit);
  };
  const ways: Way[] = [
    ...(reviews.length
      ? [
          {
            label: "Numbers",
            fact: plural(reviews.length, "game"),
            sign: Gauge,
            go: () => showNumbers(true),
          },
        ]
      : []),
    ...(habit
      ? [
          {
            label: "Follow-up",
            sign: TrendingUp,
            go: () => open(opened("follow-up", { page: "coaching", filters })),
          },
          ...(dates.length > 1
            ? [
                {
                  label: "Compare dates",
                  sign: ArrowLeftRight,
                  go: () =>
                    open(opened("dates", { page: "findings", filters })),
                },
              ]
            : []),
        ]
      : []),
    ...(film
      ? [
          {
            label: "Link player",
            sign: Link2,
            go: () => open(dateVisit("team", scrimmageKey(film.date))),
          },
        ]
      : []),
  ];
  return (
    <>
      <section>
        <h2 className="hone-date__h">Clips</h2>
        {clips.length ? (
          <Rows label="Clips">
            {(every ? clips : clips.slice(0, FEW)).map((c) => (
              <Row
                key={`${c.habit}-${c.id}`}
                item={`${c.habit}-${c.id}`}
                still={<Still clip={c} />}
                tab={observationTime(c.item.at)}
                name={answerWords(c.moment, false).film}
                fact={
                  clips.some((other) => other.habit !== c.habit)
                    ? `${topics[c.habit].name}, ${clubDay(c.row.at)}`
                    : clubDay(c.row.at)
                }
                end={<Verdict habit={c.habit} clip={c.item} />}
                note={sent.has(`${player.id}.${c.id}`) ? "Sent" : undefined}
                here={c.id === clip?.id && c.habit === clip.habit}
                onOpen={() => pick(c)}
              />
            ))}
          </Rows>
        ) : own.length ? (
          <OwnMoments
            label="Clips"
            film={own}
            busy={props.busy}
            onWatch={open}
          />
        ) : (
          <p className="hone-date__none">
            {habits.length ? "No clips left" : "No clips yet"}
          </p>
        )}
        {!every && clips.length > FEW && (
          <Button variant="quiet" onClick={() => showEvery(true)}>
            Show all {clips.length}
          </Button>
        )}
      </section>
      <Ways ways={ways} />
      {numbers && (
        <Task
          title="Numbers"
          paint={plusPaint}
          onClose={() => showNumbers(false)}
          unshared
        >
          <Rows label="Numbers" plain>
            {reviews.map((r) => (
              <Row
                key={r.gameId}
                item={r.gameId}
                name={dateName(
                  dates.find((d) => d.id === r.gameId) ?? {
                    title: r.title,
                  },
                )}
                fact={clubDay(r.startsAt)}
                end={filmClock(r.seconds)}
                note={
                  r.role === "goalie" ? "On the ice" : plural(r.shifts, "shift")
                }
                onOpen={() => {
                  showNumbers(false);
                  open(dateVisit(subject, r.gameId));
                }}
              />
            ))}
          </Rows>
        </Task>
      )}
    </>
  );
}
