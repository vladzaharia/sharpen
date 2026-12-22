import { Link, useSearch } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { useMemo } from "react";
import { Iced, type IcedPlace, Segmented } from "../../../../packages/ui/src";
import { isSkaterSlot, onIce } from "../../../../src/team/lineup-slots";
import { rinkLines } from "../../../brand";
import {
  PublishedLineup,
  type PublishedSlot,
} from "../../../brand/published-lineup";
import { usePageChange } from "../../../use-page-search";
import { effectiveLineup } from "../lineup-model";
import { useGamePlace } from "../tactics";
import { useDay, useNight } from "./context";
import { useGameLink } from "./parts";

/** Who stands where, with what still waits to be sent. Only actual places are drawn. */
function useLines() {
  const { props, game } = useNight();
  const { ops, time } = props;
  const { selectPlayer, selectSlot } = useGamePlace();
  const choice = useSearch({ strict: false }).line;
  const rows = useMemo(
    () => effectiveLineup(game, ops).groups.flatMap((group) => group.rows),
    [game, ops],
  );
  const { line, options, positions } = rinkLines(
    rows.map(({ slot }) => slot),
    choice ? Number(choice) : undefined,
  );
  const places = rows.flatMap((row): PublishedSlot[] => {
    if (!onIce(row.slot)) return [];
    const player = game.people.find(({ id }) => id === row.personId);
    if (row.personId && !player) return [];
    const answer =
      player && game.answers.find(({ personId }) => personId === player.id);
    // Nobody stands where a player said he is out.
    return [
      {
        slot: row.slot,
        name: player?.name ?? null,
        number: player?.number,
        lateMinutes: answer?.runningLateMinutes,
        runningLate: Boolean(answer?.runningLateAt),
        onSelect: player
          ? () => selectPlayer(player.id)
          : time.beforeStart
            ? () => selectSlot(row.slot)
            : undefined,
      },
    ];
  });
  return {
    line,
    options,
    places,
    /** A lineup of numbers has no places on the ice. */
    numbered: rows.some(({ slot }) => isSkaterSlot(slot)),
    iced: places.flatMap(
      ({
        slot,
        name,
        number,
        lateMinutes,
        runningLate,
        onSelect,
      }): IcedPlace[] => {
        const position = positions.get(slot);
        const late = runningLate || (lateMinutes ?? 0) > 0;
        return position
          ? [
              {
                position,
                name,
                number: number == null ? null : String(number),
                onSelect,
                ...(late && {
                  state: "late",
                  note: lateMinutes ? `${lateMinutes} min late` : "Late",
                }),
              },
            ]
          : [];
      },
    ),
  };
}

/** The line on the ice, edge to edge. */
export function TonightLine() {
  const { home } = useDay();
  const { game } = useNight();
  const { line, options, places, numbered, iced } = useLines();
  if (game.lineupEnabled === false || !places.length) return null;
  if (numbered) return <PublishedLineup slots={places} />;
  if (!iced.length) return null;
  const name = options.find(({ number }) => number === line)?.label;
  return (
    <div className="rally-next__line">
      <Iced
        name={options.length > 1 ? name : undefined}
        line={iced}
        colors={home.team.jerseyColors?.home}
        label={name ?? "Lineup"}
      />
    </div>
  );
}

/** The same at the head of the pane, with every line to pick from and the way to change it. */
export function LinePicker() {
  const { home } = useDay();
  const { game } = useNight();
  const { line, options, places, numbered, iced } = useLines();
  const change = usePageChange();
  const open = useGameLink(game);
  if (game.lineupEnabled === false) return null;
  const edit = (
    <Link className="rally-next__edit" {...open("lineup")}>
      <Pencil aria-hidden />
      {places.length ? "Edit" : "Lineup"}
    </Link>
  );
  if (!places.length) return <p className="rally-next__tools">{edit}</p>;
  return (
    <>
      {numbered ? (
        <PublishedLineup slots={places} />
      ) : (
        iced.length > 0 && (
          <div className="rally-next__ice">
            <Iced
              under
              name={options.find(({ number }) => number === line)?.label}
              line={iced}
              colors={home.team.jerseyColors?.home}
              label="Lineup"
            />
          </div>
        )
      )}
      <div className="rally-next__tools">
        {!numbered && options.length > 1 && line !== undefined && (
          <Segmented
            label="Show line"
            hideLabel
            options={options.map(({ number, label }) => ({
              value: String(number),
              label,
            }))}
            value={String(line)}
            onValueChange={(number) => change({ line: number })}
          />
        )}
        {edit}
      </div>
    </>
  );
}
