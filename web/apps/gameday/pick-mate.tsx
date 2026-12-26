import { POSITION_NAMES } from "../../../src/copy";
import { PeopleList } from "../../shell/pick-person";
import type { Mate } from "./sub-queue";

/** Somebody of the server, to add to a list. */
export function PickMate({
  people,
  label,
  onPick,
}: {
  people: readonly Mate[];
  label: string;
  onPick: (who: Mate) => void;
}) {
  return (
    <PeopleList
      add
      label={label}
      people={people.map((who) => ({
        id: who.personId,
        name: who.name,
        number: who.numeral,
        meta: POSITION_NAMES[who.positions[0] as keyof typeof POSITION_NAMES],
      }))}
      onPick={(id) => {
        const who = people.find((item) => item.personId === id);
        if (who) onPick(who);
      }}
    />
  );
}
