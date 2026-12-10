import { useState } from "react";
import { KEEP_MINE, PENALTY_CLASS_NAMES, USE_LEAGUE } from "../../../src/copy";
import type { PenaltyLine } from "../../../src/team/penalty-view";
import { JerseyNumber } from "../../player";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  SelectField,
  Sheet,
} from "../../ui";
import type { Game, PenaltyPayload } from "./ops";
import type { ScreenProps } from "./tabs";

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

const detail = (row: PenaltyLine) =>
  [
    row.infraction,
    row.class === "unknown" ? null : PENALTY_CLASS_NAMES[row.class],
    row.minutes === null ? null : `${row.minutes} min`,
    when(row),
  ]
    .filter(Boolean)
    .join(" · ");

function Who({ row }: { row: PenaltyLine }) {
  return row.number ? (
    <JerseyNumber number={row.number} />
  ) : (
    <span className="jersey-number-gap" aria-hidden />
  );
}

type Queued = Extract<PenaltyPayload, { action: "penalty-add" }>;

/** The Penalties group of the After tab: the game's rows, a held difference to decide, and Add penalty. */
export function Penalties({
  game,
  ops,
  send,
}: Pick<ScreenProps, "game" | "ops" | "send">) {
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState<PenaltyLine | null>(null);
  const [removing, setRemoving] = useState<PenaltyLine | null>(null);
  const closed = game.status === "cancelled" || game.status === "postponed";
  const { rows, held, league } = game.penalties;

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
  const shown = rows.filter((row) => !gone.has(row.id));
  const person = (id: string) => game.people.find((item) => item.id === id);
  const canAdd = !closed && !league;
  const add = (
    <Button disabled={!canAdd} onClick={() => setAdding(true)}>
      Add penalty
    </Button>
  );

  return (
    <section className="penalty-section" aria-labelledby="penalties-heading">
      <header className="penalty-heading">
        <h3 id="penalties-heading" className="player-group">
          Penalties
        </h3>
        {(shown.length > 0 || queued.length > 0) && canAdd && add}
      </header>
      {shown.length === 0 && queued.length === 0 && !held ? (
        <Empty action={canAdd ? add : undefined}>No penalties.</Empty>
      ) : (
        <div className="player-panel">
          {held && !decided && (
            <div className="penalty-held">
              <div className="penalty-compare">
                {(
                  [
                    ["League", held.league],
                    ["Yours", held.mine],
                  ] as const
                ).map(([title, lines]) => (
                  <div key={title}>
                    <h4>{title}</h4>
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
                            <small className="penalty-detail">
                              {detail(row)}
                            </small>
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
                  {KEEP_MINE}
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
                    <strong>{row.name}</strong>
                    <small
                      className={
                        row.class === "unknown" ? "penalty-unknown" : undefined
                      }
                    >
                      {detail(row)}
                      {row.class === "unknown" && (
                        <>
                          {detail(row) ? " · " : ""}
                          {PENALTY_CLASS_NAMES.unknown}
                        </>
                      )}
                    </small>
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
                    {who?.number ? (
                      <JerseyNumber number={who.number} />
                    ) : (
                      <span className="jersey-number-gap" aria-hidden />
                    )}
                    <span className="player-name">
                      <strong>{who?.name}</strong>
                      <small>
                        {payload.infraction} ·{" "}
                        {PENALTY_CLASS_NAMES[
                          payload.class as keyof typeof PENALTY_CLASS_NAMES
                        ] ?? payload.class}{" "}
                        · {payload.minutes} min
                      </small>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {adding && (
        <AddPenalty
          game={game}
          onClose={() => setAdding(false)}
          onSave={(payload) => {
            setAdding(false);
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
          title="Remove penalty"
          confirm="Remove"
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
          <p>
            {removing.name} · {detail(removing)}
          </p>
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
  onClose,
  onSave,
}: {
  game: Game;
  onClose: () => void;
  onSave: (payload: Extract<PenaltyPayload, { action: "penalty-add" }>) => void;
}) {
  const [personId, setPersonId] = useState("");
  const [klass, setKlass] = useState("minor");
  const [period, setPeriod] = useState("");
  const [minutes, setMinutes] = useState("2");
  const people = game.people.map((item) => ({
    value: item.id,
    label: item.name,
    content: (
      <span className="logo-name">
        {item.number ? `#${item.number} ` : ""}
        {item.name}
      </span>
    ),
  }));
  return (
    <Sheet
      title="Add penalty"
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
        <SelectField
          label="Player"
          required
          value={personId}
          onValueChange={setPersonId}
          options={people}
          empty="Choose a player"
        />
        <Field label="Infraction">
          <input name="infraction" required maxLength={40} />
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
              min={1}
              max={99}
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
    </Sheet>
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
  return (
    <Sheet
      title="Pick class"
      onClose={onClose}
      footer={
        <Button variant="primary" disabled={!pick} onClick={() => onSave(pick)}>
          Save class
        </Button>
      }
    >
      <fieldset className="work-choice work-choice--list pick-list">
        <legend className="sr-only">Class</legend>
        {CLASSES.map((item) => (
          <label className="work-option" key={item.value}>
            <input
              type="radio"
              name="class"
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
      <p>
        {row.name} · {row.infraction}
      </p>
    </Sheet>
  );
}
