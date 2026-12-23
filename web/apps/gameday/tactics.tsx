import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useMemo } from "react";
import { isSkaterSlot, onIce, slotKind } from "../../../src/team/lineup-slots";
import { type RinkSlot, rinkLines, TacticalRink } from "../../brand";
import {
  PublishedLineup,
  type PublishedSlot,
} from "../../brand/published-lineup";
import { plural } from "../../team/format";
import { Button } from "../../ui";
import { usePageChange, usePageDetail } from "../../use-page-search";
import type { ScreenProps } from "./frame";
import { gameLink } from "./game-links";
import { FillSlot, PlayerSheet } from "./lineup";
import {
  effectiveAnswers,
  effectiveLineup,
  type LineupGroup,
  type LineupRow,
  moveOp,
} from "./lineup-model";
import { PlayersIn } from "./parts";

/** Only draw actual places. Pair 2 never silently stands in for a missing pair 3. */
export function Tactics({
  props,
  lineup,
  onSelect,
}: {
  props: ScreenProps;
  lineup: LineupGroup[];
  onSelect: (row: LineupRow) => void;
}) {
  const { game, guild } = props;
  const search = useSearch({ strict: false });
  const update = usePageChange();
  const choice = search.line ? Number(search.line) : undefined;
  const rows = lineup.flatMap((group) => group.rows);
  const skaters = rows.filter((row) =>
    ["line", "pair"].includes(slotKind(row.slot)),
  );
  const { line, options, positions } = rinkLines(
    rows.map((row) => row.slot),
    choice,
  );
  const { beforeStart } = props.time;
  const enabled = game.lineupEnabled !== false;
  const numbered = rows.some((row) => isSkaterSlot(row.slot));
  const places = rows.flatMap((row): PublishedSlot[] => {
    if (!onIce(row.slot)) return [];
    const player = game.people.find((person) => person.id === row.personId);
    if (row.personId && !player) return [];
    const arrival =
      player && game.answers.find((answer) => answer.personId === player.id);
    return [
      {
        slot: row.slot,
        name: player?.name ?? null,
        number: player?.number,
        lateMinutes: arrival?.runningLateMinutes,
        runningLate: Boolean(arrival?.runningLateAt),
        onSelect: player || beforeStart ? () => onSelect(row) : undefined,
      },
    ];
  });
  const slots = places.flatMap(({ slot, ...place }): RinkSlot[] => {
    const position = positions.get(slot);
    return position ? [{ ...place, position }] : [];
  });
  const focus = !props.home && props.step === "lineup";
  if (!places.length && !props.home) return null;
  const roster = game.roster;
  const count = plural(skaters.filter((row) => row.personId).length, "skater");
  return (
    <section className="gd-lineup" aria-labelledby="tactics-title">
      <header className="gd-title">
        <h2 id="tactics-title">
          {!enabled ? "Who’s in" : focus ? "On the ice" : "Lineup"}
        </h2>
        {focus ? (
          <span
            data-tour={
              roster?.state === "published"
                ? "gd-line-published"
                : "gd-line-preview"
            }
          >
            {count}
          </span>
        ) : (
          <Link
            className="gd-full-lineup"
            data-tour={props.home ? "gd-step-lineup" : undefined}
            {...gameLink(
              search,
              guild,
              game,
              "lineup",
              !props.home && search.origin === "schedule",
            )}
          >
            {!enabled
              ? "Replies"
              : props.home && props.step === "lineup"
                ? "Open lineup"
                : "Full lineup"}
            <ArrowUpRight aria-hidden size={17} />
          </Link>
        )}
      </header>
      {enabled && !numbered && options.length > 1 && (
        <fieldset className="filter-chips gd-lines">
          <legend className="sr-only">Show line</legend>
          <div className="segmented segmented--fill">
            {options.map(({ number, label }) => (
              <Button
                key={number}
                aria-pressed={line === number}
                onClick={() => {
                  // A view of this page, so the sheet it stands in stays open.
                  if (number !== line) update({ line: String(number) }, true);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      {!enabled ? (
        <PlayersIn game={game} />
      ) : numbered ? (
        <PublishedLineup slots={places} />
      ) : (
        slots.length > 0 && <TacticalRink slots={slots} />
      )}
      {enabled && !focus && (
        <footer>
          <span>
            {!roster
              ? "No lineup yet"
              : roster.state === "published"
                ? "Published"
                : "Draft"}
            {roster && ` · ${count}`}
          </span>
          {roster?.staged ? (
            <span>{plural(roster.staged, "change")}</span>
          ) : null}
        </footer>
      )}
    </section>
  );
}

/** A player follows their current row. A vacant spot must still be vacant. */
export function useGamePlace() {
  const detail = usePageDetail("place");
  const id = detail.value;
  return {
    player: id?.startsWith("player-") ? id.slice(7) : undefined,
    fill: id?.startsWith("slot-") ? id.slice(5) : undefined,
    selectPlayer: (person: string) => detail.open(`player-${person}`),
    selectSlot: (slot: string) => detail.open(`slot-${slot}`),
    close: detail.close,
  };
}

/** From Roll call or Home a place opens the same player or vacant seat as in Lineup. */
export function RinkPanel({ props }: { props: ScreenProps }) {
  const { game, ops, send, online } = props;
  const { player, fill, selectPlayer, selectSlot, close } = useGamePlace();
  const lineup = useMemo(() => effectiveLineup(game, ops).groups, [game, ops]);
  const answers = useMemo(() => effectiveAnswers(game, ops), [game, ops]);
  const people = useMemo(
    () => new Map(game.people.map((p) => [p.id, p])),
    [game.people],
  );
  const { beforeStart, lineupOpen } = props.time;
  const all = lineup.flatMap((group) => group.rows);
  const place =
    player || fill
      ? all.find((row) =>
          player ? row.personId === player : row.slot === fill && !row.personId,
        )
      : undefined;
  const person = place?.personId && people.get(place.personId);

  const move = (from: string, to: string) => {
    if (lineupOpen) void send(moveOp(game, from, to));
    close();
  };
  return (
    <>
      <Tactics
        props={props}
        lineup={lineup}
        onSelect={(row) =>
          row.personId ? selectPlayer(row.personId) : selectSlot(row.slot)
        }
      />
      {place &&
        (person ? (
          <PlayerSheet
            game={game}
            ops={ops}
            lineup={lineup}
            people={people}
            answers={answers}
            person={person}
            slot={place.slot}
            frozen={!lineupOpen}
            send={send}
            online={online}
            onAnswer={(status) =>
              void send({
                action: "availability-for",
                gameId: game.id,
                personId: person.id,
                status,
                expectedVersion: answers.get(person.id)?.version ?? null,
              })
            }
            onMove={move}
            onClose={close}
          />
        ) : (
          beforeStart && (
            <FillSlot
              game={game}
              people={people}
              lineup={lineup}
              fill={place.slot}
              move={lineupOpen ? move : undefined}
              onClose={close}
            />
          )
        ))}
    </>
  );
}
