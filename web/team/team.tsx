import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useState } from "react";
import {
  ALLOW_HONE,
  CHANGE_RANK,
  CLEAR_RANK,
  DEFENSE_PAIRS,
  DISCORD_ROLES_SAY,
  FORWARD_LINES,
  HONE_PLUS,
  LINEUP_METHOD_LABEL,
  LINEUP_METHODS,
  MESSAGE_CHOICE,
  PLAYER_RANK_NAME,
  RANK_NAMES,
  SKATER_LINES,
  USE_ROLES,
} from "../../src/copy";
import type { Member, TeamPage as TeamData } from "../../src/team/page";
import type { Rank } from "../../src/team/ranks";
import { PageSheet } from "../apps/page-actions";
import { Crest, JerseyDisc } from "../brand";
import { ApiError, appHref, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { EmptyRowMenu, ListRow, PageActions, RowList } from "../list";
import { RosterStyles, useRosterDenial } from "../office-roster";
import { personalLink, useOwnProfilePath } from "../own-profile";
import { RowMenu, RowMenuItem } from "../row-menu";
import { type TeamEditorKind, TeamTools } from "../teams";
import {
  Button,
  Empty,
  PageHeading,
  SelectField,
  StatusBadge,
  Switch,
  toast,
  when,
} from "../ui";
import { usePageDetail } from "../use-page-search";
import { useWrite } from "../use-write";
import { ExternalLink, scopedSearch, useWorkspace } from "../workspace";
import { DisciplinePanel, DisciplineSummary } from "./discipline";
import { HoneSettings } from "./hone";
import { UploadFile } from "./league";
import { LineupOptions } from "./lineup-options";
import { describe, type MessagesData, MessagesPanel } from "./messages";
import { Segmented } from "./segmented";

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
  const { guild, manager } = useWorkspace();
  const mine = useOwnProfilePath(guild);
  const { pathname } = useLocation();
  const search = useSearch({ strict: false });
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team", teamId],
    queryFn: async ({ signal }) => {
      const page = await get<Page>("/api/team/team", {
        guild,
        values: { id: teamId },
        signal,
      });
      if (page.team.id !== teamId || (page.guildId && page.guildId !== guild))
        throw new Error("Team unavailable.");
      return page;
    },
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError)
    return (
      <QueryFailure
        error={query.error}
        retry={() => void query.refetch()}
        action={
          <Link
            className="button"
            {...(manager
              ? { to: "/teams", search: scopedSearch(search, guild) }
              : personalLink(guild, pathname, {
                  to: mine,
                  search: scopedSearch(search, guild),
                }))}
          >
            {manager ? "Teams" : "My profile"}
          </Link>
        }
      />
    );
  return (
    <QueryContent query={query}>
      {(data) => (
        <Team
          key={`${guild}:${data.team.id}:${data.manager}:${data.administrator}`}
          data={data}
        />
      )}
    </QueryContent>
  );
}

function Team({ data }: { data: Page }) {
  const scope = useWorkspace();
  const { guild } = scope;
  const manager = scope.manager && data.manager;
  const editable = manager && scope.administrator && data.administrator;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const part =
    search.part === "discipline" ||
    (search.part === "messages" && data.messages)
      ? search.part
      : "members";
  const select = (section: string) => {
    if (section !== part)
      void navigate({
        to: "/teams/$teamId",
        params: { teamId: data.team.id },
        search: scopedSearch(search, guild, {
          part: section === "members" ? undefined : section,
        }),
      });
  };
  const denied = useRosterDenial(guild, "team");
  const write = useWrite(guild, data.csrf, "team");
  const [open, setOpen] = useState<TeamEditorKind | "upload">();
  const detail = usePageDetail("detail");
  const close = () => setOpen(undefined);
  const active = data.members.filter((member) => !member.inactive);
  const act = async (payload: { action: string; [key: string]: unknown }) => {
    if (!manager || write.isPending) return;
    try {
      await write.mutateAsync({ teamId: data.team.id, ...payload });
      toast(
        payload.action === "rank-set" || payload.action === "rank-clear"
          ? "Rank saved."
          : payload.method
            ? "Lineup method saved."
            : "Lineup settings saved.",
        "success",
        `${guild}:roster:${data.team.id}`,
      );
    } catch (error) {
      if (denied(error)) return;
      toast(
        error instanceof Error ? error.message : "Unable to save.",
        "error",
      );
    }
  };
  return (
    <div className="team-desk">
      <RosterStyles />
      <PageHeading
        title={data.team.name}
        leading={
          <Crest
            size={48}
            decorative
            team={{
              name: data.team.name,
              colour: data.team.label_color,
              logoUrl: data.team.logo_emoji_id
                ? `/team-logos/${data.team.logo_emoji_id}.png`
                : null,
            }}
          />
        }
      >
        <PageActions menuLabel="Team actions">
          {manager && (
            <RowMenuItem onClick={() => setOpen("upload")}>Upload</RowMenuItem>
          )}
          {manager && (
            <RowMenuItem onClick={() => setOpen("edit")}>Edit team</RowMenuItem>
          )}
          {manager && (
            <RowMenuItem onClick={() => setOpen("roles")}>
              Edit roles
            </RowMenuItem>
          )}
          {manager && (
            <RowMenuItem onClick={() => setOpen("channel")}>
              Edit channel
            </RowMenuItem>
          )}
          {data.history.length > 0 && (
            <RowMenuItem onClick={() => detail.open("history")}>
              History
            </RowMenuItem>
          )}
        </PageActions>
      </PageHeading>
      <div className="team-sections" data-tour="office-membership">
        <Segmented label="Team sections" fill hideLabel>
          <Button
            aria-pressed={part === "members"}
            onClick={() => select("members")}
          >
            Members <span className="roster-count">{active.length}</span>
          </Button>
          <Button
            aria-pressed={part === "discipline"}
            onClick={() => select("discipline")}
          >
            Discipline
          </Button>
          {data.messages && (
            <Button
              aria-pressed={part === "messages"}
              onClick={() => select("messages")}
            >
              Messages
            </Button>
          )}
        </Segmented>
      </div>
      {part === "discipline" ? (
        <DisciplinePanel
          teamId={data.team.id}
          teamName={data.team.name}
          manager={manager}
          members={active}
        />
      ) : part === "messages" && data.messages ? (
        <div className="team-settings">
          <MessagesPanel
            teamId={data.team.id}
            teamName={data.team.name}
            messages={data.messages}
            lineupEnabled={data.lineupEnabled}
            matchPositions={data.matchPositions}
            csrf={data.csrf}
            timeZone={data.timeZone}
            guildId={data.guildId}
            editable={editable}
          />
        </div>
      ) : (
        <>
          {manager && (
            <DisciplineSummary
              teamId={data.team.id}
              members={active}
              review={() => select("discipline")}
            />
          )}
          <div className="team-columns">
            <div className="roster-list" data-tour="office-team-ranks">
              {data.members.length === 0 ? (
                <Empty
                  action={
                    manager && (
                      <Link
                        className="button"
                        to="/players"
                        search={scopedSearch(search, guild)}
                      >
                        Players
                      </Link>
                    )
                  }
                >
                  No members.
                </Empty>
              ) : (
                <RowList
                  label="Members"
                  cells={{ lead: true, badge: true, last: manager }}
                >
                  {data.members.map((member) => (
                    <MemberRow
                      key={member.personId}
                      member={member}
                      team={data.team.name}
                      manager={manager}
                      editable={editable}
                      busy={write.isPending}
                      act={act}
                    />
                  ))}
                </RowList>
              )}
            </div>
            {(manager || data.messages) && (
              <div className="roster-index">
                <section>
                  <h2>Lineup</h2>
                  {manager && (
                    <LineupOptions
                      lineupEnabled={data.lineupEnabled}
                      matchPositions={data.matchPositions}
                      disabled={write.isPending}
                      onChange={(patch) =>
                        void act({ action: "lineup-method", ...patch })
                      }
                    />
                  )}
                  {editable && (
                    <>
                      <Switch
                        label={ALLOW_HONE}
                        checked={data.honeEnabled}
                        disabled={write.isPending || !data.serverHoneEnabled}
                        onCheckedChange={(enabled) =>
                          void act({ action: "hone", enabled })
                        }
                      />
                      {typeof data.honePlusEnabled === "boolean" && (
                        <Switch
                          label={HONE_PLUS}
                          checked={data.honePlusEnabled}
                          disabled={
                            write.isPending ||
                            !data.serverHoneEnabled ||
                            !data.honeEnabled
                          }
                          onCheckedChange={(enabled) =>
                            void act({ action: "hone-plus", enabled })
                          }
                        />
                      )}
                      {typeof data.honePlusEnabled === "boolean" && (
                        <ExternalLink href={appHref("/docs/hone+/manager")}>
                          Hone+ guide
                        </ExternalLink>
                      )}
                      {data.serverHoneEnabled && data.honeEnabled && (
                        <HoneSettings
                          key={String(data.honePlusEnabled)}
                          detail={detail}
                          guild={guild}
                          team={data.team.id}
                          plus={data.honePlusEnabled === true}
                          disabled={write.isPending}
                        />
                      )}
                    </>
                  )}
                  {manager &&
                    data.lineupEnabled !== false &&
                    data.honeEnabled !== false && (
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
                  {data.messages && (
                    <dl className="roster-facts">
                      {data.lineupEnabled !== false && (
                        <div>
                          <dt>
                            {data.matchPositions === false
                              ? SKATER_LINES
                              : FORWARD_LINES}
                          </dt>
                          <dd>{describe.max_lines(data.messages.settings)}</dd>
                        </div>
                      )}
                      {data.lineupEnabled !== false &&
                        data.matchPositions !== false && (
                          <div>
                            <dt>{DEFENSE_PAIRS}</dt>
                            <dd>
                              {describe.max_pairs(data.messages.settings)}
                            </dd>
                          </div>
                        )}
                      <div>
                        <dt>{MESSAGE_CHOICE.minimum}</dt>
                        <dd>{describe.min_dressed(data.messages.settings)}</dd>
                      </div>
                    </dl>
                  )}
                </section>
                {data.messages && (
                  <section>
                    <div className="team-section-title">
                      <h2>Messages</h2>
                      <Button
                        variant="quiet"
                        onClick={() => select("messages")}
                      >
                        View
                      </Button>
                    </div>
                    <dl className="roster-facts">
                      <div>
                        <dt>Who’s in</dt>
                        <dd>{describe.open_days(data.messages.settings)}</dd>
                      </div>
                      <div>
                        <dt>Game day</dt>
                        <dd>{describe.gameday(data.messages.settings)}</dd>
                      </div>
                      {data.lineupEnabled !== false && (
                        <div>
                          <dt>Lineup</dt>
                          <dd>
                            {describe.roster_publish_minutes(
                              data.messages.settings,
                            )}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </section>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {manager && open === "upload" && (
        <UploadFile
          csrf={data.csrf}
          teams={[{ id: data.team.id, name: data.team.name }]}
          initialTeam={data.team.id}
          guild={guild}
          onClose={close}
        />
      )}
      {detail.value === "history" && data.history.length > 0 && (
        <PageSheet title={`${data.team.name} history`} onClose={detail.close}>
          <RowList label="History" cells={{}}>
            {data.history.map((row) => (
              <ListRow
                key={row.id}
                name={row.what}
                meta={`${row.who} · ${when(row.at / 1000, data.timeZone)}`}
              />
            ))}
          </RowList>
        </PageSheet>
      )}
      {manager && open && open !== "upload" && (
        <TeamTools
          teamId={data.team.id}
          kind={open}
          close={close}
          deleted={() =>
            void navigate({
              to: "/teams",
              replace: true,
              search: scopedSearch(search, guild),
            })
          }
        />
      )}
    </div>
  );
}

function MemberRow({
  member,
  team,
  manager,
  editable,
  busy,
  act,
}: {
  member: Member;
  team: string;
  manager: boolean;
  editable: boolean;
  busy: boolean;
  act: (payload: { action: string; [key: string]: unknown }) => Promise<void>;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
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
  const name = `${CHANGE_RANK}: ${member.name}`;
  const canChange = editable && (member.inactive || member.eligible);
  return (
    <ListRow
      className="team-line"
      name={member.name}
      open={
        manager && member.discordId ? (
          <Link
            to="/profile"
            search={scopedSearch(search, guild, { id: member.discordId })}
          />
        ) : undefined
      }
      meta={
        <>
          {note}
          {live && editable && member.override && member.fromRoles && (
            <>
              {" · "}
              {DISCORD_ROLES_SAY(rankLabel(member.fromRoles) || "no rank")}
            </>
          )}
        </>
      }
      lead={<JerseyDisc number={member.number} size={32} />}
      badge={member.inactive && <StatusBadge status="not-on-team" />}
      menu={
        canChange ? (
          <RowMenu label={name}>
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
                    {member.fromRoles ? USE_ROLES : "Use roster rank"}
                  </RowMenuItem>
                )}
              </>
            )}
          </RowMenu>
        ) : editable ? (
          <EmptyRowMenu label={name} />
        ) : undefined
      }
    />
  );
}
