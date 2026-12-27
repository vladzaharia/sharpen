import { useSearch } from "@tanstack/react-router";
import {
  Board,
  Iced,
  type IcedPlace,
  ListRow,
  Plate,
  RowList,
  Segmented,
} from "../../../../packages/ui/src";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { wearOf } from "../../../../packages/ui/src/wear";
import { runningLateWords } from "../../../../src/copy";
import {
  isSkaterSlot,
  onIce,
  slotLine,
  slotTitle,
} from "../../../../src/team/lineup-slots";
import { rinkLines, rinkPositionForSlot } from "../../../brand";
import {
  PublishedLineup,
  type PublishedSlot,
} from "../../../brand/published-lineup";
import { usePageChange } from "../../../use-page-search";
import type { ScreenProps } from "../frame";
import { placeWords, type Spot } from "./places";

/** Who skates where, one line at a time, and everybody else of the lineup under it. */
export function LineupBody({
  props,
  places,
  over,
}: {
  props: ScreenProps;
  places: Spot[];
  over: boolean;
}) {
  const { game } = props;
  const choice = useSearch({ strict: false }).line;
  const change = usePageChange();
  const people = new Map(game.people.map((person) => [person.id, person]));
  const answers = new Map(game.answers.map((row) => [row.personId, row]));
  const rows = places.flatMap(({ slot, personId }) => {
    if (!onIce(slot)) return [];
    const person = personId ? people.get(personId) : undefined;
    const answer = personId && !over ? answers.get(personId) : undefined;
    return [
      {
        slot,
        name: personId ? person?.name || "Player" : null,
        number: person?.number,
        mine: Boolean(
          person?.discordId && person.discordId === game.viewer.discordId,
        ),
        runningLate: Boolean(answer?.runningLateAt),
        lateMinutes: answer?.runningLateMinutes,
      } satisfies PublishedSlot,
    ];
  });
  const mine = rows.find((row) => row.mine);
  const { line, options, positions } = rinkLines(
    rows.map(({ slot }) => slot),
    choice ? Number(choice) : mine && slotLine(mine.slot),
  );
  const iced = rows.flatMap((row): IcedPlace[] => {
    const position = positions.get(row.slot);
    if (!position) return [];
    const late = row.runningLate || (row.lateMinutes ?? 0) > 0;
    return [
      {
        position,
        name: row.name,
        number: row.number == null ? null : String(row.number),
        me: row.mine,
        ...(late && {
          state: "late",
          note: runningLateWords(row.lateMinutes),
        }),
      },
    ];
  });
  const rest = places.flatMap(({ slot, personId }) => {
    const person = personId && people.get(personId);
    return person && !onIce(slot) ? [{ person, slot }] : [];
  });
  /** A lineup of numbers has no places on the ice. */
  const numbered = rows.some(({ slot }) => isSkaterSlot(slot));
  /** Everybody in the lineup: a press shows that line on the ice. */
  const lines = options.map(({ number, label }) => ({
    name: label,
    places: rows
      .filter(({ slot }) => slotLine(slot) === number)
      .map((row) => ({
        id: row.slot,
        place: placeWords(row.slot),
        position: rinkPositionForSlot(row.slot) ?? undefined,
        name:
          row.name &&
          sweaterNameAmong(
            row.name,
            game.people.map(({ name }) => name),
          ),
        word: "Open",
        number: row.number == null ? null : String(row.number),
        me: row.mine,
      })),
  }));
  const name = options.find(({ number }) => number === line)?.label;
  return (
    <div className="rally-game__lineup">
      {numbered ? (
        <PublishedLineup slots={rows} />
      ) : (
        iced.length > 0 && (
          <div className="rally-game__ice">
            <Iced
              name={options.length > 1 ? name : undefined}
              line={iced}
              colors={game.team?.jerseyColors?.home}
              label={name ?? "Lineup"}
            />
            {options.length > 1 && line !== undefined && (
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
          </div>
        )
      )}
      {!numbered && options.length > 1 && (
        <Board
          label="Everybody"
          lines={lines}
          onPress={(slot) => change({ line: String(slotLine(slot)) })}
        />
      )}
      {rest.length > 0 && (
        <RowList label="Off the ice" cells={{ lead: true }}>
          {rest.map(({ person, slot }) => (
            <ListRow
              key={slot}
              item={slot}
              lead={<Plate name={person.name} number={person.number} />}
              name={person.name}
              meta={slotTitle(slot)}
            />
          ))}
        </RowList>
      )}
    </div>
  );
}

/** Everybody who said yes, while there is no lineup. */
export function WhoIsIn({ game }: Pick<ScreenProps, "game">) {
  const people = new Map(game.people.map((person) => [person.id, person]));
  const inside = (game.fallbackLineup ?? []).flatMap(
    (id) => people.get(id) ?? [],
  );
  if (!inside.length)
    return game.lineupEnabled === false ? <p>Nobody is in yet.</p> : null;
  return (
    <ul className="rally-game__in" data-plain="">
      {inside.map(({ id, name, number }) => (
        <li key={id} data-wear={wearOf(id)}>
          <Plate name={name} number={number} />
          <span>{name}</span>
          {game.fallbackGoalies?.includes(id) && <small>Goalie</small>}
        </li>
      ))}
    </ul>
  );
}
