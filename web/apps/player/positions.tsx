import { CircleAlert } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Slab } from "../../../packages/ui/src/slab";
import {
  NO_FIRST_CHOICE,
  PLAYER_KIND_NAMES,
  POSITION_NAMES,
  RANK_WORDS,
} from "../../../src/copy";
import {
  type PlayerKind,
  type Ranking,
  SKATER_POSITIONS,
  type SkaterPosition,
} from "../../../src/team/positions";
import type { PlayerMe, Read } from "./api";
import { useProfileWrite } from "./shared";

const NONE: Ranking = { C: null, W: null, D: null };
type Play = { kind: PlayerKind | null; ranks: Ranking };

/** Older reads have only the ordered choices. Never add a position that was left out. */
function ranking(data: PlayerMe): Ranking | null {
  if (data.ranking !== undefined) return data.ranking;
  if (data.kind === "goalie" || !data.positions.length) return null;
  const choices: Ranking = { ...NONE };
  data.positions.forEach((position, i) => {
    choices[position] = i + 1;
  });
  return choices;
}

/** What somebody plays, and in which order. Nothing is kept until it is saved. */
export function usePositions(data: Read<PlayerMe>) {
  const { busy, write } = useProfileWrite();
  const wrong = useId();
  const [error, setError] = useState("");
  const [saved] = useState<Play>(() => ({
    kind: data.kind ?? null,
    ranks: ranking(data) ?? NONE,
  }));
  const [shown, show] = useState(saved);
  const rows = useRef<HTMLUListElement>(null);
  // The order holds while choosing: a row never moves away from the finger.
  const [order] = useState(() =>
    [...SKATER_POSITIONS].sort(
      (a, b) => (saved.ranks[a] ?? 9) - (saved.ranks[b] ?? 9),
    ),
  );
  const first = (ranks: Ranking) =>
    SKATER_POSITIONS.some((p) => ranks[p] === 1);
  const goalie = shown.kind === "goalie";
  const change = (next: Play) => {
    show(next);
    // A refusal goes as soon as it is answered, and is not said before Save.
    if (next.kind === "goalie" || first(next.ranks)) setError("");
  };
  const rank = (position: SkaterPosition, to: number | null) => {
    const ranks = { ...shown.ranks };
    const other = SKATER_POSITIONS.find((p) => to !== null && ranks[p] === to);
    if (other) ranks[other] = ranks[position];
    ranks[position] = to;
    change({ kind: "skater", ranks });
  };
  return {
    busy: busy !== null,
    unsaved:
      shown.kind !== saved.kind ||
      (!goalie &&
        SKATER_POSITIONS.some((p) => shown.ranks[p] !== saved.ranks[p])),
    /** What says so, once it is saved. */
    async save() {
      if (busy) return;
      if (!goalie && !first(shown.ranks)) {
        setError(NO_FIRST_CHOICE);
        rows.current?.querySelector("input")?.focus();
        return;
      }
      setError("");
      const outcome = await write(
        "positions",
        "settings-save",
        {
          positions: goalie
            ? { kind: "goalie" }
            : { kind: "skater", ...shown.ranks },
        },
        { waitForRead: true, inlineFailure: true },
      );
      if (outcome.ok) return () => outcome.notify("Positions saved");
      setError(outcome.message);
    },
    field: (
      <div className="stride-positions">
        <Slab
          label="You play"
          options={(["skater", "goalie"] as const).map((value) => ({
            value,
            label: PLAYER_KIND_NAMES[value],
          }))}
          value={shown.kind}
          onChange={(kind) => change({ kind, ranks: shown.ranks })}
        />
        {/* The rows keep their place for a goalie, and their choices for a skater. */}
        <ul
          ref={rows}
          className="stride-settings__ranks"
          data-wrong={error && !goalie ? "" : undefined}
          inert={goalie}
          aria-describedby={error ? wrong : undefined}
        >
          {order.map((position) => (
            <li key={position}>
              <b aria-hidden>{POSITION_NAMES[position]}</b>
              <Slab
                label={POSITION_NAMES[position]}
                options={[
                  ...SKATER_POSITIONS.map((_, i) => ({
                    value: String(i + 1),
                    label: RANK_WORDS[i],
                  })),
                  { value: "no", label: "No" },
                ]}
                value={
                  shown.ranks[position]
                    ? String(shown.ranks[position])
                    : shown.kind && "no"
                }
                onChange={(to) =>
                  rank(position, to === "no" ? null : Number(to))
                }
              />
            </li>
          ))}
        </ul>
        <p
          className="field-error stride-settings__error"
          id={wrong}
          role="alert"
        >
          {error && (
            <>
              <CircleAlert size={16} aria-hidden />
              {error}
            </>
          )}
        </p>
      </div>
    ),
  };
}
