import { useEffect, useEffectEvent } from "react";
import type { Shown } from "./trails";

export type TrailsChoice = {
  shown: Shown;
  /** Whose line stands beside the puck's, when it is not mine. */
  name?: string;
  /** Whether there is a path of theirs to draw. */
  mine: boolean;
  /** The number on them, where it is known. */
  number?: number | null;
  turn(one: keyof Shown): void;
};

const short = { me: "M2 14C10 14 13 5 28 4", puck: "M2 21 17 18 28 13" };
const long = { me: "M4 16C22 16 28 5 68 4", puck: "M4 16 44 10 68 4" };

/** One key: its strokes are the lines, thick where one is on. */
export function TrailsKey({
  trails,
  open,
  press,
}: {
  /** None while the record is still read: the key has nothing to turn on yet. */
  trails?: TrailsChoice;
  open: boolean;
  press(): void;
}) {
  const me = !!trails?.mine && trails.shown.me;
  const puck = !!trails?.shown.puck;
  // With nothing of theirs to draw the key is the puck's switch itself.
  const single = !!trails && !trails.mine;
  const on = [
    me && (trails?.name ? (trails.number ?? trails.name) : "Me"),
    puck && "Puck",
  ]
    .filter(Boolean)
    .join(" and ");
  return (
    <button
      type="button"
      className="hone-keys__trails"
      data-trails
      aria-expanded={single ? undefined : open}
      aria-pressed={single ? puck : undefined}
      aria-label={trails ? `Trails, ${on || "off"}` : "Trails"}
      title="Trails"
      disabled={!trails}
      onClick={press}
    >
      <svg viewBox="0 0 30 24" aria-hidden="true">
        {trails?.mine && <path d={short.me} data-line="me" data-on={me} />}
        <path d={short.puck} data-line="puck" data-on={puck} />
      </svg>
      <span>Trails</span>
    </button>
  );
}

/** The two switches, where there are two. They stay while one tries them. */
export function TrailsPanel({
  trails: { shown, number, name = "Me", turn },
  close,
}: {
  trails: TrailsChoice;
  close(): void;
}) {
  const away = useEffectEvent(close);
  useEffect(() => {
    const press = ({ target }: Event) => {
      if (!(target instanceof Element)) return;
      if (!target.closest(".hone-keys__lines, [data-trails]")) away();
    };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, []);
  const lines = [
    { line: "me" as const, name, number },
    { line: "puck" as const, name: "Puck", number: undefined },
  ];
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons, not a form
    <div className="hone-keys__lines" role="group" aria-label="Trails">
      {lines.map(({ line, name, number }) => (
        <button
          key={line}
          type="button"
          data-line={line}
          aria-pressed={shown[line]}
          onClick={() => turn(line)}
        >
          {typeof number === "number" && <b>{number}</b>}
          <span>{name}</span>
          <svg viewBox="0 0 72 20" aria-hidden="true">
            <path d={long[line]} data-edge />
            <path d={long[line]} />
          </svg>
        </button>
      ))}
    </div>
  );
}
