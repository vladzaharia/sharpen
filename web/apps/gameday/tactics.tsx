import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import { slotKind } from "../../../src/team/lineup-slots";
import { type RinkSlot, rinkLines, TacticalRink } from "../../brand";
import { plural } from "../../team/format";
import { Button } from "../../ui";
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
  const [choice, setChoice] = useState<number>();
  const rows = lineup.flatMap((group) => group.rows);
  const skaters = rows.filter((row) =>
    ["line", "pair"].includes(slotKind(row.slot)),
  );
  const { line, options, positions } = rinkLines(
    rows.map((row) => row.slot),
    choice,
  );
  const { beforeStart } = props.time;
  const slots = rows.flatMap((row): RinkSlot[] => {
    const position = positions.get(row.slot);
    if (!position) return [];
    const player = game.people.find((person) => person.id === row.personId);
    if (row.personId && !player) return [];
    const arrival =
      player && game.answers.find((answer) => answer.personId === player.id);
    return [
      {
        position,
        name: player?.name ?? null,
        number: player?.number,
        lateMinutes: arrival?.runningLateMinutes,
        runningLate: Boolean(arrival?.runningLateAt),
        onSelect: player || beforeStart ? () => onSelect(row) : undefined,
      },
    ];
  });
  const focus = !props.home && props.step === "lineup";
  if (!slots.length && !props.home) return null;
  const roster = game.roster;
  const count = plural(skaters.filter((row) => row.personId).length, "skater");
  return (
    <section className="gd-lineup" aria-labelledby="tactics-title">
      <header className="gd-title">
        <h2 id="tactics-title">{focus ? "On the ice" : "Lineup"}</h2>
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
            {props.home && props.step === "lineup"
              ? "Open lineup"
              : "Full lineup"}
            <ArrowUpRight aria-hidden size={17} />
          </Link>
        )}
      </header>
      {options.length > 1 && (
        <fieldset className="filter-chips gd-lines">
          <legend className="sr-only">Show line</legend>
          <div className="segmented segmented--fill">
            {options.map(({ number, label }) => (
              <Button
                key={number}
                aria-pressed={line === number}
                onClick={() => setChoice(number)}
              >
                {label}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      {slots.length > 0 && <TacticalRink slots={slots} />}
      {!focus && (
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

/** From Roll call or Home a place opens the same player or vacant seat as in Lineup. */
export function RinkPanel({ props }: { props: ScreenProps }) {
  const { game, ops, send, online } = props;
  const [picked, setPicked] = useState<LineupRow | null>(null);
  const lineup = useMemo(() => effectiveLineup(game, ops).groups, [game, ops]);
  const answers = useMemo(() => effectiveAnswers(game, ops), [game, ops]);
  const people = useMemo(
    () => new Map(game.people.map((p) => [p.id, p])),
    [game.people],
  );
  const { beforeStart, lineupOpen } = props.time;
  const all = lineup.flatMap((group) => group.rows);
  const place =
    picked &&
    all.find((row) =>
      picked.personId
        ? row.personId === picked.personId
        : row.slot === picked.slot && !row.personId,
    );
  const person = place?.personId && people.get(place.personId);
  const close = () => setPicked(null);
  const move = (from: string, to: string) => {
    if (lineupOpen) void send(moveOp(game, from, to));
    close();
  };
  return (
    <>
      <Tactics props={props} lineup={lineup} onSelect={setPicked} />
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
