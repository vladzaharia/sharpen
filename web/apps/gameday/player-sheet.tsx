import { MessageSquareReply, Plus } from "lucide-react";
import { ListRow, Plate, RowList } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { onIce, sameSpot, slotKind } from "../../../src/team/lineup-slots";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { clock } from "../../team/format";
import { Button } from "../../ui";
import { HoneLink } from "../hone/entry";
import { HoneMark } from "../hone/mark";
import { SHARED } from "../page-actions";
import { ApprovedControl } from "./approval";
import { boardOf, type Spot, spotName } from "./board/model";
import { standOf, withMarks } from "./board/stand";
import { firstName, markLetter } from "./day/words";
import { DisciplineLine } from "./discipline-line";
import type { ScreenProps } from "./frame";
import {
  type AnswerState,
  answerWord,
  type LineupGroup,
  slotTitle,
} from "./lineup-model";
import { MARKED } from "./marks";
import {
  type AnswerStatus,
  arrival,
  effectiveMarks,
  type Game,
  gameTeam,
  markWord,
  type Person,
} from "./ops";
import { PhoneRow } from "./phone";
import styles from "./player-sheet.css?url";
import { PlayoffLine } from "./playoff-line";

const ANSWERS = (["in", "maybe", "out"] as const).map((value) => ({
  value,
  label: answerWord(value),
}));

/** Every place of the lineup as its number: a press puts the player there, and whoever stood there where he was. */
function Where({
  lineup,
  people,
  slot,
  frozen,
  stand,
  onMove,
}: {
  lineup: LineupGroup[];
  people: Map<string, Person>;
  slot: string;
  frozen: boolean;
  stand: (person: string) => ReturnType<typeof standOf>;
  onMove: (from: string, to: string) => void;
}) {
  const board = boardOf(lineup);
  const put = (spot: Spot) => {
    const here = sameSpot(spot.slot, slot);
    const other = people.get(spot.personId ?? "");
    return (
      <button
        key={spot.slot}
        type="button"
        className="rally-player-sheet__put"
        aria-current={here || undefined}
        aria-label={[
          spotName(spot),
          here
            ? "here now"
            : other
              ? [
                  `swap with ${firstName(other.name)}`,
                  stand(other.id).word?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(", ")
              : "open",
        ].join(", ")}
        disabled={frozen}
        onClick={() => !here && onMove(slot, spot.slot)}
      >
        <Plate
          name={other?.name}
          number={other?.number}
          letter={markLetter(other?.mark)}
          position={spot.mark}
          state={other ? stand(other.id).state : "open"}
        />
        {other && (
          <span className="rally-player-sheet__name" aria-hidden>
            {firstName(other.name)}
          </span>
        )}
      </button>
    );
  };
  const off = (word: string, to: "spare" | "scratch", rows: Spot[]) => (
    <div>
      <h3>{word}</h3>
      {rows.map((row) => {
        const person = people.get(row.personId ?? "");
        return (
          person && (
            <span key={row.slot} className="rally-player-sheet__out">
              <Plate
                name={person.name}
                number={person.number}
                letter={markLetter(person.mark)}
                state={stand(person.id).state}
              />
              <span className="rally-player-sheet__name">
                {firstName(person.name)}
              </span>
            </span>
          )
        );
      })}
      {slotKind(slot) !== to && (
        <button
          type="button"
          className="rally-player-sheet__plus"
          aria-label={word}
          disabled={frozen}
          onClick={() => onMove(slot, to)}
        >
          <Plus aria-hidden />
        </button>
      )}
    </div>
  );
  return (
    <div className="rally-player-sheet__where">
      {board.lines.map((line) => (
        <section key={line.name}>
          <h3>{line.name}</h3>
          <div>
            {line.spots.filter(({ at }) => at !== "LD" && at !== "RD").map(put)}
          </div>
          <div>
            {line.spots.filter(({ at }) => at === "LD" || at === "RD").map(put)}
          </div>
        </section>
      ))}
      <div className="rally-player-sheet__off">
        {board.goalies.length > 0 && (
          <div>
            <h3>Goal</h3>
            {board.goalies.map(put)}
          </div>
        )}
        {off("Spare", "spare", board.spares as Spot[])}
        {off("Scratch", "scratch", board.scratched as Spot[])}
      </div>
    </div>
  );
}

/** A player: his place tonight, his answer, and how to reach him. */
export function PlayerSheet({
  game,
  ops,
  lineup,
  people,
  answers,
  person,
  paint,
  slot,
  frozen,
  answerClosed = frozen,
  send,
  online,
  onAnswer,
  onMove,
  addressed,
  onRoll,
  onClose,
}: {
  game: Game;
  ops: ScreenProps["ops"];
  lineup: LineupGroup[];
  people: Map<string, Person>;
  answers: Map<string, AnswerState>;
  person: Person;
  paint?: Paint;
  slot: string | null;
  frozen: boolean;
  /** An answer is recorded while changes are open, even when no place can move. */
  answerClosed?: boolean;
  send: ScreenProps["send"];
  online: boolean;
  onAnswer: (status: AnswerStatus) => void;
  onMove: (from: string, to: string) => void;
  onRoll?: () => void;
  onClose: () => void;
  /** The player stands in the address. */
  addressed?: boolean;
}) {
  const answer = answers.get(person.id);
  const mark = effectiveMarks(game.attendance, ops, game.id, []).get(person.id);
  const saved = game.answers.find((item) => item.personId === person.id);
  const marked = game.attendance.find((item) => item.personId === person.id);
  const tonight = withMarks(game, ops, []);
  const status = answer?.status === "scratch" ? "out" : answer?.status;
  const late = saved?.runningLateAt ? arrival(saved) : null;
  return (
    <Task
      {...(addressed && SHARED)}
      title={person.name}
      fact={late ?? (slot && onIce(slot) ? slotTitle(slot) : undefined)}
      paint={paint}
      onClose={onClose}
    >
      <div className="rally-player-sheet">
        <Styles href={styles} />
        {slot && (
          <Where
            lineup={lineup}
            people={people}
            slot={slot}
            frozen={frozen}
            stand={(id) => standOf(tonight, id)}
            onMove={onMove}
          />
        )}
        <Slab
          label="Answer"
          options={ANSWERS}
          value={ANSWERS.find(({ value }) => value === status)?.value ?? null}
          disabled={answerClosed}
          onChange={onAnswer}
          answer
        />
        <PhoneRow
          guild={game.guildId}
          csrf={game.csrf}
          team={game.teamId}
          personId={person.id}
          mine={game.viewer?.personId === person.id}
        />
        <ApprovedControl
          game={game}
          person={person}
          send={send}
          disabled={!online}
        />
        {((saved?.by && !answer?.queued) || mark?.status) && (
          <RowList
            label="Replies and roll call"
            cells={{ lead: true, action: true }}
          >
            {mark?.status && (
              <ListRow
                lead={
                  <Plate
                    name={person.name}
                    number={person.number}
                    state={MARKED[mark.status]}
                  />
                }
                name={markWord(mark.status) ?? ""}
                meta={
                  marked?.by && !mark.queued
                    ? `Marked by ${marked.by}, ${clock(marked.at, game.timeZone)}`
                    : "Roll call"
                }
                action={onRoll && <Button onClick={onRoll}>Roll call</Button>}
              />
            )}
            {saved?.by && !answer?.queued && (
              <ListRow
                lead={<MessageSquareReply aria-hidden />}
                name={answerWord(saved.status)}
                meta={`Answered by ${saved.by}`}
              />
            )}
          </RowList>
        )}
        <DisciplineLine discipline={person.discipline} />
        <PlayoffLine playoff={person.playoff} />
        {gameTeam(game)?.hone === "plus" && (
          <RowList label="Hone+" cells={{ lead: true }}>
            <ListRow
              lead={<HoneMark plus size={28} />}
              name="Player coaching"
              open={
                <HoneLink
                  staff
                  team={game.teamId}
                  player={person.id}
                  section="players"
                  className=""
                >
                  Player coaching
                </HoneLink>
              }
            />
          </RowList>
        )}
      </div>
    </Task>
  );
}
