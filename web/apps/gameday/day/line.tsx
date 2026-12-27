import { Link, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { Iced, type IcedPlace, Segmented } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { isSkaterSlot, onIce } from "../../../../src/team/lineup-slots";
import { rinkLines } from "../../../brand";
import {
  PublishedLineup,
  type PublishedSlot,
} from "../../../brand/published-lineup";
import { usePageChange } from "../../../use-page-search";
import { effectiveAnswers, effectiveLineup } from "../lineup-model";
import { useGamePlace } from "../tactics";
import { useDay, useNight } from "./context";
import { useGameLink } from "./parts";

/** Who stands where, with what still waits to be sent. Only actual places are drawn. */
function useLines() {
  const { home } = useDay();
  const { props, game, ask } = useNight();
  const me = home.viewer.personId;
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
  const out = useMemo(
    () =>
      new Set(
        [...effectiveAnswers(game, ops)].flatMap(([id, { status }]) =>
          status === "out" ? id : [],
        ),
      ),
    [game, ops],
  );
  const places = rows.flatMap(
    (row): (PublishedSlot & { personId?: string })[] => {
      if (!onIce(row.slot)) return [];
      const seated = game.people.find(({ id }) => id === row.personId);
      if (row.personId && !seated) return [];
      // Whoever has said no leaves an open place, before the lineup says so.
      const player = seated && !out.has(seated.id) ? seated : undefined;
      const answer =
        player && game.answers.find(({ personId }) => personId === player.id);
      return [
        {
          slot: row.slot,
          personId: player?.id,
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
    },
  );
  return {
    line,
    options,
    places,
    /** A lineup of numbers has no places on the ice. */
    numbered: rows.some(({ slot }) => isSkaterSlot(slot)),
    iced: places.flatMap(
      ({
        slot,
        personId,
        name,
        number,
        lateMinutes,
        runningLate,
        onSelect,
      }): IcedPlace[] => {
        const position = positions.get(slot);
        const asked = position === "G" && !personId ? ask.live?.up : undefined;
        const late = runningLate || (lateMinutes ?? 0) > 0;
        return position
          ? [
              {
                position,
                name: asked?.name ?? name,
                number: asked
                  ? asked.number
                  : number == null
                    ? null
                    : String(number),
                me: !!personId && personId === me,
                onSelect,
                ...(asked && { state: "asked" }),
                ...(late && {
                  state: "late",
                  ...(lateMinutes && { note: `${lateMinutes} min late` }),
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
    <div className="rally-day__line">
      <Iced
        name={options.length > 1 ? name : undefined}
        line={iced}
        colors={home.team.jerseyColors?.home}
        label={name ?? "Lineup"}
      />
    </div>
  );
}

/** The same in the pane, whose top edge the ice reaches when it is first there, with every line to pick from and the way to change it.
 * The same rink never stands beside itself: where the job draws it, only the ways are here. */
export function LinePicker({ drawn }: { drawn?: boolean }) {
  const { home } = useDay();
  const { game } = useNight();
  const { line, options, places, numbered, iced } = useLines();
  const change = usePageChange();
  const open = useGameLink(game);
  if (game.lineupEnabled === false) return null;
  const edit = (
    <Link className={buttonClass({}, "rally-day__edit")} {...open("lineup")}>
      {places.length ? "Edit lineup" : "Lineup"}
    </Link>
  );
  if (!places.length) return <p className="rally-day__tools">{edit}</p>;
  return (
    <>
      {drawn ? null : numbered ? (
        <PublishedLineup slots={places} />
      ) : (
        <Iced
          name={options.find(({ number }) => number === line)?.label}
          line={iced}
          colors={home.team.jerseyColors?.home}
          label="Lineup"
        />
      )}
      <div className="rally-day__tools">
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
