import { Link, useBlocker, useSearch } from "@tanstack/react-router";
import {
  Beer,
  CalendarDays,
  CalendarSync,
  ClipboardCheck,
  Flag,
  type LucideIcon,
  Pencil,
  ShieldAlert,
  Siren,
  Tally5,
  Trophy,
  Users,
} from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Block,
  Board,
  Climb,
  outcome,
  Poster,
  type Score,
  ScoreEntry,
  Stack,
  Sweater,
  toast,
} from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import type { Paint } from "../../../packages/ui/src/paint";
import { winner } from "../../../packages/ui/src/score-entry";
import { Slab } from "../../../packages/ui/src/slab";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import {
  ALERT_NOT_SAVED,
  resultAction,
  UNOFFICIAL,
  wonScore,
} from "../../../src/copy";
import { lateMark } from "../../../src/core/results";
import { useBackCloses } from "../../shell/layers";
import { Styles } from "../../shell/styles";
import { useTourPlan } from "../../tour/context";
import { Button, ConfirmDialog } from "../../ui";
import { scopedSearch } from "../../workspace";
import { RallyActions } from "../device/phone";
import { finalMark, wonWords } from "../player/game/final";
import { needsOf, pendingKeys } from "./alerts-model";
import { useAttendance } from "./attendance";
import {
  BenchDetails,
  BenchPage,
  homeOf,
  lineOf,
  Meanwhile,
  paintOf,
  playedOn,
  Queue,
  ShutBlock,
  Ways,
} from "./bench";
import { calendarLink } from "./calendar-search";
import { useHome } from "./data";
import { ACTION, inAction } from "./day/parts";
import { against, firstName, isPractice, markLetter } from "./day/words";
import { useDuties } from "./duties";
import type { ScreenProps } from "./frame";
import { teamsOf } from "./game/scorers";
import { GoalsBody } from "./goals";
import type { DayGame } from "./jobs";
import { goalsToName } from "./night-goals";
import {
  effectiveMvp,
  type MvpPayload,
  type Payload,
  type ResultScore,
} from "./ops";
import { canAddPenalty, Penalties } from "./penalties";
import { GameSuspensions } from "./player-discipline";
import { GoalStrip, ShareRecap } from "./recap";
import { goalsOf, recapText, sheetLine } from "./recap-words";
import { mayEnter, shownResult } from "./result";
import { Players, RollMarks } from "./roll";
import { othersWait } from "./roll-queue";
import styles from "./wrap-up.css?url";

type Ended = "REG" | "OT" | "SO";
type Job = "result" | "goals" | "mvp" | "roll" | "penalties" | "final";
const ENDED = [
  { value: "REG", label: "Regulation" },
  { value: "OT", label: "Overtime" },
  { value: "SO", label: "Shootout" },
] satisfies { value: Ended; label: string }[];
const digits = ({ home, away }: Score) => `${home}–${away}`;
/** "3–2 OT": the score with how it was decided. */
const words = (score: Score, decidedIn?: string | null) =>
  [digits(score), lateMark(decidedIn)].filter(Boolean).join(" ");

/** The one row of quiet actions under a job: what it adds, the game's pages, "Details". */
function Quiet({
  props,
  children,
}: {
  props: ScreenProps;
  children?: ReactNode;
}) {
  return (
    <Ways props={props} tabs={["lineup", "roll"]}>
      {children}
      <BenchDetails />
    </Ways>
  );
}

/** Whether the open step holds something that would be lost. */
function useUnsaved(unsaved: boolean, onUnsaved: (unsaved: boolean) => void) {
  useEffect(() => {
    onUnsaved(unsaved);
    return () => onUnsaved(false);
  }, [unsaved, onUnsaved]);
}

/** Leaving Wrap-up, or the step, with an unsaved score or pick is asked about first.
 * A side opening beside it, or a sheet over it, leaves nothing. */
function Leaving({
  unsaved,
  turning,
  onStay,
}: {
  unsaved: boolean;
  /** Another step was asked for. */
  turning?: () => void;
  onStay: () => void;
}) {
  const question = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      const at = ({ pathname, search }: typeof current) => {
        const { tab, guild, team } = search as Record<string, unknown>;
        return [pathname, tab, guild, team].join(" ");
      };
      return unsaved && at(current) !== at(next);
    },
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });
  const blocked = question.status === "blocked";
  if (!blocked && !turning) return null;
  return (
    <ConfirmDialog
      title="Discard changes?"
      tone="danger"
      confirm="Discard changes"
      onClose={() => (blocked ? question.reset() : onStay())}
      onConfirm={() => (blocked ? question.proceed() : turning?.())}
    />
  );
}

function ResultBody({
  props,
  onSaved,
  onUnsaved,
}: {
  props: ScreenProps;
  onSaved: () => void;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const { game, ops, send } = props;
  const { queued, saved } = shownResult(game, ops);
  // The score this was opened on. One entered after that is the server's to answer, never overwritten.
  const [seen] = useState<ResultScore | null>(
    () =>
      queued?.expected ??
      (saved && saved.goalsFor !== null
        ? {
            goalsFor: saved.goalsFor,
            goalsAgainst: saved.goalsAgainst,
            decidedIn: saved.decidedIn,
          }
        : null),
  );
  const [score, setScore] = useState<Score | null>(() => scoreOf(props));
  const [ended, setEnded] = useState<Ended>(
    (queued?.decidedIn ?? saved?.decidedIn ?? "REG") as Ended,
  );
  // The page is read again before a second press could send the score twice.
  const saving = useRef(false);
  const [won, setWon] = useState(false);
  const board = useRef<HTMLElement>(null);
  const [opened] = useState(() => ({ score, ended }));
  useUnsaved(
    !won &&
      !!score &&
      (score.home !== opened.score?.home ||
        score.away !== opened.score?.away ||
        ended !== opened.ended),
    onUnsaved,
  );
  const save = async () => {
    if (!score || saving.current) return;
    saving.current = true;
    setWon(true);
    const sent = await send({
      action: "result-enter",
      gameId: game.id,
      goalsFor: String(score.home),
      goalsAgainst: String(score.away),
      decidedIn: ended,
      expected: seen,
    });
    if (sent === "waits")
      toast(ALERT_NOT_SAVED, "neutral", { scope: "result" });
    if (sent === "saved")
      toast(words(score, ended), "success", { scope: "result", heard: true });
    if (sent === "saved" && winner(score) === "home" && board.current)
      await outcome(board.current, { kind: "win", hold: 1200 });
    else feel("light");
    onSaved();
  };
  return (
    <>
      <Queue props={props} />
      <div
        className="rally-wrap-up__score"
        data-tour="gd-score-fields"
        // The board fills the screen: a card beside all of it would have no room.
        data-tour-control='[data-side="home"] .ui-score-entry__by'
        data-club-name={homeOf(props).team?.name}
        data-final={score ? wonScore(digits(score)) : undefined}
      >
        <ScoreEntry
          ref={board}
          {...teamsOf(props)}
          value={score}
          onChange={setScore}
          readOnly={won}
        />
      </div>
      <div className="rally-roll__foot rally-wrap-up__save">
        <div data-tour="gd-score-decision">
          <Slab
            label="Ended in"
            options={[...ENDED]}
            value={ended}
            onChange={setEnded}
            disabled={won}
          />
        </div>
        <Button
          variant="primary"
          className="rally-roll__main"
          data-tour="gd-enter-score"
          disabled={!score || won}
          onClick={() => void save()}
        >
          Save score
        </Button>
        <Quiet props={props} />
      </div>
    </>
  );
}

const numeral = (number?: string | number | null) =>
  Number.parseInt(String(number ?? ""), 10) || 1000;

function scoreOf({ game, ops }: ScreenProps): Score | null {
  const { queued, saved } = shownResult(game, ops);
  if (queued)
    return {
      home: Number(queued.goalsFor),
      away: Number(queued.goalsAgainst),
    };
  return saved && saved.goalsFor !== null && saved.goalsAgainst !== null
    ? { home: saved.goalsFor, away: saved.goalsAgainst }
    : null;
}

function MvpBody({
  props,
  onSaved,
  onWho,
  onUnsaved,
}: {
  props: ScreenProps;
  onSaved: () => void;
  onWho: () => void;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const { game, ops, send } = props;
  const mvp = effectiveMvp(game, ops);
  // By number, as in "Who scored?".
  const candidates = game.people
    .filter((person) => game.mvpCandidates.includes(person.id))
    .toSorted((a, b) => numeral(a.number) - numeral(b.number));
  const [pick, setPick] = useState(mvp?.id ?? null);
  // The MVP this was opened on. One named after that is the server's to answer, never overwritten.
  const [seen] = useState(() => {
    const queued = ops
      .map(({ payload }) => payload as Payload)
      .findLast((op): op is MvpPayload => op.action === "mvp-set");
    return queued ? queued.expectedVersion : (game.mvp?.version ?? null);
  });
  const [clear, setClear] = useState(false);
  const [opened] = useState(pick);
  useUnsaved(pick !== opened && pick !== (mvp?.id ?? null), onUnsaved);
  const sweater = useRef<HTMLDivElement>(null);
  const colors = useKit(props);
  const chosen = candidates.find((person) => person.id === pick);
  const line = chosen ? sheetLine(game.goalRows, chosen.id) : [];
  const saving = useRef(false);
  const set = (personId: string | null) =>
    send({
      action: "mvp-set",
      gameId: game.id,
      personId,
      expectedVersion: seen,
    });
  const save = async () => {
    if (!chosen || saving.current) return;
    saving.current = true;
    // The one already shown is saved, unless it still waits here.
    const sent =
      chosen.id !== mvp?.id
        ? await set(chosen.id)
        : ops.some(({ payload }) => (payload as Payload).action === "mvp-set")
          ? "waits"
          : "saved";
    if (sent === "waits") toast(ALERT_NOT_SAVED, "neutral", { scope: "mvp" });
    if (sent === "saved")
      toast(`${firstName(chosen.name)} is MVP`, "success", { scope: "mvp" });
    if (sent === "saved" && sweater.current)
      await outcome(sweater.current, {
        kind: "mvp",
        hold: 850,
        colors: colors && [colors.primary, colors.secondary],
      });
    onSaved();
  };
  const none = () => (mvp ? setClear(true) : onSaved());
  return (
    <>
      <Queue props={props} />
      <div
        className="rally-wrap-up__star"
        data-nobody={!candidates.length || undefined}
      >
        <Poster
          cap={0.17}
          lede={candidates.length ? "MVP" : undefined}
          lines={
            chosen
              ? [firstName(chosen.name)]
              : candidates.length
                ? ["Who?"]
                : ["Nobody", "to pick"]
          }
        />
        {line.length > 0 && (
          <p className="rally-wrap-up__line">
            {line.map((words) => (
              <span key={words}>{words}</span>
            ))}
          </p>
        )}
        <div
          className="rally-wrap-up__sweater"
          ref={sweater}
          key={chosen?.id ?? "none"}
          data-ghost={!chosen || undefined}
        >
          <Sweater
            number={chosen?.number ?? ""}
            name={chosen?.name}
            letter={markLetter(chosen?.mark)}
            colors={colors}
          />
        </div>
      </div>
      {candidates.length > 0 ? (
        <div className="rally-wrap-up__picks">
          <Board
            label="MVP"
            lines={[
              {
                places: candidates.map((person) => ({
                  id: person.id,
                  name: sweaterNameAmong(
                    person.name,
                    candidates.map((one) => one.name),
                  ),
                  number: person.number,
                  state: person.id === pick ? "here" : "unmarked",
                  pressed: person.id === pick,
                })),
              },
            ]}
            onPress={(id) => {
              feel("tick");
              setPick(id);
            }}
          />
        </div>
      ) : (
        <Climb as="p">Mark who played, then pick</Climb>
      )}
      <div className="rally-roll__foot rally-roll__foot--beside rally-roll__foot--choose">
        <div className="rally-roll__row rally-wrap-up__choose">
          <Button className="rally-roll__main" onClick={none}>
            No MVP
          </Button>
          {candidates.length > 0 ? (
            <Button
              variant="primary"
              className="rally-roll__main"
              disabled={!chosen}
              onClick={() => void save()}
            >
              Save MVP
            </Button>
          ) : (
            <Button
              variant="primary"
              className="rally-roll__main"
              onClick={onWho}
            >
              Who played
            </Button>
          )}
        </div>
        <Quiet props={props} />
      </div>
      {clear && mvp && (
        <ConfirmDialog
          title="Clear MVP?"
          confirm="Clear MVP"
          cancel="Keep MVP"
          tone="danger"
          onClose={() => setClear(false)}
          onConfirm={() => {
            setClear(false);
            void set(null);
            onSaved();
          }}
        >
          <p>{mvp.name}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** The sweater worn tonight, once the home page of the team has said its colors. */
function useKit({ game, guild }: ScreenProps) {
  const home = useHome(guild, game.teamId);
  return home.data?.team.jerseyColors?.home;
}

/** "Win 4–3" with the score first, as it is said. */
const asSaid = (words: string) =>
  words.replace(
    /^(Win|Loss|Tie) (.+)$/,
    (_, how: string, score: string) => `${score} ${how.toLowerCase()}`,
  );

/** The league names another score than the bench: which one stands. */
function LeagueSays({ props }: { props: ScreenProps }) {
  const { game, ops, send } = props;
  const [answered, setAnswered] = useState(new Set<string>());
  const waiting = pendingKeys(ops, game.id);
  const results = (game.leagueChanges ?? []).filter(
    ({ kind }) => kind === "result",
  );
  const needs = needsOf(game);
  return results.flatMap(({ id, league }) => {
    const need = needs.find(({ key }) => key === `league:${id}`);
    if (!need) return [];
    return (
      <Meanwhile
        key={need.key}
        // Ours first, as in every other strip that asks to keep or to use.
        answers={need.answers.toReversed().map((answer) => ({
          label: answer.label,
          disabled: waiting.has(need.key) || answered.has(need.key),
          onClick: () => {
            setAnswered((before) => new Set(before).add(need.key));
            void send(answer.payload);
          },
        }))}
      >
        {league ? (
          <>
            League: <span>{asSaid(league)}</span>
          </>
        ) : (
          [need.title, need.note].filter(Boolean).join(". ")
        )}
      </Meanwhile>
    );
  });
}

function FinalBody({
  props,
  came,
  open,
}: {
  props: ScreenProps;
  came: string;
  open: (job: Job) => void;
}) {
  const { game, guild, ops, time } = props;
  const scope = useSearch({ strict: false });
  const home = useHome(guild, game.teamId);
  const score = scoreOf(props);
  const mvp = effectiveMvp(game, ops);
  const star = game.people.find((person) => person.id === mvp?.id);
  const colors = useKit(props);
  const next =
    !home.error && home.data
      ? [home.data.today, ...home.data.upcoming].find(
          (item) =>
            item &&
            item.id !== game.id &&
            item.startsAt * 1000 > Math.max(time.nowMs, game.startsAt * 1000) &&
            item.status !== "cancelled" &&
            item.status !== "postponed",
        )
      : null;
  const practice = isPractice(game);
  const us = home.data?.team.name ?? homeOf(props).team?.name ?? "";
  const them = against(game);
  const { queued, saved } = shownResult(game, ops);
  const decidedIn = queued?.decidedIn ?? saved?.decidedIn;
  const steps = goalsOf(game, score, decidedIn);
  const { read, duties, nameOf } = useDuties({
    guild,
    team: game.teamId,
    gameId: game.id,
    people: game.people,
  });
  /** Over, and nobody said how it ended: that comes before the next game. */
  const enter = !score && mayEnter(game, time.nowMs);
  const beer = duties?.find(({ duty }) => duty === "beer");
  const onward = next
    ? {
        to: "/apps/gameday/$gameId" as const,
        params: { gameId: next.id },
        search: scopedSearch(scope, guild, { team: game.teamId }),
      }
    : null;
  return (
    <>
      <Queue props={props} />
      <LeagueSays props={props} />
      <div className="rally-wrap-up__final" data-star={star ? "" : undefined}>
        {score && (
          <div
            className="rally-wrap-up__score"
            data-tour="gd-saved-score"
            data-tour-control='[data-side="home"] .ui-score-entry__digits'
          >
            <ScoreEntry {...teamsOf(props)} value={score} readOnly />
          </div>
        )}
        {star && (
          <div className="rally-wrap-up__sweater">
            <Sweater
              number={star.number}
              name={star.name}
              letter={markLetter(star.mark)}
              colors={colors}
            />
          </div>
        )}
        <div className="rally-wrap-up__facts">
          {score ? (
            <Climb as="h2">{wonWords(us, them, score)}</Climb>
          ) : (
            <Poster cap={0.1} lines={practice ? [came] : ["No score yet"]} />
          )}
          <ul>
            {star && (
              <li>
                <Trophy aria-hidden /> {firstName(star.name)} is MVP
              </li>
            )}
            {!practice && (
              <li>
                <Users aria-hidden /> {came}
              </li>
            )}
            {/* The line keeps its place until it is known who has it. */}
            {!practice && (beer ? !beer.skipped : read.isPending) && (
              <li data-waiting={beer ? undefined : ""}>
                <Beer aria-hidden />{" "}
                {beer?.holder
                  ? `Beer’s on ${firstName(nameOf(beer.holder) ?? "")}`
                  : "Nobody has beer"}
              </li>
            )}
          </ul>
        </div>
      </div>
      <GoalStrip
        steps={steps}
        game={game as unknown as DayGame}
        us={us}
        them={them}
      />
      <div className="rally-roll__foot rally-roll__foot--beside">
        {score && !practice ? (
          <ShareRecap
            text={recapText({
              us,
              them,
              score,
              decidedIn,
              day: playedOn(game),
              steps,
              mvp: mvp?.name,
            })}
          />
        ) : enter ? (
          <Button
            variant="primary"
            className="rally-roll__main"
            onClick={() => open("result")}
          >
            {resultAction(false)}
          </Button>
        ) : onward ? (
          <Link className="button button--primary rally-roll__main" {...onward}>
            Next game
          </Link>
        ) : (
          <Link
            className="button button--primary rally-roll__main"
            {...calendarLink(scope, guild, game.teamId)}
          >
            Calendar
          </Link>
        )}
        <Quiet props={props}>
          {((score && !practice) || enter) && onward && (
            <Link className={ACTION} {...onward}>
              {inAction(<CalendarSync aria-hidden />, "Next game")}
            </Link>
          )}
          {score && mayEnter(game, time.nowMs) && (
            <Action sign={<Pencil />} onClick={() => open("result")}>
              {resultAction(true)}
            </Action>
          )}
          {/* The next game is a step nearer than the whole calendar: a row holds one of the two. */}
          {(enter || (score && !practice) ? !onward : onward) && (
            <Link
              className={ACTION}
              {...calendarLink(scope, guild, game.teamId)}
            >
              {inAction(<CalendarDays aria-hidden />, "Calendar")}
            </Link>
          )}
        </Quiet>
      </div>
    </>
  );
}

/** After the horn: the score, the MVP, who played, the penalties, and what the night comes to. */
export function WrapUp(props: ScreenProps) {
  const { game, guild, ops, send, online, time } = props;
  const roll = useAttendance(props);
  const colors = useKit(props);
  const [adding, setAdding] = useState(false);
  const [passed, setPassed] = useState<Set<Job>>(new Set());
  const practice = isPractice(game);
  const { queued, saved } = shownResult(game, ops);
  const score = scoreOf(props);
  const mvp = effectiveMvp(game, ops);
  const may = mayEnter(game, time.nowMs);
  const here = roll.ids.filter((id) =>
    ["here", "late"].includes(roll.statusOf(id) ?? ""),
  ).length;
  const came = `${here} of ${roll.ids.length} ${practice ? "came" : "played"}`;
  const decidedIn = queued?.decidedIn ?? saved?.decidedIn;
  const goals = score ? goalsToName(score, decidedIn) : 0;
  // Our goals, said here until the league says them. Without one of ours there is nothing to say.
  const naming = may && !!game.nightGoals?.open && goals > 0;
  const named = game.goalRows?.length ?? 0;
  const done: Record<Job, boolean> = {
    result: Boolean(score) || !may,
    goals: !naming || named >= goals || passed.has("goals"),
    mvp: Boolean(mvp) || passed.has("mvp"),
    roll: roll.confirmed || !roll.ids.length,
    penalties: true,
    final: false,
  };
  const jobs: Job[] = practice
    ? ["roll", "final"]
    : [
        "result",
        ...(naming || (score && named > 0) ? ["goals" as const] : []),
        "roll",
        "mvp",
        "penalties",
        "final",
      ];
  const first = (after: Set<Job>, just?: Job) =>
    jobs.find((job) => job !== just && !done[job] && !after.has(job)) ??
    "final";
  // A game opens on its score, or on the board that waits for it. A practice has none.
  const [open, setOpen] = useState<Job | null>(() =>
    practice ? first(passed) : score ? "final" : "result",
  );
  const [unsaved, setUnsaved] = useState(false);
  const [turning, setTurning] = useState<{ job: Job | null }>();
  const turn = (job: Job | null) =>
    unsaved && job !== open ? setTurning({ job }) : setOpen(job);
  // A saved score brings its goals with it, so what comes next is asked of the page as it is then.
  const latest = useRef(first);
  latest.current = first;
  const go = (job: Job) => {
    const after = new Set(passed).add(job);
    setPassed(after);
    setOpen(latest.current(after, job));
  };
  // Editing a saved score is a step into the wrap-up: the way back ends on the final.
  useBackCloses(!!saved && open === "result", () => turn("final"));
  // The same marks stand here, but nobody arrives any more.
  useTourPlan("rallyRoll", { steps: [] });
  useTourPlan(
    "rallyScore",
    !online || queued || practice || roll.closed
      ? { steps: [] }
      : saved?.words
        ? {
            subject: `${game.id}:saved`,
            steps: ["gd-saved-score"],
            offer: false,
          }
        : may && !saved
          ? {
              subject: game.id,
              steps: ["gd-score-fields", "gd-score-decision", "gd-enter-score"],
              // The board stands open: an offer would lie over what is pressed now.
              offer: false,
            }
          : { steps: [] },
  );
  // Until the first whistle there is nothing to wrap up.
  const early = game.startsAt * 1000 > time.nowMs && !score;
  if (roll.closed || (early && !practice))
    return (
      <div className="rally-wrap-up">
        <Styles href={styles} />
        <BenchPage props={props} title="Wrap-up" paint="steel" full>
          <ShutBlock
            props={props}
            name="Wrap-up"
            opens={game.startsAt}
            tour="gd-score-fields"
          />
        </BenchPage>
      </div>
    );
  const team = paintOf(props);
  const penalties = game.penalties.rows.length;
  const said = score && words(score, decidedIn);
  // The opened block says it, at its score: a closed one beneath does not repeat it.
  const facts = said && (
    <>
      {said}
      {saved?.unofficial && !queued && <small>{UNOFFICIAL}</small>}
    </>
  );
  const look: Record<
    Job,
    {
      paint: Paint;
      Icon: LucideIcon;
      name: string;
      fact?: ReactNode;
      opened: { sign: ReactElement; name: string; fact?: ReactNode };
    }
  > = {
    result: {
      paint: "black",
      Icon: Tally5,
      name: "Final score",
      fact: said,
      opened: lineOf(props, {
        name: "Final score",
        fact: playedOn(game),
      }),
    },
    goals: {
      paint: "steel",
      Icon: Siren,
      name: "Goals",
      fact: naming && named < goals ? `${named} of ${goals}` : named,
      opened: lineOf(props, { name: "Goals", fact: facts || playedOn(game) }),
    },
    mvp: {
      paint: team,
      Icon: Trophy,
      name: "MVP",
      fact: mvp && firstName(mvp.name),
      opened: lineOf(props, {
        name: against(game),
        fact: facts || playedOn(game),
      }),
    },
    roll: {
      // Roll call is the white page: what a practice opens on here is not.
      paint: practice ? "steel" : "snow",
      Icon: ClipboardCheck,
      name: practice ? "Who came?" : "Who played?",
      fact: `${here} of ${roll.ids.length}`,
      opened: lineOf(props, { fact: playedOn(game) }),
    },
    penalties: {
      paint: "steel",
      Icon: ShieldAlert,
      name: "Any penalties?",
      fact: penalties || undefined,
      opened: lineOf(props, {
        name: "Penalties",
        fact: facts || playedOn(game),
      }),
    },
    final: {
      paint: practice ? "black" : team,
      Icon: Flag,
      name: practice ? "Practice" : "Final",
      fact: practice ? came : said,
      opened: lineOf(props, {
        name: practice ? undefined : against(game),
        fact: (
          <>
            {finalMark({ decidedIn })}
            {game.result?.source === "league" ? (
              <small>league result</small>
            ) : (
              saved?.unofficial && !queued && <small>{UNOFFICIAL}</small>
            )}
          </>
        ),
      }),
    },
  };
  const body: Record<Job, () => ReactElement> = {
    result: () =>
      may ? (
        <ResultBody
          props={props}
          onSaved={() => go("result")}
          onUnsaved={setUnsaved}
        />
      ) : (
        <>
          <LeagueSays props={props} />
          {/* The league may report while somebody types here. */}
          {score ? (
            <div className="rally-wrap-up__score">
              <ScoreEntry {...teamsOf(props)} value={score} readOnly />
            </div>
          ) : (
            <Poster cap={0.1} lines={["No score yet"]} />
          )}
          <Quiet props={props} />
        </>
      ),
    goals: () => (
      <GoalsBody
        props={props}
        score={score}
        decidedIn={decidedIn}
        naming={naming}
        colors={colors}
        onDone={() => go("goals")}
      >
        <Quiet props={props} />
      </GoalsBody>
    ),
    mvp: () => (
      <MvpBody
        props={props}
        onSaved={() => go("mvp")}
        onWho={() => setOpen("roll")}
        onUnsaved={setUnsaved}
      />
    ),
    roll: () =>
      roll.ids.length ? (
        <>
          {othersWait(props) && <Queue props={props} />}
          <RollMarks
            props={props}
            roll={roll}
            practice={practice}
            played
            onFind={roll.showFind}
            onDone={() => go("roll")}
          />
          <Quiet props={props} />
        </>
      ) : (
        <>
          <Poster cap={0.1} lines={["Nobody", "is in"]} />
          <div className="rally-roll__foot">
            <Quiet props={props} />
          </div>
        </>
      ),
    penalties: () => (
      <div className="rally-wrap-up__penalties">
        <Penalties
          game={game}
          ops={ops}
          send={send}
          played={roll.ids}
          adding={adding}
          onAdd={setAdding}
        />
        <GameSuspensions
          guild={guild}
          game={game}
          online={online}
          ops={ops}
          send={send}
        />
        <div className="rally-roll__foot rally-roll__foot--beside rally-roll__foot--choose">
          <div className="rally-roll__row rally-wrap-up__choose">
            {canAddPenalty(game, ops) && (
              <Button
                className="rally-roll__main"
                onClick={() => setAdding(true)}
              >
                Add penalty
              </Button>
            )}
            <Button
              variant="primary"
              className="rally-roll__main"
              onClick={() => go("penalties")}
            >
              Done
            </Button>
          </div>
          <Quiet props={props} />
        </div>
      </div>
    ),
    final: () => <FinalBody props={props} came={came} open={turn} />,
  };
  // The score is said once: while the final stands open, its own button leads to the board.
  const shown = jobs.filter(
    (job) =>
      job !== "result" ||
      open === "result" ||
      !score ||
      (may && open !== "final"),
  );
  // What is open stands first, then what is still to do, then what is done. The night's end lies under them.
  const waits = (job: Job) => (job === "final" ? 2 : done[job] ? 1 : 0);
  const order = [
    ...shown.filter((job) => job === open),
    ...shown
      .filter((job) => job !== open && (job !== "final" || score || practice))
      .sort((a, b) => waits(a) - waits(b)),
  ];
  // Only the marks have a list to stand beside them; every other page runs to the edge.
  const players = open === "roll" && roll.ids.length > 0;
  return (
    <div className="rally-wrap-up">
      <Styles href={styles} />
      <Leaving
        unsaved={unsaved}
        turning={
          turning &&
          (() => {
            setUnsaved(false);
            setOpen(turning.job);
            setTurning(undefined);
          })
        }
        onStay={() => setTurning(undefined)}
      />
      <BenchPage
        props={props}
        title="Wrap-up"
        paint={open ? look[open].paint : "black"}
        full={!players}
        sideTitle={players ? "Players" : undefined}
        side={
          <>
            {players && <Players props={props} roll={roll} />}
            {online && <RallyActions game={game} />}
          </>
        }
        layers={roll.layers}
      >
        <Stack
          label="Wrap-up"
          open={open}
          onOpen={(id) => turn(id as Job | null)}
        >
          {order.map((job) => {
            const { paint, Icon, name, fact, opened } = look[job];
            return (
              <Block
                key={job}
                id={job}
                // Only what stands open, and the night's end, has a colour of its own.
                paint={job === open || job === "final" ? paint : "steel"}
                shut={{
                  sign: <Icon aria-hidden />,
                  name,
                  fact: fact || undefined,
                }}
                opened={opened}
              >
                {body[job]()}
              </Block>
            );
          })}
        </Stack>
      </BenchPage>
    </div>
  );
}
