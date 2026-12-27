import { useId, useState } from "react";
import { Plate, Poster } from "../../../packages/ui/src";
import { KEEP_OURS, PENALTY_CLASS_NAMES, USE_LEAGUE } from "../../../src/copy";
import type { PenaltyLine } from "../../../src/team/penalty-view";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Badge, Button, ConfirmDialog } from "../../ui";
import { markLetter } from "./day/words";
import type { ScreenProps } from "./frame";
import type { Game, Payload, PenaltyPayload } from "./ops";
import styles from "./penalties.css?url";
import { AddPenalty, CLASSES } from "./penalty-form";
import { type Called, callOf, penaltyWords, restOf } from "./penalty-words";

const isFinal = (status: string) => status === "final" || status === "forfeit";

/** The penalty's own sign: its minutes, large, on the only red of the page. */
const Minutes = ({ row }: { row: Called }) =>
  row.minutes !== null && (
    <span className="rally-penalties__minutes">
      <b>{row.minutes}</b> <small>min</small>
    </span>
  );

/** Number, name, what it was for, and the minutes: read from the far end of the bench. */
function PenaltyParts({
  row,
  name,
  number,
  letter,
}: {
  row: Called;
  name?: string;
  number?: string | null;
  letter?: "C" | "A";
}) {
  const call = callOf(row);
  const rest = restOf(row);
  return (
    <>
      <Plate name={name} number={number ?? undefined} letter={letter} />
      <div className="rally-penalties__who">
        <strong>{name}</strong>
        {call && <span>{call}</span>}
        {rest && <small>{rest}</small>}
        {row.class === "unknown" && (
          <Badge tone="warning">{PENALTY_CLASS_NAMES.unknown}</Badge>
        )}
      </div>
      <Minutes row={row} />
    </>
  );
}

const waitingDecide = (ops: ScreenProps["ops"], gameId: string) =>
  ops.some((op) => {
    const payload = op.payload as PenaltyPayload;
    return (
      payload.action === "penalty-decide" &&
      "gameId" in payload &&
      payload.gameId === gameId
    );
  });

type Queued = Extract<PenaltyPayload, { action: "penalty-add" }>;

/** Once there is a result, until the league reports its own. A result that still waits on
 * this device goes first. */
export const canAddPenalty = (
  game: Pick<Game, "id" | "status" | "penalties">,
  ops: ScreenProps["ops"],
) =>
  !game.penalties.league &&
  (isFinal(game.status) ||
    (game.status === "scheduled" &&
      ops.some(({ payload }) => {
        const op = payload as Payload;
        return op.action === "result-enter" && op.gameId === game.id;
      })));

/** The game's penalties, a held difference to decide, and the questions of a new one. */
export function Penalties({
  game,
  ops,
  send,
  played,
  adding,
  onAdd,
}: Pick<ScreenProps, "game" | "ops" | "send"> & {
  played: readonly string[];
  /** Whether a new one is being asked for. */
  adding: boolean;
  onAdd: (adding: boolean) => void;
}) {
  const [picking, setPicking] = useState<PenaltyLine | null>(null);
  const [removing, setRemoving] = useState<PenaltyLine | null>(null);
  const { rows, held } = game.penalties;
  // The held difference shows once: its rows are not listed again below it.
  const heldIds = new Set(
    held && !waitingDecide(ops, game.id) ? held.mine.map((row) => row.id) : [],
  );

  // What this device has queued: new rows not yet saved, and rows it has asked to remove.
  const waiting = ops
    .map((op) => op.payload as PenaltyPayload)
    .filter((payload) => "gameId" in payload && payload.gameId === game.id);
  const gone = new Set(
    waiting.flatMap((payload) =>
      payload.action === "penalty-remove" ? [payload.penaltyId] : [],
    ),
  );
  const decided = waiting.some(
    (payload) => payload.action === "penalty-decide",
  );
  const queued = waiting.filter(
    (payload): payload is Queued => payload.action === "penalty-add",
  );
  const shown = rows.filter((row) => !gone.has(row.id) && !heldIds.has(row.id));
  const person = (id: string) => game.people.find((item) => item.id === id);
  const empty = shown.length === 0 && queued.length === 0 && !held;

  return (
    <section
      className="rally-penalties__section"
      aria-labelledby="penalties-heading"
    >
      <Styles href={styles} />
      <h2 id="penalties-heading" className="sr-only">
        {empty ? "No penalties" : "Penalties"}
      </h2>
      {empty && (
        <div aria-hidden>
          <Poster cap={0.2} lines={["No", "penalties"]} />
        </div>
      )}
      {held && !decided && (
        <div className="rally-penalties__compare">
          {(
            [
              ["League", held.league, "apply", USE_LEAGUE],
              ["Ours", held.mine, "keep", KEEP_OURS],
            ] as const
          ).map(([title, lines, decision, words]) => (
            <div key={title}>
              <h3>{title}</h3>
              {lines.length === 0 ? (
                <p>None</p>
              ) : (
                <ul>
                  {lines.map((row) => (
                    <li
                      key={row.id}
                      className="rally-penalties__line"
                      data-small
                    >
                      <PenaltyParts
                        row={row}
                        name={row.name}
                        number={row.number}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <Button
                variant={decision === "apply" ? "primary" : undefined}
                onClick={() =>
                  void send({
                    action: "penalty-decide",
                    gameId: game.id,
                    id: held.id,
                    decision,
                  })
                }
              >
                {words}
              </Button>
            </div>
          ))}
        </div>
      )}
      {shown.length + queued.length > 0 && (
        <ul className="rally-penalties">
          {shown.map((row) => (
            <li key={row.id} className="rally-penalties__line">
              <PenaltyParts
                row={row}
                name={row.name}
                number={row.number}
                letter={markLetter(person(row.personId ?? "")?.mark)}
              />
              {(row.class === "unknown" || row.removable) && (
                <div className="rally-penalties__acts">
                  {row.class === "unknown" && (
                    <Button onClick={() => setPicking(row)}>Pick class</Button>
                  )}
                  {row.removable && (
                    <Button variant="quiet" onClick={() => setRemoving(row)}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
          {queued.map((payload, index) => {
            const who = person(payload.personId);
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a queued row has no id until it is saved.
                key={`queued-${index}`}
                className="rally-penalties__line is-queued"
              >
                <PenaltyParts
                  row={{
                    ...payload,
                    period: payload.period ?? "",
                    clock: payload.clock ?? "",
                  }}
                  name={who?.name}
                  number={who?.number}
                  letter={markLetter(who?.mark)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {adding && (
        <AddPenalty
          game={game}
          played={played}
          onClose={() => onAdd(false)}
          onSave={(payload) => {
            onAdd(false);
            void send(payload);
          }}
        />
      )}
      {picking && (
        <PickClass
          row={picking}
          onClose={() => setPicking(null)}
          onSave={(value) => {
            setPicking(null);
            void send({
              action: "penalty-class",
              gameId: game.id,
              penaltyId: picking.id,
              class: value,
            });
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}’s penalty?`}
          confirm="Remove penalty"
          cancel="Keep penalty"
          tone="danger"
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            const row = removing;
            setRemoving(null);
            void send({
              action: "penalty-remove",
              gameId: game.id,
              penaltyId: row.id,
            });
          }}
        >
          <p>{penaltyWords(removing)}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function PickClass({
  row,
  onSave,
  onClose,
}: {
  row: PenaltyLine;
  onSave: (value: string) => void;
  onClose: () => void;
}) {
  const [pick, setPick] = useState("");
  const form = useId();
  return (
    <Task
      title="Class"
      onClose={onClose}
      footer={
        <Button variant="primary" type="submit" form={form}>
          Save class
        </Button>
      }
    >
      <p>
        {row.name}
        {row.infraction ? `, ${row.infraction}` : ""}
      </p>
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(pick);
        }}
      >
        <fieldset className="work-choice work-choice--list pick-list">
          <legend className="sr-only">Class</legend>
          {CLASSES.map((item) => (
            <label className="work-option" key={item.value}>
              <input
                type="radio"
                name="class"
                required
                value={item.value}
                checked={pick === item.value}
                onChange={() => setPick(item.value)}
              />
              <span className="work-option-label">
                <strong>{item.label}</strong>
              </span>
            </label>
          ))}
        </fieldset>
      </form>
    </Task>
  );
}
