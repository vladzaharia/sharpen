import { Pin, PinOff, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { eligible } from "./move";
import { initials, type Passing } from "./passing";
import { cloth, inkOnKit, type Skater, sureEnough } from "./seen";

export function PassingPanel({
  passing,
  close,
}: {
  passing: Passing;
  close(): void;
}) {
  const { found, pinned, inspected, ours, choose, togglePin, inspect } =
    passing;
  const { skaters, passer, targets } = found;
  const available = skaters.filter(eligible);
  const one = (id: number) => skaters.find((s) => s.id === id);
  const label = (s: Skater) => initials(s, skaters);
  const team = (s: Skater) =>
    ours
      ? s.look.side === ours
        ? "Ours"
        : "Theirs"
      : s.look.side === "a"
        ? "Side 1"
        : "Side 2";
  const first = useRef<HTMLElement>(null);
  const Toggle = pinned ? PinOff : Pin;
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="hone-passing__slot">
      <section
        className="hone-passing"
        ref={first}
        tabIndex={-1}
        aria-label="Passing"
      >
        <div className="hone-passing__tools">
          <select
            aria-label="Passer"
            disabled={!available.length || pinned}
            value={passer?.id ?? ""}
            onChange={(e) => choose(Number(e.currentTarget.value))}
          >
            {!passer && (
              <option value="" disabled>
                {available.length ? "Choose passer" : "No passer"}
              </option>
            )}
            {available.map((s) => (
              <option key={s.id} value={s.id}>
                {team(s)} · {label(s)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!passer}
            aria-pressed={pinned}
            onClick={togglePin}
          >
            <Toggle aria-hidden />
            {pinned ? "Unpin" : "Pin passer"}
          </button>
          <button type="button" aria-label="Close passing" onClick={close}>
            <X aria-hidden />
          </button>
        </div>
        {passer &&
          (!targets?.length ? (
            <p>No receivers</p>
          ) : (
            <div className="hone-passing__lanes">
              {targets.map((lane) => {
                const recipient = one(lane.to);
                if (!recipient) return null;
                const blocker =
                  lane.blocker === undefined ? undefined : one(lane.blocker);
                const verdict =
                  lane.open === null
                    ? "Unclear"
                    : lane.open
                      ? "Open"
                      : "Closed";
                const jersey = label(recipient);
                const fill = recipient.look.kit ?? cloth(recipient.look.color);
                const distance = lane.feet === null ? "" : lane.feet + " ft";
                const blocked =
                  blocker && blocker.look.number !== null
                    ? label(blocker)
                    : undefined;
                return (
                  <button
                    key={lane.to}
                    type="button"
                    aria-pressed={inspected?.to === lane.to}
                    onClick={() => inspect(lane.to)}
                    aria-label={[
                      "To " + jersey,
                      distance,
                      verdict,
                      blocked && "Blocked by " + blocked,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  >
                    {recipient.look.number === null ? (
                      <span className="hone-passing__unknown">{jersey}</span>
                    ) : (
                      <b
                        data-unsure={
                          recipient.look.sure < sureEnough || undefined
                        }
                        style={{ backgroundColor: fill, color: inkOnKit(fill) }}
                      >
                        {jersey}
                      </b>
                    )}
                    <span>
                      {distance && <small>{distance}</small>}
                      <span>
                        {verdict}
                        {blocked && " · #" + blocked}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
      </section>
    </div>
  );
}
