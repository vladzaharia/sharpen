import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { POSITION_NAMES } from "../../../../src/copy";
import type { GamedayPlayer } from "../../../../src/team/gameday-home";
import { ApiError, get } from "../../../client";
import { Badge, Empty, Failure, Pending, Sheet } from "../../../ui";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { Jersey, PlayerRow } from "../parts";

export const title = "Players";

type Group = {
  kind: "skater" | "goalie" | null;
  position: keyof typeof POSITION_NAMES | null;
  players: GamedayPlayer[];
};
type Read = { count: number; groups: Group[] };

const RANK_WORD = { captain: "Captain", alternate: "Alternate" } as const;
const GROUP_WORD = {
  C: "Centers",
  W: "Wings",
  D: "Defense",
  G: "Goalies",
} as const;
const NO_POSITION = "No position";

const rankWord = (player: GamedayPlayer) =>
  player.rank && player.rank !== "player" ? RANK_WORD[player.rank] : null;

const positionWords = (player: GamedayPlayer) =>
  player.positions.map((position) => POSITION_NAMES[position]).join(", ");

/** Who the team has, by first position. The marks are the exceptions: no way to reach them, a suspension. */
export default function Players({ team, guild }: ViewProps) {
  const online = useOnline();
  const read = useQuery({
    queryKey: [...todayKey(guild), "players", team.id],
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/players", {
        guild,
        values: { team: team.id },
        signal,
      }),
    refetchOnMount: "always",
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const [open, setOpen] = useState<GamedayPlayer | null>(null);
  if (read.error)
    return (
      <Failure
        error={
          !online ||
          !(read.error instanceof ApiError) ||
          read.error.status === 0
            ? new Error("You are offline.")
            : read.error
        }
        retry={() => void read.refetch()}
      />
    );
  if (!read.data) return <Pending />;
  const { count, groups } = read.data;
  if (!count) return <Empty>No players.</Empty>;
  return (
    <>
      <section className="player-panel gd-panel gd-players">
        <header className="gd-panel-head">
          <h3>
            Players<span className="gd-count">{count}</span>
          </h3>
        </header>
        <ul className="player-rows">
          {groups.map((group) => {
            const key = group.position ?? "none";
            return [
              <li key={`${key}-head`} className="player-group gd-group">
                {group.position ? GROUP_WORD[group.position] : NO_POSITION}
                <span className="gd-count">{group.players.length}</span>
              </li>,
              ...group.players.map((player) => (
                <PlayerRow
                  key={player.personId}
                  number={player.number}
                  name={player.name}
                  detail={rankWord(player)}
                  pressLabel={player.name}
                  onPress={() => setOpen(player)}
                  trailing={<Marks player={player} />}
                />
              )),
            ];
          })}
        </ul>
      </section>
      {open && <PlayerSheet player={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Marks({ player }: { player: GamedayPlayer }) {
  if (player.hasContact && !player.suspended) return null;
  return (
    <span className="gd-marks">
      {player.suspended && <Badge tone="error">Suspended</Badge>}
      {!player.hasContact && <Badge tone="warning">No contact</Badge>}
    </span>
  );
}

/** One player, read only. */
function PlayerSheet({
  player,
  onClose,
}: {
  player: GamedayPlayer;
  onClose: () => void;
}) {
  const rank = rankWord(player);
  const facts: [string, string][] = [
    ...(rank ? [["Rank", rank] as [string, string]] : []),
    ...(player.positions.length
      ? [
          [
            player.positions.length > 1 ? "Positions" : "Position",
            positionWords(player),
          ] as [string, string],
        ]
      : []),
  ];
  return (
    <Sheet
      title={player.name}
      onClose={onClose}
      titleContent={
        <span className="gd-sheet-who">
          <Jersey number={player.number} size={48} />
          <strong>{player.name}</strong>
          <Marks player={player} />
        </span>
      }
    >
      {facts.length > 0 && (
        <dl className="gd-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Sheet>
  );
}
