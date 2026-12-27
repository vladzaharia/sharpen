import { CircleAlert } from "lucide-react";
import { useId, useState } from "react";
import { Reveal } from "../../../packages/ui/src/reveal";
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

/** Positions as a form: what is chosen, whether it is saved, and the save. */
export function usePositions(data: Read<PlayerMe>) {
  const { write, isBusy } = useProfileWrite();
  const wrong = useId();
  const [error, setError] = useState("");
  const [saved] = useState<Play>(() => ({
    kind: data.kind ?? null,
    ranks: ranking(data) ?? NONE,
  }));
  // A goalie's ranks stay here, so Skater brings them back.
  const [shown, setShown] = useState(saved);
  // The order holds while choosing: a row never moves away from the finger.
  const [order] = useState(() =>
    [...SKATER_POSITIONS].sort(
      (a, b) => (saved.ranks[a] ?? 9) - (saved.ranks[b] ?? 9),
    ),
  );
  const busy = isBusy("positions");
  const change = (next: Play) => {
    if (busy) return;
    setError("");
    setShown(next);
  };
  /** Sends it. What says so, when it took. */
  const save = async () => {
    const { kind, ranks } = shown;
    if (kind !== "goalie" && !SKATER_POSITIONS.some((p) => ranks[p] === 1)) {
      setError(NO_FIRST_CHOICE);
      return;
    }
    setError("");
    const outcome = await write(
      "positions",
      "settings-save",
      {
        positions: kind === "goalie" ? { kind } : { kind: "skater", ...ranks },
      },
      { waitForRead: true, inlineFailure: true },
    );
    if (outcome.ok) return () => outcome.notify("Positions saved");
    setError(outcome.message);
  };
  const rank = (position: SkaterPosition, to: number | null) => {
    const ranks = { ...shown.ranks };
    const other = SKATER_POSITIONS.find((p) => to !== null && ranks[p] === to);
    if (other) ranks[other] = ranks[position];
    ranks[position] = to;
    change({ kind: "skater", ranks });
  };
  const field = (
    <>
      <Slab
        label="You play"
        options={(["skater", "goalie"] as const).map((value) => ({
          value,
          label: PLAYER_KIND_NAMES[value],
        }))}
        value={shown.kind}
        onChange={(kind) => change({ kind, ranks: shown.ranks })}
      />
      <Reveal when={shown.kind === "skater"} className="stride-settings__more">
        <ul className="stride-settings__ranks">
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
                value={String(shown.ranks[position] ?? "no")}
                onChange={(to) =>
                  rank(position, to === "no" ? null : Number(to))
                }
              />
            </li>
          ))}
        </ul>
      </Reveal>
      {error && (
        <p
          className="field-error stride-settings__error"
          id={wrong}
          role="alert"
        >
          <CircleAlert size={16} aria-hidden />
          {error}
        </p>
      )}
    </>
  );
  return {
    busy,
    field,
    save,
    unsaved:
      shown.kind !== saved.kind ||
      (shown.kind !== "goalie" &&
        SKATER_POSITIONS.some((p) => shown.ranks[p] !== saved.ranks[p])),
  };
}
