import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight, Repeat } from "lucide-react";
import { useMemo } from "react";
import { Styles } from "../../shell/styles";
import { Button } from "../../ui";
import { usePageChange, usePageDetail } from "../../use-page-search";
import { LineIce } from "./board/ice";
import { boardOf } from "./board/model";
import { FillSlot } from "./board/slot";
import styles from "./board.css?url";
import type { ScreenProps } from "./frame";
import { gameLink } from "./game-links";
import { effectiveAnswers, effectiveLineup, moveOp } from "./lineup-model";
import { PlayersIn } from "./parts";
import { PlayerSheet } from "./player-sheet";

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
  const { game, guild, ops, send, online } = props;
  const search = useSearch({ strict: false });
  const update = usePageChange();
  const { player, fill, selectPlayer, selectSlot, close } = useGamePlace();
  const lineup = useMemo(() => effectiveLineup(game, ops).groups, [game, ops]);
  const answers = useMemo(() => effectiveAnswers(game, ops), [game, ops]);
  const people = useMemo(
    () => new Map(game.people.map((p) => [p.id, p])),
    [game.people],
  );
  const { beforeStart, lineupOpen } = props.time;
  const enabled = game.lineupEnabled !== false;
  const board = boardOf(lineup);
  const at = Math.max(
    0,
    board.lines.findIndex(({ number }) => String(number) === search.line),
  );
  const up = board.lines[at];
  const next =
    board.lines.length > 1
      ? board.lines[(at + 1) % board.lines.length]
      : undefined;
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
      <section className="rally-board__panel" aria-label="Lineup">
        <Styles href={styles} />
        <header>
          <h2>{enabled ? (up?.name ?? "Lineup") : "Who’s in"}</h2>
          {next && enabled && (
            <Button
              onClick={() =>
                // A view of this page, so the sheet it stands in stays open.
                update({ line: String(next.number) }, true)
              }
            >
              <Repeat aria-hidden />
              {next.name}
            </Button>
          )}
          <Link
            className="button button--quiet"
            {...gameLink(
              search,
              guild,
              game,
              "lineup",
              !props.home && search.origin === "schedule",
            )}
          >
            {enabled ? "Full lineup" : "Replies"}
            <ArrowUpRight aria-hidden />
          </Link>
        </header>
        {enabled ? (
          <LineIce
            game={game}
            people={people}
            line={up}
            goalies={board.goalies}
            label={up?.name ?? "Lineup"}
            onSelect={(spot) =>
              spot.personId
                ? selectPlayer(spot.personId)
                : beforeStart && selectSlot(spot.slot)
            }
          />
        ) : (
          <PlayersIn game={game} />
        )}
      </section>
      {place &&
        (person ? (
          <PlayerSheet
            addressed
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
