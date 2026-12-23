import { ClipboardCheck, Plus } from "lucide-react";
import { ListRow, Plate, RowList } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { onIce, sameSpot, slotKind } from "../../../src/team/lineup-slots";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { HoneLink } from "../hone/entry";
import { ApprovedControl } from "./approval";
import { boardOf, type Spot, spotName } from "./board/model";
import { firstName, markLetter } from "./day/words";
import { DisciplineLine } from "./discipline-line";
import type { ScreenProps } from "./frame";
import {
  type AnswerState,
  answerWord,
  type LineupGroup,
  slotTitle,
} from "./lineup-model";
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
  onMove,
}: {
  lineup: LineupGroup[];
  people: Map<string, Person>;
  slot: string;
  frozen: boolean;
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
        className="rally-player__put"
        aria-current={here || undefined}
        aria-label={[
          spotName(spot),
          here
            ? "here now"
            : other
              ? `swap with ${firstName(other.name)}`
              : "open",
        ].join(", ")}
        disabled={frozen}
        onClick={() => !here && onMove(slot, spot.slot)}
      >
        <Plate
          number={other?.number}
          letter={markLetter(other?.mark)}
          position={spot.mark}
          state={other ? undefined : "open"}
        />
      </button>
    );
  };
  const off = (word: string, to: "spare" | "scratch", rows: Spot[]) => (
    <span>
      <b>{word}</b>
      {rows.map((row) => {
        const person = people.get(row.personId ?? "");
        return person && <Plate key={row.slot} number={person.number} />;
      })}
      {slotKind(slot) !== to && (
        <button
          type="button"
          className="rally-player__plus"
          aria-label={word}
          disabled={frozen}
          onClick={() => onMove(slot, to)}
        >
          <Plus aria-hidden />
        </button>
      )}
    </span>
  );
  return (
    <div className="rally-player__where">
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
      {board.goalies.length > 0 && (
        <section>
          <h3>Goal</h3>
          <div>{board.goalies.map(put)}</div>
        </section>
      )}
      <div className="rally-player__off">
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
  slot,
  frozen,
  send,
  online,
  onAnswer,
  onMove,
  onClose,
}: {
  game: Game;
  ops: ScreenProps["ops"];
  lineup: LineupGroup[];
  people: Map<string, Person>;
  answers: Map<string, AnswerState>;
  person: Person;
  slot: string | null;
  frozen: boolean;
  send: ScreenProps["send"];
  online: boolean;
  onAnswer: (status: AnswerStatus) => void;
  onMove: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const answer = answers.get(person.id);
  const mark = effectiveMarks(game.attendance, ops, game.id, []).get(person.id);
  const saved = game.answers.find((item) => item.personId === person.id);
  const status = answer?.status === "scratch" ? "out" : answer?.status;
  const late = saved?.runningLateAt ? arrival(saved) : null;
  return (
    <Task
      title={person.name}
      fact={late ?? (slot && onIce(slot) ? slotTitle(slot) : undefined)}
      onClose={onClose}
      className="rally-player"
    >
      <Styles href={styles} />
      {slot && (
        <Where
          lineup={lineup}
          people={people}
          slot={slot}
          frozen={frozen}
          onMove={onMove}
        />
      )}
      <Slab
        label="Answer"
        options={ANSWERS}
        value={ANSWERS.find(({ value }) => value === status)?.value ?? null}
        disabled={frozen}
        onChange={onAnswer}
        answer
      />
      <PhoneRow
        guild={game.guildId}
        csrf={game.csrf}
        team={game.teamId}
        personId={person.id}
      />
      <ApprovedControl
        game={game}
        person={person}
        send={send}
        disabled={!online}
      />
      {((saved?.by && !answer?.queued) || mark?.status) && (
        <RowList label="Replies and roll call">
          {mark?.status && (
            <ListRow
              lead={<ClipboardCheck aria-hidden />}
              name={markWord(mark.status) ?? ""}
              meta="Roll call"
            />
          )}
          {saved?.by && !answer?.queued && (
            <ListRow
              lead={<ClipboardCheck aria-hidden />}
              name={answerWord(saved.status)}
              meta={`Answered by ${saved.by}`}
            />
          )}
        </RowList>
      )}
      <DisciplineLine discipline={person.discipline} />
      <PlayoffLine playoff={person.playoff} />
      {gameTeam(game)?.hone === "plus" && (
        <HoneLink staff team={game.teamId} player={person.id} section="players">
          Player coaching
        </HoneLink>
      )}
    </Task>
  );
}
