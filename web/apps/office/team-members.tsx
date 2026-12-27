import { Link, useSearch } from "@tanstack/react-router";
import { Plate } from "../../../packages/ui/src";
import {
  CHANGE_RANK,
  CLEAR_RANK,
  DISCORD_ROLES_SAY,
  PLAYER_RANK_NAME,
  RANK_NAMES,
  USE_ROLES,
} from "../../../src/copy";
import type { Member } from "../../../src/team/page";
import type { Rank } from "../../../src/team/ranks";
import { EmptyRowMenu } from "../../list";
import { KnownFrom } from "../../parts/known-from";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { useSide } from "../../shell/area";
import { Empty, StatusBadge } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { Act, TeamData } from "./team-data";

const RANKS: { value: Rank; label: string }[] = [
  { value: "captain", label: RANK_NAMES.captain },
  { value: "alternate", label: RANK_NAMES.alternate },
  { value: "player", label: PLAYER_RANK_NAME },
];
const rankLabel = (rank: Rank | null) =>
  RANKS.find((item) => item.value === rank)?.label ?? "";

type Rights = { manager: boolean; editable: boolean; busy: boolean; act: Act };

/** Who holds the team's role, each with the rank and how to change it. */
export function TeamMembers({ data, ...rights }: { data: TeamData } & Rights) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  if (!data.members.length)
    return (
      <Empty
        action={
          rights.manager && (
            <Link
              className="button"
              to="/people"
              search={scopedSearch(search, guild, { show: "players" })}
            >
              Players
            </Link>
          )
        }
      >
        No players on {data.team.name}
      </Empty>
    );
  return (
    <ul
      className="office-pane__rows office-team__members"
      aria-label="Players"
      data-tour="office-team-ranks"
    >
      {data.members.map((member) => (
        <MemberRow
          key={member.personId}
          member={member}
          team={data.team.name}
          {...rights}
        />
      ))}
    </ul>
  );
}

function MemberRow({
  member,
  team,
  manager,
  editable,
  busy,
  act,
}: { member: Member; team: string } & Rights) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const side = useSide();
  const clear = () =>
    void act({ action: "rank-clear", personId: member.personId });
  const live = !member.inactive && member.eligible;
  // A missing account is said by the signs.
  const note = member.inactive
    ? rankLabel(member.override)
    : !member.eligible
      ? member.reason === "role"
        ? `No ${team} role`
        : ""
      : rankLabel(member.rank);
  const canChange = editable && (member.inactive || member.eligible);
  return (
    <li>
      <Plate number={member.number} name={member.name} size={36} />
      <span className="office-pane__who">
        {manager ? (
          <Link
            to="."
            search={scopedSearch(search, guild, {
              side: `person/${member.personId}`,
            })}
            onClick={(event) => {
              event.preventDefault();
              side.open(`person/${member.personId}`);
            }}
          >
            {member.name}
          </Link>
        ) : (
          <b>{member.name}</b>
        )}
        {note && <small>{note}</small>}
        {live && editable && member.override && member.fromRoles && (
          <small>
            {DISCORD_ROLES_SAY(rankLabel(member.fromRoles) || "no rank")}
          </small>
        )}
      </span>
      <KnownFrom known={member.known} />
      {member.inactive && <StatusBadge status="not-on-team" />}
      {!canChange && editable && (
        <EmptyRowMenu label={`${CHANGE_RANK}: ${member.name}`} />
      )}
      {canChange && (
        <RowMenu label={`${CHANGE_RANK}: ${member.name}`}>
          {member.inactive ? (
            <RowMenuItem destructive disabled={busy} onClick={clear}>
              {CLEAR_RANK}
            </RowMenuItem>
          ) : (
            <>
              {RANKS.filter((item) => item.value !== member.rank).map(
                (item) => (
                  <RowMenuItem
                    key={item.value}
                    disabled={busy}
                    onClick={() =>
                      void act({
                        action: "rank-set",
                        personId: member.personId,
                        rank: item.value,
                      })
                    }
                  >
                    {item.label}
                  </RowMenuItem>
                ),
              )}
              {member.override && (
                <RowMenuItem disabled={busy} onClick={clear}>
                  {member.fromRoles ? USE_ROLES : "Use Discord roles"}
                </RowMenuItem>
              )}
            </>
          )}
        </RowMenu>
      )}
    </li>
  );
}
