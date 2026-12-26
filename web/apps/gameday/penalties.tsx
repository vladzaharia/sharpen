import { useId, useState } from "react";
import { Board, Poster } from "../../../packages/ui/src";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { KEEP_OURS, PENALTY_CLASS_NAMES, USE_LEAGUE } from "../../../src/copy";
import type { PenaltyLine } from "../../../src/team/penalty-view";
import { PersonField } from "../../shell/pick-person";
import { Task } from "../../shell/side";
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Form,
  SelectField,
} from "../../ui";
import type { ScreenProps } from "./frame";
import type { Game, Payload, PenaltyPayload } from "./ops";
import { Jersey } from "./parts";
import "./penalties.css";

const isFinal = (status: string) => status === "final" || status === "forfeit";
const CLASSES = Object.entries(PENALTY_CLASS_NAMES)
  .filter(([id]) => id !== "unknown")
  .map(([value, label]) => ({ value, label }));
const PERIODS = ["1", "2", "3", "OT"].map((value) => ({
  value,
  label: value === "OT" ? "Overtime" : `Period ${value}`,
}));

/** Where in the game a penalty was called, when the row says. */
const when = (row: Pick<PenaltyLine, "period" | "clock">) =>
  [row.period && `P${row.period}`, row.clock].filter(Boolean).join(" ");

const call = (row: PenaltyLine) =>
  [
    row.infraction,
    row.class === "unknown" ? null : PENALTY_CLASS_NAMES[row.class],
    row.minutes === null ? null : `${row.minutes} min`,
  ]
    .filter(Boolean)
    .join(" · ");

const detail = (row: PenaltyLine) =>
  [call(row), when(row)].filter(Boolean).join(" · ");

function Who({ row }: { row: PenaltyLine }) {
  return <Jersey number={row.number} />;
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

/** The game's penalties, a held difference to decide, and the numbers to start a new one from. */
export function Penalties({
  game,
  ops,
  send,
  played,
  adding,
  onAdd,
}: Pick<ScreenProps, "game" | "ops" | "send"> & {
  played: readonly string[];
  /** Whom a new penalty starts with, "" for nobody yet, null for no new one. */
  adding: string | null;
  onAdd: (personId: string | null) => void;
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
  const bench = played.flatMap((id) => person(id) ?? []);

  return (
    <section className="penalty-section" aria-labelledby="penalties-heading">
      {empty ? (
        <>
          <h2 id="penalties-heading" className="sr-only">
            No penalties
          </h2>
          <div className="penalty-clean" aria-hidden>
            <Poster cap={0.2} lines={["No", "penalties"]} />
          </div>
        </>
      ) : (
        <h2 id="penalties-heading" className="sr-only">
          Penalties
        </h2>
      )}
      {!empty && (
        <div className="player-panel">
          {held && !decided && (
            <div className="penalty-held">
              <div className="penalty-compare">
                {(
                  [
                    ["League", held.league],
                    ["Ours", held.mine],
                  ] as const
                ).map(([title, lines]) => (
                  <div key={title}>
                    <h3>{title}</h3>
                    {lines.length === 0 ? (
                      <p className="penalty-none">None</p>
                    ) : (
                      <ul>
                        {lines.map((row) => (
                          <li key={row.id} className="penalty-item">
                            <strong>
                              {row.number ? `#${row.number} ` : ""}
                              {row.name}
                            </strong>
                            {[call(row), when(row)]
                              .filter(Boolean)
                              .map((line) => (
                                <small className="penalty-detail" key={line}>
                                  {line}
                                </small>
                              ))}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
              <div className="penalty-decision">
                <Button
                  variant="primary"
                  onClick={() =>
                    void send({
                      action: "penalty-decide",
                      gameId: game.id,
                      id: held.id,
                      decision: "apply",
                    })
                  }
                >
                  {USE_LEAGUE}
                </Button>
                <Button
                  onClick={() =>
                    void send({
                      action: "penalty-decide",
                      gameId: game.id,
                      id: held.id,
                      decision: "keep",
                    })
                  }
                >
                  {KEEP_OURS}
                </Button>
              </div>
            </div>
          )}
          <ul className="player-rows">
            {shown.map((row) => (
              <li key={row.id} className="player-row penalty-row">
                <div className="player-row-label penalty-label">
                  <Who row={row} />
                  <span className="player-name">
                    <span className="penalty-title">
                      <strong>{row.name}</strong>
                      {row.class === "unknown" && (
                        <Badge tone="warning">
                          {PENALTY_CLASS_NAMES.unknown}
                        </Badge>
                      )}
                    </span>
                    {detail(row) && <small>{detail(row)}</small>}
                  </span>
                </div>
                {row.class === "unknown" && (
                  <Button onClick={() => setPicking(row)}>Pick class</Button>
                )}
                {row.removable && (
                  <Button variant="quiet" onClick={() => setRemoving(row)}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
            {queued.map((payload, index) => {
              const who = person(payload.personId);
              return (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: a queued row has no id until it is saved.
                  key={`queued-${index}`}
                  className="player-row penalty-row is-queued"
                >
                  <div className="player-row-label penalty-label">
                    <Jersey number={who?.number} />
                    <span className="player-name">
                      <strong>{who?.name}</strong>
                      <small>
                        {[
                          payload.infraction,
                          PENALTY_CLASS_NAMES[
                            payload.class as keyof typeof PENALTY_CLASS_NAMES
                          ] ?? payload.class,
                          `${payload.minutes} min`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {canAddPenalty(game, ops) && bench.length > 0 && (
        <div className="rally-wrap-up__picks">
          <Board
            label="New penalty"
            lines={[
              {
                places: bench.map(({ id, name, number }) => ({
                  id,
                  name: sweaterNameAmong(
                    name,
                    bench.map((one) => one.name),
                  ),
                  number,
                })),
              },
            ]}
            onPress={onAdd}
          />
        </div>
      )}
      {adding !== null && (
        <AddPenalty
          key={adding}
          game={game}
          from={adding}
          onClose={() => onAdd(null)}
          onSave={(payload) => {
            onAdd(null);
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
          <p>{detail(removing)}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

const MINUTES_BY_CLASS: Record<string, string> = {
  minor: "2",
  double: "4",
  major: "5",
  misconduct: "10",
  game: "10",
  match: "5",
  shot: "0",
  bench: "2",
};

function AddPenalty({
  game,
  from,
  onClose,
  onSave,
}: {
  game: Game;
  from: string;
  onClose: () => void;
  onSave: (payload: Extract<PenaltyPayload, { action: "penalty-add" }>) => void;
}) {
  const [personId, setPersonId] = useState(from);
  const [klass, setKlass] = useState("minor");
  const [period, setPeriod] = useState("");
  const [minutes, setMinutes] = useState("2");
  const [missing, setMissing] = useState(false);
  const people = game.people.map((item) => ({
    id: item.id,
    name: item.name,
    number: item.number,
  }));
  return (
    <Task
      title="New penalty"
      onClose={onClose}
      footer={
        <Button type="submit" form="add-penalty" variant="primary">
          Add penalty
        </Button>
      }
    >
      <Form
        id="add-penalty"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!personId) return setMissing(true);
          const form = new FormData(event.currentTarget);
          const clock = String(form.get("clock") ?? "").trim();
          onSave({
            action: "penalty-add",
            gameId: game.id,
            personId,
            infraction: String(form.get("infraction") ?? "").trim(),
            minutes: Number(minutes),
            class: klass,
            ...(period ? { period } : {}),
            ...(clock ? { clock } : {}),
          });
        }}
      >
        <PersonField
          label="Player"
          value={personId}
          onChange={setPersonId}
          people={people}
          empty="Choose a player"
          error={missing && !personId ? "Choose a player" : null}
        />
        <Field label="Infraction">
          <input name="infraction" maxLength={40} />
        </Field>
        <SelectField
          label="Class"
          required
          value={klass}
          onValueChange={(next) => {
            setKlass(next);
            setMinutes(MINUTES_BY_CLASS[next] ?? minutes);
          }}
          options={CLASSES}
        />
        <div className="form-grid form-grid--two form-grid--top">
          <Field label="Minutes" suffix="min">
            <input
              name="minutes"
              type="number"
              inputMode="numeric"
              required
              min={klass === "shot" ? 0 : 1}
              max={klass === "shot" ? 0 : 99}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </Field>
          <SelectField
            label="Period"
            value={period}
            onValueChange={setPeriod}
            options={PERIODS}
            empty="No period"
          />
        </div>
        <Field label="Time">
          <input
            name="clock"
            inputMode="numeric"
            placeholder="5:18"
            pattern="[0-9]{1,2}:[0-5][0-9]"
          />
        </Field>
      </Form>
    </Task>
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
        {row.infraction ? ` · ${row.infraction}` : ""}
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
