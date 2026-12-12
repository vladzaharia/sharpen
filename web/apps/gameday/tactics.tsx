import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import { slotKind, slotLine } from "../../../src/team/lineup-slots";
import { type RinkSlot, rinkPositionForSlot, TacticalRink } from "../../brand";
import { plural } from "../../team/format";
import { Button } from "../../ui";
import { scopedSearch } from "../../workspace";
import type { ScreenProps } from "./frame";
import { useNow } from "./hero";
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
  const goals = rows.filter((row) => slotKind(row.slot) === "goal");
  const lines = [
    ...new Set(
      [...skaters, ...(goals.length > 1 ? goals : [])].map((row) =>
        slotLine(row.slot),
      ),
    ),
  ].sort((a, b) => a - b);
  const line = choice && lines.includes(choice) ? choice : lines[0];
  const now = useNow();
  const frozen = game.status !== "scheduled" || now >= game.startsAt * 1000;
  const slots = rows.flatMap((row): RinkSlot[] => {
    const position = rinkPositionForSlot(row.slot);
    if (
      !position ||
      ((position !== "G" || goals.length > 1) && slotLine(row.slot) !== line)
    )
      return [];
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
        onSelect: player || !frozen ? () => onSelect(row) : undefined,
      },
    ];
  });
  if (!slots.length) return null;
  const roster = game.roster;
  return (
    <section className="gd-lineup" aria-labelledby="tactics-title">
      <header className="gd-title">
        <h2 id="tactics-title">
          {props.step === "lineup" && !props.home ? "On the ice" : "Lineup"}
        </h2>
        <span>
          {plural(skaters.filter((row) => row.personId).length, "skater")}
        </span>
      </header>
      {lines.length > 1 && (
        <fieldset className="filter-chips gd-lines">
          <legend className="sr-only">Show line</legend>
          <div className="segmented segmented--fill">
            {lines.map((n) => (
              <Button
                key={n}
                aria-pressed={line === n}
                onClick={() => setChoice(n)}
              >
                {skaters.some(
                  (row) =>
                    slotKind(row.slot) === "line" && slotLine(row.slot) === n,
                )
                  ? "Line"
                  : skaters.some((row) => slotLine(row.slot) === n)
                    ? "Pair"
                    : "Goalie"}{" "}
                {n}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      <TacticalRink slots={slots} />
      {(props.home || props.step !== "lineup") && (
        <footer>
          <span>
            {roster?.state === "published"
              ? roster.staged
                ? `Published · ${plural(roster.staged, "change")}`
                : "Published"
              : "Draft"}
          </span>
          <Link
            className="button button--quiet"
            to="/apps/gameday/$gameId"
            params={{ gameId: game.id }}
            search={scopedSearch(search, guild, { tab: "lineup" })}
          >
            Full lineup <ArrowUpRight aria-hidden size={17} />
          </Link>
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
  const now = useNow();
  const frozen = game.status !== "scheduled" || now >= game.startsAt * 1000;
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
    if (!frozen) void send(moveOp(game, from, to));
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
            frozen={frozen}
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
          !frozen && (
            <FillSlot
              game={game}
              people={people}
              lineup={lineup}
              fill={place.slot}
              move={move}
              onClose={close}
            />
          )
        ))}
    </>
  );
}
