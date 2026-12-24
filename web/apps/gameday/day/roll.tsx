import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
  Actions,
  Board,
  type BoardPlace,
  Foot,
  Poster,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Sign } from "../../../shell/sign";
import { useTourPlan } from "../../../tour/context";
import { useRollRows } from "../attendance";
import type { ScreenProps } from "../frame";
import { goalieMissing } from "../jobs";
import { MARK_WORDS, type Mark } from "../ops";
import { stepStarts } from "../steps";
import { type Day, type JobOf, type Look, useNight } from "./context";
import { gameLine, LaterAction, TabAction, useGameLink } from "./parts";
import { Tonight } from "./tonight";
import { firstName, markLetter } from "./words";

type RollJob = JobOf<"roll">;
const GOAL = "goal";
/** A mark as the plate shows it. */
export const MARKED: Record<
  NonNullable<Mark> | "none",
  NonNullable<BoardPlace["state"]>
> = {
  here: "here",
  late: "late",
  no_show: "out",
  excused: "excused",
  none: "unmarked",
};

/** A sweater's mark. A no-show is drawn as out and said in its own word: "Out" is an answer. */
export const onBoard = (mark?: Mark) => ({
  state: MARKED[mark ?? "none"],
  said: mark === "no_show" ? MARK_WORDS.no_show.toLowerCase() : undefined,
});

const hereWords = ({ here, total }: RollJob["roll"]) => `${here} of ${total}`;
export const rollLook = ({ game, roll }: RollJob, { home }: Day): Look => ({
  paint: "snow",
  shut: {
    sign: <Sign of="rollCall" />,
    name: "Roll call",
    fact: hereWords(roll),
  },
  opened: gameLine(game, home),
});

/** The roll call's tour begins on its own page: from the day's page it is offered, and leads there. */
export function useRollTour(props: ScreenProps) {
  const { game, time, step } = props;
  const { missing } = useRollRows(props);
  const open =
    game.status === "scheduled" &&
    game.kind !== "practice" &&
    !game.result &&
    time.nowMs >= time.opens * 1000 &&
    time.nowMs < stepStarts(game).after * 1000;
  useTourPlan(
    "rallyRoll",
    open && missing.length
      ? {
          offer: false,
          lead: { to: `/apps/gameday/${game.id}`, search: { tab: "roll" } },
        }
      : undefined,
  );
  // The overview is not offered either once people arrive.
  useTourPlan(
    "gameday-captain",
    open && missing.length && step === "roll" ? { offer: false } : undefined,
  );
}

/** Everybody as a number with his mark. A press opens the roll call at him. */
export function RollBody({ job, turn }: { job: RollJob; turn: Turn }) {
  const { game, roll } = job;
  const { props, findGoalie } = useNight();
  const { ids, rows, marks } = useRollRows(props);
  const navigate = useNavigate();
  const open = useGameLink(game);
  const noGoalie = props.time.beforeStart && goalieMissing(game);
  const late = ids.filter((id) => marks.get(id)?.status === "late").length;
  const rest = [
    late && `${late} late`,
    roll.missing && `${roll.missing} to mark`,
    noGoalie && "no goalie",
  ].filter(Boolean);
  const places = ids.flatMap((id): BoardPlace[] => {
    const person = rows.find((row) => row.person.id === id)?.person;
    if (!person) return [];
    return [
      {
        id,
        name: sweaterNameAmong(
          person.name,
          rows.map((row) => row.person.name),
        ),
        number: person.number,
        letter: markLetter(person.mark),
        ...onBoard(marks.get(id)?.status),
      },
    ];
  });
  if (noGoalie)
    places.push({
      id: GOAL,
      position: "G",
      place: "Find goalie",
      name: null,
      word: "Find goalie",
    });
  return (
    <>
      <div className="rally-day__first" data-tour="gd-who">
        <Poster cap={0.1} lines={[`${hereWords(roll)} here`]} />
      </div>
      {rest.length > 0 && (
        <Link className="rally-day__rest" {...open("roll")}>
          {rest.join(", ").replace(/^n/, "N")}
          <ChevronRight aria-hidden />
        </Link>
      )}
      <div className="rally-day__board rally-day__board--fill">
        <Board
          size="big"
          label="Roll call"
          lines={[{ places }]}
          onPress={(id) =>
            id === GOAL
              ? findGoalie()
              : void navigate({ ...open("roll"), hash: `roll-${id}` })
          }
        />
      </div>
      <Foot className="rally-day__foot rally-day__foot--stay">
        <Link
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          {...open("roll")}
        >
          Open roll call
        </Link>
        <Actions>
          <TabAction game={game} tab="lineup" />
          <TabAction game={game} tab="after" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight of={job.id} first="players" />
    </>
  );
}
