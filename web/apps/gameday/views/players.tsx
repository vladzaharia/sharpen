import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  NO_PLAYERS,
  NO_POSITION,
  POSITION_GROUP_NAMES,
  POSITION_NAMES,
  RANK_NAMES,
  SKATERS,
} from "../../../../src/copy";
import type { GamedayPlayer } from "../../../../src/team/gameday-home";
import { ApiError, get } from "../../../client";
import { Badge, Empty, Failure, Pending, Sheet } from "../../../ui";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { Jersey } from "../parts";

export const title = "Players";

type Position = keyof typeof POSITION_NAMES;
type Group = {
  kind: "skater" | "goalie" | null;
  position: Position | null;
  players: GamedayPlayer[];
};
type Read = {
  count: number;
  groups: Group[];
  viewer?: { personId: string | null };
};

const rankWord = (player: GamedayPlayer) =>
  player.rank && player.rank !== "player" ? RANK_NAMES[player.rank] : null;

const positionWords = (player: GamedayPlayer) =>
  player.positions.map((position) => POSITION_NAMES[position]).join(", ");

/** A sheet only opens when it has something to say. */
const hasSheet = (player: GamedayPlayer) =>
  Boolean(rankWord(player) || player.positions.length);

/** Skaters (their positions), then Goalies, then those who have not answered. */
function sections(groups: Group[]) {
  const skaters = groups.filter((group) => group.kind === "skater");
  return [
    { key: "skaters", name: SKATERS, groups: skaters },
    ...groups
      .filter((group) => group.kind !== "skater")
      .map((group) => ({
        key: group.position ?? "none",
        name: group.position ? POSITION_GROUP_NAMES.G : NO_POSITION,
        groups: [group],
      })),
  ].filter((section) => section.groups.length);
}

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
  const { count, groups, viewer } = read.data;
  if (!count) return <Empty>{NO_PLAYERS}</Empty>;
  return (
    <>
      <section className="player-panel gd-panel gd-players">
        <header className="gd-panel-head">
          <h2>
            {team.name}
            <span className="gd-count">{count}</span>
          </h2>
        </header>
        {sections(groups).map((section) => (
          <div key={section.key} className="gd-section">
            <h3 className="player-group gd-group">
              {section.name}
              <span className="gd-count">
                {section.groups.reduce((n, g) => n + g.players.length, 0)}
              </span>
            </h3>
            {section.groups.map((group) => (
              <div key={group.position ?? "none"}>
                {section.key === "skaters" && group.position && (
                  <h4 className="gd-subgroup">
                    {POSITION_GROUP_NAMES[group.position]}
                    <span className="gd-count">{group.players.length}</span>
                  </h4>
                )}
                <ul className="player-rows gd-stagger">
                  {group.players.map((player, at) => (
                    <Row
                      key={player.personId}
                      player={player}
                      at={at}
                      me={
                        Boolean(viewer?.personId) &&
                        viewer?.personId === player.personId
                      }
                      onOpen={() => setOpen(player)}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </section>
      {open && <PlayerSheet player={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Row({
  player,
  at,
  me,
  onOpen,
}: {
  player: GamedayPlayer;
  at: number;
  me: boolean;
  onOpen: () => void;
}) {
  const rank = rankWord(player);
  const label = (
    <>
      <Jersey number={player.number} />
      <span className="player-name">
        <strong>
          {player.name}
          {player.positions[0] && (
            <span className="gd-pos">{player.positions[0]}</span>
          )}
        </strong>
        {rank && <small>{rank}</small>}
      </span>
    </>
  );
  return (
    <li
      className="player-row gd-player"
      data-me={me || undefined}
      style={{ "--at": Math.min(at, 8) } as React.CSSProperties}
    >
      {hasSheet(player) ? (
        <button type="button" className="player-row-label" onClick={onOpen}>
          {label}
        </button>
      ) : (
        <div className="player-row-label gd-plain">{label}</div>
      )}
      <Marks player={player} />
    </li>
  );
}

function Marks({ player }: { player: GamedayPlayer }) {
  if (player.hasContact && !player.suspended) return null;
  return (
    <span className="gd-marks">
      {player.suspended && <Badge tone="warning">Suspended</Badge>}
      {!player.hasContact && <Badge tone="neutral">No contact</Badge>}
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
      <dl className="gd-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Sheet>
  );
}
