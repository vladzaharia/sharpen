import { Link } from "@tanstack/react-router";
import { Share2, Trophy } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import {
  Action,
  Actions,
  Climb,
  celly,
  Foot,
  Plate,
  Poster,
  ScoreEntry,
  Sweater,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { assistsOf, goalsOf, pointsOf, wonScore } from "../../../src/copy";
import { playerPaths } from "../../routes";
import { useRemembered } from "../../shell/memory";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { PlayerCoach } from "../hone/entry";
import type { PlayerGame } from "./api";
import { GameFace, ON_ICE, useTeamsTop } from "./game/face";
import { Figures } from "./game/figures";
import { beyond, finalMark, headWords, numeralOf } from "./game/final";
import { Again, Flow } from "./game/flow";
import { goalSteps, isNamed } from "./game/goals";
import { isWhole } from "./game/lead";
import { LineBody } from "./game/line";
import { useReplay } from "./game/replay";
import { StoryButton } from "./game/story";
import { DetailsAction, PlaceFacts } from "./game/tonight";
import { useView } from "./game/view";
import styles from "./game-after.css?url";
import { ToCalendar, ToResults } from "./game-before";
import before from "./game-before.css?url";
import { noPoints, scoreOf, teamPaint } from "./next/words";
import {
  clothOf,
  clubSearch,
  dateShort,
  myLineWords,
  opponentTeam,
  ownTeam,
  plural,
} from "./shared";

type Played = NonNullable<PlayerGame["played"]>;

/** The recap: the score, how it came about, my part in it and everybody's. */
export function After() {
  const { data, team, me, wrong } = useView();
  const { game, played } = data;
  useTop("steel");
  const mine = team && hasNight(data, me);
  const steps = team && !!played && goalSteps(played).length > 0;
  // Without the goals, what can be done with the score stands on my own field.
  const apart = mine && !steps && !!scoreOf(game);
  const settled = !!scoreOf(game) || game.result?.forfeit;
  return (
    <div className="stride-game-after" style={ON_ICE}>
      <Styles href={styles} />
      <Score apart={apart} />
      {wrong}
      {mine && <Mine>{apart && <Doing />}</Mine>}
      {team && played && <Everybody played={played} />}
      <Published />
      {team && (
        <section className="stride-game-after__film" aria-label="Film">
          <PlayerCoach row={game} ended />
        </section>
      )}
      <section className="stride-game-after__more" aria-label="The rink">
        <PlaceFacts who={false} />
        <Foot>
          {!settled && <ToCalendar main />}
          <Actions>
            {settled && <ToResults />}
            <DetailsAction />
          </Actions>
        </Foot>
      </section>
    </div>
  );
}

/** Who was told to skate where. */
function Published() {
  const { data, team } = useView();
  const { lineup } = data;
  if (!team || !lineup || !(lineup.lines.length || lineup.goalies.length))
    return null;
  return (
    <section {...paintProps("snow")} aria-label="Lineup">
      <Styles href={before} />
      <Climb as="h2">Lineup</Climb>
      <LineBody lineup={lineup} />
    </section>
  );
}

const NONE: string[] = [];
function Score({ apart }: { apart: boolean }) {
  const { data, team } = useView();
  const { game, played } = data;
  const score = scoreOf(game);
  useTeamsTop(score && game);
  const board = useRef<HTMLDivElement>(null);
  const [cheered, setCheered] = useRemembered("game.cheered", NONE);
  const { decidedIn, unofficial } = game.result ?? {};
  const line = team && lineOf(data);
  const steps = team && played ? goalSteps(played) : [];
  const whole = !!score && isWhole(steps, score, !!beyond(decidedIn));
  const first = team && !!score && !cheered.includes(game.id);
  const cheer = () => {
    if (!score || score.home <= score.away || !board.current) return;
    // Not in the team's color: the pieces fly over the team's own field.
    celly(board.current, { kind: "win" });
  };
  const replay = useReplay({
    steps: whole ? steps : [],
    board,
    auto: first,
    onEnd: cheer,
  });
  const latest = useRef(cheer);
  latest.current = cheer;
  const { playing, shown } = replay;
  useEffect(() => {
    if (!first) return;
    setCheered((before) => [...before.slice(-20), game.id]);
    if (!playing) latest.current();
  }, [first, playing, game.id, setCheered]);
  if (!score) return <Unscored />;
  const [home, away] = (shown && steps[shown - 1]?.score) || [0, 0];
  const side = (which: ReturnType<typeof ownTeam>) => ({
    ...which,
    paint: teamPaint(which.colour),
  });
  return (
    <section {...paintProps("black")} className="stride-game-after__score">
      <div className="stride-game-after__when">
        {whole && <Again replay={replay} />}
        <Climb as="div">
          {playing ? (
            <b key="clock" ref={replay.clock} />
          ) : (
            <>
              <b>{finalMark({ unofficial, decidedIn })}</b>{" "}
              {dateShort(game.startsAt, game.timeZone)}
            </>
          )}
        </Climb>
      </div>
      <div
        ref={board}
        className="stride-game-after__board"
        data-club-name={game.teamName}
        data-final={wonScore(`${score.home}–${score.away}`)}
        data-playing={playing || undefined}
      >
        <ScoreEntry
          readOnly
          value={playing ? { home, away } : score}
          home={side(ownTeam(game))}
          away={side(opponentTeam(game))}
        />
        {line && !apart && <p className="stride-game-after__line">{line}</p>}
      </div>
      {!apart && (
        <Flow steps={steps} whole={whole} replay={replay}>
          <Doing />
        </Flow>
      )}
    </section>
  );
}

/** A forfeit, or a final nobody scored: what the server says in place of the board. */
function Unscored() {
  const { game } = useView().data;
  const { word, line } = headWords(game.result);
  return (
    <section {...paintProps("steel")} className="stride-game-after__unscored">
      <Styles href={before} />
      <div className="stride-game-after__when">
        <Climb as="div">{dateShort(game.startsAt, game.timeZone)}</Climb>
      </div>
      <GameFace game={game}>
        <b className="stride-game-before__clock stride-game-before__clock--word">
          {word}
        </b>
      </GameFace>
      <Climb>{line}</Climb>
    </section>
  );
}

/** What can be done with a score. */
function Doing() {
  const { team } = useView();
  const detail = usePageDetail("detail");
  return (
    <>
      {team && <StoryButton />}
      <Actions>
        <Action
          sign={<Share2 aria-hidden />}
          onClick={() => detail.open("share")}
        >
          Share
        </Action>
      </Actions>
    </>
  );
}

type View = ReturnType<typeof useView>;
const isMvp = ({ result }: View["data"]["game"], me: View["me"]) =>
  !!me?.personId && result?.mvpPersonId === me.personId;
/** My line, and "No points" only once every goal of ours has its name. */
function lineOf({ game, played }: View["data"]) {
  if (noPoints(game.myLine)) {
    const score = scoreOf(game);
    const steps = played ? goalSteps(played) : [];
    const known =
      !!score &&
      isWhole(steps, score, !!beyond(game.result?.decidedIn)) &&
      steps.every(({ ours }) => !ours || isNamed(ours.scorer));
    if (!known) return null;
  }
  return myLineWords(game.myLine);
}
const hasNight = (data: View["data"], me: View["me"]) =>
  isMvp(data.game, me) || !!lineOf(data) || !!data.game.mark;

/** What I did, in my team's color. */
function Mine({ children }: { children?: ReactNode }) {
  const { data, me } = useView();
  const { game, played } = data;
  const { myLine } = game;
  const mvp = isMvp(game, me);
  const line = lineOf(data);
  const missed = !!game.mark;
  const numeral = numeralOf(played, me, game.teamId);
  const paint: Paint = missed ? "steel" : "accent";
  const rest =
    !missed &&
    myLine &&
    (myLine.goalie
      ? `${plural(myLine.goalsAgainst, "goal")} against`
      : myLine.pim > 0 && `${myLine.pim} PIM`);
  const lines = missed ? ["No-show"] : mvp ? ["MVP"] : (line ?? "").split(", ");
  return (
    <section {...paintProps(paint)} className="stride-game-after__mine">
      <div className="stride-game-after__mine-in">
        <div>
          <Climb as="h2">Your night</Climb>
          <Poster lines={lines} />
          {mvp && line && <p>{line}</p>}
          {rest && <p>{rest}</p>}
          {children && <div className="stride-game-after__do">{children}</div>}
        </div>
        {!missed && (
          <Sweater
            className="stride-game-after__sweater"
            number={numeral}
            name={me?.name}
            colors={clothOf(game.teamColor)}
          />
        )}
      </div>
    </section>
  );
}

/** Everybody who played, the goalies first. */
function Everybody({ played }: { played: Played }) {
  const { data, me } = useView();
  const { guild } = useWorkspace();
  const { result } = data.game;
  const { skaters, goalies } = played;
  const person = (row: { personId?: string | null; name: string }) => (
    <>
      {row.personId ? (
        <Link
          to={playerPaths.person}
          params={{ personId: row.personId }}
          search={clubSearch(guild)}
        >
          {row.name}
        </Link>
      ) : (
        row.name
      )}
      {!!result?.mvpPersonId && result.mvpPersonId === row.personId && (
        <Trophy role="img" aria-label="MVP" />
      )}
    </>
  );
  const plate = (
    { numeral, name }: { numeral?: string | null; name: string },
    mine = false,
  ) => <Plate number={numeral || null} name={name} me={mine} />;
  const isMe = (id?: string | null) => !!id && id === me?.personId;
  // A score entered without the sheet still names its MVP.
  if (!skaters.length && !goalies.length)
    return result?.mvp ? (
      <section className="stride-game-after__played">
        <ul className="stride-game-after__goalies" aria-label="Most valuable">
          <li>
            {plate(
              { numeral: result.mvpNumeral, name: result.mvp },
              isMe(result.mvpPersonId),
            )}
            <span>
              {person({ name: result.mvp, personId: result.mvpPersonId })}
            </span>
          </li>
        </ul>
      </section>
    ) : null;
  return (
    <section className="stride-game-after__played">
      {goalies.length > 0 && (
        <ul className="stride-game-after__goalies" aria-label="Goalies">
          {goalies.map((row) => (
            <li key={row.personId ?? row.name}>
              {plate(row, isMe(row.personId))}
              <span>{person(row)}</span>
              <b>
                {[plural(row.saves, "save"), row.savePct]
                  .filter(Boolean)
                  .join(", ")}
              </b>
            </li>
          ))}
        </ul>
      )}
      {skaters.length > 0 && (
        <Figures
          label="Skater stats"
          name="Who played"
          columns={[
            ["G", "Goals"],
            ["A", "Assists"],
            ["P", "Points"],
          ]}
          rows={skaters.map((row, index) => ({
            key: row.personId ?? `${row.name}-${index}`,
            lead: plate(row, isMe(row.personId)),
            name: person(row),
            me: isMe(row.personId),
            figures: [
              <span key="g" title={goalsOf(row.g)}>
                {row.g}
              </span>,
              <span key="a" title={assistsOf(row.a)}>
                {row.a}
              </span>,
              <b key="p" title={pointsOf(row.p)}>
                {row.p}
              </b>,
            ],
          }))}
        />
      )}
    </section>
  );
}
