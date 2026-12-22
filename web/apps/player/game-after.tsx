import { Link } from "@tanstack/react-router";
import { Share2, Trophy } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Actions,
  Button,
  Climb,
  Crest,
  celly,
  Foot,
  Plate,
  Poster,
  ScoreEntry,
  Sweater,
  toast,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { assistsOf, goalsOf, pointsOf } from "../../../src/copy";
import { playerPaths } from "../../routes";
import { useRemembered } from "../../shell/memory";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import { PlayerCoach } from "../hone/entry";
import type { PlayerGame } from "./api";
import { ON_ICE } from "./game/face";
import { Figures } from "./game/figures";
import {
  assistWords,
  type GoalStep,
  goalSteps,
  periodWords,
  spread,
} from "./game/goals";
import { LineBody } from "./game/line";
import { DetailsAction, PlaceFacts } from "./game/tonight";
import { useView } from "./game/view";
import styles from "./game-after.css?url";
import { ToResults } from "./game-before";
import before from "./game-before.css?url";
import { finalLine, scoreOf, teamPaint } from "./next/words";
import {
  dateShort,
  myLineWords,
  opponentTeam,
  ownTeam,
  playerSearch,
  plural,
} from "./shared";

type Played = NonNullable<PlayerGame["played"]>;

/** The recap: the score, how it came about, my part in it and everybody's. */
export function After() {
  const { data, team, wrong } = useView();
  const { game, played } = data;
  useTop("steel");
  return (
    <div className="stride-game-after" style={ON_ICE}>
      <Styles href={styles} />
      <Score />
      {wrong}
      {team && <Mine />}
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
          <ToResults />
          <Actions>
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

/** A team keeps one color; the numbers and the trim are white. */
const clothOf = (color?: string) =>
  color ? { primary: color, secondary: "#ffffff" } : undefined;

const NONE: string[] = [];
function Score() {
  const { data, team } = useView();
  const { game, played } = data;
  const score = scoreOf(game);
  const board = useRef<HTMLDivElement>(null);
  const [cheered, setCheered] = useRemembered("game.cheered", NONE);
  const won = !!score && score.home > score.away;
  const first = team && won && !cheered.includes(game.id);
  useEffect(() => {
    if (!first || !board.current) return;
    setCheered((before) => [...before.slice(-20), game.id]);
    celly(board.current, {
      kind: "win",
      colors: game.teamColor ? [game.teamColor] : undefined,
    });
  }, [first, game.id, game.teamColor, setCheered]);
  if (!score) return null;
  const steps = team && played ? goalSteps(played) : [];
  const side = (which: ReturnType<typeof ownTeam>) => ({
    ...which,
    paint: teamPaint(which.colour),
  });
  const { decidedIn, unofficial } = game.result ?? {};
  return (
    <section {...paintProps("black")} className="stride-game-after__score">
      <Climb as="div">
        <b>
          {unofficial ? "Unofficial" : "Final"}
          {decidedIn && `, ${decidedIn}`}
        </b>{" "}
        {dateShort(game.startsAt, game.timeZone)}
      </Climb>
      <div ref={board} className="stride-game-after__board">
        <ScoreEntry
          readOnly
          value={score}
          home={side(ownTeam(game))}
          away={side(opponentTeam(game))}
        />
      </div>
      <Goals steps={steps}>
        <Share words={finalLine(game)} />
      </Goals>
    </section>
  );
}

/** The goals on the ice, each a step up from the one before. Pressing one tells it. */
function Goals({
  steps,
  children,
}: {
  steps: GoalStep[];
  children: ReactNode;
}) {
  const { data } = useView();
  const [asked, setAsked] = useState<string>();
  const told =
    steps.find(({ key }) => key === asked) ??
    steps.filter(({ ours }) => ours).at(-1) ??
    steps.at(-1);
  const at = spread(steps);
  const them = opponentTeam(data.game);
  const { teamColor } = data.game;
  return (
    <>
      {steps.length > 0 && (
        <ol
          className="stride-game-after__steps"
          aria-label="Goals"
          style={{ "--steps": steps.length } as CSSProperties}
        >
          {["1st", "2nd", "3rd"].map((period) => (
            <li key={period} className="stride-game-after__period" aria-hidden>
              {period}
            </li>
          ))}
          {steps.map((step, index) => (
            <li
              key={step.key}
              style={
                {
                  "--x": `${at[index]}%`,
                  "--up": step.score[0] - step.score[1],
                } as CSSProperties
              }
            >
              <button
                type="button"
                className="stride-game-after__goal"
                aria-pressed={step === told}
                aria-label={`${[periodWords(step), step.time].filter(Boolean).join(" ")}. ${step.ours?.scorer ?? them.name} scores, ${step.score.join("–")}`}
                onClick={() => setAsked(step.key)}
              >
                {step.ours ? (
                  <Sweater
                    number={step.ours.numeral}
                    colors={clothOf(teamColor)}
                  />
                ) : (
                  <Crest team={them} size={32} decorative />
                )}
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="stride-game-after__teller">
        {told && (
          <p aria-live="polite">
            {told.ours ? (
              <Plate number={told.ours.numeral || null} me={told.ours.mine} />
            ) : (
              <Crest team={them} size={32} decorative />
            )}
            <span>
              <b>{told.ours?.scorer ?? them.name}</b>{" "}
              {told.ours && <small>{assistWords(told.ours.assists)}</small>}
            </span>
            <b>
              {[periodWords(told), told.time].filter(Boolean).join(" ") ||
                told.score.join("–")}
            </b>
          </p>
        )}
        {children}
      </div>
    </>
  );
}

function Share({ words }: { words: string }) {
  const share = async () => {
    const url = `${location.origin}${location.pathname}`;
    try {
      if (navigator.share)
        await navigator.share({ title: words, text: words, url });
      else {
        await navigator.clipboard.writeText(`${words} ${url}`);
        toast("Copied", "success");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast("Couldn't share it. Try again.", "error");
    }
  };
  return (
    <Button variant="primary" size="big" onClick={() => void share()}>
      <Share2 aria-hidden /> Share
    </Button>
  );
}

/** What I did, in my team's color. */
function Mine() {
  const { data, me } = useView();
  const { game, played } = data;
  const { result, myLine } = game;
  const mvp = !!me?.personId && result?.mvpPersonId === me.personId;
  const line = myLineWords(myLine);
  const missed = !!game.mark;
  if (!mvp && !line && !missed) return null;
  const numeral = [...(played?.skaters ?? []), ...(played?.goalies ?? [])].find(
    ({ personId }) => personId && personId === me?.personId,
  )?.numeral;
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
        </div>
        {!missed && (
          <Sweater
            className="stride-game-after__sweater"
            number={numeral}
            name={me?.name?.split(" ")[0]}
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
          search={playerSearch(guild)}
        >
          {row.name}
        </Link>
      ) : (
        row.name
      )}
      {(result?.mvpPersonId
        ? result.mvpPersonId === row.personId
        : result?.mvp === row.name) && <Trophy role="img" aria-label="MVP" />}
    </>
  );
  const plate = (numeral?: string | null, mine = false) => (
    <Plate number={numeral || null} me={mine} />
  );
  const isMe = (id?: string | null) => !!id && id === me?.personId;
  if (!skaters.length && !goalies.length) return null;
  return (
    <section className="stride-game-after__played">
      {goalies.length > 0 && (
        <ul className="stride-game-after__goalies" aria-label="Goalies">
          {goalies.map((row) => (
            <li key={row.personId ?? row.name}>
              {plate(row.numeral, isMe(row.personId))}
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
            lead: plate(row.numeral, isMe(row.personId)),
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
