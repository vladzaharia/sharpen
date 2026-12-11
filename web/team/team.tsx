import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight, Upload } from "lucide-react";
import { useState } from "react";
import {
  CHANGE_RANK,
  CLEAR_RANK,
  DISCORD_ROLES_SAY,
  LINEUP_METHOD_LABEL,
  LINEUP_METHODS,
  PLAYER_RANK_NAME,
  RANK_NAMES,
  USE_ROLES,
} from "../../src/copy";
import type { Member, TeamPage as TeamData } from "../../src/team/page";
import type { Rank } from "../../src/team/ranks";
import { JerseyDisc } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { useOwnProfilePath } from "../own-profile";
import { RowMenu, RowMenuItem } from "../row-menu";
import {
  Badge,
  Button,
  Empty,
  Failure,
  PageHeading,
  Panel,
  SelectField,
  Table,
  toast,
  when,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { DisciplinePanel } from "./discipline";
import { UploadFile } from "./league";
import { type MessagesData, MessagesPanel } from "./messages";

type Page = TeamData & {
  csrf: string;
  guildId?: string;
  timeZone?: string;
  messages: MessagesData | null;
};

const RANKS: { value: Rank; label: string }[] = [
  { value: "captain", label: RANK_NAMES.captain },
  { value: "alternate", label: RANK_NAMES.alternate },
  { value: "player", label: PLAYER_RANK_NAME },
];
const rankLabel = (rank: Rank | null) =>
  RANKS.find((item) => item.value === rank)?.label ?? "";

export function TeamPage() {
  const { teamId } = useParams({ from: "/teams/$teamId" });
  const { guild, operator } = useWorkspace();
  const mine = useOwnProfilePath(guild);
  const search = useSearch({ strict: false });
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team", teamId],
    queryFn: ({ signal }) =>
      get<Page>("/api/team/team", { guild, values: { id: teamId }, signal }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError && query.data === undefined)
    return (
      <Failure
        error={query.error}
        retry={() => void query.refetch()}
        action={
          <Link
            className="button"
            to={operator ? "/teams" : mine}
            search={scopedSearch(search, guild)}
          >
            {operator ? "Teams" : "My profile"}
          </Link>
        }
      />
    );
  return (
    <QueryContent query={query}>{(data) => <Team data={data} />}</QueryContent>
  );
}

function Team({ data }: { data: Page }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [uploading, setUploading] = useState(false);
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
      <PageHeading title={data.team.name}>
        {data.manager && (
          <Button variant="primary" onClick={() => setUploading(true)}>
            <Upload size={16} aria-hidden /> Upload
          </Button>
        )}
      </PageHeading>
      {data.manager && (
        <SelectField
          className="rank-select"
          label={LINEUP_METHOD_LABEL}
          options={[...LINEUP_METHODS]}
          value={data.method}
          disabled={write.isPending}
          onValueChange={(method) => {
            if (method !== data.method)
              void act({ action: "lineup-method", method });
          }}
        />
      )}
      <Panel title="Members">
        {data.members.length === 0 ? (
          <Empty>No members.</Empty>
        ) : (
          <ul className="record-list team-members" aria-label="Members">
            {data.members.map((member) => (
              <MemberRow
                key={member.personId}
                member={member}
                team={data.team.name}
                editable={data.administrator}
                busy={write.isPending}
                act={act}
              />
            ))}
          </ul>
        )}
        {data.history.length > 0 && (
          <details className="disclosure team-history">
            <summary>
              History
              <ChevronRight size={17} className="disclosure-icon" aria-hidden />
            </summary>
            <div className="disclosure-body">
              <Table
                label="History"
                headers={["When", "Who", "What"]}
                rows={data.history.map((row) => ({
                  key: row.id,
                  cells: [
                    when(row.at / 1000, data.timeZone),
                    row.who,
                    row.what,
                  ],
                }))}
              />
            </div>
          </details>
        )}
      </Panel>
      <DisciplinePanel
        teamId={data.team.id}
        members={data.members
          .filter((member) => !member.inactive)
          .map(({ personId, name }) => ({ personId, name }))}
      />
      {uploading && (
        <UploadFile
          csrf={data.csrf}
          teams={[{ id: data.team.id, name: data.team.name }]}
          initialTeam={data.team.id}
          guild={guild}
          onClose={() => setUploading(false)}
        />
      )}
      {data.messages && (
        <MessagesPanel
          teamId={data.team.id}
          teamName={data.team.name}
          messages={data.messages}
          csrf={data.csrf}
          timeZone={data.timeZone}
          guildId={data.guildId}
          editable={data.administrator}
        />
      )}
    </>
  );
}

function MemberRow({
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
  const clear = () =>
    void act({ action: "rank-clear", personId: member.personId });
  const live = !member.inactive && member.eligible;
  const note = member.inactive
    ? rankLabel(member.override)
    : !member.eligible
      ? member.reason === "account"
        ? "No Discord account"
        : `No ${team} role`
      : rankLabel(member.rank);
  return (
    <li className="team-member">
      {member.number ? (
        <JerseyDisc number={member.number} size={32} />
      ) : (
        <span
          className="jersey-disc jersey-disc--32 jersey-disc--gap"
          aria-hidden
        />
      )}
      <span className="team-member__text">
        <span className="team-member__name">
          <strong>{member.name}</strong>
          {member.inactive && <Badge tone="warning">Not on team</Badge>}
        </span>
        <span
          className={`team-member__rank${live ? "" : " team-member__rank--dim"}`}
        >
          {note}
          {live && editable && member.override && (
            <span className="team-member__dim">
              {" · "}
              {DISCORD_ROLES_SAY(rankLabel(member.fromRoles) || "no rank")}
            </span>
          )}
        </span>
      </span>
      <span className="team-member__menu">
        {editable && (member.inactive || member.eligible) && (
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
                    {USE_ROLES}
                  </RowMenuItem>
                )}
              </>
            )}
          </RowMenu>
        )}
      </span>
    </li>
  );
}
