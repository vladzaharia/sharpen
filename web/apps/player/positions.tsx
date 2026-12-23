import { CircleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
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
import { useKept } from "./use-kept";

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

export function Positions({
  data,
  onUnsaved,
}: {
  data: Read<PlayerMe>;
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const { write } = useProfileWrite();
  const wrong = useId();
  const [said, say] = useState("");
  const [error, setError] = useState("");
  const saved = ranking(data);
  // A goalie's ranks stay here, so Skater brings them back.
  const [last, setLast] = useState<Ranking>(saved ?? NONE);
  const [kept, keep] = useKept<Play>(
    { kind: data.kind ?? null, ranks: saved ?? last },
    async ({ kind, ranks }) => {
      const outcome = await write(
        "positions",
        "settings-save",
        {
          positions:
            kind === "goalie" ? { kind } : { kind: "skater", ...ranks },
        },
        { waitForRead: true, inlineFailure: true },
      );
      if (outcome.ok) say("Positions saved");
      else setError(outcome.message);
    },
  );
  // Without a 1st choice nothing can be saved, so the choice waits here.
  const [open, setOpen] = useState<Play>();
  const shown = open ?? kept;
  useEffect(() => onUnsaved?.(!!open), [open, onUnsaved]);
  // The order holds while choosing: a row never moves away from the finger.
  const [order] = useState(() =>
    [...SKATER_POSITIONS].sort((a, b) => (saved?.[a] ?? 9) - (saved?.[b] ?? 9)),
  );
  const change = (next: Play) => {
    say("");
    setLast(next.ranks);
    const first = SKATER_POSITIONS.some((p) => next.ranks[p] === 1);
    if (next.kind === "skater" && !first) {
      setOpen(next);
      setError(NO_FIRST_CHOICE);
      return;
    }
    setOpen(undefined);
    setError("");
    void keep(next);
  };
  const rank = (position: SkaterPosition, to: number | null) => {
    const ranks = { ...shown.ranks };
    const other = SKATER_POSITIONS.find((p) => to !== null && ranks[p] === to);
    if (other) ranks[other] = ranks[position];
    ranks[position] = to;
    change({ kind: "skater", ranks });
  };
  return (
    <>
      <h2>Positions</h2>
      <span className="sr-only" role="status">
        {said}
      </span>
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
}
