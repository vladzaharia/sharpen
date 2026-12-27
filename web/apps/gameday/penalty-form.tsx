import { useEffect, useRef, useState } from "react";
import { Board, Plate } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { PENALTY_CLASS_NAMES } from "../../../src/copy";
import { Task } from "../../shell/side";
import { Button, Field, Form } from "../../ui";
import { markLetter } from "./day/words";
import type { Game, PenaltyPayload } from "./ops";
import { PERIOD_WORDS } from "./penalty-words";

export const CLASSES = Object.entries(PENALTY_CLASS_NAMES)
  .filter(([id]) => id !== "unknown")
  .map(([value, label]) => ({ value, label }));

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

/** The calls of most nights, one press each. Any other is typed. */
const CALLS = [
  "Tripping",
  "Hooking",
  "Slashing",
  "Interference",
  "Holding",
  "Roughing",
  "High-sticking",
  "Cross-checking",
];

/** "518" reads "5:18": a number pad has no colon. */
const clockOf = (typed: string) => {
  const digits = typed.replace(/\D/g, "").slice(0, 4);
  if (digits.length < 3) return typed.replace(/[^\d:]/g, "").slice(0, 5);
  return `${digits.slice(0, -2)}:${digits.slice(-2)}`;
};

const TIME = "[0-9]{1,2}:[0-5][0-9]";
const whole = (clock: string) => !clock || new RegExp(`^${TIME}$`).test(clock);

const STEPS = ["when", "who", "what", "long"] as const;
type Step = (typeof STEPS)[number];
const ASKS: Record<Step, string> = {
  when: "When was it?",
  who: "Who was it?",
  what: "What for?",
  long: "How long?",
};
const NAMES: Record<Step, string> = {
  when: "When",
  who: "Who",
  what: "What for",
  long: "Minutes",
};
const FORM = "add-penalty";

/** One question after the other, as a goal is named: when, who, what for, how long. */
export function AddPenalty({
  game,
  played,
  onClose,
  onSave,
}: {
  game: Game;
  /** Who was there: they stand first. */
  played: readonly string[];
  onClose: () => void;
  onSave: (payload: Extract<PenaltyPayload, { action: "penalty-add" }>) => void;
}) {
  const [step, setStep] = useState<Step>("when");
  const [period, setPeriod] = useState("");
  const [clock, setClock] = useState("");
  const [personId, setPersonId] = useState("");
  const [infraction, setInfraction] = useState("");
  const [klass, setKlass] = useState("minor");
  const [minutes, setMinutes] = useState("2");
  const [missing, setMissing] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const arrived = useRef(step);
  // The pressed tile went away with its question: a keyboard goes on from the next one.
  useEffect(() => {
    if (arrived.current === step) return;
    arrived.current = step;
    top.current?.focus();
  }, [step]);

  const person = game.people.find(({ id }) => id === personId);
  const after = STEPS[STEPS.indexOf(step) + 1];
  const before = STEPS[STEPS.indexOf(step) - 1];
  const choose = (set: () => void, to?: Step) => () => {
    feel("tick");
    set();
    if (to) setStep(to);
  };
  const said: Record<Step, string> = {
    when: [period && PERIOD_WORDS[period], clock].filter(Boolean).join(" "),
    who: person ? [person.number, person.name].filter(Boolean).join(" ") : "",
    what: infraction.trim(),
    long: `${minutes} min`,
  };
  const all = game.people.map(({ name }) => name);
  const number = ({ number: worn }: Game["people"][number]) =>
    Number.parseInt(worn ?? "", 10) || (worn ? 0 : 1000);
  const line = (people: Game["people"], group?: string) => ({
    name: group,
    places: people
      .toSorted((a, b) => number(a) - number(b) || a.name.localeCompare(b.name))
      .map(({ id, name, number: worn, mark }) => ({
        id,
        name: sweaterNameAmong(name, all),
        number: worn,
        letter: markLetter(mark) as "C" | "A" | undefined,
        state: id === personId ? ("here" as const) : ("unmarked" as const),
        pressed: id === personId,
      })),
  });
  const there = new Set(played);
  const lines = [
    line(game.people.filter(({ id }) => there.has(id))),
    line(
      game.people.filter(({ id }) => !there.has(id)),
      there.size ? "Others" : undefined,
    ),
  ].filter(({ places }) => places.length);

  return (
    <Task
      title={ASKS[step]}
      fact="New penalty"
      back={before && { to: ASKS[before], onClick: () => setStep(before) }}
      onClose={onClose}
      unsaved={Boolean(period || clock || personId || infraction)}
      footer={
        <Button type="submit" form={FORM} variant="primary">
          {after ? "Next" : "Add penalty"}
        </Button>
      }
    >
      <Form
        id={FORM}
        className="rally-penalties__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (step === "who" && !personId) return setMissing(true);
          if (after) return setStep(after);
          if (!personId) {
            setMissing(true);
            return setStep("who");
          }
          onSave({
            action: "penalty-add",
            gameId: game.id,
            personId,
            infraction: infraction.trim(),
            minutes: Number(minutes),
            class: klass,
            ...(period ? { period } : {}),
            ...(clock ? { clock } : {}),
          });
        }}
      >
        <ol className="rally-penalties__steps" aria-label="New penalty">
          {STEPS.map((one) => (
            <li key={one}>
              <button
                type="button"
                aria-current={one === step ? "step" : undefined}
                aria-label={[NAMES[one], said[one]].filter(Boolean).join(", ")}
                data-said={said[one] ? "" : undefined}
                onClick={(event) =>
                  // Half a time is asked about here, before its field goes away.
                  step === "when" && !whole(clock)
                    ? event.currentTarget.form?.requestSubmit()
                    : setStep(one)
                }
              >
                {one === "who" && person ? (
                  <Plate
                    name={person.name}
                    number={person.number}
                    letter={markLetter(person.mark)}
                  />
                ) : (
                  <span>{said[one] || NAMES[one]}</span>
                )}
              </button>
            </li>
          ))}
        </ol>
        {/* biome-ignore lint/a11y/useSemanticElements: the task's own title is its legend. */}
        <div
          key={step}
          ref={top}
          tabIndex={-1}
          // Opened on the question, not in its field: a phone keeps its keyboard down.
          data-landing=""
          className="rally-penalties__ask"
          role="group"
          aria-label={ASKS[step]}
        >
          {step === "when" && (
            <>
              <div className="rally-penalties__tiles" data-wide>
                {Object.entries(PERIOD_WORDS).map(([value, words]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={period === value}
                    onClick={choose(() =>
                      setPeriod(period === value ? "" : value),
                    )}
                  >
                    <b>{words}</b>
                  </button>
                ))}
              </div>
              <Button
                className="rally-wrap-up__strip-nobody"
                aria-pressed={!period}
                onClick={choose(() => setPeriod(""))}
              >
                No period
              </Button>
              <Field label="Time" suffix="min:sec">
                <input
                  name="clock"
                  inputMode="numeric"
                  enterKeyHint="next"
                  autoComplete="off"
                  pattern={TIME}
                  data-invalid="Use minutes and seconds, like 5:18."
                  value={clock}
                  onChange={(event) => setClock(clockOf(event.target.value))}
                />
              </Field>
            </>
          )}
          {step === "who" && (
            <>
              {missing && !personId && (
                <p className="field-error" role="alert">
                  Choose a player
                </p>
              )}
              <div className="rally-wrap-up__picks">
                <Board
                  label={ASKS.who}
                  lines={lines}
                  onPress={(id) => choose(() => setPersonId(id), "what")()}
                />
              </div>
            </>
          )}
          {step === "what" && (
            <>
              <div className="rally-penalties__tiles">
                {CALLS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={infraction.trim() === name}
                    onClick={choose(() => setInfraction(name), "long")}
                  >
                    <b>{name}</b>
                  </button>
                ))}
              </div>
              <Field label="Infraction">
                <input
                  name="infraction"
                  maxLength={40}
                  enterKeyHint="next"
                  autoComplete="off"
                  value={infraction}
                  onChange={(event) => setInfraction(event.target.value)}
                />
              </Field>
            </>
          )}
          {step === "long" && (
            <>
              <div className="rally-penalties__tiles" data-minutes>
                {CLASSES.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={klass === value}
                    onClick={choose(() => {
                      setKlass(value);
                      setMinutes(MINUTES_BY_CLASS[value] ?? minutes);
                    })}
                  >
                    <strong>{MINUTES_BY_CLASS[value]}</strong>
                    <b>{label}</b>
                  </button>
                ))}
              </div>
              <Field label="Minutes" suffix="min">
                <input
                  name="minutes"
                  type="number"
                  inputMode="numeric"
                  enterKeyHint="done"
                  required
                  min={klass === "shot" ? 0 : 1}
                  max={klass === "shot" ? 0 : 99}
                  value={minutes}
                  onChange={(event) => setMinutes(event.target.value)}
                />
              </Field>
            </>
          )}
        </div>
      </Form>
    </Task>
  );
}
