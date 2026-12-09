import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { Member, TeamPage as TeamData } from "../../src/team/page";
import type { Rank } from "../../src/team/ranks";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import {
  Avatar,
  Badge,
  Button,
  PageHeading,
  Panel,
  SelectField,
  Table,
  toast,
  when,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";

type Page = TeamData & { csrf: string; timeZone?: string };

const RANKS: { value: Rank; label: string }[] = [
  { value: "captain", label: "Captain" },
  { value: "alternate", label: "Alternate" },
  { value: "player", label: "Player" },
];
const rankLabel = (rank: Rank | null) =>
  RANKS.find((item) => item.value === rank)?.label ?? "";

export function TeamPage() {
  const { teamId } = useParams({ from: "/teams/$teamId" });
  const { guild } = useWorkspace();
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team", teamId],
    queryFn: ({ signal }) =>
      get<Page>("/api/team/team", { guild, values: { id: teamId }, signal }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  return (
    <QueryContent query={query}>{(data) => <Team data={data} />}</QueryContent>
  );
}

function Team({ data }: { data: Page }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, true);
  const act = async (payload: object) => {
    try {
      await write.mutateAsync({ teamId: data.team.id, ...payload });
    } catch (error) {
      toast(
        error instanceof Error ? error.message : "Unable to save.",
        "error",
      );
    }
  };
  return (
    <>
      <PageHeading title={data.team.name} />
      <Panel title="Members">
        <Table
          label="Members"
          headers={["Player", "#", "Rank"]}
          numeric={[1]}
          empty="No members."
          rows={data.members.map((member) => ({
            key: member.personId,
            cells: [
              <span className="member-name" key="name">
                <Avatar
                  name={member.name}
                  src={
                    member.discordId && member.avatar
                      ? `/avatars/${member.discordId}/${member.avatar}.png`
                      : null
                  }
                  size={28}
                />
                {member.name}
              </span>,
              member.number,
              <RankCell
                key="rank"
                member={member}
                team={data.team.name}
                editable={data.administrator}
                busy={write.isPending}
                act={act}
              />,
            ],
          }))}
        />
      </Panel>
      <details className="panel disclosure">
        <summary>
          History
          <ChevronRight size={17} className="disclosure-icon" aria-hidden />
        </summary>
        <div className="disclosure-body">
          <Table
            label="History"
            headers={["When", "Who", "What"]}
            empty="No changes."
            rows={data.history.map((row) => ({
              key: row.id,
              cells: [when(row.at / 1000, data.timeZone), row.who, row.what],
            }))}
          />
        </div>
      </details>
    </>
  );
}

function RankCell({
  member,
  team,
  editable,
  busy,
  act,
}: {
  member: Member;
  team: string;
  editable: boolean;
  busy: boolean;
  act: (payload: object) => Promise<void>;
}) {
  if (member.inactive)
    return (
      <span className="rank-cell">
        <span>{rankLabel(member.override)}</span>
        <Badge tone="warning">Not on team</Badge>
        {editable && (
          <Button
            variant="quiet"
            disabled={busy}
            aria-label={`Clear rank of ${member.name}`}
            onClick={() =>
              void act({ action: "team-rank-clear", personId: member.personId })
            }
          >
            Clear
          </Button>
        )}
      </span>
    );
  if (!member.eligible)
    return (
      <span className="rank-cell rank-note">
        {member.reason === "account" ? "No Discord account" : `No ${team} role`}
      </span>
    );
  if (!editable) return <span>{rankLabel(member.rank)}</span>;
  return (
    <span className="rank-cell">
      <SelectField
        className="rank-select"
        label={`Rank of ${member.name}`}
        hideLabel
        disabled={busy}
        options={RANKS}
        value={member.rank ?? "player"}
        onValueChange={(rank) => {
          if (rank && rank !== member.rank)
            void act({
              action: "team-rank-set",
              personId: member.personId,
              rank,
            });
        }}
      />
      {member.override && (
        <>
          <span className="rank-note">
            Roles: {rankLabel(member.fromRoles) || "None"}
          </span>
          <Button
            variant="quiet"
            disabled={busy}
            aria-label={`Use roles for ${member.name}`}
            onClick={() =>
              void act({ action: "team-rank-clear", personId: member.personId })
            }
          >
            Use roles
          </Button>
        </>
      )}
    </span>
  );
}
