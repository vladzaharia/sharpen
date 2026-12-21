import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import {
  NO_PLAYERS,
  NO_POSITION,
  PLAYER_ADD,
  POSITION_GROUP_NAMES,
  POSITION_NAMES,
  RANK_NAMES,
  SKATERS,
  SUSPENDED,
} from "../../../../src/copy";
import type {
  GamedayPlayer,
  GamedayPlayers,
} from "../../../../src/team/gameday-home";
import { get } from "../../../client";
import { Badge, Button, Empty, Failure, Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { scopedSearch } from "../../../workspace";
import { PlayerReport } from "../../hone/player-report";
import { PageSheet } from "../../page-actions";
import { readFailure, retryRead } from "../data";
import { ReliabilityRows } from "../duties";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { Jersey } from "../parts";
import { PhoneRow } from "../phone";
import { PlayerDiscipline } from "../player-discipline";
import { RemovePlayer } from "../team-ops";
import { AddPlayer } from "./add-player";

export const title = "Players";

type Read = GamedayPlayers & Pick<ViewProps["today"], "guildId" | "viewer">;

const rankWord = (player: GamedayPlayer) =>
  player.rank && player.rank !== "player" ? RANK_NAMES[player.rank] : null;

const positionWords = (player: GamedayPlayer) =>
  player.positions.map((position) => POSITION_NAMES[position]).join(", ");

/** Skaters (their positions), then Goalies, then those who have not answered. */
function sections(groups: Read["groups"]) {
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
export default function Players({ team, guild, today }: ViewProps) {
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
    retry: retryRead,
  });
  const detail = usePageDetail("player");
  const form = usePageDetail("detail");
  const adding = form.value === "add";
  if (read.error || (!read.data && read.isPaused))
    return (
      <Failure
        error={readFailure(read.error, online)}
        retry={() => void read.refetch()}
      />
    );
  if (!read.data) return <Pending />;
  const { count, groups, viewer } = read.data;
  const selected =
    !adding &&
    detail.value &&
    groups.flatMap((g) => g.players).find((p) => p.personId === detail.value);
  const add = (
    <Button
      variant="quiet"
      onClick={() => form.open("add", { player: undefined })}
    >
      <Plus aria-hidden />
      {PLAYER_ADD}
    </Button>
  );
  const sheets = (
    <>
      {selected && (
        <PlayerSheet
          key={selected.personId}
          player={selected}
          guild={guild}
          csrf={today.csrf}
          team={team.id}
          onClose={detail.close}
        >
          {online && read.isFetchedAfterMount && !read.isPaused && (
            <PlayerReport
              team={team}
              today={today}
              roster={read.data}
              personId={selected.personId}
            />
          )}
        </PlayerSheet>
      )}
      {adding && (
        <AddPlayer
          guild={guild}
          csrf={today.csrf}
          team={team.id}
          onClose={form.close}
        />
      )}
    </>
  );
  if (!count)
    return (
      <>
        <Empty>{NO_PLAYERS}</Empty>
        <div className="gd-empty-add">{add}</div>
        {sheets}
      </>
    );
  return (
    <>
      <section className="player-panel gd-panel gd-players">
        <header className="gd-panel-head">
          <h2>
            {team.name}
            <span className="gd-count">{count}</span>
          </h2>
          {add}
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
                <ul className="player-rows">
                  {group.players.map((player) => (
                    <Row
                      key={player.personId}
                      player={player}
                      me={
                        Boolean(viewer?.personId) &&
                        viewer?.personId === player.personId
                      }
                      onOpen={() =>
                        detail.open(player.personId, { guild, team: team.id })
                      }
                      guild={guild}
                      team={team.id}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </section>
      {sheets}
    </>
  );
}

function Row({
  player,
  me,
  onOpen,
  guild,
  team,
}: {
  player: GamedayPlayer;
  me: boolean;
  onOpen: () => void;
  guild: string;
  team: string;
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
    <li className="player-row gd-player" data-me={me || undefined}>
      <button type="button" className="player-row-label" onClick={onOpen}>
        {label}
      </button>
      <Marks player={player} guild={guild} team={team} />
    </li>
  );
}

function Marks({
  player,
  guild,
  team,
}: {
  player: GamedayPlayer;
  guild: string;
  team: string;
}) {
  const scope = useSearch({ strict: false });
  if (player.hasContact && !player.suspended) return null;
  return (
    <span className="gd-marks">
      {player.suspended && (
        <Link
          className="gd-mark-link"
          to="/apps/gameday/team/$view"
          params={{ view: "discipline" }}
          search={scopedSearch(scope, guild, { team })}
        >
          <Badge tone="warning">{SUSPENDED}</Badge>
        </Link>
      )}
      {!player.hasContact && <Badge tone="neutral">No contact</Badge>}
    </span>
  );
}

/** One player: how to reach them, their rank and positions. */
function PlayerSheet({
  player,
  guild,
  csrf,
  team,
  onClose,
  children,
}: {
  player: GamedayPlayer;
  guild: string;
  csrf: string;
  team: string;
  onClose: () => void;
  children: ReactNode;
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
    <PageSheet
      title={player.name}
      onClose={onClose}
      footer={
        player.removable && (
          <RemovePlayer
            guild={guild}
            csrf={csrf}
            team={team}
            personId={player.personId}
            name={player.name}
            onRemoved={onClose}
          />
        )
      }
      titleContent={
        <span className="gd-sheet-who">
          <Jersey number={player.number} size={48} />
          <strong>{player.name}</strong>
          <Marks player={player} guild={guild} team={team} />
        </span>
      }
    >
      <PhoneRow
        guild={guild}
        csrf={csrf}
        team={team}
        personId={player.personId}
      />
      <dl className="gd-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <ReliabilityRows guild={guild} team={team} personId={player.personId} />
      </dl>
      <PlayerDiscipline guild={guild} team={team} personId={player.personId} />
      {children}
    </PageSheet>
  );
}
