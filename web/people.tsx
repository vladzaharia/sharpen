import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { counted } from "../src/copy";
import { officeAccess } from "../src/core/office";
import { playerHollow } from "../src/hollows";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { JerseyDisc } from "./brand";
import { type Directory, directoryQuery } from "./client";
import { QueryFailure } from "./dashboard";
import { FilterBar, ListRow, RowList } from "./list";
import {
  RosterHeading,
  RosterStyles,
  TeamCrest,
  useRosterDenial,
} from "./office-roster";
import {
  Avatar,
  Button,
  Empty,
  HollowValue,
  InFlight,
  Notice,
  Pending,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { useDraftPage } from "./use-current-page";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

const pageSize = 100;

function filters(q: string, registered: boolean, offset = 0) {
  return {
    q: q || undefined,
    registered: registered ? "1" : undefined,
    offset: offset > 0 ? String(offset) : undefined,
  };
}

// An explicit sync clears completedAt. A scheduled pass can keep the previous date while it imports.
function syncing(sync?: Directory["sync"]) {
  return Boolean(
    sync && !sync.error && (sync.completedAt === null || sync.count > 0),
  );
}

export function People() {
  const scope = useWorkspace();
  const { guild } = scope;
  const { sharpening, people } = officeAccess(scope);
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const registered = search.registered === "1";
  const q = (search.q ?? "").slice(0, 100).trim();
  const start = Number(search.offset);
  const offset = Number.isSafeInteger(start) && start > 0 ? start : 0;
  const { markInput, isDraftCurrent } = useDraftPage();
  const [draft, setDraft] = useState({ q, text: q });
  // History can change the search while this input is mounted.
  if (draft.q !== q) {
    setDraft({ q, text: draft.text.trim() === q ? draft.text : q });
  }
  const term = draft.text.trim();
  const typing = term !== q;
  const query = useQuery({
    ...directoryQuery(guild, q, offset, registered),
    enabled: people && !typing,
    refetchInterval: ({ state }) =>
      sharpening && !state.error && syncing(state.data?.sync) ? 3000 : false,
  });
  const mismatch = query.data && query.data.guildId !== guild;
  const data =
    people && !typing && !query.isError && !mismatch ? query.data : undefined;
  // Commit both filters together, including a segment change during typing.
  useEffect(() => {
    if (!typing || !isDraftCurrent()) return;
    const timer = setTimeout(() => {
      if (!isDraftCurrent()) return;
      void navigate({
        to: "/profiles",
        search: scopedSearch(search, guild, filters(term, registered)),
        replace: true,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [term, typing, registered, guild, navigate, search, isDraftCurrent]);
  function apply(text: string, onlyRegistered: boolean) {
    setDraft({ q, text });
    void navigate({
      to: "/profiles",
      search: scopedSearch(search, guild, filters(text.trim(), onlyRegistered)),
    });
  }
  return (
    <div className="office-directory">
      <RosterStyles />
      <RosterHeading title="People" total={data?.total}>
        {sharpening && <SyncMembers data={data} reading={query.isFetching} />}
      </RosterHeading>
      <FilterBar
        tour="office-people"
        search={{
          value: draft.text,
          onChange: (value) => {
            markInput();
            setDraft({ q, text: value.slice(0, 100) });
          },
          placeholder: "Name, number, or team",
        }}
        segment={{
          label: "Registration",
          value: registered ? "registered" : "all",
          options: [
            { label: "All", value: "all" },
            { label: "Registered", value: "registered" },
          ],
          onChange: (value) => apply(draft.text, value === "registered"),
        }}
      />
      <span className="sr-only" aria-live="polite">
        {data && counted(data.total, "member")}
      </span>
      {data ? (
        <PeopleList
          data={data}
          q={q}
          offset={offset}
          registered={registered}
          clear={() => apply("", q ? registered : false)}
        />
      ) : !typing && (query.isError || mismatch) ? (
        <QueryFailure
          error={query.error ?? new Error("Directory unavailable.")}
          retry={() => void query.refetch()}
        />
      ) : (
        <Pending page />
      )}
    </div>
  );
}

function SyncMembers({
  data,
  reading,
}: {
  data?: Directory;
  reading: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data?.csrf ?? "", true);
  const denied = useRosterDenial(guild, "people");
  const busy = syncing(data?.sync) || write.isPending;
  const synced = data?.sync?.completedAt
    ? `Synced ${when(data.sync.completedAt / 1000, data.timeZone)}`
    : undefined;
  return (
    <Button
      disabled={!data || busy || reading}
      aria-label="Sync members"
      aria-busy={busy}
      title={synced}
      onClick={() =>
        write.mutate(
          { action: "sync-members" },
          {
            onSuccess: () => toast("Syncing members."),
            onError: (error) => {
              denied(error);
              toast(error.message, "error");
            },
          },
        )
      }
    >
      {busy ? <InFlight>Sync members</InFlight> : "Sync members"}
    </Button>
  );
}

function PeopleList({
  data,
  q,
  offset,
  registered,
  clear,
}: {
  data: Directory;
  q: string;
  offset: number;
  registered: boolean;
  clear: () => void;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const { teams, sharpening } = officeAccess(scope);
  const search = useSearch({ strict: false });
  const page = (start: number) =>
    scopedSearch(search, guild, filters(q, registered, start));
  const withTeam = teams && data.teams.length > 1;
  const more = offset + data.profiles.length < data.total;
  const date = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: data.timeZone ?? DEFAULT_TIMEZONE,
  });
  return (
    <>
      {sharpening && data.sync?.error && (
        <Notice tone="warning">{data.sync.error}</Notice>
      )}
      {data.profiles.length === 0 ? (
        <Empty
          action={
            offset ? (
              <Link className="button" to="/profiles" search={page(0)}>
                First page
              </Link>
            ) : (
              (q || registered) && (
                <Button variant="secondary" onClick={clear}>
                  {q ? "Clear search" : "Show all"}
                </Button>
              )
            )
          }
        >
          {offset
            ? "No profiles on this page."
            : q
              ? "No matching profiles."
              : registered
                ? "No registered profiles."
                : "No members yet."}
        </Empty>
      ) : (
        <>
          <RowList
            label="People"
            cells={{ lead: true, badge: true, last: true }}
          >
            {data.profiles.map((profile) => {
              const { person, avatar, discord_name, discord_id, team } =
                profile;
              const name = person.name || discord_name;
              const alias = discord_name !== name ? discord_name : null;
              const number =
                person.number && avatar ? `#${person.number}` : null;
              const teamName = profile.registered_at
                ? person.team_override ||
                  (team ? (withTeam ? team.name : "") : "No team")
                : "";
              return (
                <ListRow
                  key={discord_id}
                  className="people-line list-row--wrap"
                  name={
                    <>
                      {name}
                      {number && (
                        <span className="person-number"> {number}</span>
                      )}
                      {alias && <span className="person-alias">{alias}</span>}
                    </>
                  }
                  meta={
                    <>
                      <span className="person-summary">
                        {[number, teamName].filter(Boolean).join(" · ") ||
                          alias}
                      </span>
                      {teamName && (
                        <span className="person-team">
                          {!person.team_override && <TeamCrest team={team} />}
                          {teamName}
                        </span>
                      )}
                    </>
                  }
                  open={
                    <Link
                      to="/profile"
                      search={scopedSearch(search, guild, { id: discord_id })}
                    >
                      {null}
                    </Link>
                  }
                  lead={
                    !avatar && person.number ? (
                      <JerseyDisc number={person.number} />
                    ) : (
                      <Avatar
                        name={name}
                        size={32}
                        src={
                          avatar
                            ? `/avatars/${discord_id}/${avatar}.png`
                            : undefined
                        }
                      />
                    )
                  }
                  badge={
                    !profile.registered_at ? (
                      <StatusBadge status="unregistered" />
                    ) : sharpening ? (
                      <HollowValue
                        id={playerHollow(profile)}
                        catalog={data.hollows}
                      />
                    ) : (
                      <span className="person-date">
                        Registered {date.format(profile.registered_at)}
                      </span>
                    )
                  }
                />
              );
            })}
          </RowList>
          {(offset > 0 || more) && (
            <nav className="actions pagination" aria-label="People pages">
              {offset > 0 && (
                <Link
                  className="button button--secondary"
                  to="/profiles"
                  search={page(offset - pageSize)}
                >
                  Previous
                </Link>
              )}
              <span>
                {offset + 1}–{offset + data.profiles.length} of {data.total}
              </span>
              {more && (
                <Link
                  className="button button--secondary"
                  to="/profiles"
                  search={page(offset + pageSize)}
                >
                  Next
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </>
  );
}

export { PlayerProfile } from "./staff-profile";
