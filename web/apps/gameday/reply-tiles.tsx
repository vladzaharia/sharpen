import { Link, useSearch } from "@tanstack/react-router";
import { Group, Plate } from "../../../packages/ui/src";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { Styles } from "../../shell/styles";
import { scopedSearch } from "../../workspace";
import { type EventReply, noReply } from "./event-model";
import styles from "./reply-tiles.css?url";

/** The order in which replies are read everywhere. */
export const REPLY_GROUPS = [
  { answer: "in", name: "In" },
  { answer: "maybe", name: "Maybe" },
  { answer: "out", name: "Out" },
] as const;

type Guest = Omit<EventReply, "answer">;
const LETTERS: Partial<Record<string, "C" | "A">> = {
  captain: "C",
  alternate: "A",
};

/** Everyone under their answer, by number. Who has not said is known once the team is. */
export function ReplyGroups({
  guild,
  team,
  answers,
  players,
}: {
  guild: string;
  team: string;
  answers: EventReply[];
  players?: GamedayPlayer[];
}) {
  const search = useSearch({ strict: false });
  const known = new Map(players?.map((player) => [player.personId, player]));
  const groups: { name: string; guests: Guest[] }[] = [
    ...REPLY_GROUPS.map(({ answer, name }) => ({
      name,
      guests: answers.filter((guest) => guest.answer === answer),
    })),
    {
      name: "No reply",
      guests: noReply(players ?? [], answers).map((player) => ({
        personId: player.personId,
        name: player.name,
        numeral: player.number || null,
      })),
    },
  ];
  return (
    <>
      <Styles href={styles} />
      {groups.map(
        ({ name, guests }) =>
          guests.length > 0 && (
            <Group key={name} name={name} fact={guests.length}>
              <ul className="rally-reply-tiles">
                {guests.map((guest) => {
                  const player = known.get(guest.personId);
                  const tile = (
                    <>
                      <Plate
                        number={guest.numeral}
                        size={42}
                        letter={LETTERS[player?.rank ?? ""]}
                      />
                      <span>{guest.name}</span>
                    </>
                  );
                  return (
                    <li key={guest.personId}>
                      {player ? (
                        <Link
                          className="rally-reply-tiles__tile"
                          to="/apps/gameday/team/$view"
                          params={{ view: "players" }}
                          search={{
                            ...scopedSearch(search, guild, { team }),
                            player: guest.personId,
                          }}
                        >
                          {tile}
                        </Link>
                      ) : (
                        <span className="rally-reply-tiles__tile">{tile}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Group>
          ),
      )}
    </>
  );
}
